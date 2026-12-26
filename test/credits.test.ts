import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import {
  type CreditGrant,
  creditRate,
  features,
  goalieVideoCredits,
  plans,
} from "../src/credits/catalog";
import {
  checkFilmCredits,
  filmCharge,
  filmReference,
} from "../src/credits/film";
import { giveCredits } from "../src/credits/grants";
import {
  type CreditAccount,
  type CreditCharge,
  creditBalance,
  creditMonth,
  creditStatement,
  initCredits,
  pageSize,
  reserveCredits,
  settleCredits,
} from "../src/credits/ledger";
import { platformCredits } from "../src/credits/report";
import {
  type BudgetConfig,
  holdBudget,
  monthConfig,
  settleBudget,
} from "../src/team/coaching/budget";
import { providerRates } from "../src/team/coaching/budget-pricing";
import { filmPlans } from "../src/team/coaching/film-limits";
import { teamModule } from "../src/team/module";
import { guildId, namespace, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const now = Date.parse("2030-06-30T23:59:59-07:00") / 1000;
const team = { teamId: "t", userId: null };
const me = { ...team, userId };
const other = "100000000000000006";
const operator = "100000000000000900";
const grant = (account: CreditAccount, amount = 10): CreditGrant => ({
  ...account,
  amount,
  requestId: crypto.randomUUID(),
});
const order = (reference: string, amount = 15): CreditCharge => ({
  ...me,
  feature: "dropIn",
  amount,
  reference,
});
const run = <T>(fn: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => fn(state.storage.sql)),
  );
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(async () => {
  await runInDurableObject(workshop(), (_, state) => {
    const { sql, kv } = state.storage;
    kv.put("guild-id", guildId);
    seedTeam(sql, "t");
    seedTeam(sql, "u");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('t',1,1),('u',1,0)",
    );
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id) VALUES(?,'t-a'),(?,'t-b')",
      userId,
      other,
    );
  });
});
afterEach(() => expect(outbound).not.toHaveBeenCalled());

it("holds a full month of team and player reviews without a dollar allocation and reconciles each receipt", () =>
  run((sql) => {
    const { teamId } = team;
    const rates = providerRates(teamId, creditMonth(now));
    const staff = { teamId, userId, now, staff: true };
    const player = { ...staff, staff: false };
    const jobs = [];
    let total = 0;
    for (const [name, count] of [
      ["game", 8],
      ["medium", 4],
      ["deep", 4],
      ["goalie", 4],
      ["drop-in", 2],
    ] as const) {
      const camera = name === "goalie",
        personal = name === "drop-in";
      const level = name === "medium" || name === "deep" ? name : "own";
      const plan = filmPlans[level === "own" ? "game" : level];
      for (let i = 0; i < count; i++) {
        const jobId = `${name}-${i}`;
        const quote = holdBudget(
          sql,
          {
            teamId,
            jobId,
            fixtureId: jobId,
            level,
            minutes: 75,
            feeds: 1,
            downloads: camera ? 0 : 4,
            screenWindows: Math.ceil(4500 / 8),
            profile: plan.profile,
            rankedClips: camera ? 12 : plan.clips,
          },
          now,
          rates,
        );
        expect(quote.clips).toBe(camera ? 12 : plan.clips);
        const who = personal || camera ? player : staff;
        const charge = filmCharge(who, quote, {
          kind: "game",
          ...(camera && { goalieSeconds: 4500 }),
          ...(personal && { sessionKind: "drop-in" }),
        });
        checkFilmCredits(sql, who, charge, true);
        total += quote.totalMicros;
        jobs.push(jobId);
      }
    }
    expect(creditBalance(sql, team, now)).toMatchObject({
      reserved: 220,
      available: 80,
    });
    expect(creditBalance(sql, me, now)).toMatchObject({
      reserved: 30,
      available: 0,
    });
    expect(platformCredits(sql, now, { teamId }).report?.costs).toMatchObject({
      held: total,
      total: 0,
    });
    const frozen = monthConfig(sql, teamId, rates.month);
    if (!frozen) throw new Error("Missing monthly receipt rates.");
    const costs = (config?: BudgetConfig) =>
      platformCredits(sql, now, { teamId }, () => config).report?.costs;
    expect(total).toBeGreaterThan(100_000_000);
    expect(costs(frozen)).not.toHaveProperty("funding");
    expect(costs(frozen)).not.toHaveProperty("analysisUnavailable");
    expect(costs(frozen)).toMatchObject({ priced: false, held: total });
    expect(costs()).toMatchObject({ analysisUnavailable: true, held: total });
    for (const jobId of jobs) {
      settleBudget(sql, { teamId, jobId, completed: true }, now);
      settleCredits(sql, teamId, filmReference(jobId), true, now);
    }
    const report = platformCredits(sql, now, { teamId }).report;
    expect(report?.costs).toMatchObject({ total, held: 0 });
    expect(report?.summary).toEqual({ used: 250, reserved: 0, granted: 0 });
    expect(report?.balance).toMatchObject({ used: 220, available: 80 });
    expect(creditBalance(sql, me, now)).toMatchObject({
      used: 30,
      available: 0,
    });
  }));

