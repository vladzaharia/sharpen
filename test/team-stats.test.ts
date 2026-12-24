import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { confirm } from "../src/core/links";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { Profiles } from "../src/profiles";
import { reliability } from "../src/team/reliability";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import {
  gameStats,
  lastGames,
  leaders,
  myStats,
  playerStats,
  savePct,
} from "../src/team/stats";
import { namespace } from "./helpers";

const roles = { captainRoleId: "cap", alternateRoleId: "alt" };
const SEASON = "khl:L1:S1";
let sequence = 0;
let games = 0;

type Ctx = {
  sql: SqlStorage;
  blue: string;
  member: (id: string, held: string[]) => string;
  game: (status?: string, startsAt?: number) => string;
  line: (
    gameId: string,
    ref: string,
    values: Record<string, string | number | null>,
  ) => void;
  link: (personId: string, ref: string) => void;
};

async function inServer<T>(run: (ctx: Ctx) => T): Promise<T> {
  return runInDurableObject(
    namespace().getByName(`team-stats-${sequence++}`),
    async (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const sql = state.storage.sql;
      const profiles = new Profiles(sql);
      const blue = profiles.saveTeam({ name: "Blue Team" });
      confirm(sql, "team-role", blue, "b", "admin");
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('khl', 'L1', 'S1', 0, 1)",
      );
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', 'L1', 'S1', 'ours', 't', 1)",
        blue,
      );
      const member = (id: string, held: string[]) => {
        profiles.ensure({ id, name: id, roles: held, permissions: "0" });
        return sql
          .exec<{ person_id: string }>(
            "SELECT person_id FROM profiles WHERE discord_id = ?",
            id,
          )
          .one().person_id;
      };
      const game = (status = "final", startsAt = 1000) => {
        const id = `game-${games++}`;
        sql.exec(
          `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
           VALUES (?, ?, 'khl', 'L1', 'S1', ?, ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'league', ?, 0, 0)`,
          id,
          blue,
          id,
          startsAt,
          startsAt + 3600,
          status,
        );
        return id;
      };
      const line = (
        gameId: string,
        ref: string,
        values: Record<string, string | number | null>,
      ) => {
        const row = {
          sheet_name: ref,
          league_team_ref: "ours",
          goalie: 0,
          goals: 0,
          assists: 0,
          pim: 0,
          ...values,
        };
        sql.exec(
          `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, source, sheet_hash, fetched_at, ${Object.keys(row).join(", ")})
           VALUES ('khl', 'L1', ?, ?, 'league', 'h', 0, ${Object.keys(row)
             .map(() => "?")
             .join(", ")})`,
          gameId,
          ref,
          ...Object.values(row),
        );
      };
      const link = (personId: string, ref: string) =>
        sql.exec(
          "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', 'L1', ?, 't', 1)",
          personId,
          ref,
        );
      return run({ sql, blue, member, game, line, link });
    },
  );
}

