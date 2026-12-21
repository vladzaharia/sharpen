import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import { giveCredits } from "../src/credits/grants";
import { creditBalance, reserveCredits } from "../src/credits/ledger";
import type { Env } from "../src/env";
import { InputError } from "../src/errors";
import { getBudget } from "../src/team/coaching/budget";
import {
  openaiPacket,
  screenRates,
  verificationPacket,
} from "../src/team/coaching/budget-pricing";
import { lifecycle } from "../src/team/coaching/jobs";
import type { Runtime } from "../src/team/coaching/resources";
import { reviewOrder } from "../src/team/coaching/review-order";
import { challenge } from "../src/team/coaching/service";
import type { RunRequest } from "../src/team/coaching/video-api";
import { videoOperation } from "../src/team/coaching/video-service";
import type { CoachingActor } from "../src/team/coaching/view";
import { teamModule } from "../src/team/module";
import { guildId, nextId, userId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const now = Date.parse("2030-01-31T23:59:59-08:00") / 1000;
const pair = openaiPacket + verificationPacket;
const full = screenRates("detailed");
const screening = 113 * (full.action + full.wide);
// One hour, two recording blocks and one attempt, before OpenAI usage.
const recording = 615_000 + 14_000 + 112_500;
const mediumCost = recording + 113 * (15_000 + 1_500) + 48 * pair;
const captain: CoachingActor = {
  guildId,
  userId,
  teamId: "t",
  now,
  staff: true,
  admin: false,
  review: false,
};
const clubs = [
  { id: '["club","north"]', name: "North" },
  { id: '["club","south"]', name: "South" },
] as const;

function runtime(
  downloads = 32,
  fixedMicros = 0,
  openaiMicros = 100_000_000,
): Runtime {
  const rules = ["t", "u"].flatMap((teamId) =>
    ["2030-01", "2030-02"].map((month) => ({
      guildId,
      teamId,
      month,
      verified: true,
      fixedMicros,
      subscriptionMicros: 0,
      perGameMicros: 10_000,
      perDownloadMicros: 2_000,
      perFeedHourMicros: 400_000,
      perIngestMicros: 5_000,
      perAttemptMicros: 75_000,
      openaiMicros,
      footageMinutes: 960,
      downloads,
      downloadMinutes: 960,
    })),
  );
  return {
    HONE_VIDEO_POLICY: JSON.stringify(rules),
    HONE_PROCESSING: "on",
    HONE_LIVEBARN_TOKEN: "test-only",
    HONE_LIVEBARN_EMAIL: "",
    HONE_LIVEBARN_PASSWORD: "",
    HONE_OPENAI_API_KEY: "test-only",
  };
}

function scout(day: number): RunRequest {
  return {
    id: crypto.randomUUID(),
    level: "medium",
    fixture: {
      key: JSON.stringify(["p", "l", "s", String(day)]),
      home: clubs[0].id,
      away: clubs[1].id,
      startsAt: now + 1 - day * 86400,
      minutes: 60,
    },
    feeds: [],
    recording: { venue: "Arena", surface: "East", view: "auto" },
    assignment: {
      expectedSide: "home",
      numbers: [],
      colors: {
        home: { primary: "#112233", secondary: "#ddeeff" },
        away: { primary: "#ccddee", secondary: "#332211" },
      },
    },
  };
}
function own(): RunRequest {
  return { ...scout(1), level: "own", gameId: "game", fixture: undefined };
}

function harness(storage: DurableObjectStorage) {
  const { sql } = storage;
  function submit(
    requests: RunRequest[],
    confirmation?: unknown,
    who = captain,
    env = runtime(),
  ) {
    const order = storage.transactionSync(() =>
      reviewOrder(storage, who, env, [...clubs], requests, confirmation),
    );
    // A strict allowlist checks both fresh reviews and replayed receipts.
    expect(order.result).toStrictEqual({
      teamId: who.teamId,
      payer: who.staff ? "team" : "player",
      confirmation: expect.stringMatching(
        /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i,
      ),
      games: requests.map(({ id, level }) => ({
        id,
        level,
        duplicate: expect.any(Boolean),
        upgrade: expect.any(Boolean),
        clips: expect.any(Number),
        credits: expect.any(Number),
        downloads: expect.any(Number),
        downloadMinutes: expect.any(Number),
        footageMinutes: expect.any(Number),
      })),
    });
    if (confirmation === undefined) expect(order.dispatch).toEqual([]);
    expect(JSON.stringify(order.dispatch)).not.toMatch(
      /"credits"|"charge"|"payer"|"account"/,
    );
    return order;
  }
  function receipts(...ids: string[]) {
    const expected = ids.toSorted().map((id) => ({ id }));
    expect(sql.exec("SELECT id FROM hone_jobs ORDER BY id").toArray()).toEqual(
      expected,
    );
    expect(
      sql
        .exec("SELECT job_id AS id FROM hone_budget_jobs ORDER BY job_id")
        .toArray(),
    ).toEqual(expected);
  }
  return { storage, sql, submit, receipts };
}
const run = <T>(fn: (h: ReturnType<typeof harness>) => T) =>
  runInDurableObject(workshop(), (_, state) => fn(harness(state.storage)));

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(async () => {
  await run(({ sql }) => {
    seedTeam(sql, "t");
    seedTeam(sql, "u");
    seedGame(sql, "t", "game", 1, { a: [1, 0] });
    sql.exec("UPDATE games SET home=1 WHERE id='game'");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('t',1,1),('u',1,1)",
    );
  });
});
afterEach(() => {
  expect(outbound).not.toHaveBeenCalled();
});

