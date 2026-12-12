import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { teamModule } from "../src/team/module";
import { seedRules } from "../src/team/rules/store";
import { guildId, teamsOff, userId, workshop } from "./helpers";
import { chooseBook } from "./helpers/team-rulebook";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const alternateRole = "100000000000000033";
const otherRole = "100000000000000034";
const sharpenerRole = "100000000000000035";
const managerRole = "100000000000000036";
const actor = (
  id: string,
  name: string,
  roles: string[],
  permissions = "0",
) => ({
  id,
  name,
  roles,
  permissions,
});
const skater = actor(userId, "Skater", [teamRole, captainRole]);
const alt = actor("100000000000000008", "Alt", [teamRole, alternateRole]);
const rival = actor("100000000000000009", "Rival", [otherRole, captainRole]);
const member = actor("100000000000000010", "Member", [teamRole]);
const sharpener = actor("100000000000000011", "Sharpener", [
  teamRole,
  sharpenerRole,
]);
const manager = actor("100000000000000012", "Manager", [managerRole]);
const administrator = actor("100000000000000013", "Admin", [], "32");
const nowSeconds = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
const inServer = <T>(run: (sql: SqlStorage, core: Core) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, { storage: state.storage } as Core),
  );

// Dates far ahead, so they stay in the future: the fall-back and spring-forward Sundays of 2040.
const ON = "2040-01-12";
const input = {
  teamId: "t1",
  kind: "scrimmage",
  date: ON,
  time: "20:30",
  opponent: "Wolves",
  rink: "Rink 2",
};

async function seed() {
  await inServer((sql) => {
    sql.exec(
      "INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team'), ('t2', 'Red Team')",
    );
    for (const [team, role] of [
      ["t1", teamRole],
      ["t2", otherRole],
    ])
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        role,
      );
    for (const [who, person] of [
      [skater, "cap"],
      [alt, "alt"],
      [rival, "riv"],
      [member, "mem"],
      [sharpener, "sharp"],
      [manager, "man"],
      [administrator, "adm"],
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", person, who.name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        person,
        JSON.stringify(who.roles),
      );
    }
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    const stored = state.storage.kv.get<Record<string, unknown>>("settings");
    const hour = (n: number) =>
      `${String((new Date().getUTCHours() - 8 + 24 + n) % 24).padStart(2, "0")}:00`;
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      operatorRoleId: sharpenerRole,
      managerRoleIds: [managerRole],
      team: { state: "on", quietStart: hour(3), quietEnd: hour(4) },
    });
  });
}

type Who = ReturnType<typeof actor>;
const op = (who: Who, body: Record<string, unknown>, opId?: string) =>
  workshop().submitGameday(who, {
    opId: opId ?? crypto.randomUUID(),
    ...body,
  });
const dashboard = (who: Who, body: Record<string, unknown>) =>
  workshop().submitTeam(who, { requestId: crypto.randomUUID(), ...body });
type Saved = {
  saved: true;
  changed: boolean;
  current: Record<string, unknown> | null;
  revision: number;
};
const saved = async (outcome: ReturnType<typeof op>) => {
  const value = await outcome;
  if ("error" in value) throw new Error(`${value.code}: ${value.error}`);
  return value.result as Saved;
};
const refused = async (outcome: ReturnType<typeof op>) => {
  const value = await outcome;
  if (!("error" in value)) throw new Error("expected a refusal");
  return value as { error: string; code: string; field?: string };
};
const made = async () => {
  const outcome = await dashboard(manager, { action: "game-add", ...input });
  if ("error" in outcome) throw new Error(outcome.error);
  return (outcome.result as { gameId: string }).gameId;
};
const field = (outcome: object) => (outcome as { field?: string }).field;
const rows = (gameId: string) =>
  inServer((sql) =>
    sql
      .exec<Record<string, SqlStorageValue>>(
        "SELECT id, person_id, class, source, seconds, infraction, superseded_at FROM penalties WHERE game_id = ? ORDER BY rowid",
        gameId,
      )
      .toArray(),
  );
