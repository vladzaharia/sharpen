import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import { addGame, type Who } from "../src/team/games";
import { uploadFile } from "../src/team/league/jobs";
import { parseScheduleCsv } from "../src/team/league/sources/khl/khl";
import { applyBatch, decideReview } from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { myStats } from "../src/team/stats";
import schedule from "./fixtures/khl/schedule_export.sample.csv?raw";
import { namespace } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const ZONE = "America/Los_Angeles";
const NOW = Date.UTC(2026, 11, 9, 12) / 1000;
const LEAGUE = "9941";
const SEASON = "S1";
const OURS = "990001";
const manager: Who = {
  access: { manager: true },
  actorId: "m",
  rank: () => null,
};
const SHEET = [
  "player,Ann Lee,7,2,1,4",
  "player,Bo Kim,9,0,1,0",
  "goal,1,5:00,Ann Lee,Bo Kim",
  "goal,2,9:30,Ann Lee",
].join("\n");

const HEADER = schedule.split("\n")[0] as string;
/** A second opponent lets the parser tell our side. */
const row = (ref: string, date: string, time: string, opponent: string) =>
  [
    "",
    `"${date}"`,
    time,
    "",
    "",
    "North Rink",
    opponent,
    "",
    "Ice Owls",
    "",
    "Division 7C",
    "Division 7C",
    `https://krakenhockey.example/scoresheet/${ref}`,
    `https://krakenhockey.example/game/${ref}/preview`,
    "",
    "",
    "",
  ].join(",");
const leagueGames = (...games: [string, string, string, string][]) =>
  parseScheduleCsv(
    [
      HEADER,
      ...games.map((g) => row(...g)),
      row("889999", "Mar 7, 2027", "3:00 PM", "Pine Hawks"),
    ].join("\n"),
    { seasonRef: SEASON, leagueTeamRef: OURS },
  );

type Ctx = {
  core: Core;
  sql: SqlStorage;
  team: string;
};
let sequence = 0;
const setup = (sql: SqlStorage) => {
  const team = new Profiles(sql).saveTeam({ name: "Ice Owls" });
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', ?, ?, ?, 'm', ?)",
    team,
    LEAGUE,
    SEASON,
    OURS,
    NOW,
  );
  return team;
};
async function inServer<T>(
  body: (ctx: Ctx) => T,
  name = `manual-sheet-${sequence++}`,
) {
  return runInDurableObject(namespace().getByName(name), async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sql = state.storage.sql;
    const existing = sql
      .exec<{ id: string }>("SELECT id FROM teams LIMIT 1")
      .toArray()[0]?.id;
    return body({
      core: { storage: state.storage },
      sql,
      team: existing ?? setup(sql),
    });
  });
}
const manual = (ctx: Ctx, time = "15:30", opponent = "Night Ferns") =>
  addGame(ctx.sql, manager, ZONE, NOW, {
    teamId: ctx.team,
    date: "2027-01-03",
    time,
    opponent,
  }).id;
const upload = (ctx: Ctx, gameId: string) =>
  uploadFile(
    ctx.core,
    manager,
    { teamId: ctx.team, kind: "sheet", gameId, text: SHEET },
    NOW * 1000,
  );
const adopt = (ctx: Ctx, at = NOW) =>
  applyBatch(
    ctx.core,
    {
      kind: "schedule-check",
      seasonRef: SEASON,
      provider: "khl",
      leagueRef: LEAGUE,
    },
    leagueGames(["880001", "Jan 3, 2027", "3:00 PM", "Night Ferns"]),
    at,
  );
const lines = (sql: SqlStorage) =>
  sql
    .exec(
      "SELECT provider, league_ref, game_ref, player_ref, league_team_ref, source FROM game_player_stats ORDER BY player_ref",
    )
    .toArray();
const goals = (sql: SqlStorage) =>
  sql
    .exec(
      "SELECT provider, league_ref, game_ref, seq, league_team_ref, source FROM game_goals ORDER BY seq",
    )
    .toArray();
const count = (sql: SqlStorage, table: string) =>
  sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n;

