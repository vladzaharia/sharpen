import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import { guildId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => {
  restore();
  vi.useRealTimers();
});

const teamRole = "100000000000000031";
const otherRole = "100000000000000032";
const managerRole = "100000000000000043";
const actor = (id: string, name: string, roles: string[]): Actor => ({
  id,
  name,
  roles,
  permissions: "0",
});
const manager = actor("100000000000000205", "Boss", [managerRole]);
const HOUR = 3600;
// Game ids are UUIDs: the post lookup reads 36 characters.
const SOON = "s".repeat(36);
const at = (iso: string) => Date.parse(iso) / 1000;

const inServer = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
) =>
  runInDurableObject(workshop(), (_, state) =>
    run(state.storage.sql, state.storage),
  );

async function seed(teams: [string, string, string][]) {
  await workshop().bootstrap(guildId);
  await inServer((sql, storage) => {
    sql.exec("DELETE FROM availability");
    sql.exec("DELETE FROM games");
    sql.exec("DELETE FROM team_roles");
    sql.exec("DELETE FROM teams");
    sql.exec("DELETE FROM profiles");
    sql.exec("DELETE FROM people");
    for (const [id, name, role] of teams) {
      sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", id, name);
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        id,
        role,
      );
    }
    storage.kv.put("guild-id", guildId);
    storage.kv.put("settings", {
      ...(storage.kv.get<object>("settings") ?? {}),
      timeZone: "America/Los_Angeles",
      managerRoleIds: [managerRole],
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
    storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
  });
}
const person = (id: string, role: string) =>
  inServer((sql) => {
    sql.exec("INSERT INTO people (id, name, number) VALUES (?, ?, '')", id, id);
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
      `d-${id}`,
      id,
      JSON.stringify([role]),
    );
  });
const game = (id: string, team: string, startsAt: number, date: string) =>
  inServer((sql) =>
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, rink, locker_room, jersey, source, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'America/Los_Angeles', ?, '21:30', 'Wolves', 'Rink 2', '3', 'dark', 'manual', 'scheduled', 0, 0)`,
      id,
      team,
      startsAt,
      startsAt + HOUR,
      date,
    ),
  );

describe("overview games", () => {
  it("is empty on a server with no games", async () => {
    await seed([["t1", "Blue Team", teamRole]]);
    vi.setSystemTime(at("2030-01-01T20:00:00Z") * 1000);
    expect(await workshop().teamOverviewGames(manager)).toEqual({
      today: "2030-01-01",
      teams: [
        {
          id: "t1",
          name: "Blue Team",
          logo: null,
          color: "#C3E8DE",
          noChannel: false,
        },
      ],
      unscored: [],
      games: [],
      likely: [],
    });
  });

  it("tells a manager alone which played games lack a score and which team has no channel", async () => {
    await seed([
      ["t1", "Blue Team", teamRole],
      ["t2", "Red Team", otherRole],
    ]);
    vi.setSystemTime(at("2030-01-20T20:00:00Z") * 1000);
    await game("played", "t1", at("2030-01-19T05:30:00Z"), "2030-01-18");
    await game("scored", "t1", at("2030-01-18T05:30:00Z"), "2030-01-17");
    await game("off", "t1", at("2030-01-17T05:30:00Z"), "2030-01-16");
    await game("old", "t1", at("2030-01-02T05:30:00Z"), "2030-01-01");
    await game("league", "t1", at("2030-01-20T05:30:00Z"), "2030-01-19");
    await game(SOON, "t1", at("2030-01-21T05:30:00Z"), "2030-01-20");
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET goals_for = 3, goals_against = 1, result_source = 'ca' WHERE id = 'scored'",
      );
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = 'off'");
      sql.exec("UPDATE games SET source = 'league' WHERE id = 'league'");
    });
    const view = await workshop().teamOverviewGames(manager);
    expect(view.unscored).toEqual([
      {
        id: "played",
        teamId: "t1",
        opponent: "Wolves",
        startsAt: at("2030-01-19T05:30:00Z"),
      },
    ]);
    // Only a team with a game coming up needs somewhere to post it.
    expect(view.teams.map((team) => [team.id, team.noChannel])).toEqual([
      ["t1", true],
      ["t2", false],
    ]);
    // The league had its day.
    vi.setSystemTime(at("2030-01-21T20:00:00Z") * 1000);
    const later = await workshop().teamOverviewGames(manager);
    expect(later.unscored.map((row) => row.id)).toEqual([
      SOON,
      "league",
      "played",
    ]);
    const captain = actor("d-cap", "Cap", [teamRole]);
    await person("cap", teamRole);
    const seen = await workshop()
      .teamOverviewGames(captain)
      .catch(() => null);
    expect(seen?.unscored ?? []).toEqual([]);
    expect(seen?.teams.some((team) => team.noChannel) ?? false).toBe(false);
  });

  it("answers a server with more teams than a query takes values", async () => {
    await seed(
      Array.from({ length: 120 }, (_, n) => [
        `t${n}`,
        `Team ${n}`,
        `2${String(n).padStart(17, "0")}`,
      ]),
    );
    vi.setSystemTime(at("2030-01-20T20:00:00Z") * 1000);
    await game("played", "t119", at("2030-01-19T05:30:00Z"), "2030-01-18");
    await game(SOON, "t119", at("2030-01-21T05:30:00Z"), "2030-01-20");
    const view = await workshop().teamOverviewGames(manager);
    expect(view.teams).toHaveLength(120);
    expect(view.unscored.map((row) => row.id)).toEqual(["played"]);
    expect(view.games.map((row) => row.id)).toEqual([SOON]);
  });

  it("reads two teams: counts, lineup and failed posts, soonest first", async () => {
    await seed([
      ["t1", "Blue Team", teamRole],
      ["t2", "Red Team", otherRole],
    ]);
    vi.setSystemTime(at("2030-01-01T20:00:00Z") * 1000);
    await person("a", teamRole);
    await person("b", teamRole);
    await person("c", teamRole);
    await person("r", otherRole);
    await game("late", "t2", at("2030-01-03T05:30:00Z"), "2030-01-02");
    await game(SOON, "t1", at("2030-01-02T05:30:00Z"), "2030-01-01");
    await inServer((sql) => {
      for (const [who, status] of [
        ["a", "in"],
        ["b", "maybe"],
      ])
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, set_by, set_at, first_set_at, source) VALUES (?, ?, ?, ?, 0, 0, 'web')",
          SOON,
          who,
          status,
          who,
        );
      sql.exec(
        "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, message_id, active, attempts) VALUES (?, 'game-card', 'c', 1, 1, 1, 'team', NULL, 1, 2)",
        `game:${SOON}:card`,
      );
    });
    const view = await workshop().teamOverviewGames(manager);
    expect(view.teams.map((team) => team.name)).toEqual([
      "Blue Team",
      "Red Team",
    ]);
    expect(view.games.map((g) => g.id)).toEqual([SOON, "late"]);
    expect(view.games[0]).toMatchObject({
      teamId: "t1",
      date: "2030-01-01",
      time: "21:30",
      lockerRoom: "3",
      jersey: "dark",
      counts: { in: 1, maybe: 1, out: 0, noReply: 1 },
      lineup: null,
      postFailed: true,
    });
    expect(view.games[1]).toMatchObject({
      counts: { in: 0, maybe: 0, out: 0, noReply: 1 },
      postFailed: false,
    });
  });
});
