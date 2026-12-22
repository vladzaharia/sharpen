import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import { addGame, type Who } from "../src/team/games";
import { uploadFile } from "../src/team/league/jobs";
import { teamModule } from "../src/team/module";
import { evaluateLinked, gamePeople } from "../src/team/penalties";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore: () => void;
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const ZONE = "America/Los_Angeles";
const BEFORE = Date.UTC(2026, 11, 9, 12) / 1000;
const PLAYED = Date.UTC(2027, 0, 4, 12) / 1000;
const manager: Who = {
  access: { manager: true },
  actorId: "m",
  rank: () => null,
};

type Ctx = {
  core: Core;
  sql: SqlStorage;
  home: string;
  away: string;
  game: string;
};
let sequence = 0;

/** Two teams of one server with one hand-made game between them. */
async function inServer<T>(body: (ctx: Ctx) => T) {
  return runInDurableObject(
    namespace().getByName(`sheet-guard-${sequence++}`),
    async (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const sql = state.storage.sql;
      const teams = new Profiles(sql);
      const home = teams.saveTeam({ name: "Ice Owls" });
      const away = teams.saveTeam({ name: "Night Ferns" });
      const game = addGame(sql, manager, ZONE, BEFORE, {
        teamId: home,
        opponentTeamId: away,
        date: "2027-01-03",
        time: "15:30",
      }).id;
      return body({ core: { storage: state.storage }, sql, home, away, game });
    },
  );
}

/** A person of a team, linked to a league player ref. */
function linked(
  ctx: Ctx,
  team: string,
  id: string,
  name: string,
  ref: string,
  league = team,
) {
  ctx.sql.exec(
    "INSERT INTO people (id, name, created_at) VALUES (?, ?, 0)",
    id,
    name,
  );
  ctx.sql.exec(
    "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 'm', 0)",
    team,
    id,
  );
  ctx.sql.exec(
    "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'team', ?, ?, 'm', 0)",
    id,
    league,
    ref,
  );
}

const upload = (ctx: Ctx, team: string, lines: string[], at = PLAYED) =>
  uploadFile(
    ctx.core,
    manager,
    {
      teamId: team,
      kind: "sheet",
      gameId: ctx.game,
      text: lines.join("\n"),
    },
    at * 1000,
  );
const refs = (ctx: Ctx, table: "game_player_stats" | "game_goals") =>
  ctx.sql
    .exec(
      table === "game_goals"
        ? "SELECT league_team_ref, scorer_ref AS ref, seq FROM game_goals ORDER BY seq"
        : "SELECT league_team_ref, player_ref AS ref FROM game_player_stats ORDER BY player_ref",
    )
    .toArray();
const written = (ctx: Ctx) =>
  ["game_player_stats", "game_goals", "attendance", "penalties"].map(
    (table) =>
      ctx.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n,
  );