describe("a game sheet for a hand-made game", () => {
  it("is kept under local keys with no league link and no league players", async () => {
    await inServer((ctx) => {
      ctx.sql.exec("DELETE FROM team_league_links");
      const id = manual(ctx);
      const result = upload(ctx, id);
      expect(result.complete).toBe(true);
      expect(lines(ctx.sql)).toEqual([
        {
          provider: "team",
          league_ref: ctx.team,
          game_ref: id,
          player_ref: "name:ann lee",
          league_team_ref: ctx.team,
          source: "upload",
        },
        expect.objectContaining({ player_ref: "name:bo kim" }),
      ]);
      expect(goals(ctx.sql)).toHaveLength(2);
      expect(count(ctx.sql, "league_players")).toBe(0);
      const hash = () =>
        ctx.sql
          .exec("SELECT DISTINCT sheet_hash FROM game_player_stats")
          .toArray();
      const before = hash();
      upload(ctx, id);
      expect(hash()).toEqual(before);
      expect(count(ctx.sql, "game_player_stats")).toBe(2);
    });
  });

  it("refuses another team's game", async () => {
    await inServer((ctx) => {
      const other = new Profiles(ctx.sql).saveTeam({ name: "Orcas" });
      const id = addGame(ctx.sql, manager, ZONE, NOW, {
        teamId: other,
        date: "2027-01-03",
        time: "15:30",
      }).id;
      expect(() => upload(ctx, id)).toThrow("Choose a game.");
    });
  });
});

describe("a league game adopting a hand-made game", () => {
  it("re-keys the sheet once, counts its stats once, and survives a replay and a restart", async () => {
    const name = `manual-sheet-restart-${sequence++}`;
    const id = await inServer((ctx) => {
      const id = manual(ctx);
      upload(ctx, id);
      expect(adopt(ctx).adopted).toEqual([id]);
      return id;
    }, name);
    await evictDurableObject(namespace().getByName(name));
    await inServer((ctx) => {
      const expected = {
        provider: "khl",
        league_ref: LEAGUE,
        game_ref: "880001",
        league_team_ref: OURS,
        source: "upload",
      };
      expect(lines(ctx.sql)).toEqual([
        expect.objectContaining({ ...expected, player_ref: "name:ann lee" }),
        expect.objectContaining({ ...expected, player_ref: "name:bo kim" }),
      ]);
      expect(goals(ctx.sql)).toEqual([
        expect.objectContaining({ ...expected, seq: 1 }),
        expect.objectContaining({ ...expected, seq: 2 }),
      ]);
      // Delivered again: nothing moves or doubles.
      expect(adopt(ctx, NOW + 60).adopted).toEqual([]);
      expect(count(ctx.sql, "game_player_stats")).toBe(2);
      expect(count(ctx.sql, "game_goals")).toBe(2);
      ctx.sql.exec(
        "INSERT OR IGNORE INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', ?, ?, 0)",
        LEAGUE,
        SEASON,
      );
      ctx.sql.exec(
        "UPDATE league_seasons SET started_at = 1, started_by = 'm' WHERE season_ref = ?",
        SEASON,
      );
      ctx.sql.exec("INSERT INTO people (id, name) VALUES ('ann', 'Ann Lee')");
      ctx.sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('ann', 'khl', ?, 'name:ann lee', 'm', 0)",
        LEAGUE,
      );
      expect(
        ctx.sql.exec("SELECT id FROM games WHERE id = ?", id).toArray(),
      ).toHaveLength(1);
      expect(myStats(ctx.sql, "ann")).toMatchObject({
        games: 1,
        goals: 2,
        assists: 1,
        pim: 4,
      });
    }, name);
  });

  it("re-keys on a merge into a league game, and keeps the league's own sheet when it is already in", async () => {
    await inServer((ctx) => {
      const early = manual(ctx, "10:00");
      const late = manual(ctx, "20:00", "Moss Giants");
      upload(ctx, late);
      const result = adopt(ctx);
      const held = ctx.sql
        .exec<{ id: string }>(
          "SELECT id FROM league_review WHERE kind = 'adopt'",
        )
        .one();
      expect(result.adopted).toEqual([]);
      expect(early).not.toBe(late);
      decideReview(ctx.sql, manager, NOW + 60, held.id, "apply", late);
      expect(lines(ctx.sql)).toEqual([
        expect.objectContaining({
          provider: "khl",
          game_ref: "880001",
          league_team_ref: OURS,
        }),
        expect.objectContaining({ provider: "khl", game_ref: "880001" }),
      ]);
      expect(count(ctx.sql, "game_goals")).toBe(2);
    });
    await inServer((ctx) => {
      const id = manual(ctx);
      upload(ctx, id);
      ctx.sql.exec(
        `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, source, sheet_hash, fetched_at)
         VALUES ('khl', ?, '880001', '555', ?, 'Cy Ray', 'league', 'h', 0)`,
        LEAGUE,
        OURS,
      );
      adopt(ctx);
      expect(lines(ctx.sql)).toEqual([
        expect.objectContaining({ player_ref: "555", source: "league" }),
      ]);
    });
  });
});
