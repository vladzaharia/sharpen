import { env, runInDurableObject } from "cloudflare:test";
import { Temporal } from "@js-temporal/polyfill";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import { alertRef, raiseAlert, resolveAlert } from "../src/team/alerts";
import { appealOf, type SuspensionRow } from "../src/team/discipline";
import {
  detectDiscipline,
  disciplineAlert,
  disciplineNoticeReady,
  dmAppealSent,
  dmAppeals,
} from "../src/team/discipline-alerts";
import {
  applyWarningAction,
  type WarningAction,
} from "../src/team/discipline-warning";
import { DM_HANDLERS, type TeamContext } from "../src/team/discord";
import { teamModule } from "../src/team/module";
import { evaluatePerson } from "../src/team/penalties";
import { seedRules } from "../src/team/rules/store";
import { guildId, interaction, nextId, workshop } from "./helpers";
import { chooseBook } from "./helpers/team-rulebook";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const role = "100000000000000031";
const captainRole = "100000000000000051";
const alternateRole = "100000000000000052";
const channel = "100000000000000003";
const role2 = "100000000000000032";
const lee = "100000000000000064";
const bo = "100000000000000065";
const [kim, raj, pat] = [
  "100000000000000061",
  "100000000000000062",
  "100000000000000063",
];
const HOUR = 3600;
const DAY = 86400;
const nowSeconds = () => Math.floor(Date.now() / 1000);

const inServer = <T>(run: (core: Core, sql: SqlStorage) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    return run(
      { storage: state.storage, env, league: { guildId } } as unknown as Core,
      state.storage.sql,
    );
  });

// Ten in the morning in Los Angeles.
beforeEach(() => {
  vi.setSystemTime(new Date("2030-01-01T18:00:00Z"));
});

const seed = () =>
  inServer((core, sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      role,
    );
    sql.exec(
      "UPDATE teams SET channel_id = ?, channel_confirmed_at = 1 WHERE id = 't1'",
      channel,
    );
    recordVerified(core.storage, [channel]);
    for (const [id, name, discord, roles] of [
      ["kim", "Kim", kim, [role, captainRole]],
      ["raj", "Raj", raj, [role, alternateRole]],
      ["pat", "Pat", pat, [role]],
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discord,
        id,
        JSON.stringify(roles),
      );
    }
    core.storage.kv.put("settings", {
      timeZone: "America/Los_Angeles",
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
  });

let games = 0;
const game = (startsAt: number, named?: string) =>
  inServer((_, sql) => {
    const id = named ?? `g${++games}`;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-02', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      id,
      startsAt,
      startsAt + HOUR,
    );
    return id;
  });

const suspend = (id: string, extra: { onDate?: string; games?: number } = {}) =>
  inServer((_, sql) =>
    sql.exec(
      `INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at)
       VALUES (?, 'pat', 't1', 'entered', 'active', ?, ?, 'kim', 0)`,
      id,
      extra.onDate ?? "2030-01-01",
      extra.games ?? 3,
    ),
  );

const detect = () => inServer((core) => detectDiscipline(core, nowSeconds()));
const alerts = () =>
  inServer((_, sql) =>
    sql
      .exec<{
        id: string;
        kind: string;
        title: string;
        resolved_at: number | null;
        detail: string;
      }>(
        "SELECT id, kind, resolved_at, detail FROM ca_alerts WHERE kind IN ('suspension','appeal-due','penalty-check') ORDER BY id",
      )
      .toArray()
      .map((a) => ({ ...a, title: String(JSON.parse(a.detail).title) })),
  );
const dms = () =>
  inServer((_, sql) =>
    sql
      .exec<{ id: string; user_id: string; next_attempt: number }>(
        "SELECT id, user_id, next_attempt FROM notices WHERE module = 'team' AND id NOT LIKE 'ca:%' ORDER BY id",
      )
      .toArray(),
  );

const press = (
  action: string,
  ref: string,
  who: string,
  roles: string[],
  data: object = {},
  handler = disciplineAlert,
) =>
  inServer((core) => {
    const [name, arg] = action.split(":");
    return handler({
      core,
      i: interaction({ id: nextId(), ...data }),
      actor: { id: who, name: who, roles, permissions: "0" },
      access: {} as never,
      dm: false,
      target: { scope: "alert", subject: ref, action: name, arg },
    } as unknown as TeamContext) as object;
  });