it("keeps prices inside the Workshop for the full captain flow with a funded team", async () => {
  await runInDurableObject(workshop(), async (_, ctx) => {
    const start = vi.fn(async () => {});
    const schedule = vi.fn(async () => {});
    const task = {
      ctx,
      core: {} as Core,
      access: () => captain,
      schedule,
      env: {
        ...runtime(),
        HONE_RUNNERS: { getByName: () => ({ start }) },
      } as unknown as Env,
    };
    const request = own();
    const submit = async (body?: Record<string, unknown>) => {
      const result = await videoOperation(task, body);
      expect(JSON.stringify(result)).not.toMatch(
        /"(?:\w*micros|budget|billed|finance|cost|currency|USD|price|ceiling|quote|rates|protocol|openaiKey|anthropicKey)"\s*:/i,
      );
      return result;
    };
    expect(await submit()).toMatchObject({
      enabled: true,
      livebarn: true,
      jobs: [],
    });
    const action = { action: "preview", requests: [request] };
    await expect(submit({ ...action, ceiling: 1 })).rejects.toBeInstanceOf(
      InputError,
    );
    await expect(submit({ action: "quote", request })).rejects.toBeInstanceOf(
      InputError,
    );
    const preview = await submit(action);
    if (!("confirmation" in preview)) throw new Error("Expected video review");
    const run = {
      ...action,
      action: "run",
      confirmation: preview.confirmation,
    };
    await expect(submit({ ...run, ceiling: 1 })).rejects.toBeInstanceOf(
      InputError,
    );
    expect(start).not.toHaveBeenCalled();
    expect(await submit(run)).toEqual(preview);
    expect(await submit(run)).toMatchObject({ games: [{ duplicate: true }] });
    expect(await submit()).toMatchObject({
      jobs: [{ id: request.id, state: "reserved" }],
      used: { downloads: 2, footageMinutes: 60, downloadMinutes: 60 },
    });
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledExactlyOnceWith({
      guildId,
      teamId: captain.teamId,
      id: request.id,
    });
  });
});

it.each(["own", "deep"] as const)(
  "lets %s use the last detailed pair above the protected monthly reserve",
  (level) =>
    run(({ sql, submit, receipts }) => {
      const perGame = recording + screening + pair;
      const fixed = 80_000_000 - perGame;
      const request = level === "own" ? own() : { ...scout(1), level };
      expect(() =>
        submit([request], undefined, captain, runtime(32, fixed + 1)),
      ).toThrowError(expect.objectContaining({ code: "budget" }));
      receipts();
      const env = runtime(32, fixed);
      const { result } = submit([request], undefined, captain, env);
      expect(result.games).toMatchObject([{ clips: 1 }]);
      const { dispatch } = submit([request], result.confirmation, captain, env);
      expect(dispatch).toMatchObject([
        {
          quote: {
            protocol: 3,
            profile: "detailed",
            clips: 1,
            summary: false,
            screenWindows: 450,
            openaiMicros: screening + pair,
            anthropicMicros: 0,
            totalMicros: perGame,
          },
        },
      ]);
      expect(getBudget(sql, captain.teamId, now)).toMatchObject({
        limitMicros: 100_000_000,
        reserveMicros: 20_000_000,
        spentMicros: fixed,
        heldMicros: perGame,
        availableMicros: 0,
        own: { heldMicros: level === "own" ? perGame : 0, spentMicros: 0 },
        scout: { heldMicros: level === "deep" ? perGame : 0, spentMicros: 0 },
      });
      const other = level === "own" ? scout(2) : own();
      expect(() => submit([other], undefined, captain, env)).toThrowError(
        expect.objectContaining({ code: "budget" }),
      );
      receipts(request.id);
    }),
);