const warnings = () =>
  inServer((sql) =>
    sql
      .exec<{ kind: string; warning: string | null }>(
        "SELECT kind, warning FROM discipline_events ORDER BY id",
      )
      .toArray(),
  );
const add = (who: Who, gameId: string, body: Record<string, unknown> = {}) =>
  op(who, {
    action: "penalty-add",
    gameId,
    personId: "mem",
    infraction: "Fighting",
    minutes: 5,
    class: "major",
    period: "2",
    clock: "5:18",
    ...body,
  });
const snapshot = async (gameId: string) =>
  runInDurableObject(workshop(), async (_, state) => {
    const { penaltyView } = await import("../src/team/penalty-view");
    return penaltyView(state.storage.sql, gameId);
  });

/** The league's rows set aside and a person's standing, held as one difference. */
const hold = (gameId: string) =>
  inServer((sql) => {
    sql.exec(
      `INSERT INTO penalties (id, game_id, team_id, seq, player_ref, sheet_name, period, class, infraction, seconds, source, entered_by, created_at, superseded_at)
       VALUES ('league:1', ?, 't1', 1, 'ref-x', 'Somebody', '1', 'minor', 'Tripping', 120, 'league', 'league', 1, 1)`,
      gameId,
    );
    sql.exec(
      `INSERT INTO league_review (id, game_id, team_id, kind, subject, detail, created_at, updated_at)
       VALUES ('rv1', ?, 't1', 'penalties', ?, '{}', 1, 1)`,
      gameId,
      gameId,
    );
  });

const setup = async () => {
  await seed();
  await runInDurableObject(workshop(), (_, state) => {
    seedRules(state.storage);
    chooseBook(state.storage.sql, "t1");
  });
  await inServer((sql) =>
    sql.exec(
      "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'mem', 'm', 0)",
    ),
  );
  const gameId = await made();
  await inServer((sql) =>
    sql.exec("UPDATE games SET status = 'final' WHERE id = ?", gameId),
  );
  return gameId;
};
const revisionOfGame = (gameId: string) =>
  inServer(
    (sql) =>
      sql
        .exec<{ gameday_revision: number }>(
          "SELECT gameday_revision FROM games WHERE id = ?",
          gameId,
        )
        .one().gameday_revision,
  );
const unknownRow = (gameId: string, id = "up:1") =>
  inServer((sql) =>
    sql.exec(
      `INSERT INTO penalties (id, game_id, team_id, seq, person_id, sheet_name, period, class, source, entered_by, created_at)
       VALUES (?, ?, 't1', 1, 'mem', 'Member', '1', 'unknown', 'upload', 'u', 1)`,
      id,
      gameId,
    ),
  );

