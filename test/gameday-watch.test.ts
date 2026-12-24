import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "../src/settings";
import type { DivisionSkater } from "../src/team/league/division";
import { teamModule } from "../src/team/module";
import { topWatch } from "../src/team/watch";
import { registerDivisionFake } from "./division-fake";
import { guildId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
let unregister = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
  unregister = registerDivisionFake();
});
afterAll(() => {
  restore();
  unregister();
});

const skater = (
  name: string,
  games: number,
  goals: number,
  assists: number,
): DivisionSkater => ({
  leagueTeamRef: "L2",
  playerRef: name,
  name,
  games,
  goals,
  assists,
  points: goals + assists,
  pim: 0,
});

describe("topWatch", () => {
  it("orders by points per game, then points, goals and name", () => {
    const rows = [
      skater("Dee", 10, 3, 3), // 0.6
      skater("Abe", 5, 2, 1), // 0.6, fewer points
      skater("Cal", 10, 2, 4), // 0.6, same points, fewer goals than Dee
      skater("Bo", 10, 3, 3), // tie with Dee: name
      skater("Eve", 4, 4, 4), // 2.0
    ];
    expect(topWatch(rows).map((p) => p.name)).toEqual(["Eve", "Bo", "Dee"]);
    expect(topWatch(rows.slice(0, 3)).map((p) => p.name)).toEqual([
      "Dee",
      "Cal",
      "Abe",
    ]);
  });

  it("needs three games and a point, and returns fewer than three when that is all there is", () => {
    const rows = [
      skater("Two", 2, 5, 5),
      skater("Zero", 9, 0, 0),
      skater("Ok", 3, 1, 0),
    ];
    expect(topWatch(rows)).toEqual([
      { name: "Ok", games: 3, goals: 1, assists: 0, points: 1, number: null },
    ]);
  });

  it("is empty with no qualifying rows and returns only published figures", () => {
    expect(topWatch([])).toEqual([]);
    expect(topWatch([skater("Two", 2, 5, 5)])).toEqual([]);
    expect(Object.keys(topWatch([skater("A", 3, 1, 1)])[0] ?? {})).toEqual([
      "name",
      "games",
      "goals",
      "assists",
      "points",
      "number",
    ]);
  });
});

const teamRole = "100000000000000031";
const captainRole = "100000000000000041";
const actor = (id: string, name: string, roles: string[]): Actor => ({
  id,
  name,
  roles,
  permissions: "0",
});
const captain = actor("100000000000000201", "Cap", [teamRole, captainRole]);
const player = actor("100000000000000203", "Skater", [teamRole]);
const START = Date.parse("2030-01-05T20:00:00Z") / 1000;

const inServer = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
) =>
  runInDurableObject(workshop(), (_, state) =>
    run(state.storage.sql, state.storage),
  );

let games = 0;
/** A team linked to the league with an opponent, `L2`, in division `A`; our own players are in the same rows under `L1`. */
async function seed(
  opts: { linked?: boolean; opponentRows?: boolean } = {},
): Promise<string> {
  const { linked = true, opponentRows = true } = opts;
  await workshop().bootstrap(guildId);
  return inServer((sql, storage) => {
    sql.exec("INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue')");
    sql.exec(
      "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    for (const [who, person] of [
      [captain, "cap"],
      [player, "me"],
    ] as const) {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name) VALUES (?, ?)",
        person,
        who.name,
      );
      sql.exec(
        "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        person,
        JSON.stringify(who.roles),
      );
    }
    storage.kv.put("guild-id", guildId);
    const stored = storage.kv.get<object>("settings") ?? {};
    storage.kv.put("settings", {
      ...stored,
      timeZone: "America/Los_Angeles",
      captainRoleId: captainRole,
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
    storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    sql.exec("DELETE FROM team_league_sources");
    sql.exec("DELETE FROM league_teams");
    sql.exec("DELETE FROM division_skaters");
    if (linked)
      sql.exec(
        "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES ('t1', 'divfake', 'm', 0)",
      );
    for (const [ref, name] of [
      ["L1", "Blue"],
      ["L2", "Red"],
      ["L3", "Green"],
    ])
      sql.exec(
        "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, division, seen_at) VALUES ('divfake', 'lg', 's1', ?, ?, 'A', 0)",
        ref,
        name,
      );
    const rows: [string, string, number, number, number][] = [
      ["L1", "Ours Star", 10, 20, 20],
      ["L2", "Opp One", 10, 5, 5],
      ["L2", "Opp Two", 8, 6, 2],
      ["L2", "Opp Three", 9, 3, 3],
      ["L2", "Opp Four", 10, 1, 2],
      ["L2", "Opp Rookie", 2, 9, 9],
      ["L3", "Other Team", 10, 30, 30],
    ];
    if (opponentRows)
      for (const [team, name, gp, g, a] of rows)
        sql.exec(
          "INSERT INTO division_skaters (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref, name, games, goals, assists, points, fetched_at) VALUES ('divfake', 'lg', 's1', 'A', ?, ?, ?, ?, ?, ?, ?, 0)",
          team,
          name,
          name,
          gp,
          g,
          a,
          g + a,
        );
    const id = `wg${++games}`;
    sql.exec(
      `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, opponent_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, ?, ?, 'L2', ?, ?, 'America/Los_Angeles', '2030-01-05', '12:00', 'Red', 'league', 'scheduled', 0, 0)`,
      id,
      ...(linked
        ? ["divfake", "lg", "s1", `gr${games}`]
        : [null, null, null, null]),
      START,
      START + 3600,
    );
    return id;
  });
}
const watchOf = async (who: Actor, id: string) =>
  ((await workshop().gamedayGame(who, id, null)).game as { watch: unknown })
    .watch;