it("checks the complete batch twice and can use a team grant without changing a player balance", () =>
  run(({ sql, submit, receipts }) => {
    const team = { teamId: captain.teamId, userId: null };
    const batch = [scout(1), scout(2)];
    const preview = submit(batch).result;
    expect(preview.games.map((g) => g.credits)).toEqual([3, 3]);
    expect(creditBalance(sql, team, now).reserved).toBe(0);
    reserveCredits(
      sql,
      { ...team, amount: 297, feature: "game", reference: "earlier" },
      now,
    );
    expect(() => submit(batch)).toThrow(/6 credits.*3 credits left/);
    expect(() => submit(batch, preview.confirmation)).toThrow(
      /6 credits.*3 credits left/,
    );
    receipts();
    expect(creditBalance(sql, team, now).reserved).toBe(297);
    expect(
      giveCredits(
        sql,
        { ...team, amount: 3, requestId: crypto.randomUUID() },
        captain.userId,
        now,
      ),
    ).toBe("granted");
    const approved = submit(batch, preview.confirmation);
    expect(approved.dispatch).toHaveLength(2);
    expect(creditBalance(sql, team, now)).toMatchObject({
      available: 0,
      reserved: 303,
      grantBalance: 0,
    });
    expect(creditBalance(sql, captain, now)).toMatchObject({
      available: 30,
      reserved: 0,
    });
    const replay = submit(batch, preview.confirmation);
    expect(replay.result.games.map((g) => g.credits)).toEqual([0, 0]);
    expect(replay.dispatch).toEqual([]);
    expect(submit([scout(1)]).result.games[0]?.credits).toBe(0);
  }));

it("previews one team game without a hold and dispatches once across Workshop restarts", async () => {
  const request = own();
  const preview = await run(({ submit, receipts }) => {
    const { result } = submit([request]);
    expect(result.games[0]).toMatchObject({
      duplicate: false,
      upgrade: false,
      clips: 384,
      credits: 15,
      downloads: 2,
      downloadMinutes: 60,
      footageMinutes: 60,
    });
    receipts();
    return result;
  });
  await evictDurableObject(workshop());
  const confirm = () =>
    run(({ submit }) => submit([request], preview.confirmation));
  const replies = await Promise.all([confirm(), confirm()]);
  expect(replies.flatMap((r) => r.dispatch.map((d) => d.id))).toEqual([
    request.id,
  ]);
  expect(replies.find((r) => r.dispatch.length)?.result.games).toEqual(
    preview.games,
  );
  expect(
    replies.find((r) => !r.dispatch.length)?.result.games[0]?.duplicate,
  ).toBe(true);
  await evictDurableObject(workshop());
  await run(({ submit, receipts }) => {
    const { result, dispatch } = submit([request], preview.confirmation);
    expect(dispatch).toEqual([]);
    expect(result.games[0]?.duplicate).toBe(true);
    receipts(request.id);
  });
});

it("binds a private preview and its receipt to the exact sweater color across eviction", async () => {
  const request = own();
  const link = { personId: "t-a", number: 0, goalie: false, color: 14 };
  request.assignment = { expectedSide: "home", numbers: [link] };
  const changed = {
    ...request,
    assignment: { ...request.assignment, numbers: [{ ...link, color: 9 }] },
  };
  const token = await run(({ sql, submit, receipts }) => {
    sql.exec("UPDATE games SET kind='scrimmage',home=NULL WHERE id='game'");
    const { confirmation } = submit([request]).result;
    expect(() => submit([changed], confirmation)).toThrow(InputError);
    receipts();
    return confirmation;
  });
  await evictDurableObject(workshop());
  await run(({ submit, receipts }) => {
    expect(() => submit([changed], token)).toThrow(InputError);
    receipts();
    expect(
      submit([request], token).dispatch[0]?.request.assignment.numbers,
    ).toStrictEqual([{ number: 0, goalie: false, color: 14 }]);
    receipts(request.id);
  });
  await evictDurableObject(workshop());
  await run(({ submit, receipts }) => {
    expect(() => submit([changed], token)).toThrow(InputError);
    expect(submit([request], token).dispatch).toEqual([]);
    receipts(request.id);
  });
});