const submitted = (values: Record<string, string>) => ({
  type: 5,
  data: {
    custom_id: "x",
    components: Object.entries(values).map(([id, value]) => ({
      type: 18,
      component: {
        custom_id: id,
        type: id === "games" ? 4 : 3,
        value,
        values: [value],
      },
    })),
  },
});

describe("discipline messages", () => {
  it("raises one suspension alert and tells the player once, even after a restart or a redelivery", async () => {
    await seed();
    await game(nowSeconds() + 20 * HOUR);
    await suspend("s1");
    await detect();
    await detect();
    const raised = await alerts();
    expect(raised.map((a) => a.kind)).toEqual(["suspension"]);
    expect(raised[0]?.title).toContain("Pat");
    expect(raised[0]?.title).toContain("suspended for 3 games");
    const first = await dms();
    expect(first.filter((n) => n.id.startsWith("disc:s1:"))).toHaveLength(1);
    expect(first.find((n) => n.id.startsWith("disc:"))?.user_id).toBe(pat);
    // The notice row goes after delivery; a later tick must not send it again.
    await inServer((_, sql) => sql.exec("DELETE FROM notices"));
    await detect();
    expect((await dms()).filter((n) => n.id.startsWith("disc:"))).toEqual([]);
    expect(await alerts()).toHaveLength(1);
  });

  it("clears the alert when the suspension is lifted and tells the player once", async () => {
    await seed();
    await suspend("s1");
    await detect();
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE suspensions SET state = 'lifted', lifted_at = ?, lift_reason = 'league' WHERE id = 's1'",
        nowSeconds(),
      ),
    );
    await detect();
    await detect();
    expect((await alerts())[0]?.resolved_at).not.toBeNull();
    expect((await dms()).filter((n) => n.id.startsWith("lift:"))).toHaveLength(
      1,
    );
  });

  it("tells the player when the games are served", async () => {
    await seed();
    const past = await game(nowSeconds() - 3 * DAY);
    await suspend("s1", { games: 1 });
    await inServer((_, sql) =>
      sql.exec(
        "INSERT INTO suspension_games (person_id, game_id, suspension_id, state, source, marked_by, marked_at) VALUES ('pat', ?, 's1', 'served', 'system', 'system', 0)",
        past,
      ),
    );
    await detect();
    await detect();
    expect(
      (await dms()).filter((n) => n.id.startsWith("served:")),
    ).toHaveLength(1);
  });

  it("shows a likely suspension to the Captains only, never the player", async () => {
    await seed();
    const g = await game(nowSeconds() - 2 * HOUR);
    await inServer((_, sql) =>
      sql.exec(
        `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, minimum, basis, warning, opened_at)
         VALUES ('e1', 'major', 'pat', 't1', ?, '2030-01-01', 1, 1, '{"penalties":[]}', 'open', 0)`,
        g,
      ),
    );
    await detect();
    await detect();
    const [alert] = await alerts();
    expect(alert?.title).toContain("may miss");
    expect(await dms()).toEqual([]);
    expect(await alerts()).toHaveLength(1);
  });

  it("dismisses a warning once and refuses a player", async () => {
    await seed();
    const g = await game(nowSeconds() - 2 * HOUR);
    await inServer((_, sql) =>
      sql.exec(
        `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, minimum, basis, warning, opened_at)
         VALUES ('e1', 'major', 'pat', 't1', ?, '2030-01-01', 1, 1, '{}', 'open', 0)`,
        g,
      ),
    );
    await detect();
    const ref = alertRef((await alerts())[0]?.id ?? "");
    const modal = (await press("dismiss:0", ref, kim, [role, captainRole])) as {
      type: number;
    };
    expect(modal.type).toBe(9);
    expect(
      JSON.stringify(await press("dismiss:0", ref, pat, [role])),
    ).toContain("Captains");
    await press(
      "dismiss-submit:0",
      ref,
      kim,
      [role, captainRole],
      submitted({ reason: "sheet-wrong" }),
    );
    const row = await inServer((_, sql) =>
      sql
        .exec<{ warning: string; dismiss_reason: string }>(
          "SELECT warning, dismiss_reason FROM discipline_events WHERE id = 'e1'",
        )
        .toArray(),
    );
    expect(row[0]).toEqual({
      warning: "dismissed",
      dismiss_reason: "sheet-wrong",
    });
    expect((await alerts())[0]?.resolved_at).not.toBeNull();
    expect(
      JSON.stringify(
        await press(
          "dismiss-submit:0",
          ref,
          raj,
          [role, alternateRole],
          submitted({ reason: "other" }),
        ),
      ),
    ).toContain("Somebody was faster. Nothing was saved");
    // Their own second press: nobody was faster.
    const own = JSON.stringify(
      await press("dismiss", ref, kim, [role, captainRole]),
    );
    expect(own).toContain("That is already settled");
    expect(own).not.toContain("faster");
  });

  it("refuses a dismissal of a warning that changed, and shows the current one", async () => {
    await seed();
    const ref = await warn();
    const stored = () =>
      inServer((_, sql) =>
        sql.exec("SELECT warning FROM discipline_events WHERE id = 'e1'").one(),
      );
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE discipline_events SET version = version + 1 WHERE id = 'e1'",
      ),
    );
    // A button from before versions, and one from the message as it was.
    for (const action of [
      "dismiss",
      "dismiss:0",
      "dismiss-submit",
      "dismiss-submit:0",
    ]) {
      const reply = JSON.stringify(
        await press(
          action,
          ref,
          kim,
          [role, captainRole],
          action.startsWith("dismiss-submit")
            ? submitted({ reason: "other" })
            : {},
        ),
      );
      expect(reply).toContain("This warning changed");
      expect(reply).toContain("may miss");
      expect(reply).toContain(`tm:alert:${ref}:dismiss:1`);
    }
    expect(await stored()).toEqual({ warning: "open" });
    // The posted message follows the warning.
    await detect();
    expect(JSON.stringify(await alerts())).toContain(`\\"seen\\":1`);
  });

  it("ends the alert of a warning dismissed on the dashboard, and raises it again when brought back", async () => {
    await seed();
    const g = await game(nowSeconds() - 2 * HOUR);
    await inServer((core, sql) => {
      seedRules(core.storage);
      chooseBook(sql, "t1");
      sql.exec(
        `INSERT INTO penalties (id, game_id, team_id, person_id, period, clock, infraction, seconds, class, source, pim_mismatch, entered_by, created_at)
         VALUES ('pen', ?, 't1', 'pat', '2', '10:12', 'Fighting', 300, 'major', 'league', 0, 'test', 0)`,
        g,
      );
      evaluatePerson(sql, "pat", nowSeconds());
    });
    const act = (action: WarningAction) =>
      inServer((core, sql) => {
        const { id, version } = sql
          .exec<{ id: string; version: number }>(
            "SELECT id, version FROM discipline_events",
          )
          .one();
        core.storage.transactionSync(() =>
          applyWarningAction(
            core,
            {
              sql,
              who: {
                access: { manager: true },
                actorId: kim,
                rank: () => null,
              },
              personId: undefined,
              now: nowSeconds(),
              zone: "America/Los_Angeles",
            },
            action,
            { id, expectedVersion: version },
          ),
        );
      });
    await detect();
    await act("warning-dismiss");
    await detect();
    expect(await alerts()).toMatchObject([{ resolved_at: expect.any(Number) }]);
    await act("warning-restore");
    await detect();
    expect(await alerts()).toMatchObject([{ resolved_at: null }]);
  });

  it("adds a suspension from the warning", async () => {
    await seed();
    const g = await game(nowSeconds() - 2 * HOUR);
    await inServer((_, sql) =>
      sql.exec(
        `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, minimum, basis, warning, opened_at)
         VALUES ('e1', 'major', 'pat', 't1', ?, '2030-01-01', 1, 1, '{"penalties":[]}', 'open', 0)`,
        g,
      ),
    );
    await detect();
    const ref = alertRef((await alerts())[0]?.id ?? "");
    const modal = (await press("add-susp", ref, raj, [
      role,
      alternateRole,
    ])) as {
      type: number;
    };
    expect(modal.type).toBe(9);
    await press(
      "add-susp-submit",
      ref,
      raj,
      [role, alternateRole],
      submitted({ length: "games", games: "2", date: "2030-01-01" }),
    );
    const sus = await inServer((_, sql) =>
      sql
        .exec<{ games: number; team_id: string }>(
          "SELECT games, team_id FROM suspensions WHERE person_id = 'pat'",
        )
        .toArray(),
    );
    expect(sus).toEqual([{ games: 2, team_id: "t1" }]);
    await detect();
    const kinds = (await alerts()).map((a) => [a.kind, a.resolved_at === null]);
    expect(kinds).toContainEqual(["suspension", true]);
    expect(kinds).toContainEqual(["suspension", false]);
  });

  it("sends the appeal reminder two days before the deadline, not before and not after", async () => {
    await seed();
    await suspend("s1", { onDate: "2030-01-01", games: 3 });
    // The league's appeal window applies to a team linked to its season.
    await inServer((_, sql) => {
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', '9941', '2143', '11260', 'test', 0)",
      );
      sql.exec(
        "UPDATE suspensions SET provider = 'khl', league_ref = '9941' WHERE id = 's1'",
      );
    });
    const deadline = await inServer((core, sql) => {
      seedRules(core.storage);
      chooseBook(sql, "t1");
      return appealOf(
        sql,
        sql.exec<SuspensionRow>("SELECT * FROM suspensions").one(),
      ).deadline;
    });
    expect(deadline).not.toBeNull();
    const dueDms = async () =>
      (await dms()).filter((n) => n.id.startsWith("appeal:"));
    const open = async () =>
      (await alerts()).filter(
        (a) => a.kind === "appeal-due" && a.resolved_at === null,
      );
    await detect();
    const lead = Temporal.PlainDate.from(deadline as string);
    // Long before: nothing.
    if (lead.since("2030-01-01").days > 2) {
      expect(await open()).toEqual([]);
      expect(await dueDms()).toEqual([]);
    }
    // Noon two days before the deadline: the alert and one message.
    vi.setSystemTime(
      new Date(`${lead.subtract({ days: 2 }).toString()}T20:30:00Z`),
    );
    await detect();
    await detect();
    expect(await open()).toHaveLength(1);
    expect(await dueDms()).toHaveLength(1);
    // A recorded appeal ends it.
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE suspensions SET appeal_sent_on = ? WHERE id = 's1'",
        lead.toString(),
      ),
    );
    await detect();
    expect(await open()).toEqual([]);
    // Past the deadline, with no appeal: gone as well.
    await inServer((_, sql) =>
      sql.exec("UPDATE suspensions SET appeal_sent_on = NULL WHERE id = 's1'"),
    );
    vi.setSystemTime(new Date(`${lead.add({ days: 2 }).toString()}T20:30:00Z`));
    await detect();
    expect(await open()).toEqual([]);
  });

  it("holds a player's message through quiet hours", async () => {
    await seed();
    vi.setSystemTime(new Date("2030-01-02T07:00:00Z")); // 23:00 in Los Angeles
    await suspend("s1");
    await detect();
    const [notice] = (await dms()).filter((n) => n.id.startsWith("disc:"));
    expect(notice?.next_attempt).toBeGreaterThan(Date.now());
  });

  it("raises a penalty check for an unknown or unlinked penalty, once", async () => {
    await seed();
    const g = await game(nowSeconds() - 2 * HOUR);
    await inServer((_, sql) =>
      sql.exec(
        `INSERT INTO penalties (id, game_id, team_id, person_id, sheet_name, period, clock, infraction, class, source, entered_by, created_at)
         VALUES ('p1', ?, 't1', NULL, 'P. Smith', '2', '10:00', 'Hooking', 'minor', 'league', 'x', ?),
                ('p2', ?, 't1', 'pat', '', '1', '05:00', '', 'unknown', 'league', 'x', ?)`,
        g,
        nowSeconds(),
        g,
        nowSeconds(),
      ),
    );
    await detect();
    await detect();
    const pen = (await alerts()).filter((a) => a.kind === "penalty-check");
    expect(pen).toHaveLength(2);
    expect(pen.map((a) => a.title).join("|")).toContain(
      "a penalty on P. Smith, and nobody here matches",
    );
    expect(pen.map((a) => a.title).join("|")).toContain(
      "has a penalty to check",
    );
  });

  it("records an appeal from the player's message, and says when the deadline has passed", async () => {
    await seed();
    await suspend("s1", { onDate: "2029-12-01", games: 3 });
    const reply = JSON.stringify(
      await inServer(
        (core) =>
          dmAppealSent({
            core,
            i: interaction({ id: nextId() }),
            actor: { id: pat, name: "Pat", roles: [role], permissions: "0" },
            access: {} as never,
            dm: true,
            target: { scope: "dm", subject: "s1", action: "appeal-sent" },
          } as unknown as TeamContext) as object,
      ),
    );
    const sent = await inServer((_, sql) =>
      sql
        .exec<{ appeal_sent_on: string | null }>(
          "SELECT appeal_sent_on FROM suspensions WHERE id = 's1'",
        )
        .one(),
    );
    expect(sent.appeal_sent_on).toBe("2030-01-01");
    expect(reply).toContain("your appeal is noted");
  });
});

