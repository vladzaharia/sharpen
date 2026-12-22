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
import { resultGame, sheetOf } from "../src/team/result";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { gameStats, myStats } from "../src/team/stats";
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
/** After the games of 3 January, when their sheets can be uploaded. */
const PLAYED = Date.UTC(2027, 0, 4, 12) / 1000;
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
const row = (
  ref: string,
  date: string,
  time: string,
  opponent: string,
  score: [string, string] = ["", ""],
) =>
  [
    "",
    `"${date}"`,
    time,
    "",
    "",
    "North Rink",
    opponent,
    score[0],
    "Ice Owls",
    score[1],
    "Division 7C",
    "Division 7C",
    `https://krakenhockey.example/scoresheet${score[0] ? "-complete" : ""}/${ref}`,
    `https://krakenhockey.example/game/${ref}/preview`,
    "",
    "",
    "",
  ].join(",");
const leagueGames = (
  ...games: [string, string, string, string, [string, string]?][]
) =>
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
    PLAYED * 1000,
  );
const adopt = (ctx: Ctx, at = NOW, score?: [string, string]) =>
  applyBatch(
    ctx.core,
    {
      kind: "schedule-check",
      seasonRef: SEASON,
      provider: "khl",
      leagueRef: LEAGUE,
    },
    leagueGames(["880001", "Jan 3, 2027", "3:00 PM", "Night Ferns", score]),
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

describe("who may upload for a hand-made game", () => {
  const who = (rank: string): Who => ({
    access: { manager: false },
    actorId: "x",
    rank: () => rank as never,
  });
  it("refuses a Player and allows an Alternate", async () => {
    await inServer((ctx) => {
      const id = manual(ctx);
      const send = (rank: string) =>
        uploadFile(
          ctx.core,
          who(rank),
          { teamId: ctx.team, kind: "sheet", gameId: id, text: SHEET },
          PLAYED * 1000,
        );
      expect(() => send("player")).toThrow(
        "Only a Captain or Alternate can upload a sheet.",
      );
      expect(count(ctx.sql, "game_player_stats")).toBe(0);
      expect(send("alternate").complete).toBe(true);
      expect(count(ctx.sql, "game_player_stats")).toBe(2);
    });
  });
});

const finish = (ctx: Ctx, id: string) => {
  ctx.sql.exec(
    "UPDATE games SET status = 'final', goals_for = 2, goals_against = 1 WHERE id = ?",
    id,
  );
  ctx.sql.exec(
    "INSERT OR IGNORE INTO people (id, name) VALUES ('ann', 'Ann Lee')",
  );
  ctx.sql.exec(
    "INSERT OR IGNORE INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, 'ann', 'm', 0)",
    ctx.team,
  );
};
const seen = (ctx: Ctx, id: string) => {
  const game = resultGame(ctx.sql, id);
  const sheet = game ? sheetOf(ctx.sql, game) : null;
  return {
    mine: myStats(ctx.sql, "ann"),
    page: {
      players: sheet ? [...sheet.players.keys()].sort() : [],
      goals: sheet?.goals.length ?? 0,
    },
    game: gameStats(ctx.sql, id).skaters.map((p) => p.personId),
  };
};

describe("a hand-made game's sheet is seen and counted", () => {
  it("shows in stats, the game page and the player's own stats before adoption and once after, through a replay and a restart", async () => {
    const name = `manual-sheet-seen-${sequence++}`;
    const { id, before } = await inServer((ctx) => {
      const id = manual(ctx);
      finish(ctx, id);
      upload(ctx, id);
      // The line names the team's player, so the person's stats count.
      expect(
        ctx.sql
          .exec(
            "SELECT person_id FROM game_player_stats WHERE player_ref = ?",
            "name:ann lee",
          )
          .one().person_id,
      ).toBe("ann");
      const before = seen(ctx, id);
      expect(before.mine).toMatchObject({
        games: 1,
        goals: 2,
        assists: 1,
        pim: 4,
      });
      expect(before.page).toEqual({
        players: ["name:ann lee", "name:bo kim"],
        goals: 2,
      });
      expect(before.game).toContain("ann");
      upload(ctx, id);
      expect(seen(ctx, id)).toEqual(before);
      // Only a game still to be played is adopted; the result comes after.
      ctx.sql.exec("UPDATE games SET status = 'scheduled' WHERE id = ?", id);
      return { id, before };
    }, name);
    await evictDurableObject(namespace().getByName(name));
    await inServer((ctx) => {
      expect(adopt(ctx).adopted).toEqual([id]);
      finish(ctx, id);
      ctx.sql.exec(
        "INSERT OR IGNORE INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', ?, ?, 0)",
        LEAGUE,
        SEASON,
      );
      ctx.sql.exec(
        "UPDATE league_seasons SET started_at = 1, started_by = 'm' WHERE season_ref = ?",
        SEASON,
      );
      expect(seen(ctx, id)).toEqual(before);
      adopt(ctx, NOW + 60);
      expect(seen(ctx, id)).toEqual(before);
    }, name);
    await evictDurableObject(namespace().getByName(name));
    await inServer((ctx) => {
      adopt(ctx, NOW + 120);
      expect(seen(ctx, id)).toEqual(before);
    }, name);
  });

  it("leaves a line unlinked when the shirt number conflicts with the player's", async () => {
    await inServer((ctx) => {
      ctx.sql.exec(
        "INSERT INTO people (id, name, number) VALUES ('ann', 'Ann Lee', '11')",
      );
      ctx.sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, 'ann', 'm', 0)",
        ctx.team,
      );
      upload(ctx, manual(ctx));
      expect(
        ctx.sql
          .exec(
            "SELECT person_id FROM game_player_stats WHERE person_id IS NOT NULL",
          )
          .toArray(),
      ).toEqual([]);
      ctx.sql.exec("UPDATE people SET number = '7' WHERE id = 'ann'");
      upload(ctx, manual(ctx, "16:30", "Moss Giants"));
      expect(
        ctx.sql
          .exec(
            "SELECT person_id FROM game_player_stats WHERE person_id IS NOT NULL",
          )
          .toArray(),
      ).toHaveLength(1);
    });
  });

  it("leaves a line unlinked when it matches nobody on the team", async () => {
    await inServer((ctx) => {
      const id = manual(ctx);
      upload(ctx, id);
      expect(
        ctx.sql
          .exec(
            "SELECT person_id FROM game_player_stats WHERE person_id IS NOT NULL",
          )
          .toArray(),
      ).toEqual([]);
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
      const result = adopt(ctx, NOW + 40 * 86400, ["2", "3"]);
      const held = ctx.sql
        .exec<{ id: string }>(
          "SELECT id FROM league_review WHERE kind = 'adopt'",
        )
        .one();
      expect(result.adopted).toEqual([]);
      expect(early).not.toBe(late);
      // Suspended only after the league game was recounted, so only the merge can count it.
      ctx.sql.exec("INSERT INTO people (id, name) VALUES ('p1', 'Skater')");
      ctx.sql.exec(
        "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at) VALUES ('s1', 'p1', ?, 'entered', 'active', '2026-12-01', 1, 'm', 0)",
        ctx.team,
      );
      ctx.sql.exec(
        "INSERT OR IGNORE INTO league_seasons (provider, league_ref, season_ref, discovered_at) VALUES ('khl', ?, ?, 0)",
        LEAGUE,
        SEASON,
      );
      ctx.sql.exec(
        "UPDATE league_seasons SET started_at = 1, started_by = 'm' WHERE season_ref = ?",
        SEASON,
      );
      ctx.sql.exec(
        "UPDATE games SET roll_call_confirmed_at = starts_at + 3600",
      );
      decideReview(ctx.sql, manager, NOW + 41 * 86400, held.id, "apply", late);
      // The merged game is recounted: the suspended player's served row names it.
      expect(
        ctx.sql
          .exec<{ game_id: string }>("SELECT game_id FROM suspension_games")
          .toArray()
          .map((r) => r.game_id),
      ).toEqual([late]);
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
      const insert = (ref: string, team: string) =>
        ctx.sql.exec(
          `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, source, sheet_hash, fetched_at)
           VALUES ('khl', ?, '880001', ?, ?, 'Cy Ray', 'league', 'h', 0)`,
          LEAGUE,
          ref,
          team,
        );
      insert("555", OURS);
      insert("777", "990002");
      adopt(ctx);
      const refs = ctx.sql
        .exec<{ player_ref: string }>(
          "SELECT player_ref FROM game_player_stats ORDER BY player_ref",
        )
        .toArray()
        .map((r) => r.player_ref);
      // The opponent's rows stay, ours stand as uploaded, and the difference is held for a decision.
      expect(refs).toEqual(["777", "name:ann lee", "name:bo kim"]);
      expect(
        ctx.sql
          .exec(
            "SELECT kind FROM league_review WHERE kind = 'sheet' AND decision IS NULL",
          )
          .toArray(),
      ).toHaveLength(1);
    });
    await inServer((ctx) => {
      const id = manual(ctx);
      upload(ctx, id);
      // A league sheet with only the other side's rows never costs the upload its rows.
      ctx.sql.exec(
        `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, source, sheet_hash, fetched_at)
         VALUES ('khl', ?, '880001', '777', '990002', 'Di Fox', 'league', 'h', 0)`,
        LEAGUE,
      );
      adopt(ctx);
      expect(
        ctx.sql
          .exec<{ player_ref: string }>(
            "SELECT player_ref FROM game_player_stats WHERE league_team_ref = ? ORDER BY player_ref",
            OURS,
          )
          .toArray()
          .map((r) => r.player_ref),
      ).toEqual(["name:ann lee", "name:bo kim"]);
      expect(count(ctx.sql, "game_player_stats")).toBe(3);
    });
  });
});