it.each(["link", "relink", "dispute", "restore"])(
  "expires a private preview when a %s changes a selected skater",
  async (action) => {
    const request = own();
    request.assignment = {
      expectedSide: "home",
      numbers: [
        { personId: "t-a", number: 0, color: 14, goalie: false },
        { personId: "t-b", number: 0, color: 11, goalie: false },
      ],
    };
    const confirmation = await run(({ sql, submit, storage, receipts }) => {
      sql.exec("UPDATE games SET kind='scrimmage',home=NULL WHERE id='game'");
      if (action === "relink")
        sql.exec(
          "INSERT INTO profiles(discord_id,person_id) VALUES ('player','t-a')",
        );
      const report = JSON.stringify({
        role: "skater",
        number: 0,
        url: "",
        seconds: 30,
        shifts: 1,
        longest: 30,
        goalsFor: 0,
        goalsAgainst: 0,
        partners: [],
      });
      const add = () =>
        sql.exec(
          "INSERT INTO game_film(game_id,person_id,report) VALUES ('game','t-a',?)",
          report,
        );
      if (action === "dispute" || action === "restore") add();
      const { confirmation } = submit([request]).result;
      if (action === "link")
        sql.exec(
          "INSERT INTO profiles(discord_id,person_id) VALUES ('player','t-a')",
        );
      else if (action === "relink")
        sql.exec(
          "UPDATE profiles SET person_id='t-b' WHERE discord_id='player'",
        );
      else {
        storage.transactionSync(() =>
          challenge(sql, { ...captain, staff: false, personId: "t-a" }, "game"),
        );
        if (action === "restore") add();
      }
      receipts();
      return confirmation;
    });
    await evictDurableObject(workshop());
    await run(({ submit, receipts }) => {
      expect(() => submit([request], confirmation)).toThrow(/changed/i);
      receipts();
      const review = submit([request]);
      expect(
        submit([request], review.result.confirmation).dispatch,
      ).toHaveLength(1);
    });
  },
);

it("checks number-only history and withdraws only the disputed color on a late arrival", async () => {
  const request = own();
  const old = scrimmageFixture("2030-01-06");
  const links = [
    { personId: "t-a", number: 0, color: 14, goalie: false },
    { personId: "t-b", number: 0, color: 11, goalie: false },
  ];
  request.assignment = { expectedSide: "home", numbers: links };
  const original = await run(({ sql, submit, receipts }) => {
    sql.exec(
      "UPDATE games SET kind='scrimmage',home=NULL,local_date=?,starts_at=?,ends_at=? WHERE id='game'",
      old.date,
      old.startsAt - 2400,
      old.endsAt,
    );
    sql.exec(
      "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
      old.date,
      JSON.stringify(old),
    );
    const { confirmation } = submit([request]).result;
    sql.exec(
      "INSERT INTO hone_scrimmage_links VALUES ('t',?,0,'t-a')",
      old.date,
    );
    for (const numbers of [[links[1]], [{ ...links[0], number: 8 }]]) {
      expect(() =>
        submit([
          {
            ...request,
            assignment: {
              ...request.assignment,
              numbers: numbers as typeof links,
            },
          },
        ]),
      ).toThrow(/report/i);
    }
    receipts();
    return confirmation;
  });
  await evictDurableObject(workshop());
  await run(({ sql, submit, storage, receipts }) => {
    expect(() => submit([request], original)).toThrow(/changed/i);
    receipts();
    const live = submit([request]).result;
    expect(submit([request], live.confirmation).dispatch).toHaveLength(1);
    storage.transactionSync(() =>
      challenge(
        sql,
        { ...captain, staff: false, personId: "t-a" },
        `scrimmage-${old.date}`,
      ),
    );
    expect(
      sql
        .exec("SELECT number,color,disputed FROM hone_numbers ORDER BY color")
        .toArray(),
    ).toEqual([
      { number: 0, color: 11, disputed: 0 },
      { number: 0, color: 14, disputed: 1 },
    ]);
  });
});
it("binds a confirmation to the actor, team, Pacific month and exact ordered inputs", () =>
  run(({ submit, receipts }) => {
    const first = scout(1),
      second = scout(2);
    const requests = [first, second];
    const { confirmation } = submit(requests).result;
    for (const invalid of [null, "", crypto.randomUUID(), 0])
      expect(() => submit(requests, invalid)).toThrow(InputError);
    for (const change of [
      { userId: nextId() },
      { teamId: "u" },
      { now: now + 1 },
    ]) {
      expect(() =>
        submit(requests, confirmation, { ...captain, ...change }),
      ).toThrow(InputError);
    }
    const edits: RunRequest[][] = [
      [second, first],
      [first],
      [first, { ...second, id: crypto.randomUUID() }],
      [first, { ...second, level: "deep" }],
      [
        first,
        {
          ...second,
          recording: { venue: "Arena", surface: "West", view: "auto" },
        },
      ],
      [
        first,
        {
          ...second,
          assignment: { ...second.assignment, expectedSide: "away" },
        },
      ],
    ];
    for (const edit of edits)
      expect(() => submit(edit, confirmation)).toThrow(InputError);
    receipts();
    expect(submit(requests, confirmation).dispatch).toHaveLength(2);
  }));