it("fits the monthly schedule and two full player sessions, pricing a cached upgrade once", () => {
  const who = { teamId: "t", userId, staff: true, now };
  const quote = {
    jobId: "job",
    level: "own",
    upgrade: false,
    duplicate: false,
  } as const;
  const game = filmCharge(who, quote, { kind: "game" });
  const scout = filmCharge(
    who,
    { ...quote, level: "medium" },
    { kind: "game" },
  );
  const deep = filmCharge(who, { ...quote, level: "deep" }, { kind: "game" });
  const upgrade = filmCharge(
    who,
    { ...quote, level: "deep", upgrade: true },
    { kind: "game" },
  );
  const goalie = filmCharge({ ...who, staff: false }, quote, {
    kind: "game",
    goalieSeconds: 4500,
  });
  expect([game, scout, deep, goalie].map((c) => [c.userId, c.amount])).toEqual([
    [null, 15],
    [null, 3],
    [null, 7],
    [null, 15],
  ]);
  expect(upgrade.amount + scout.amount).toBe(deep.amount);
  expect(
    8 * game.amount + 4 * (scout.amount + deep.amount + goalie.amount),
  ).toBe(220);
  expect(plans.regular.team - 220).toBe(80);
  expect([1, 300, 301].map(goalieVideoCredits)).toEqual([1, 1, 2]);
  expect(creditRate("goalie", "team")).toBe("1 team credit per 5 min");
  expect(creditRate("quick")).toBe("Free");
  expect(creditRate("basic")).toBe("3 credits per game");
  expect(creditRate("deep")).toBe("7 credits per game");
  expect(
    filmCharge(who, { ...quote, duplicate: true }, { kind: "game" }).amount,
  ).toBe(0);
  expect(
    filmCharge(who, { ...quote, level: "quick" }, { kind: "game" }).amount,
  ).toBe(0);
  const session = { kind: "practice", sessionKind: "drop-in" };
  const personal = filmCharge({ ...who, staff: false }, quote, session);
  expect(personal.userId).toBe(userId);
  expect(personal.amount * 2).toBe(plans.regular.player);
  expect(filmCharge(who, quote, session).userId).toBeNull();
  expect(
    filmCharge({ ...who, staff: false }, quote, {
      ...session,
      sessionKind: "stick-puck",
    }),
  ).toMatchObject({
    userId,
    feature: "stickPuck",
    amount: features.practice.credits,
  });
  expect(
    filmCharge(who, quote, { kind: "practice", skills: true }).amount,
  ).toBe(3);
  expect(filmCharge(who, quote, { kind: "scrimmage" }).amount).toBe(4);
});