const seedOthers = () =>
  inServer((_, sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t2', 'Red Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t2', ?, 'test', 0)",
      role2,
    );
    for (const [id, name, discord, roles] of [
      ["lee", "Lee", lee, [role2, captainRole]],
      ["bo", "Bo", bo, [role]],
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discord,
        id,
        JSON.stringify(roles),
      );
    }
  });

const warn = async () => {
  const g = await game(nowSeconds() - 2 * HOUR);
  await inServer((_, sql) =>
    sql.exec(
      `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, minimum, basis, warning, opened_at)
       VALUES ('e1', 'major', 'pat', 't1', ?, '2030-01-01', 1, 1, '{}', 'open', 0)`,
      g,
    ),
  );
  await detect();
  return alertRef((await alerts())[0]?.id ?? "");
};

describe("discipline controls and flags", () => {
  it("refuses another team's Captain and a player on every action", async () => {
    await seed();
    await seedOthers();
    const ref = await warn();
    for (const action of [
      "add-susp",
      "dismiss",
      "dismiss-submit",
      "add-susp-submit",
    ])
      for (const [who, roles] of [
        [lee, [role2, captainRole]],
        [pat, [role]],
      ] as const)
        expect(
          JSON.stringify(await press(action, ref, who, [...roles])),
        ).toContain("Captains and Alternates only");
    const row = await inServer((_, sql) =>
      sql.exec("SELECT warning FROM discipline_events WHERE id = 'e1'").one(),
    );
    expect(row.warning).toBe("open");
    // An appeal alert refuses them too.
    await suspend("s1");
    await inServer((core) =>
      core.storage.sql.exec("UPDATE suspensions SET appeal_sent_on = NULL"),
    );
    expect(
      JSON.stringify(
        await press("appeal-sent", ref, lee, [role2, captainRole]),
      ),
    ).toContain("Captains and Alternates only");
  });

  it("answers appeal-sent on an alert that is not an appeal alert with a plain refusal", async () => {
    await seed();
    const ref = await warn();
    const reply = JSON.stringify(
      await press("appeal-sent", ref, kim, [role, captainRole]),
    );
    expect(reply).toContain("This control expired");
    expect(
      await inServer((_, sql) =>
        sql.exec("SELECT 1 FROM suspensions").toArray(),
      ),
    ).toEqual([]);
  });

  it("does not let player B record player A's appeal", async () => {
    await seed();
    await seedOthers();
    await suspend("s1");
    const reply = JSON.stringify(
      await inServer(
        (core) =>
          dmAppealSent({
            core,
            i: interaction({ id: nextId() }),
            actor: { id: bo, name: "Bo", roles: [role], permissions: "0" },
            access: {} as never,
            dm: true,
            target: { scope: "dm", subject: "s1", action: "appeal-sent" },
          } as unknown as TeamContext) as object,
      ),
    );
    expect(reply).toContain("Suspension not found");
    const row = await inServer((_, sql) =>
      sql.exec("SELECT appeal_sent_on FROM suspensions").one(),
    );
    expect(row.appeal_sent_on).toBeNull();
  });

  it("opens a rule from the appeal message's own button", async () => {
    await seed();
    await suspend("s1");
    await inServer((_, sql) =>
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'khl', '9941', '2143', '11260', 'test', 0)",
      ),
    );
    const call = (handler: typeof dmAppeals, action: string) =>
      inServer(
        (core) =>
          handler({
            core,
            i: interaction({ id: nextId() }),
            actor: { id: pat, name: "Pat", roles: [role], permissions: "0" },
            access: {} as never,
            dm: true,
            target: { scope: "dm", subject: "s1", action },
          } as unknown as TeamContext) as object,
      );
    expect(
      (await call(dmAppeals, "appeals")) as { type: number },
    ).toMatchObject({ type: 4 });
    expect(DM_HANDLERS.appeals).toBe(dmAppeals);
    expect(DM_HANDLERS.rules).toBeDefined();
    expect(DM_HANDLERS.rules).not.toBe(dmAppeals);
  });

  it("tells a player with no team about the suspension, and raises no alert", async () => {
    await seed();
    await inServer((_, sql) =>
      sql.exec(
        `INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at, provider, league_ref, league_key)
         VALUES ('s9', 'pat', NULL, 'league', 'active', '2030-01-01', 2, 'league', 0, 'khl', '9941', 'k9')`,
      ),
    );
    await detect();
    await detect();
    expect(await alerts()).toEqual([]);
    expect(
      (await dms()).filter((n) => n.id.startsWith("disc:s9:")),
    ).toHaveLength(1);
  });

  it("lift, restore, detect: the alert is back, but one a Captain ended stays ended", async () => {
    await seed();
    await suspend("s1");
    await detect();
    const set = (state: string) =>
      inServer((_, sql) =>
        sql.exec(
          "UPDATE suspensions SET state = ?, lifted_at = ?, lift_reason = ? WHERE id = 's1'",
          state,
          state === "lifted" ? nowSeconds() : null,
          state === "lifted" ? "league" : null,
        ),
      );
    await set("lifted");
    await detect();
    expect((await alerts())[0]?.resolved_at).not.toBeNull();
    await set("active");
    await detect();
    const open = (await alerts()).filter((a) => a.resolved_at === null);
    expect(open.map((a) => a.kind)).toEqual(["suspension"]);
    // A person ending it is not undone.
    await inServer((core) =>
      resolveAlert(core, open[0]?.id ?? "", nowSeconds(), undefined, "person"),
    );
    await detect();
    expect((await alerts()).filter((a) => a.resolved_at === null)).toEqual([]);
  });

  it("tells a restored suspension again, and forgets the flags of an ended one", async () => {
    await seed();
    await suspend("s1");
    await detect();
    const flags = () =>
      inServer(
        (core) =>
          [...core.storage.kv.list({ prefix: "disc-dm:disc:s1:" })].length,
      );
    expect(await flags()).toBe(1);
    await inServer((_, sql) => {
      sql.exec("DELETE FROM notices");
      sql.exec(
        "UPDATE suspensions SET state = 'lifted', lifted_at = ?, lift_reason = 'league' WHERE id = 's1'",
        nowSeconds(),
      );
    });
    await detect();
    expect(await flags()).toBe(0);
    await inServer((_, sql) => {
      sql.exec("DELETE FROM notices");
      sql.exec(
        "UPDATE suspensions SET state = 'active', lifted_at = NULL, lift_reason = NULL WHERE id = 's1'",
      );
    });
    await detect();
    expect(
      (await dms()).filter((n) => n.id.startsWith("disc:s1:")),
    ).toHaveLength(1);
    // Lifted for good: the "lifted" flag goes once its days are over.
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE suspensions SET state = 'lifted', lifted_at = ?, lift_reason = 'league' WHERE id = 's1'",
        nowSeconds(),
      ),
    );
    await detect();
    expect(
      await inServer(
        (core) => [...core.storage.kv.list({ prefix: "disc-dm:lift:" })].length,
      ),
    ).toBe(1);
    vi.setSystemTime(new Date("2030-01-10T18:00:00Z"));
    await detect();
    expect(
      await inServer(
        (core) => [...core.storage.kv.list({ prefix: "disc-dm:" })].length,
      ),
    ).toBe(0);
  });

  it("does not send a message later that was skipped because the player could not be reached", async () => {
    await seed();
    await inServer((_, sql) => {
      sql.exec(
        "INSERT INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES (?, 'c1', 1, 1)",
        pat,
      );
    });
    await suspend("s1");
    await detect();
    expect(await dms()).toEqual([]);
    await inServer((_, sql) => sql.exec("DELETE FROM dm_channels"));
    await detect();
    expect(await dms()).toEqual([]);
  });
});