it("rechecks staff access, team opt-in and recording availability at confirmation", () =>
  run(({ sql, submit, receipts }) => {
    const requests = [scout(1)];
    const { confirmation } = submit(requests).result;
    expect(() =>
      submit(requests, confirmation, { ...captain, staff: false }),
    ).toThrow(InputError);
    expect(() =>
      submit(requests, confirmation, captain, {
        ...runtime(),
        HONE_LIVEBARN_TOKEN: "",
      }),
    ).toThrow(InputError);
    expect(() =>
      submit(requests, confirmation, captain, {
        ...runtime(),
        HONE_OPENAI_API_KEY: " ",
      }),
    ).toThrow(InputError);
    sql.exec("UPDATE team_hone SET plus_enabled=0 WHERE team_id='t'");
    expect(() => submit(requests, confirmation)).toThrow(InputError);
    receipts();
  }));

it("prices ten Medium games identically on the first and last Pacific day and commits only the full order", () =>
  run(({ sql, submit, receipts }) => {
    const requests = Array.from({ length: 10 }, (_, i) => scout(i + 32));
    for (const bad of [
      [],
      [...requests, scout(11)],
      [own(), scout(1)],
      [scout(1), scout(1)],
    ])
      expect(() => submit(bad)).toThrow(InputError);
    const first = {
      ...captain,
      now: Date.parse("2030-01-01T00:00:00-08:00") / 1000,
    };
    const total = 10 * mediumCost;
    const exact = runtime(32, 80_000_000 - total);
    const short = runtime(32, 80_000_000 - total + 1);
    for (const who of [first, captain]) {
      expect(() => submit(requests, undefined, who, short)).toThrowError(
        expect.objectContaining({ code: "budget" }),
      );
    }
    const early = submit(requests, undefined, first, exact).result;
    const { confirmation, games } = submit(
      requests,
      undefined,
      captain,
      exact,
    ).result;
    expect(games).toStrictEqual(early.games);
    expect(games.map((g) => g.clips)).toEqual(Array(10).fill(48));
    expect(() => submit(requests, confirmation, captain, short)).toThrowError(
      expect.objectContaining({ code: "budget" }),
    );
    receipts();
    const { dispatch } = submit(requests, confirmation, captain, exact);
    expect(dispatch.map((d) => d.id)).toEqual(requests.map((r) => r.id));
    for (const { quote } of dispatch)
      expect(quote).toMatchObject({
        profile: "balanced",
        clips: 48,
        totalMicros: mediumCost,
      });
    expect(getBudget(sql, captain.teamId, now)).toMatchObject({
      availableMicros: 0,
      heldMicros: total,
      own: { heldMicros: 0, spentMicros: 0 },
      scout: { heldMicros: total, spentMicros: 0 },
    });
    expect(submit(requests, confirmation, captain, exact).dispatch).toEqual([]);
    receipts(...requests.map((r) => r.id));
  }));