it("charges open ice to the chosen account, and nothing else to a person", () => {
  const who = { teamId: "t", userId: "captain", staff: true, now: 1 };
  const quote = {
    jobId: "open",
    level: "own",
    upgrade: false,
    duplicate: false,
  } as const;
  const ice = { kind: "", sessionKind: "drop-in" };
  expect(filmCharge(who, quote, ice).userId).toBeNull();
  expect(filmCharge(who, quote, { ...ice, payer: "team" }).userId).toBeNull();
  expect(filmCharge(who, quote, { ...ice, payer: "player" }).userId).toBe(
    "captain",
  );
  expect(
    filmCharge(who, quote, { kind: "game", payer: "player" }).userId,
  ).toBeNull();
});

it("derives the plan from effective Hone+ without allowing a grant to turn film on", () =>
  run((sql) => {
    expect(creditBalance(sql, team, now)).toMatchObject({
      plan: "regular",
      included: 300,
      available: 300,
    });
    expect(creditBalance(sql, me, now)).toMatchObject({
      plan: "regular",
      included: 30,
      available: 30,
    });
    expect(creditBalance(sql, { ...me, teamId: "u" }, now).plan).toBe("none");
    sql.exec("UPDATE team_hone SET enabled=0 WHERE team_id='t'");
    expect(creditBalance(sql, me, now)).toMatchObject({
      plan: "none",
      available: 0,
    });
    const bonus = grant(me);
    expect(giveCredits(sql, bonus, operator, now)).toBe("granted");
    expect(creditBalance(sql, me, now)).toMatchObject({
      plan: "none",
      included: 0,
      available: 10,
    });
    sql.exec("UPDATE team_hone SET enabled=1,plus_enabled=0 WHERE team_id='t'");
    expect(creditBalance(sql, team, now).plan).toBe("none");
    sql.exec("UPDATE team_hone SET plus_enabled=1 WHERE team_id='t'");
    expect(creditBalance(sql, me, now).available).toBe(40);
    reserveCredits(sql, order("one"), now);
    sql.exec("INSERT OR REPLACE INTO server_hone(id,enabled) VALUES(1,0)");
    expect(creditBalance(sql, me, now)).toMatchObject({
      included: 0,
      available: 10,
      reserved: 15,
    });
    sql.exec("UPDATE server_hone SET enabled=1");
    expect(creditBalance(sql, me, now).available).toBe(25);
  }));

it("never recycles grant-only spending when a team switches plans in the same month", () =>
  run((sql) => {
    giveCredits(sql, grant(me, 10), operator, now);
    reserveCredits(sql, order("regular"), now);
    sql.exec("UPDATE team_hone SET plus_enabled=0 WHERE team_id='t'");
    // Feature-independent purchases can use a grant, even if film is off.
    reserveCredits(sql, order("grant-only", 8), now);
    expect(creditBalance(sql, me, now)).toMatchObject({
      grantBalance: 2,
      available: 2,
    });
    expect(() => reserveCredits(sql, order("again", 8), now)).toThrow(
      /2 credits left/,
    );
    sql.exec("UPDATE team_hone SET plus_enabled=1 WHERE team_id='t'");
    expect(creditBalance(sql, me, now)).toMatchObject({
      grantBalance: 2,
      available: 17,
    });
    settleCredits(sql, "t", "regular", false, now);
    expect(creditBalance(sql, me, now)).toMatchObject({
      grantBalance: 2,
      available: 32,
    });
    settleCredits(sql, "t", "grant-only", true, now);
    expect(creditBalance(sql, me, now + 2)).toMatchObject({
      grantBalance: 2,
      available: 32,
    });
  }));