describe("a league game's long id", () => {
  it("raises the warning and penalty alerts for a game whose id is long", async () => {
    await seed();
    const g = await game(
      nowSeconds() - 2 * HOUR,
      "game-53470#1:league-game-with-a-long-id:h12:scoresheet",
    );
    await inServer((_, sql) => {
      sql.exec(
        `INSERT INTO discipline_events (id, kind, person_id, team_id, game_id, local_date, ordinal, minimum, basis, warning, opened_at)
         VALUES ('e1', 'major', 'pat', 't1', ?, '2030-01-01', 1, 1, '{"penalties":[]}', 'open', 0)`,
        g,
      );
      sql.exec(
        `INSERT INTO penalties (id, game_id, team_id, person_id, sheet_name, period, clock, infraction, class, source, entered_by, created_at)
         VALUES ('p1', ?, 't1', NULL, 'P. Smith', '2', '10:00', 'Hooking', 'minor', 'league', 'x', ?)`,
        g,
        nowSeconds(),
      );
    });
    await detect();
    await detect();
    expect((await alerts()).map((a) => a.kind).sort()).toEqual([
      "penalty-check",
      "suspension",
    ]);
  });
});

describe("suspension messages under a second press or a change", () => {
  const lead = [role, captainRole];
  const second = [role, alternateRole];

  it("records an appeal once when two Captains press Appeal sent", async () => {
    await seed();
    await suspend("s1");
    await detect();
    const ref = await inServer((core) => {
      const { id } = raiseAlert(core, {
        kind: "appeal-due",
        teamId: "t1",
        key: "appeal:s1",
        title: "Due",
        lines: [],
        mention: false,
        now: nowSeconds(),
      });
      return alertRef(id);
    });
    const first = await press("appeal-sent", ref, kim, lead);
    const other = await press("appeal-sent", ref, raj, second);
    expect(JSON.stringify(first)).toContain("Appeal recorded");
    expect(JSON.stringify(other)).toContain("Appeal already recorded");
  });

  it("does not send a suspension that was lifted while the message was on the way", async () => {
    await seed();
    await suspend("s1");
    await detect();
    const [queued] = await dms();
    const id = queued?.id.replace(/^.*?(?=disc:)/, "") ?? "";
    await inServer((core, sql) => {
      expect(disciplineNoticeReady(core, id)).toBe("send");
      sql.exec(
        "UPDATE suspensions SET state = 'lifted', lifted_at = ? WHERE id = 's1'",
        nowSeconds(),
      );
      expect(disciplineNoticeReady(core, id)).toBe("drop");
    });
  });

  it("names to a player on two teams only the team the suspension is on", async () => {
    await seed();
    await seedOthers();
    await inServer((_, sql) =>
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE person_id = 'pat'",
        JSON.stringify([role, role2]),
      ),
    );
    await suspend("s1");
    await detect();
    const sent = await inServer((_, sql) =>
      JSON.stringify(
        sql.exec("SELECT * FROM notices WHERE user_id = ?", pat).toArray(),
      ),
    );
    expect(sent).toContain("Blue Team: you are suspended for 3 games");
    expect(sent).not.toContain("Red Team");
  });
});