it("allows one uploaded scout and only claims its source on confirmation", () =>
  run(({ sql, submit, receipts }) => {
    const id = crypto.randomUUID();
    sql.exec(
      "INSERT INTO hone_uploads(id,team_id,owner,created,bytes,parts,completed) VALUES (?,'t',?,?,4096,'[]',?)",
      id,
      userId,
      now,
      now,
    );
    const request: RunRequest = {
      ...scout(1),
      recording: undefined,
      feeds: [{ id, angle: "rink", offset: 0, seconds: 61 }],
    };
    const owner = () =>
      sql.exec("SELECT job FROM hone_uploads WHERE id=?", id).one().job;
    expect(() => submit([scout(2), request])).toThrow(InputError);
    const { result } = submit([request]);
    expect(result.games[0]).toMatchObject({
      downloads: 0,
      downloadMinutes: 0,
      footageMinutes: 2,
      clips: 48,
    });
    expect(owner()).toBeNull();
    receipts();
    expect(submit([request], result.confirmation).dispatch).toHaveLength(1);
    expect(owner()).toBe(request.id);
  }));

it("checks combined recording use even when each game would fit on its own", () =>
  run(({ submit, receipts }) => {
    const env = runtime(3);
    const first = scout(1),
      second = scout(2);
    for (const request of [first, second])
      expect(
        submit([request], undefined, captain, env).result.games[0]?.downloads,
      ).toBe(2);
    expect(() => submit([first, second], undefined, captain, env)).toThrow(
      InputError,
    );
    receipts();
  }));

it("includes both checks for each Deep clip before committing the combined OpenAI balance", () =>
  run(({ sql, submit, receipts }) => {
    const requests = [scout(1), scout(2)].map((r) => ({
      ...r,
      level: "deep" as const,
    }));
    const perGame = screening + 120 * pair;
    const short = runtime(32, 0, 2 * perGame - 1);
    for (const request of requests) {
      const preview = submit([request], undefined, captain, short);
      expect(preview.result.games[0]?.clips).toBe(120);
    }
    expect(() => submit(requests, undefined, captain, short)).toThrowError(
      expect.objectContaining({ code: "budget" }),
    );
    const exact = runtime(32, 0, 2 * perGame);
    const { confirmation } = submit(requests, undefined, captain, exact).result;
    expect(() => submit(requests, confirmation, captain, short)).toThrowError(
      expect.objectContaining({ code: "budget" }),
    );
    receipts();
    const { dispatch } = submit(requests, confirmation, captain, exact);
    expect(dispatch).toHaveLength(2);
    for (const { quote } of dispatch)
      expect(quote).toMatchObject({
        protocol: 3,
        summary: false,
        clips: 120,
        openaiMicros: perGame,
        anthropicMicros: 0,
      });
    expect(submit(requests, confirmation, captain, exact).dispatch).toEqual([]);
    receipts(...requests.map((r) => r.id));
    expect(getBudget(sql, captain.teamId, now)).toMatchObject({
      held: { openaiMicros: 2 * perGame, anthropicMicros: 0 },
      remaining: { openaiMicros: 0, anthropicMicros: 0 },
    });
  }));

it("rolls back the whole batch when another captain takes part of the available capacity", () =>
  run(({ submit, receipts }) => {
    const env = runtime(4);
    const batch = [scout(1), scout(2)];
    const { confirmation } = submit(batch, undefined, captain, env).result;
    const other = { ...captain, userId: nextId() };
    const single = scout(3);
    const review = submit([single], undefined, other, env).result;
    expect(
      submit([single], review.confirmation, other, env).dispatch,
    ).toHaveLength(1);
    expect(() => submit(batch, confirmation, captain, env)).toThrow(InputError);
    receipts(single.id);
  }));