it("serializes competing holds, remembers duplicates across eviction and isolates payers", async () => {
  const hold = (id: string) =>
    run((sql) => reserveCredits(sql, order(id), now));
  const attempts = await Promise.allSettled(
    ["first", "second", "third"].map(hold),
  );
  expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(2);
  expect(attempts.filter((a) => a.status === "rejected")).toHaveLength(1);
  const reference = await run(
    (sql) =>
      sql
        .exec<{ reference: string }>(
          "SELECT reference FROM credit_entries LIMIT 1",
        )
        .one().reference,
  );
  await evictDurableObject(workshop());
  await run((sql) => {
    initCredits(sql);
    expect(reserveCredits(sql, order(reference), now)).toBe(false);
    expect(() => reserveCredits(sql, order(reference, 3), now)).toThrow(
      /changed/,
    );
    expect(() =>
      reserveCredits(sql, { ...order(reference), ...team }, now),
    ).toThrow(/changed/);
    expect(creditBalance(sql, me, now)).toMatchObject({
      reserved: 30,
      used: 0,
      available: 0,
    });
    expect(creditBalance(sql, { ...me, userId: other }, now).available).toBe(
      30,
    );
    expect(creditBalance(sql, team, now).available).toBe(300);
    settleCredits(sql, team.teamId, reference, true, now);
    settleCredits(sql, team.teamId, reference, false, now);
    expect(creditBalance(sql, me, now)).toMatchObject({
      reserved: 15,
      used: 15,
      available: 0,
    });
  });
});

it.each([
  [100, 384, 3],
  [1, 384, 1],
  [383, 384, 14],
])("charges %i of %i plays as %i of 15 credits, once", (done, of, used) =>
  run((sql) => {
    const reference = filmReference("part");
    expect(reserveCredits(sql, order(reference), now)).toBe(true);
    for (let i = 0; i < 2; i++)
      settleCredits(sql, team.teamId, reference, true, now, { done, of });
    expect(creditBalance(sql, me, now)).toMatchObject({ reserved: 0, used });
  }),
);

it("charges the original Pacific month and restores grant balances after out-of-order failures", () =>
  run((sql) => {
    expect([creditMonth(now), creditMonth(now + 1)]).toEqual([
      "2030-06",
      "2030-07",
    ]);
    expect(creditMonth(Date.parse("2031-01-01T07:59:59Z") / 1000)).toBe(
      "2030-12",
    );
    giveCredits(sql, grant(me, 20), operator, now);
    for (const reference of ["a", "b", "c"])
      reserveCredits(sql, order(reference), now);
    settleCredits(sql, "t", "c", true, now);
    settleCredits(sql, "t", "b", true, now);
    expect(creditBalance(sql, me, now)).toMatchObject({
      used: 30,
      reserved: 15,
      grantBalance: 5,
      available: 5,
    });
    expect(creditBalance(sql, me, now + 1)).toMatchObject({
      used: 0,
      reserved: 0,
      grantBalance: 5,
      available: 35,
    });
    settleCredits(sql, "t", "a", false, now + 2);
    expect(creditBalance(sql, me, now + 2)).toMatchObject({
      grantBalance: 20,
      available: 50,
    });
    expect(creditStatement(sql, me, now + 2)).toMatchObject({
      entries: [],
      summary: { used: 0, reserved: 0, granted: 0 },
    });
    const june = creditStatement(sql, me, now + 2, { month: "2030-06" });
    expect(june.summary).toEqual({ used: 30, reserved: 0, granted: 20 });
    expect(june.entries.map((e) => e.state)).toEqual([
      "used",
      "used",
      "released",
      "granted",
    ]);
    reserveCredits(sql, order("july", 40), now + 2);
    settleCredits(sql, "t", "july", true, now + 2);
    expect(creditBalance(sql, me, now + 2)).toMatchObject({
      used: 40,
      grantBalance: 10,
      available: 10,
    });
    expect(creditBalance(sql, me, now + 32 * 86400).available).toBe(40);
  }));