describe("stats", () => {
  it("formats save percentage and leaves it empty without shots", () => {
    expect(savePct(28, 30)).toBe(".933");
    expect(savePct(0, 0)).toBeNull();
  });

  it("sums a skater and a goalie, with a shutout only for the sole goalie", () =>
    inServer(({ sql, member, game, line, link }) => {
      const skater = member("1", ["b"]);
      const goalie = member("2", ["b"]);
      link(skater, "s1");
      link(goalie, "g1");
      const first = game();
      const second = game("final", 2000);
      line(first, "s1", { goals: 2, assists: 1, pim: 4 });
      line(second, "s1", { goals: 0, assists: 1, pim: 2 });
      line(first, "g1", {
        goalie: 1,
        shots_against: 20,
        saves: 20,
        goals_against: 0,
        minutes: "60:00",
      });
      line(second, "g1", {
        goalie: 1,
        shots_against: 10,
        saves: 8,
        goals_against: 2,
        minutes: "60:00",
      });
      const mine = myStats(sql, skater);
      expect(mine).toMatchObject({
        games: 2,
        goals: 2,
        assists: 2,
        points: 4,
        pim: 6,
        goalieGames: 0,
      });
      expect(myStats(sql, goalie)).toMatchObject({
        games: 0,
        goalieGames: 2,
        saves: 28,
        shotsAgainst: 30,
        goalsAgainst: 2,
        savePct: ".933",
        shutouts: 1,
      });
      // A goalie line with no shots and no minutes is a skater game.
      const third = game("final", 3000);
      line(third, "g1", { goalie: 1, shots_against: 0, minutes: "0:00" });
      expect(myStats(sql, goalie)).toMatchObject({ games: 1, goalieGames: 2 });
      // Two goalies share the game: no shutout.
      const fourth = game("final", 4000);
      line(fourth, "g1", {
        goalie: 1,
        shots_against: 5,
        saves: 5,
        goals_against: 0,
        minutes: "30:00",
      });
      line(fourth, "g2", {
        goalie: 1,
        shots_against: 5,
        saves: 5,
        goals_against: 0,
        minutes: "30:00",
      });
      expect(myStats(sql, goalie).shutouts).toBe(1);
    }));

  it("teammate never sees PIM", () =>
    inServer(({ sql, blue, member, game, line, link }) => {
      const player = member("1", ["b"]);
      const teammate = member("2", ["b"]);
      const cap = member("3", ["b", "cap"]);
      const alt = member("4", ["b", "alt"]);
      const outsider = member("5", ["cap"]);
      link(player, "s1");
      line(game(), "s1", { goals: 1, pim: 4 });
      const view = (viewer: string) =>
        playerStats(sql, viewer, player, {}, roles).teams[0];
      expect(view(teammate)?.line).not.toHaveProperty("pim");
      expect(view(teammate)).not.toHaveProperty("reliability");
      expect(view(outsider)?.line).not.toHaveProperty("pim");
      expect(view(teammate)?.line.goals).toBe(1);
      for (const viewer of [player, cap, alt]) {
        expect(view(viewer)?.line.pim).toBe(4);
        expect(view(viewer)?.reliability).toBeDefined();
      }
      expect(view(player)?.teamId).toBe(blue);
    }));

  it("lists every team the player is on, with zeros for a team without sheet lines", () =>
    inServer(({ sql, blue, member, game, line, link }) => {
      const player = member("1", ["b", "p"]);
      const purpleId = new Profiles(sql).saveTeam({ name: "Purple Team" });
      confirm(sql, "team-role", purpleId, "p", "admin");
      link(player, "s1");
      line(game(), "s1", { goals: 2 });
      const stats = playerStats(sql, player, player, {}, roles);
      expect(stats.teams.map((t) => t.teamId).sort()).toEqual(
        [blue, purpleId].sort(),
      );
      const purple = stats.teams.find((t) => t.teamId === purpleId);
      expect(purple?.line).toMatchObject({
        games: 0,
        goals: 0,
        points: 0,
        pim: 0,
      });
      expect(purple?.reliability).toEqual({
        answered: 0,
        of: 0,
        noShows: 0,
        played: 0,
      });
      expect(stats.teams.find((t) => t.teamId === blue)?.line.goals).toBe(2);
    }));

  it("names a linked line by the person and an unlinked one by the sheet", () =>
    inServer(({ sql, member, game, line, link }) => {
      const player = member("1", ["b"]);
      link(player, "s1");
      const id = game();
      line(id, "s1", { sheet_name: "Jane Doe", goals: 2 });
      line(id, "name:zed", { sheet_name: "Zed", goals: 1, pim: 2 });
      line(id, "g9", {
        sheet_name: "Dee",
        goalie: 1,
        shots_against: 10,
        saves: 9,
        goals_against: 1,
      });
      line(id, "theirs", {
        sheet_name: "Opponent",
        league_team_ref: "them",
        goals: 9,
      });
      const stats = gameStats(sql, id);
      expect(stats.skaters).toEqual([
        // Linked: the Discord name, as everywhere. Unlinked: the sheet's own.
        { personId: player, name: "1", g: 2, a: 0, p: 2 },
        { personId: null, name: "Zed", g: 1, a: 0, p: 1 },
      ]);
      expect(stats.goalies).toEqual([
        { personId: null, name: "Dee", saves: 9, savePct: ".900" },
      ]);
      expect(gameStats(sql, id, { pim: true }).skaters[1]?.pim).toBe(2);
      // An unlinked line counts for nobody.
      const team = sql
        .exec<{ team_id: string }>("SELECT team_id FROM games WHERE id = ?", id)
        .one().team_id;
      expect(leaders(sql, team, SEASON).points).toHaveLength(1);
    }));

  it("leaders returns every qualifying player, uncapped", () =>
    inServer(({ sql, blue, member, game, line, link }) => {
      const id = game();
      for (let i = 0; i < 12; i++) {
        const p = member(`m${i}`, ["b"]);
        link(p, `r${i}`);
        line(id, `r${i}`, { goals: 1 });
      }
      const top = leaders(sql, blue, SEASON);
      expect(top.points).toHaveLength(12);
    }));

  it("counts points in a row from three, and a game without one resets it", () =>
    inServer(({ sql, blue, member, game, line, link }) => {
      link(member("hot", ["b"]), "hot");
      link(member("cold", ["b"]), "cold");
      for (let day = 1; day <= 4; day++) {
        const id = game("final", day * 100_000);
        line(id, "hot", { goals: 1 });
        line(id, "cold", { assists: day === 2 ? 0 : 1 });
      }
      const rows = leaders(sql, blue, SEASON).points;
      expect(rows.find((row) => row.name === "hot")?.streak).toBe(4);
      // Two since the pointless game: not shown.
      expect(rows.find((row) => row.name === "cold")?.streak).toBeUndefined();
    }));

  it("leaders rank points and goalies, lists last games, and ignores a season not started", () =>
    inServer(({ sql, blue, member, game, line, link }) => {
      const a = member("1", ["b"]);
      const b = member("2", ["b"]);
      link(a, "a");
      link(b, "b");
      line(game(), "a", { goals: 1 });
      line(game("final", 2000), "a", { goals: 1, assists: 1 });
      line(game("final", 3000), "b", { goals: 1 });
      const top = leaders(sql, blue, SEASON);
      expect(top.points.map((row) => [row.personId, row.points])).toEqual([
        [a, 3],
        [b, 1],
      ]);
      expect(lastGames(sql, a, 1)).toMatchObject([
        { startsAt: 2000, goals: 1, assists: 1, points: 2, opponent: "Wolves" },
      ]);
      expect(lastGames(sql, a)).toHaveLength(2);
      expect(myStats(sql, a, { seasonId: SEASON }).goals).toBe(2);
      expect(myStats(sql, a, { seasonId: "khl:L1:S2" }).goals).toBe(0);
      sql.exec("UPDATE league_seasons SET started_at = NULL");
      expect(myStats(sql, a).goals).toBe(0);
    }));
});