describe("Game Day penalties", () => {
  it("adds a penalty for a player of the team, and replays the same op", async () => {
    const gameId = await setup();
    const opId = crypto.randomUUID();
    const first = await saved(add(skater, gameId, {}));
    expect(first.changed).toBe(true);
    const again = await saved(
      op(
        alt,
        {
          action: "penalty-add",
          gameId,
          personId: "mem",
          infraction: "Hooking",
          minutes: 2,
          class: "minor",
        },
        opId,
      ),
    );
    const replay = await saved(
      op(
        alt,
        {
          action: "penalty-add",
          gameId,
          personId: "mem",
          infraction: "Hooking",
          minutes: 2,
          class: "minor",
        },
        opId,
      ),
    );
    expect(replay).toEqual(again);
    expect(await rows(gameId)).toMatchObject([
      { source: "ca", class: "major", seconds: 300 },
      { source: "ca", class: "minor", seconds: 120 },
    ]);
    const view = await snapshot(gameId);
    expect(
      view.rows.map((row) => [row.name, row.minutes, row.removable]),
    ).toEqual([
      ["Member", 5, true],
      ["Member", 2, true],
    ]);
  });

  it("checks the fields of a new penalty", async () => {
    const gameId = await setup();
    for (const [body, name] of [
      [{ infraction: "x".repeat(41) }, "infraction"],
      [{ minutes: 0 }, "minutes"],
      [{ class: "shot", minutes: 2 }, "minutes"],
      [{ minutes: 2.5 }, "minutes"],
      [{ class: "unknown" }, "class"],
      [{ period: "4" }, "period"],
      [{ clock: "5:99" }, "clock"],
    ] as const)
      expect(field(await refused(add(skater, gameId, body)))).toBe(name);
    expect((await refused(add(skater, gameId, { personId: "riv" }))).code).toBe(
      "not-on-roster",
    );
    expect(await rows(gameId)).toEqual([]);
  });

  it("refuses a player, a sharpener and a Captain of another team", async () => {
    const gameId = await setup();
    for (const who of [member, rival, sharpener]) {
      expect((await refused(add(who, gameId))).code).toBe("not-captain");
      expect(
        (
          await refused(
            op(who, { action: "penalty-remove", gameId, penaltyId: "x" }),
          )
        ).code,
      ).toBe("not-captain");
      expect(
        (
          await refused(
            op(who, {
              action: "penalty-decide",
              gameId,
              id: "rv1",
              decision: "keep",
            }),
          )
        ).code,
      ).toBe("not-captain");
    }
    expect(await rows(gameId)).toEqual([]);
  });

  it("lets a manager and an administrator add and remove a row on a team they hold no seat on, as themselves", async () => {
    const gameId = await setup();
    for (const who of [manager, administrator]) {
      const { current } = await saved(add(who, gameId));
      const entered = await inServer((sql) =>
        sql
          .exec<{ entered_by: string }>(
            "SELECT entered_by FROM penalties WHERE game_id = ? AND superseded_at IS NULL ORDER BY rowid DESC LIMIT 1",
            gameId,
          )
          .one(),
      );
      expect(entered.entered_by).toBe(who.id);
      await saved(
        op(who, {
          action: "penalty-remove",
          gameId,
          penaltyId: current?.penaltyId,
        }),
      );
    }
  });

  it("removes a Captain's row and refuses the league's and an upload's", async () => {
    const gameId = await setup();
    const { current } = await saved(add(skater, gameId));
    await inServer((sql) =>
      sql.exec(
        `INSERT INTO penalties (id, game_id, team_id, seq, person_id, sheet_name, period, class, source, entered_by, created_at)
         VALUES ('up:1', ?, 't1', 1, 'mem', 'Member', '1', 'minor', 'upload', 'u', 1)`,
        gameId,
      ),
    );
    const refusal = await refused(
      op(skater, { action: "penalty-remove", gameId, penaltyId: "up:1" }),
    );
    expect(refusal.code).toBe("bad-input");
    expect((await rows(gameId)).map((row) => row.id)).toContain("up:1");
    const view = await snapshot(gameId);
    expect(view.rows.find((row) => row.id === "up:1")?.removable).toBe(false);
    const opId = crypto.randomUUID();
    const body = {
      action: "penalty-remove",
      gameId,
      penaltyId: current?.penaltyId,
    };
    const result = await saved(op(alt, body, opId));
    expect(await saved(op(alt, body, opId))).toEqual(result);
    expect((await rows(gameId)).map((row) => row.id)).toEqual(["up:1"]);
    expect((await refused(op(skater, body))).code).toBe("bad-input");
  });

  it("takes no infraction, and a penalty shot with no minutes", async () => {
    const gameId = await setup();
    await saved(add(skater, gameId, { infraction: "" }));
    await saved(add(skater, gameId, { class: "shot", minutes: 0 }));
    expect(await rows(gameId)).toMatchObject([
      { infraction: "", seconds: 300 },
      { class: "shot", seconds: 0 },
    ]);
  });

  it("adds only once the game is final", async () => {
    const gameId = await setup();
    await inServer((sql) =>
      sql.exec("UPDATE games SET status = 'scheduled' WHERE id = ?", gameId),
    );
    expect((await refused(add(skater, gameId))).code).toBe("bad-input");
    expect(await rows(gameId)).toEqual([]);
  });

  it("refuses class and decide for a player, a rival, another team's game and another game's review", async () => {
    const gameId = await setup();
    await unknownRow(gameId);
    await hold(gameId);
    const other = await made();
    for (const who of [member, rival]) {
      for (const body of [
        { action: "penalty-class", gameId, penaltyId: "up:1", class: "minor" },
        { action: "penalty-decide", gameId, id: "rv1", decision: "keep" },
      ])
        expect((await refused(op(who, body))).code).toBe("not-captain");
    }
    // The rival's own team has no such game for this Captain.
    expect(
      (
        await refused(
          op(rival, {
            action: "penalty-decide",
            gameId,
            id: "rv1",
            decision: "keep",
          }),
        )
      ).code,
    ).toBe("not-captain");
    // A review of the first game is not decided through another game.
    expect(
      (
        await refused(
          op(skater, {
            action: "penalty-decide",
            gameId: other,
            id: "rv1",
            decision: "keep",
          }),
        )
      ).code,
    ).toBe("bad-input");
    expect(
      (
        await refused(
          op(skater, {
            action: "penalty-class",
            gameId: other,
            penaltyId: "up:1",
            class: "minor",
          }),
        )
      ).code,
    ).toBe("bad-input");
    expect((await rows(gameId))[0]).toMatchObject({ class: "unknown" });
  });

  it("replays class and decide by op id, moving the revision once", async () => {
    const gameId = await setup();
    await unknownRow(gameId);
    const klass = {
      action: "penalty-class",
      gameId,
      penaltyId: "up:1",
      class: "major",
    };
    const opId = crypto.randomUUID();
    const before = await revisionOfGame(gameId);
    const first = await saved(op(skater, klass, opId));
    const moved = await revisionOfGame(gameId);
    expect(moved).toBeGreaterThan(before);
    const events = await warnings();
    expect(await saved(op(skater, klass, opId))).toEqual(first);
    expect(await revisionOfGame(gameId)).toBe(moved);
    expect(await warnings()).toEqual(events);

    await hold(gameId);
    const decision = {
      action: "penalty-decide",
      gameId,
      id: "rv1",
      decision: "keep",
    };
    const decideId = crypto.randomUUID();
    const held = await revisionOfGame(gameId);
    const decided = await saved(op(skater, decision, decideId));
    const after = await revisionOfGame(gameId);
    expect(after).toBeGreaterThan(held);
    expect(await saved(op(skater, decision, decideId))).toEqual(decided);
    expect(await revisionOfGame(gameId)).toBe(after);
    expect(await warnings()).toEqual(events);
  });

  it("picks the class of a penalty that has none, once", async () => {
    const gameId = await setup();
    await inServer((sql) =>
      sql.exec(
        `INSERT INTO penalties (id, game_id, team_id, seq, person_id, sheet_name, period, class, source, entered_by, created_at)
         VALUES ('up:1', ?, 't1', 1, 'mem', 'Member', '1', 'unknown', 'upload', 'u', 1)`,
        gameId,
      ),
    );
    const body = {
      action: "penalty-class",
      gameId,
      penaltyId: "up:1",
      class: "major",
    };
    expect((await refused(op(member, body))).code).toBe("not-captain");
    expect(
      field(await refused(op(skater, { ...body, class: "unknown" }))),
    ).toBe("class");
    await saved(op(alt, body));
    expect((await rows(gameId))[0]).toMatchObject({ class: "major" });
    expect((await refused(op(skater, { ...body, class: "minor" }))).code).toBe(
      "bad-input",
    );
  });

  it("refuses to add once the league's penalties are in", async () => {
    const gameId = await setup();
    await inServer((sql) =>
      sql.exec(
        `INSERT INTO penalties (id, game_id, team_id, seq, player_ref, sheet_name, period, class, source, entered_by, created_at)
         VALUES ('lg:1', ?, 't1', 1, 'ref-x', 'Somebody', '1', 'minor', 'league', 'league', 1)`,
        gameId,
      ),
    );
    expect((await refused(add(skater, gameId))).code).toBe("bad-input");
  });

  for (const [decision, ours, league] of [
    ["apply", "superseded", "live"],
    ["keep", "live", "set aside"],
  ] as const)
    it(`decides a held difference: ${decision}, by a Captain or Alternate only`, async () => {
      const gameId = await setup();
      await saved(add(skater, gameId));
      await hold(gameId);
      expect((await snapshot(gameId)).held).toMatchObject({
        id: "rv1",
        league: [{ name: "Somebody" }],
        mine: [{ name: "Member", minutes: 5 }],
      });
      const body = { action: "penalty-decide", gameId, id: "rv1", decision };
      expect((await refused(op(member, body))).code).toBe("not-captain");
      await saved(op(alt, body));
      const state = await rows(gameId);
      const mine = state.find((row) => row.source === "ca");
      const theirs = state.find((row) => row.source === "league");
      expect(mine?.superseded_at === null ? "live" : "superseded").toBe(ours);
      expect(theirs?.superseded_at === null ? "live" : "set aside").toBe(
        league,
      );
      expect((await snapshot(gameId)).held).toBeNull();
      expect(
        (await refused(op(skater, { ...body, decision: "keep" }))).error,
      ).toBe("Already decided.");
    });

  it("lets a manager decide a held difference as a Captain of the game's team does", async () => {
    const gameId = await setup();
    await saved(add(skater, gameId));
    await hold(gameId);
    const body = {
      action: "penalty-decide",
      gameId,
      id: "rv1",
      decision: "apply",
    };
    const opId = crypto.randomUUID();
    const decided = await saved(op(manager, body, opId));
    expect((await snapshot(gameId)).held).toBeNull();
    expect(await saved(op(manager, body, opId))).toEqual(decided);
  });

  it("follows a change in the warnings", async () => {
    const gameId = await setup();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, started_at, started_by, discovered_at) VALUES ('khl', '9941', '77', 1, 'm', 0)",
      );
      sql.exec(
        "UPDATE games SET status = 'final', provider = 'khl', league_ref = '9941', season_ref = '77', starts_at = ?, local_date = ? WHERE id = ?",
        nowSeconds() - DAY,
        new Date(Date.now() - DAY * 1000).toISOString().slice(0, 10),
        gameId,
      );
    });
    const { current } = await saved(add(skater, gameId));
    expect((await warnings()).filter((w) => w.warning === "open")).toHaveLength(
      1,
    );
    await saved(
      op(skater, {
        action: "penalty-remove",
        gameId,
        penaltyId: current?.penaltyId,
      }),
    );
    expect((await warnings()).filter((w) => w.warning === "open")).toHaveLength(
      0,
    );
  });

  it("moves the game's revision with every change", async () => {
    const gameId = await setup();
    const start = await revisionOfGame(gameId);
    const { current } = await saved(add(skater, gameId));
    const added = await revisionOfGame(gameId);
    expect(added).toBe(start + 1);
    await saved(
      op(skater, {
        action: "penalty-remove",
        gameId,
        penaltyId: current?.penaltyId,
      }),
    );
    expect(await revisionOfGame(gameId)).toBe(added + 1);
  });

  it("refuses while Teams is off and while the server is paused", async () => {
    const gameId = await setup();
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("suspended", { at: 0 }),
    );
    const said = await runInDurableObject(workshop(), async (instance) => {
      try {
        await instance.submitGameday(skater, {
          opId: crypto.randomUUID(),
          action: "penalty-add",
          gameId,
          personId: "mem",
          infraction: "x",
          minutes: 2,
          class: "minor",
        });
        return "accepted";
      } catch (error) {
        return error instanceof Error ? error.message : "unknown";
      }
    });
    expect(said).toContain("paused");
    expect(await rows(gameId)).toEqual([]);
  });

  it("refuses while Teams is off", async () => {
    const gameId = await setup();
    await teamsOff();
    expect((await refused(add(skater, gameId))).code).toBe("teams-off");
  });
});