it("rolls back a batch if the final reservation does not fit", async () => {
  await expect(
    run((sql) => {
      reserveCredits(sql, order("first"), now);
      reserveCredits(sql, order("last", 16), now);
    }),
  ).rejects.toThrow(/16 credits/);
  expect(await run((sql) => creditStatement(sql, me, now).entries)).toEqual([]);
});

it("upgrades an existing goalie upload without charging it or losing its receipt", async () => {
  const stub = () => namespace().getByName("pre-credits");
  const at = teamModule.migrations.findIndex((m) => m.run === initCredits);
  expect(at).toBeGreaterThan(0);
  const undo = useTeamModule({
    ...teamModule,
    migrations: teamModule.migrations.slice(0, at),
  });
  const camera = JSON.stringify({ seconds: 4500, gameId: "game" });
  try {
    await runInDurableObject(stub(), (_, state) => {
      const { sql } = state.storage;
      seedTeam(sql, "t");
      expect(
        sql
          .exec("SELECT name FROM sqlite_schema WHERE name='credit_entries'")
          .toArray(),
      ).toEqual([]);
      sql.exec(
        "INSERT INTO hone_uploads(id,team_id,owner,created,bytes,goalie_camera,job,completed) VALUES('net','t',?,?,4096,?,'net',1)",
        userId,
        now,
        camera,
      );
      sql.exec(`INSERT INTO hone_budget_months VALUES('t','2030-06','{"fixedMicros":0,"subscriptionMicros":0}');
        INSERT INTO hone_budget_staging VALUES('net','t','2030-06','request','own',9100,'complete');`);
    });
  } finally {
    undo();
  }
  await evictDurableObject(stub());
  await runInDurableObject(stub(), (_, state) => {
    const { sql } = state.storage;
    expect(
      sql.exec("SELECT goalie_camera FROM hone_uploads WHERE id='net'").one()
        .goalie_camera,
    ).toBe(camera);
    settleCredits(sql, "t", filmReference("net"), true, now);
    const report = platformCredits(sql, now, { teamId: "t" }).report;
    expect(report?.costs.staging).toBe(9100);
    expect(report?.entries).toEqual([]);
  });
});

it("uses a durable, audited grant key and limits recipients to current accounts on that team", async () => {
  const g = grant(me, 50);
  expect(
    (
      await Promise.all([
        workshop().platformGrant(g, operator),
        workshop().platformGrant(g, operator),
      ])
    ).sort(),
  ).toEqual(["duplicate", "granted"]);
  await evictDurableObject(workshop());
  expect(await workshop().platformGrant(g, operator)).toBe("duplicate");
  expect(await workshop().platformGrant({ ...g, amount: 10 }, operator)).toBe(
    "conflict",
  );
  expect(
    await workshop().platformGrant(grant({ ...me, teamId: "u" }), operator),
  ).toBe("unavailable");
  expect(await workshop().platformGrant(grant(team), operator)).toBe("granted");
  const audit = await namespace().getByName("member-directory").platformAudit();
  expect(audit.map((e) => [e.action, e.guildId])).toEqual([
    ["credit-grant", guildId],
    ["credit-grant", guildId],
  ]);
  await run((sql) => {
    const t = Math.floor(Date.now() / 1000);
    expect(creditBalance(sql, me, t).available).toBe(80);
    expect(creditBalance(sql, team, t).available).toBe(310);
    sql.exec("INSERT INTO members(id,name,left_at) VALUES(?,'Past',1)", userId);
    expect(giveCredits(sql, grant(me), operator, t)).toBe("unavailable");
    sql.exec("UPDATE teams SET archived_at=12 WHERE id='t'");
    expect(giveCredits(sql, grant(team), operator, t)).toBe("unavailable");
  });
});