describe("reliability", () => {
  it("counts answers before the start, no-shows while In, and roll-call games", () =>
    inServer(({ sql, blue, member, game }) => {
      const player = member("1", ["b"]);
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 't', 0)",
        blue,
        player,
      );
      const answered = (id: string, at: number, status = "in") => {
        sql.exec(
          "INSERT INTO availability_log (game_id, person_id, status, timing, source, set_by, at) VALUES (?, ?, ?, 'on_time', 'card', ?, ?)",
          id,
          player,
          status,
          player,
          at,
        );
        sql.exec(
          "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, ?, ?, 'card', ?, ?, ?)",
          id,
          player,
          status,
          player,
          at,
          at,
        );
      };
      const mark = (id: string, status: string) =>
        sql.exec(
          "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at) VALUES (?, ?, ?, 'roll-call', 't', 0)",
          id,
          player,
          status,
        );
      const one = game("final", 1000);
      const two = game("final", 2000);
      const three = game("final", 3000);
      game("scheduled", 4000);
      answered(one, 500);
      answered(two, 2500); // after the start: not answered in time
      mark(one, "here");
      mark(two, "no_show");
      mark(three, "late");
      expect(reliability(sql, player, blue)).toEqual({
        answered: 1,
        of: 3,
        noShows: 1,
        played: 3,
      });
      expect(reliability(sql, player)).toEqual({
        answered: 1,
        of: 3,
        noShows: 1,
        played: 3,
      });
    }));
});

describe("archived seasons and role members", () => {
  it("keeps stats and reliability of a game after its season is archived", () =>
    inServer(({ sql, blue, member, game, line, link }) => {
      const player = member("1", ["b"]);
      link(player, "s1");
      const played = game("final", 1000);
      line(played, "s1", { goals: 3 });
      sql.exec("UPDATE games SET archived_at = 5000");
      expect(myStats(sql, player, { seasonId: SEASON }).goals).toBe(3);
      expect(reliability(sql, player, blue, SEASON).of).toBe(1);
    }));

  it("counts a final game a role member never answered", () =>
    inServer(({ sql, blue, member, game }) => {
      const player = member("1", ["b"]);
      game("final", 1000);
      game("final", 2000);
      expect(reliability(sql, player, blue)).toMatchObject({
        answered: 0,
        of: 2,
      });
      expect(reliability(sql, player, blue, "khl:L1:S2").of).toBe(0);
    }));
});