describe("Game Day game read: watch", () => {
  it("carries the opponent's top three, and never our own players", async () => {
    const id = await seed();
    const watch = await watchOf(captain, id);
    expect(watch).toEqual([
      {
        name: "Opp One",
        games: 10,
        goals: 5,
        assists: 5,
        points: 10,
        number: null,
      },
      {
        name: "Opp Two",
        games: 8,
        goals: 6,
        assists: 2,
        points: 8,
        number: null,
      },
      {
        name: "Opp Three",
        games: 9,
        goals: 3,
        assists: 3,
        points: 6,
        number: null,
      },
    ]);
    expect(JSON.stringify(watch)).not.toMatch(/Ours Star|Other Team/);
  });

  it("gives a watched player's number when the league roster has it", async () => {
    const id = await seed();
    await inServer((sql) =>
      sql.exec(
        "INSERT OR REPLACE INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, first_seen, last_seen) VALUES ('divfake', 'lg', 's1', 'L2', 'Opp One', '10', 0, 0)",
      ),
    );
    expect(await watchOf(captain, id)).toMatchObject([
      { name: "Opp One", number: "10" },
      { name: "Opp Two", number: null },
      { name: "Opp Three", number: null },
    ]);
  });

  it("is empty with no league link and with no rows for the opponent", async () => {
    expect(await watchOf(captain, await seed({ linked: false }))).toEqual([]);
    expect(await watchOf(captain, await seed({ opponentRows: false }))).toEqual(
      [],
    );
  });

  it("is not on the Player app game read, and a repeat read changes nothing", async () => {
    const id = await seed();
    const read = await workshop().teamGame(captain, id);
    expect(JSON.stringify(read)).not.toMatch(/"watch"|Opp One/);
    const refused = await workshop().gamedayGame(player, id, null);
    expect(JSON.stringify(refused)).not.toMatch(/"watch"|Opp One/);
    const tables = () =>
      inServer((sql) =>
        sql
          .exec<{ n: number }>(
            "SELECT (SELECT COUNT(*) FROM division_skaters) + (SELECT COUNT(*) FROM games) + (SELECT SUM(gameday_revision) FROM games) AS n",
          )
          .one(),
      );
    const before = await tables();
    const first = await workshop().gamedayGame(captain, id, null);
    const second = await workshop().gamedayGame(captain, id, null);
    expect(second).toEqual(first);
    expect(await tables()).toEqual(before);
  });
});

describe("Game Day game read: the last meetings", () => {
  const DAY = 86400;
  const meetings = async (id: string) =>
    (
      (await workshop().gamedayGame(captain, id, null)).game as {
        meetings?: { id: string; goalsFor: number; goalsAgainst: number }[];
      }
    ).meetings;
  const played = (
    id: string,
    days: number,
    over: Partial<{
      opponent_ref: string;
      status: string;
      goals_for: number | null;
      archived_at: number;
    }> = {},
  ) =>
    inServer((sql) => {
      const row = {
        opponent_ref: "L2",
        status: "final",
        goals_for: 4 as number | null,
        archived_at: null as number | null,
        ...over,
      };
      sql.exec(
        `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, opponent_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, goals_for, goals_against, archived_at, created_at, updated_at)
         VALUES (?, 't1', 'divfake', 'lg', 's0', ?, ?, ?, ?, 'America/Los_Angeles', '2029-12-01', '12:00', 'Red', 'league', ?, ?, ?, ?, 0, 0)`,
        id,
        id,
        row.opponent_ref,
        START - days * DAY,
        START - days * DAY + 3600,
        row.status,
        row.goals_for,
        row.goals_for === null ? null : 2,
        row.archived_at,
      );
    });

  it("gives only that opponent's finals, newest first", async () => {
    const id = await seed();
    await played("m-old", 60);
    await played("m-new", 7);
    await played("m-other", 5, { opponent_ref: "L3" });
    await played("m-off", 4, { status: "cancelled" });
    await played("m-bare", 3, { goals_for: null });
    await played("m-gone", 2, { archived_at: 1 });
    await played("m-oldest", 90);
    await played("m-past", 120);
    const found = await meetings(id);
    expect(found?.map((row) => row.id)).toEqual(["m-new", "m-old", "m-oldest"]);
    expect(found?.[0]).toMatchObject({ goalsFor: 4, goalsAgainst: 2 });
  });

  it("gives nothing for an opponent known by name alone", async () => {
    const id = await seed({ linked: false });
    expect(await meetings(id)).toEqual([]);
  });
});