it("paginates one payer's activity without giving team staff personal transactions or private cost fields", () =>
  run((sql) => {
    for (let i = 0; i <= pageSize; i++)
      giveCredits(sql, grant(me, 1), operator, now);
    giveCredits(sql, grant(team, 12), operator, now);
    const first = creditStatement(sql, me, now);
    // Interleaved team and personal requests must never expose each other's
    // transaction counts or shift an existing cursor.
    giveCredits(sql, grant(me, 2), operator, now);
    const next = creditStatement(sql, me, now, {
      before: first.entries.at(-1)?.id,
    });
    expect(first.more).toBe(true);
    expect(first.entries).toHaveLength(pageSize);
    expect(next.entries).toHaveLength(1);
    expect(next.more).toBe(false);
    const group = creditStatement(sql, team, now);
    expect(group.summary).toEqual({ used: 0, reserved: 0, granted: 12 });
    expect(first.summary.granted).toBe(pageSize + 1);
    expect(next.summary.granted).toBe(pageSize + 3);
    expect(group.entries).toHaveLength(1);
    expect(group.entries[0]).toMatchObject({ id: 1, amount: 12 });
    expect(next.entries[0]?.id).toBe(1);
    expect(creditStatement(sql, me, now).entries[0]?.id).toBe(pageSize + 2);
    expect(JSON.stringify([group, first])).not.toMatch(
      /operator|micros|userId|reference|requestId|cost|usd/i,
    );
    expect(() =>
      creditStatement(sql, { ...me, userId: other }, now, { month: "2030-05" }),
    ).toThrow(/month/);
  }));

it("reports costs independently of credits, including uploads, failed runs, outstanding holds and older jobs", () =>
  run((sql) => {
    const job = order(filmReference("job"));
    reserveCredits(sql, job, now);
    settleCredits(sql, "t", job.reference, false, now);
    const row = {
      processingMicros: 115,
      attemptMicros: 350,
      openaiMicros: 1_001_234,
      anthropicMicros: 41,
      recordingMicros: 0,
      totalMicros: 1_001_740,
    };
    sql.exec(
      "INSERT INTO hone_budget_months VALUES('t','2030-06',?)",
      JSON.stringify({ fixedMicros: 111, subscriptionMicros: 999 }),
    );
    sql.exec(
      "INSERT INTO hone_budget_staging VALUES('file','t','2030-06','request','own',123,'aborted')",
    );
    sql.exec(
      `INSERT INTO hone_budget_jobs(team_id,job_id,month,fixture_id,level,request,held,created_at,completed,actual,settled_at)
   VALUES('t','job','2030-06','f','own','{}',?1,?2,0,?1,?2),
   ('t','legacy','2030-06','old','own','{}',?1,?2,1,?1,?2),
   ('t','pending','2030-06','new','own','{}',?1,?2,NULL,NULL,NULL)`,
      JSON.stringify(row),
      now,
    );
    const report = platformCredits(sql, now, { teamId: "t" }).report;
    expect(report?.players).toHaveLength(2);
    expect(report?.summary).toEqual({ used: 0, reserved: 0, granted: 0 });
    expect(report?.costs).toMatchObject({
      fixed: 1110,
      staging: 123,
      openai: 2_002_468,
      held: row.totalMicros,
      total: 2 * row.totalMicros + 1233,
    });
    expect(report?.entries[0]).toMatchObject({
      state: "released",
      userId,
      cost: row.totalMicros,
      held: null,
    });
    expect(platformCredits(sql, now, { teamId: "u" }).report?.costs.total).toBe(
      0,
    );
    expect(
      platformCredits(sql, now, { teamId: "u" }).report?.costs,
    ).not.toHaveProperty("funding");
    const historic = platformCredits(
      sql,
      now + 1,
      { teamId: "t", month: "2030-06" },
      () => {
        throw new Error("Historical costs must use the original rates.");
      },
    );
    expect(historic.report?.costs).toEqual(report?.costs);
    const player = { ...me, staff: false, now };
    const goalie = { ...job, ...team, reference: "new", amount: 301 };
    expect(() => checkFilmCredits(sql, player, goalie, false)).toThrow(
      /^There aren’t enough team credits for this video\.$/,
    );
  }));
