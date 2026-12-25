import { runInDurableObject } from "cloudflare:test";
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
import { honeView } from "../src/team/coaching/view";
import { mvpCandidates, nightGoalsView } from "../src/team/gameday";
import { applyGameOp } from "../src/team/gameday-games";
import { runGameMerged } from "../src/team/league/game-merged";
import { removeManualPlayer } from "../src/team/manual-player";
import { applyMergeAction } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { forgetScorer, goalsOf, leagueOnly } from "../src/team/night-goals";
import { resultSummary } from "../src/team/result";
import { leaders, myStats } from "../src/team/stats";
import { guildId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

beforeEach(() => vi.setSystemTime(new Date("2030-01-01T20:00:00Z")));

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const NOW = () => Math.floor(Date.now() / 1000);
const CAPTAIN = "100000000000000001";
const MANAGER = "100000000000000009";

type Sql = SqlStorage;
const inServer = <T>(run: (core: Core, sql: Sql) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

const as = (core: Core, discordId: string, team: string | null) => ({
  discordId,
  rank: (teamId: string) => (teamId === team ? ("captain" as const) : null),
  manager: discordId === MANAGER,
  zone: "America/Los_Angeles",
  core,
});

const goal = (scorerId: string | null, ...assistIds: string[]) => ({
  scorerId,
  assistIds,
});
const THREE = [goal("bo", "ann", "cy"), goal("bo"), goal(null, "ann")];

const save = (
  goals: unknown,
  version = "[]",
  who: [string, string | null] = [CAPTAIN, "t1"],
) =>
  inServer((core) => {
    try {
      return applyGameOp(as(core, ...who), NOW(), {
        action: "goals-set",
        gameId: "g1",
        goals,
        version,
      });
    } catch (error) {
      return { error: (error as Error).message };
    }
  });

const view = () =>
  inServer((_, sql) => nightGoalsView(sql, { id: "g1", team_id: "t1" }));
const line = (id: string) =>
  inServer((_, sql) => {
    const { games, goals, assists, points } = myStats(sql, id);
    return { games, goals, assists, points };
  });
const top = () =>
  inServer((_, sql) =>
    JSON.stringify(
      leaders(
        sql,
        "t1",
        sql
          .exec<{ season: string | null }>(
            "SELECT provider || ':' || league_ref || ':' || season_ref AS season FROM games WHERE id = 'g1'",
          )
          .one().season ?? "",
      ),
    ),
  );
const count = () =>
  inServer(
    (_, sql) =>
      sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM night_goals").one().n,
  );

const stat = (sql: Sql, ref: string, name: string, goals: number) =>
  sql.exec(
    "INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, sheet_number, goalie, goals, assists, source, sheet_hash, fetched_at) VALUES ('team', 't1', 'g1', ?, 't1', ?, '7', 0, ?, 0, 'league', 'h', 0)",
    ref,
    name,
    goals,
  );
const leagueGoal = (sql: Sql, scorer: string) =>
  sql.exec(
    "INSERT INTO game_goals (provider, league_ref, game_ref, seq, league_team_ref, period, clock, scorer_ref, source) VALUES ('team', 't1', 'g1', 1, 't1', '1', '5:00', ?, 'league')",
    scorer,
  );

beforeEach(async () => {
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    state.storage.kv.put("settings", {
      timeZone: "America/Los_Angeles",
      team: { quietStart: "00:00", quietEnd: "00:00" },
    });
    sql.exec(
      "INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team'), ('t2', 'Red Team')",
    );
    for (const id of ["ann", "bo", "cy", "dee"]) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, id);
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', ?, 't', 0)",
        id,
      );
    }
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'ann', '[]')",
      CAPTAIN,
    );
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, goals_for, goals_against, result, result_source, created_at, updated_at)
       VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '07:00', 'Wolves', 'manual', 'final', 3, 2, 'W', 'ca', 0, 0)`,
      NOW() - 5 * 3600,
      NOW() - 3 * 3600,
    );
    for (const id of ["ann", "bo", "cy"])
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES ('g1', ?, 'in', 'web', 't', 0, 0)",
        id,
      );
  });
});

describe("goals said on the night", () => {
  it("is the Captain's or a manager's to write, and refuses a wrong list", async () => {
    const refused = async (result: Promise<object>) =>
      expect(await result).toHaveProperty("error");
    await refused(save(THREE, "[]", ["100000000000000005", null]));
    await refused(save(THREE, "[]", [CAPTAIN, "t2"]));
    await refused(save([...THREE, goal("bo")]));
    await refused(save([goal("bo", "bo")]));
    await refused(save([goal("bo", "ann", "ann")]));
    await refused(save([goal("dee")]));
    await refused(save([goal("nobody-at-all")]));
    await refused(save([goal("bo", "ann", "cy", "dee")]));
    expect(await count()).toBe(0);
    expect(await save(THREE, "[]", [MANAGER, null])).toMatchObject({
      changed: true,
    });
  });

  it("is not written without a score or on a cancelled game", async () => {
    await inServer((_, sql) =>
      sql.exec("UPDATE games SET goals_for = NULL WHERE id = 'g1'"),
    );
    expect(await save([])).toHaveProperty("error", "Enter the score first.");
    await inServer((_, sql) =>
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = 'g1'"),
    );
    expect(await save([])).toHaveProperty("error");
  });

  it("reads in order without saying who wrote it, and counts", async () => {
    await save(THREE);
    const summary = await inServer((_, sql) => resultSummary(sql, "g1", "ann"));
    expect(JSON.stringify(summary)).toContain("Nobody named");
    expect(JSON.stringify(summary)).not.toContain(CAPTAIN);
    const seen = await view();
    expect(seen).toMatchObject({ from: "night", open: true, goals: THREE });
    expect(seen.may.sort()).toEqual(["ann", "bo", "cy"]);
    expect(JSON.stringify(seen)).not.toContain(CAPTAIN);
    expect(await line("bo")).toEqual({
      games: 1,
      goals: 2,
      assists: 0,
      points: 2,
    });
    expect(await line("ann")).toEqual({
      games: 1,
      goals: 0,
      assists: 2,
      points: 2,
    });
    expect(await line("dee")).toMatchObject({ games: 0, points: 0 });
    expect(await top()).toContain('"bo"');
    const mvp = await inServer((_, sql) => mvpCandidates(sql, "g1"));
    expect(mvp[0]).toBe("bo");
    expect([...mvp].sort()).toEqual(["ann", "bo", "cy"]);
  });

  it("keeps one of two writers, and says so to the other", async () => {
    await save(THREE);
    expect(await save([goal("cy")], "[]")).toHaveProperty("conflict.current");
    // The same list again is nothing to do, whatever was read.
    expect(await save(THREE, "[]")).toMatchObject({ changed: false });
    const { version } = await view();
    expect(await save([goal("cy")], version)).toMatchObject({ changed: true });
    expect((await view()).goals).toEqual([goal("cy")]);
  });

  it("takes a double press once", async () => {
    const actor = {
      id: MANAGER,
      name: "Manager",
      roles: [] as string[],
      permissions: "0",
      manager: true,
    };
    await inServer((_, sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('man', 'Manager')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'man', '[]')",
        MANAGER,
      );
    });
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("settings", {
        timeZone: "America/Los_Angeles",
        managerRoleIds: ["200000000000000001"],
        team: { state: "on", quietStart: "00:00", quietEnd: "00:00" },
      });
    });
    const opId = crypto.randomUUID();
    const press = () =>
      workshop().submitGameday(
        { ...actor, roles: ["200000000000000001"] },
        {
          action: "goals-set",
          gameId: "g1",
          goals: THREE,
          version: "[]",
          opId,
        },
      );
    const first = await press();
    expect(JSON.stringify(first)).toContain('"changed":true');
    expect(await press()).toEqual(first);
    expect(await count()).toBe(3);
  });

  it("leaves out goals above a lowered score and offers them again", async () => {
    await save(THREE);
    const score = (n: number) =>
      inServer((_, sql) =>
        sql.exec("UPDATE games SET goals_for = ? WHERE id = 'g1'", n),
      );
    await score(1);
    expect((await view()).goals).toEqual([THREE[0]]);
    expect(await line("bo")).toMatchObject({ goals: 1 });
    await score(3);
    expect((await view()).goals).toEqual(THREE);
  });

  it("lies over a sheet without scorers, and gives way once the league has goals", async () => {
    await inServer((_, sql) => {
      stat(sql, "name:bo", "bo", 0);
      stat(sql, "name:dee", "dee", 0);
      sql.exec(
        "UPDATE game_player_stats SET person_id = substr(player_ref, 6)",
      );
    });
    await save(THREE);
    expect(await line("bo")).toMatchObject({ games: 1, goals: 2 });
    expect(await line("ann")).toMatchObject({ games: 1, assists: 2 });
    // A sheet is the record of who played: cy is named, so counted; dee is on it.
    expect(await line("cy")).toMatchObject({ games: 1, assists: 1 });
    expect(await line("dee")).toMatchObject({ games: 1, points: 0 });
    await inServer((_, sql) => leagueGoal(sql, "name:dee"));
    expect(await view()).toMatchObject({
      from: "league",
      open: false,
      goals: [],
    });
    expect(await line("bo")).toMatchObject({ goals: 0 });
    expect(await inServer((_, sql) => goalsOf(sql, "g1").league)).toBe(true);
    expect(await count()).toBe(3);
  });

  it("is closed when the league's goals came first", async () => {
    await inServer((_, sql) => stat(sql, "name:bo", "bo", 2));
    expect(await save(THREE)).toHaveProperty(
      "error",
      "The league's goals are in.",
    );
  });

  it("moves with a merge and forgets a removed person", async () => {
    await save(THREE);
    await inServer((_, sql) => {
      applyMergeAction(
        {
          sql,
          who: {
            access: { manager: true },
            actorId: MANAGER,
            rank: () => null,
          },
          now: NOW(),
        },
        { action: "player-join", keepId: "dee", dropId: "bo" },
      );
    });
    expect((await view()).goals[0]).toEqual(goal("dee", "ann", "cy"));
    await inServer((_, sql) => {
      sql.exec("UPDATE people SET origin = 'manual' WHERE id = 'dee'");
      removeManualPlayer(
        sql,
        { access: { manager: true }, actorId: MANAGER, rank: () => null },
        NOW(),
        { teamId: "t1", personId: "dee" },
      );
    });
    expect((await view()).goals.map((g) => g.scorerId)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("stays when the bot leaves a server", async () => {
    await save(THREE);
    await workshop().forgetServer();
    expect(await count()).toBe(3);
  });

  it("checks the length first and notes who changed the list", async () => {
    expect(await save([1, 2, 3, "junk"])).toHaveProperty(
      "error",
      "More goals than the score.",
    );
    await save(THREE);
    await save(THREE);
    const changes = await inServer((_, sql) =>
      sql
        .exec("SELECT field, before, after, actor_id FROM game_changes")
        .toArray(),
    );
    expect(changes).toEqual([
      { field: "goals", before: "0", after: "3", actor_id: CAPTAIN },
    ]);
  });

  it("keeps Discord's sums on the league's goals", async () => {
    await save(THREE);
    const seen = await inServer((_, sql) => [
      myStats(leagueOnly(sql), "bo").points,
      goalsOf(leagueOnly(sql), "g1").goals.length,
      myStats(sql, "bo").points,
    ]);
    expect(seen).toEqual([0, 0, 2]);
  });

  it("names no goal of the night in Discord's review of the last game", async () => {
    await save(THREE);
    const [discord, web] = await inServer((_, sql) =>
      [leagueOnly(sql), sql].map(
        (from) =>
          honeView(from, {
            teamId: "t1",
            personId: "bo",
            userId: "100000000000000002",
            guildId,
            admin: false,
            review: false,
            staff: false,
            now: NOW(),
          }).last?.official,
      ),
    );
    expect(discord?.goals ?? 0).toBe(0);
    expect(web?.goals).toBe(2);
  });

  it("drops a helper who becomes the scorer, and empties a removed writer", async () => {
    await save(THREE);
    const writers = () =>
      inServer((_, sql) =>
        sql.exec("SELECT DISTINCT by_id FROM night_goals").toArray(),
      );
    await inServer((_, sql) => {
      applyMergeAction(
        {
          sql,
          who: {
            access: { manager: true },
            actorId: MANAGER,
            rank: () => null,
          },
          now: NOW(),
        },
        { action: "player-join", keepId: "bo", dropId: "cy" },
      );
    });
    expect((await view()).goals[0]).toEqual(goal("bo", "ann"));
    expect(await writers()).toEqual([{ by_id: CAPTAIN }]);
    await inServer((_, sql) => forgetScorer(sql, "t1", "ann"));
    expect(await writers()).toEqual([{ by_id: "" }]);
  });

  it("never mixes two games' lists when they are merged", async () => {
    await save(THREE);
    const lists = () =>
      inServer((_, sql) =>
        sql
          .exec(
            "SELECT game_id, COUNT(*) AS n FROM night_goals GROUP BY game_id",
          )
          .toArray(),
      );
    await inServer((_, sql) => {
      sql.exec(
        "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, created_at, updated_at) SELECT 'g2', team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, 0, 0 FROM games WHERE id = 'g1'",
      );
      runGameMerged(sql, "g1", "g2", NOW());
    });
    expect(await lists()).toEqual([{ game_id: "g2", n: 3 }]);
    await inServer((_, sql) => {
      sql.exec(
        "INSERT INTO night_goals (game_id, seq, scorer_id, by_id, at) VALUES ('g1', 1, 'cy', 't', 0)",
      );
      runGameMerged(sql, "g1", "g2", NOW());
    });
    expect(await lists()).toEqual([{ game_id: "g2", n: 3 }]);
  });
});