describe("an uploaded game sheet", () => {
  it("waits for the game to start", async () => {
    await inServer((ctx) => {
      expect(() =>
        upload(ctx, ctx.home, ["player,Ann Lee,7,1,0,0"], BEFORE),
      ).toThrow("once the game has started");
      expect(written(ctx)).toEqual([0, 0, 0, 0]);
    });
  });

  it("names only players who are in the game, and says which rows", async () => {
    await inServer((ctx) => {
      linked(ctx, ctx.home, "ann", "Ann Lee", "101");
      linked(ctx, ctx.away, "cy", "Cy Orr", "303", ctx.home);
      for (const line of [
        "player,303,7,1,0,0",
        "goal,1,5:00,101,303",
        "penalty,303,1,5:00,Hooking,2",
        "player,777,7,1,0,0",
      ])
        expect(() =>
          upload(ctx, ctx.home, ["player,101,9,0,0,0", line]),
        ).toThrow(/Not in this game: (303|777) \(row 2\)/);
      expect(written(ctx)).toEqual([0, 0, 0, 0]);
      // A substitute the game lists, and a printed name nobody is linked to.
      ctx.sql.exec(
        "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at) VALUES (?, 'cy', 'here', 'roll-call', 'm', 0)",
        ctx.game,
      );
      upload(ctx, ctx.home, ["player,303,7,1,0,0", "player,Dee Fox,8,0,0,0"]);
      expect(refs(ctx, "game_player_stats")).toHaveLength(2);
    });
  });

  it("refuses numbers no game reaches", async () => {
    await inServer((ctx) => {
      for (const line of [
        "player,Ann Lee,7,1000,0,0",
        "player,Ann Lee,7000,1,0,0",
        "player,Ann Lee,7,1,0,99999999999999999999",
        "player,Ann Lee,7,1,0,0,9999:00",
        "player,Ann Lee,7,0,0,0,1000",
      ])
        expect(
          upload(ctx, ctx.home, ["player,Bo Kim,9,0,0,0", line]).warnings[0],
        ).toContain("999");
      expect(written(ctx)).toEqual([0, 0, 0, 0]);
    });
  });

  it("leaves what the other team uploaded", async () => {
    await inServer((ctx) => {
      // One league game, so both teams' rows stand under the same keys.
      ctx.sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '9941', season_ref = 'S1', game_ref = '880001', home = (team_id = ?)",
        ctx.home,
      );
      for (const team of [ctx.home, ctx.away])
        ctx.sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '9941', 'S1', ?, 'm', 0)",
          team,
          team,
        );
      const mine = () =>
        ctx.sql
          .exec<{ id: string }>(
            "SELECT id FROM games WHERE team_id = ?",
            ctx.away,
          )
          .one().id;
      const first = ctx.game;
      ctx.game = mine();
      upload(ctx, ctx.away, [
        "player,Cy Orr,3,1,0,0",
        "player,Sam Ray,4,0,0,0",
        "goal,1,5:00,Cy Orr",
      ]);
      ctx.game = first;
      const sheet = [
        "player,Ann Lee,7,1,0,0",
        "player,Sam Ray,4,9,0,0",
        "goal,2,9:30,Ann Lee",
      ];
      const result = upload(ctx, ctx.home, sheet);
      expect(result.warnings).toContain(
        "Sam Ray: already on the other team's sheet",
      );
      upload(ctx, ctx.home, sheet);
      upload(ctx, ctx.home, [...sheet, "goal,3,1:00,Ann Lee"]);
      expect(refs(ctx, "game_player_stats")).toEqual([
        { league_team_ref: ctx.home, ref: "name:ann lee" },
        { league_team_ref: ctx.away, ref: "name:cy orr" },
        { league_team_ref: ctx.away, ref: "name:sam ray" },
      ]);
      expect(refs(ctx, "game_goals")).toEqual([
        { league_team_ref: ctx.away, ref: "name:cy orr", seq: 1 },
        { league_team_ref: ctx.home, ref: "name:ann lee", seq: 2 },
        { league_team_ref: ctx.home, ref: "name:ann lee", seq: 3 },
      ]);
    });
  });

  it("gives no penalty to somebody who is not in the game", async () => {
    await inServer((ctx) => {
      upload(ctx, ctx.home, ["penalty,Pat Poe,1,5:00,Hooking,5"]);
      ctx.sql.exec(
        "UPDATE games SET provider = 'khl', league_ref = '9941', season_ref = 'S1' WHERE id = ?",
        ctx.game,
      );
      // A match penalty is an event on its own, under any rules.
      ctx.sql.exec("UPDATE penalties SET class = 'match'");
      ctx.sql.exec(
        "INSERT INTO people (id, name, created_at) VALUES ('pat', 'Pat Elsewhere', 0)",
      );
      ctx.sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('pat', 'khl', '9941', 'name:pat poe', 'm', 0)",
      );
      expect(gamePeople(ctx.sql, ctx.game)).toEqual([]);
      evaluateLinked(ctx.sql, "khl", "9941", "name:pat poe", PLAYED);
      expect(
        ctx.sql.exec("SELECT person_id FROM discipline_events").toArray(),
      ).toEqual([]);
      ctx.sql.exec("UPDATE games SET provider = NULL, league_ref = NULL");
      linked(ctx, ctx.home, "ann", "Ann Lee", "name:ann lee");
      upload(ctx, ctx.home, ["penalty,Ann Lee,1,5:00,Hooking,2"]);
      expect(gamePeople(ctx.sql, ctx.game)).toEqual(["ann"]);
    });
  });
});