it("requires a new preview if scouting leaves a team game one microdollar short of its approved clips", async () => {
  const team = own();
  const opponent = scout(20);
  const earlier = {
    ...captain,
    now: Date.parse("2030-01-15T00:00:00-08:00") / 1000,
  };
  const other = { ...earlier, userId: nextId() };
  const teamCost = recording + screening + 384 * pair;
  const env = runtime(32, 80_000_000 - teamCost - mediumCost + 1);
  const confirmation = await run(({ submit, receipts, sql }) => {
    const preview = submit([team], undefined, earlier, env).result;
    expect(preview.games[0]?.clips).toBe(384);
    const scouting = submit([opponent], undefined, other, env).result;
    expect(
      submit([opponent], scouting.confirmation, other, env).dispatch,
    ).toMatchObject([{ quote: { clips: 48, totalMicros: mediumCost } }]);
    expect(getBudget(sql, captain.teamId, earlier.now).availableMicros).toBe(
      teamCost - 1,
    );
    receipts(opponent.id);
    return preview.confirmation;
  });
  await evictDurableObject(workshop());
  await run(({ submit, receipts, sql }) => {
    const before = getBudget(sql, captain.teamId, earlier.now);
    expect(() => submit([team], confirmation, earlier, env)).toThrow(
      /changed/i,
    );
    expect(getBudget(sql, captain.teamId, earlier.now)).toStrictEqual(before);
    receipts(opponent.id);
    const fresh = submit([team], undefined, earlier, env).result;
    expect(fresh.games[0]?.clips).toBe(383);
    const held = submit([team], fresh.confirmation, earlier, env);
    expect(held.dispatch).toMatchObject([
      { quote: { clips: 383, totalMicros: teamCost - pair } },
    ]);
    expect(
      sql
        .exec(
          "SELECT json_extract(request, '$.gamesRemaining') AS forecast FROM hone_budget_jobs",
        )
        .toArray(),
    ).toEqual([{ forecast: 1 }, { forecast: 1 }]);
    expect(getBudget(sql, captain.teamId, earlier.now)).toMatchObject({
      availableMicros: pair - 1,
      own: { heldMicros: teamCost - pair },
      scout: { heldMicros: mediumCost },
    });
    receipts(opponent.id, team.id);
  });
});

it("keeps the submitted IDs on duplicate fixtures and reserves only new work on replay", () =>
  run(({ submit, receipts }) => {
    const prior = scout(1);
    submit([prior], submit([prior]).result.confirmation);
    const alias = scout(1),
      fresh = scout(2);
    const batch = [alias, fresh];
    const preview = submit(batch).result;
    expect(preview.games.map((g) => g.duplicate)).toEqual([true, false]);
    expect(preview.games.map((g) => g.credits)).toEqual([0, 3]);
    receipts(prior.id);
    const committed = submit(batch, preview.confirmation);
    expect(committed.dispatch.map((d) => d.id)).toEqual([fresh.id]);
    expect(committed.result.games.map((g) => g.duplicate)).toEqual([
      true,
      false,
    ]);
    const replay = submit(batch, preview.confirmation);
    expect(replay.dispatch).toEqual([]);
    expect(replay.result.games.map((g) => g.duplicate)).toEqual([true, true]);
    receipts(prior.id, fresh.id);
  }));

it("requires the latest preview even when the request did not change", () =>
  run(({ submit, receipts }) => {
    const batch = [scout(1)];
    const first = submit(batch).result;
    const latest = submit(batch).result;
    expect(() => submit(batch, first.confirmation)).toThrow(InputError);
    receipts();
    expect(submit(batch, latest.confirmation).dispatch).toHaveLength(1);
  }));

it("requires a fresh confirmation if an own recording moves to another day with the same duration", () =>
  run(({ sql, submit, receipts }) => {
    const requests = [own()];
    const { confirmation } = submit(requests).result;
    sql.exec(
      "UPDATE games SET starts_at=starts_at+86400,ends_at=ends_at+86400 WHERE id='game'",
    );
    expect(() => submit(requests, confirmation)).toThrow(InputError);
    receipts();
    const moved = submit(requests).result;
    sql.exec("UPDATE games SET rink='West rink' WHERE id='game'");
    expect(() => submit(requests, moved.confirmation)).toThrow(InputError);
    receipts();
    const fresh = submit(requests).result;
    expect(submit(requests, fresh.confirmation).dispatch).toHaveLength(1);
  }));

it("rolls back an earlier hold when the last duplicate becomes new work", () =>
  run(({ storage, sql, submit, receipts }) => {
    const prior = scout(1);
    submit([prior], submit([prior]).result.confirmation);
    const batch = [scout(2), scout(1)];
    const preview = submit(batch).result;
    expect(preview.games.map((g) => g.duplicate)).toEqual([false, true]);
    const ticket = { guildId, teamId: captain.teamId, id: prior.id };
    const cancelled = storage.transactionSync(() =>
      lifecycle(sql, ticket, runtime(), now, false, { action: "begin" }),
    );
    expect(cancelled.state).toBe("cancelled");
    expect(() => submit(batch, preview.confirmation)).toThrow(InputError);
    receipts(prior.id);
    const fresh = submit(batch).result;
    expect(fresh.games.map((g) => g.duplicate)).toEqual([false, false]);
    expect(submit(batch, fresh.confirmation).dispatch).toHaveLength(2);
  }));
