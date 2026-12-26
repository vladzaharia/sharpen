import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { ALERT_POSTS } from "../src/team/alerts";
import {
  disciplineCounts,
  forfeitConsequence,
} from "../src/team/gameday-discipline";
import { linkAccount } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { playoffAlerts, playoffCounters } from "../src/team/playoff";
import { seedRules } from "../src/team/rules/store";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { seasonAction, seasonView } from "../src/team/season";
import { playoffGames } from "../src/team/stats";
import { namespace } from "./helpers";
import { chooseBook } from "./helpers/team-rulebook";
import { swapModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = swapModule(teamModule);
});
afterAll(() => restore());

// Invented people and synthetic ids only.
const NOW = 1_800_000_000;
const PROVIDER = "khl";
const LEAGUE = "9941";
const SEASON = "77";
const SEASON_ARGS = [PROVIDER, LEAGUE, SEASON] as const;
const OURS = "L1";
const ACCOUNT = "100000000000000601";
const manager = { manager: true };

let sequence = 0;
const inServer = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
  name = `team-playoff-${sequence++}`,
) =>
  runInDurableObject(namespace().getByName(name), (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    return run(state.storage.sql, state.storage);
  });
const core = (storage: DurableObjectStorage) =>
  ({
    storage: {
      sql: storage.sql,
      kv: storage.kv,
      transactionSync: <T>(fn: () => T) => storage.transactionSync(fn),
    },
  }) as never;

function setup(sql: SqlStorage, storage: DurableObjectStorage, rules = true) {
  if (rules) seedRules(storage);
  sql.exec("INSERT INTO teams (id, name) VALUES ('blue', 'Blue Team')");
  if (rules) chooseBook(sql, "blue");
  sql.exec(
    "INSERT INTO league_seasons (provider, league_ref, season_ref, name, state, started_at, started_by, discovered_at) VALUES (?, ?, ?, 'Fall 2030', 'imported', 1, 'm', 1)",
    ...SEASON_ARGS,
  );
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('blue', ?, ?, ?, ?, 'm', 1)",
    ...SEASON_ARGS,
    OURS,
  );
}
let gameNumber = 0;
function game(
  sql: SqlStorage,
  status: "final" | "forfeit" | "scheduled" = "final",
  kind = "game",
) {
  const id = `g${++gameNumber}`;
  const win = status === "forfeit" ? [0, 1] : [3, 2];
  sql.exec(
    `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time,
       kind, status, goals_for, goals_against, source, created_at, updated_at)
     VALUES (?, 'blue', ?, ?, ?, ?, ?, ?, 'America/Los_Angeles', '2030-01-05', '19:00', ?, ?, ?, ?, 'league', 1, 1)`,
    id,
    ...SEASON_ARGS,
    `ref${gameNumber}`,
    gameNumber * 100,
    gameNumber * 100 + 60,
    kind,
    status,
    win[0] ?? 0,
    win[1] ?? 0,
  );
  return id;
}
function person(sql: SqlStorage, id: string, playerRef?: string) {
  sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, `Player ${id}`);
  if (playerRef)
    sql.exec(
      "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, ?, ?, ?, 'm', 1)",
      id,
      PROVIDER,
      LEAGUE,
      playerRef,
    );
}
const sheet = (
  sql: SqlStorage,
  gameId: string,
  playerRef: string,
  goalie = false,
) =>
  sql.exec(
    `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, goalie, goals, assists, pim,
       shots_against, saves, goals_against, source, sheet_hash, fetched_at)
     VALUES (?, ?, (SELECT game_ref FROM games WHERE id = ?), ?, ?, 'x', ?, 0, 0, 0, ?, ?, ?, 'league', 'h', 1)`,
    PROVIDER,
    LEAGUE,
    gameId,
    playerRef,
    OURS,
    goalie ? 1 : 0,
    goalie ? 20 : null,
    goalie ? 18 : null,
    goalie ? 2 : null,
  );
const here = (sql: SqlStorage, gameId: string, personId: string) =>
  sql.exec(
    "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at) VALUES (?, ?, 'here', 'roll-call', 'm', 1)",
    gameId,
    personId,
  );
const rosterRows = (sql: SqlStorage, skaters: number, goalies: number) => {
  for (let i = 0; i < skaters + goalies; i++)
    sql.exec(
      "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, position, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, 1, 1)",
      ...SEASON_ARGS,
      OURS,
      `r${i}`,
      i < skaters ? "S" : "G",
    );
};
const season = { provider: PROVIDER, league_ref: LEAGUE, season_ref: SEASON };
const alerts = (sql: SqlStorage, kind: string) =>
  sql
    .exec<{ detail: string; resolved_at: number | null }>(
      "SELECT detail, resolved_at FROM ca_alerts WHERE kind = ? ORDER BY created_at, id",
      kind,
    )
    .toArray()
    .map((row) => ({
      ...(JSON.parse(row.detail) as { title: string; lines: string[] }),
      resolved: row.resolved_at !== null,
    }));

describe("the playoff counter", () => {
  it("counts sheet games and roll-call games apart for skaters and goalies, and leaves out forfeits and playoff games", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      person(sql, "pa", "ref-a");
      for (let i = 0; i < 3; i++) sheet(sql, game(sql), "ref-a");
      sheet(sql, game(sql), "ref-a", true);
      here(sql, game(sql), "pa");
      // Not counted: a forfeit, a playoff game, a game not played yet.
      sheet(sql, game(sql, "forfeit"), "ref-a");
      sheet(sql, game(sql, "final", "playoff"), "ref-a");
      here(sql, game(sql, "scheduled"), "pa");
      expect(playoffGames(sql, "pa", "blue", season)).toEqual({
        skater: 4,
        goalie: 1,
        fromRollCall: 1,
      });
    }));

  it("counts a merged person's games from both records, and a game on a sheet once", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      // The account's person "pa" was at roll call; the league player "px" is on the sheets.
      person(sql, "px", "ref-x");
      person(sql, "pa");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'pa', '[]')",
        ACCOUNT,
      );
      const first = game(sql);
      const second = game(sql);
      sheet(sql, first, "ref-x");
      here(sql, first, "pa");
      here(sql, second, "pa");
      expect(playoffGames(sql, "px", "blue", season).skater).toBe(1);
      linkAccount(
        sql,
        ACCOUNT,
        "px",
        { name: "player", number: "player", team: "player" },
        "m",
        NOW,
      );
      expect(playoffGames(sql, "px", "blue", season)).toEqual({
        skater: 2,
        goalie: 0,
        fromRollCall: 1,
      });
    }));

  it("keeps the count when the league moves a game", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      person(sql, "pa", "ref-a");
      const moved = game(sql);
      sheet(sql, moved, "ref-a");
      sheet(sql, game(sql), "ref-a");
      sql.exec(
        "UPDATE games SET previous_starts_at = starts_at, starts_at = starts_at + 86400, ends_at = ends_at + 86400, local_date = '2030-01-06', moved_at = 5 WHERE id = ?",
        moved,
      );
      expect(playoffGames(sql, "pa", "blue", season).skater).toBe(2);
    }));
});

describe("the season read", () => {
  it("shows the minimum from the rulebook once the season type is set, and each player's count", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      person(sql, "pa", "ref-a");
      for (let i = 0; i < 3; i++) sheet(sql, game(sql), "ref-a");
      const view = () => seasonView(sql, SEASON, NOW, false)?.playoff;
      expect(view()).toMatchObject({ seasonType: null, minimumGames: null });
      seasonAction(
        sql,
        manager,
        "m",
        { action: "season-type", season: SEASON, type: "summer" },
        NOW,
      );
      expect(view()).toMatchObject({ seasonType: "summer", minimumGames: 4 });
      expect(view()?.teams[0]?.players[0]).toMatchObject({
        skaterGames: 3,
        short: true,
      });
      seasonAction(
        sql,
        manager,
        "m",
        { action: "season-type", season: SEASON, type: "fw" },
        NOW,
      );
      expect(view()?.minimumGames).toBe(8);
    }));

  it("takes a player off the short list when a manager marks them exempt, once however often it is delivered, and only for a manager", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      person(sql, "pa", "ref-a");
      sheet(sql, game(sql), "ref-a");
      seasonAction(
        sql,
        manager,
        "m",
        { action: "season-type", season: SEASON, type: "summer" },
        NOW,
      );
      const exempt = {
        action: "season-exempt",
        season: SEASON,
        teamId: "blue",
        personId: "pa",
      };
      const player = () =>
        seasonView(sql, SEASON, NOW, false)?.playoff?.teams[0]?.players[0];
      expect(player()?.short).toBe(true);
      expect(() =>
        seasonAction(sql, { manager: false }, "c", exempt, NOW),
      ).toThrow("Only a manager");
      expect(player()?.short).toBe(true);
      seasonAction(sql, manager, "m", exempt, NOW);
      seasonAction(sql, manager, "m", exempt, NOW + 1);
      expect(player()).toMatchObject({ short: null, exempt: "" });
      expect(
        sql.exec("SELECT * FROM playoff_exemptions").toArray(),
      ).toHaveLength(1);
      expect(
        sql
          .exec(
            "SELECT * FROM team_audit WHERE subject LIKE 'season:%' AND after LIKE '%exempt%'",
          )
          .toArray(),
      ).toHaveLength(1);
    }));

  it("takes an exemption back so a still-short player returns to the list, once however often it is delivered, and only for a manager", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      person(sql, "pa", "ref-a");
      sheet(sql, game(sql), "ref-a");
      seasonAction(
        sql,
        manager,
        "m",
        { action: "season-type", season: SEASON, type: "summer" },
        NOW,
      );
      const mark = {
        action: "season-exempt",
        season: SEASON,
        teamId: "blue",
        personId: "pa",
      };
      const remove = { ...mark, action: "season-unexempt" };
      const player = () =>
        seasonView(sql, SEASON, NOW, false)?.playoff?.teams[0]?.players[0];
      seasonAction(sql, manager, "m", mark, NOW);
      expect(() =>
        seasonAction(sql, { manager: false }, "c", remove, NOW),
      ).toThrow("Only a manager");
      expect(player()?.short).toBeNull();
      seasonAction(sql, manager, "m", remove, NOW + 1);
      seasonAction(sql, manager, "m", remove, NOW + 2);
      expect(player()).toMatchObject({ short: true, exempt: null });
      expect(
        sql
          .exec(
            "SELECT * FROM team_audit WHERE subject LIKE 'season:%' AND before LIKE '%exempt%'",
          )
          .toArray(),
      ).toHaveLength(1);
    }));

  it("refuses a person who is not on the team, and both actions in an archived season", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      person(sql, "pa", "ref-a");
      person(sql, "pz");
      sheet(sql, game(sql), "ref-a");
      const mark = {
        action: "season-exempt",
        season: SEASON,
        teamId: "blue",
        personId: "pz",
      };
      expect(() => seasonAction(sql, manager, "m", mark, NOW)).toThrow(
        "Player not found",
      );
      expect(sql.exec("SELECT * FROM playoff_exemptions").toArray()).toEqual(
        [],
      );
      sql.exec("UPDATE league_seasons SET state = 'archived'");
      for (const action of ["season-exempt", "season-unexempt"])
        expect(() =>
          seasonAction(
            sql,
            manager,
            "m",
            { ...mark, action, personId: "pa" },
            NOW,
          ),
        ).toThrow("This season is over");
    }));

  it("shows nothing without an enabled rulebook", () =>
    inServer((sql, storage) => {
      setup(sql, storage, false);
      expect(seasonView(sql, SEASON, NOW, false)?.playoff).toBeNull();
    }));
});

describe("roster and forfeit alerts", () => {
  it("raises one roster alert under duplicate delivery and restart, and ends it when the roster is back in range", async () => {
    const name = `team-playoff-roster-${sequence++}`;
    await inServer((sql, storage) => {
      setup(sql, storage);
      rosterRows(sql, 25, 1);
      playoffAlerts(core(storage), NOW);
      playoffAlerts(core(storage), NOW);
    }, name);
    await evictDurableObject(namespace().getByName(name));
    await inServer((sql, storage) => {
      playoffAlerts(core(storage), NOW + 60);
      const [only, ...rest] = alerts(sql, "roster-size");
      expect(rest).toEqual([]);
      expect(only?.title).toBe("Roster over the limit");
      expect(only?.lines[0]).toContain("25 skaters · limit 24");
      sql.exec("DELETE FROM league_roster WHERE player_ref IN ('r0', 'r1')");
      playoffAlerts(core(storage), NOW + 120);
      expect(alerts(sql, "roster-size")).toHaveLength(1);
      expect(alerts(sql, "roster-size")[0]?.resolved).toBe(true);
    }, name);
  });

  it("raises no goalie alert, and none without a rulebook", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      rosterRows(sql, 12, 0);
      playoffAlerts(core(storage), NOW);
      expect(alerts(sql, "roster-size")[0]?.title).toBe(
        "No goalie on the roster",
      );
    }).then(() =>
      inServer((sql, storage) => {
        setup(sql, storage, false);
        rosterRows(sql, 30, 0);
        playoffAlerts(core(storage), NOW);
        expect(alerts(sql, "roster-size")).toEqual([]);
      }),
    ));

  it("alerts on the forfeit before the limit once, however often it runs, and again for none after a restart", async () => {
    const name = `team-playoff-forfeit-${sequence++}`;
    await inServer((sql, storage) => {
      setup(sql, storage);
      rosterRows(sql, 12, 1);
      game(sql, "forfeit");
      playoffAlerts(core(storage), NOW);
      expect(alerts(sql, "forfeits")).toEqual([]);
      game(sql, "forfeit");
      playoffAlerts(core(storage), NOW);
      playoffAlerts(core(storage), NOW);
    }, name);
    await evictDurableObject(namespace().getByName(name));
    await inServer((sql, storage) => {
      playoffAlerts(core(storage), NOW + 60);
      const found = alerts(sql, "forfeits");
      expect(found).toHaveLength(1);
      expect(found[0]?.title).toBe("2nd forfeit this season");
      expect(found[0]?.lines.join("\n")).toContain("A 3rd may remove");
      game(sql, "forfeit");
      playoffAlerts(core(storage), NOW + 120);
      expect(alerts(sql, "forfeits")).toHaveLength(1);
      expect(alerts(sql, "forfeits")[0]?.title).toBe("3rd forfeit this season");
    }, name);
  });

  it("does not count a forfeit the team won", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      game(sql, "forfeit");
      const won = game(sql, "forfeit");
      sql.exec(
        "UPDATE games SET goals_for = 1, goals_against = 0 WHERE id = ?",
        won,
      );
      playoffAlerts(core(storage), NOW);
      expect(alerts(sql, "forfeits")).toEqual([]);
    }));

  it("ends the forfeits alert when forfeits fall below one before the limit, and raises it again later", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      rosterRows(sql, 12, 1);
      game(sql, "forfeit");
      const second = game(sql, "forfeit");
      playoffAlerts(core(storage), NOW);
      expect(alerts(sql, "forfeits")[0]?.resolved).toBe(false);
      sql.exec("DELETE FROM games WHERE id = ?", second);
      playoffAlerts(core(storage), NOW + 60);
      expect(alerts(sql, "forfeits")[0]?.resolved).toBe(true);
      game(sql, "forfeit");
      playoffAlerts(core(storage), NOW + 120);
      expect(alerts(sql, "forfeits").map((a) => a.resolved)).toEqual([
        true,
        false,
      ]);
    }));

  it("ends open alerts of a team whose rulebook is no longer enabled", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      rosterRows(sql, 25, 1);
      game(sql, "forfeit");
      game(sql, "forfeit");
      playoffAlerts(core(storage), NOW);
      expect(alerts(sql, "roster-size")[0]?.resolved).toBe(false);
      expect(alerts(sql, "forfeits")[0]?.resolved).toBe(false);
      chooseBook(sql, "blue", "none", "2026-01-02");
      playoffAlerts(core(storage), NOW + 60);
      expect(alerts(sql, "roster-size")[0]?.resolved).toBe(true);
      expect(alerts(sql, "forfeits")[0]?.resolved).toBe(true);
    }));

  it("raises the roster alert once per stretch out of range, and again only after it was back in range", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      rosterRows(sql, 25, 1);
      playoffAlerts(core(storage), NOW);
      playoffAlerts(core(storage), NOW + 10);
      expect(alerts(sql, "roster-size")).toHaveLength(1);
      // The alert is resolved by hand while the roster is still out: it stays resolved.
      sql.exec(
        "UPDATE ca_alerts SET resolved_at = 5 WHERE kind = 'roster-size'",
      );
      playoffAlerts(core(storage), NOW + 20);
      expect(alerts(sql, "roster-size")).toHaveLength(1);
      sql.exec("DELETE FROM league_roster WHERE player_ref = 'r0'");
      playoffAlerts(core(storage), NOW + 30);
      sql.exec(
        "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, position, first_seen, last_seen) VALUES (?, ?, ?, ?, 'again', 'S', 1, 1)",
        ...SEASON_ARGS,
        OURS,
      );
      playoffAlerts(core(storage), NOW + 40);
      expect(alerts(sql, "roster-size")).toHaveLength(2);
    }));

  it("gives the roster and forfeit alerts Rally and Rule, and no other link", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      rosterRows(sql, 5, 1);
      game(sql, "forfeit");
      game(sql, "forfeit");
      const c = core(storage);
      playoffAlerts(c, NOW);
      for (const kind of ["roster-size", "forfeits"]) {
        const id = sql
          .exec<{ id: string }>("SELECT id FROM ca_alerts WHERE kind = ?", kind)
          .one().id;
        const message = ALERT_POSTS["ca-alert"].render(c, {
          id: `ca:${id}`,
        } as never);
        const buttons = JSON.stringify(message?.components);
        expect(buttons).toContain('"label":"Open in Rally"');
        expect(buttons).toContain('"label":"The rule"');
        expect(buttons).toContain("https://rally.sharpen.here/");
        expect(buttons).toContain(":rules");
        expect(buttons).not.toContain(":manage");
      }
    }));

  it("titles each roster problem by what is wrong", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      rosterRows(sql, 5, 1);
      playoffAlerts(core(storage), NOW);
      expect(alerts(sql, "roster-size")[0]?.title).toBe(
        "Roster under the limit",
      );
      expect(alerts(sql, "roster-size")[0]?.lines[0]).toContain("5 skaters");
    }));

  it("runs only for the team given", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      rosterRows(sql, 25, 1);
      playoffAlerts(core(storage), NOW, "someone-else");
      expect(alerts(sql, "roster-size")).toEqual([]);
      playoffAlerts(core(storage), NOW, "blue");
      expect(alerts(sql, "roster-size")).toHaveLength(1);
    }));
});

describe("a game the league adopts", () => {
  it("counts once when a hand-made game with a roll call takes the league's sheet", () =>
    inServer((sql) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('blue', 'Blue Team')");
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, name, state, started_at, started_by, discovered_at) VALUES (?, ?, ?, 'Fall 2030', 'imported', 1, 'm', 1)",
        ...SEASON_ARGS,
      );
      person(sql, "p1", "pp1");
      const id = game(sql);
      sql.exec(
        "UPDATE games SET source = 'manual', game_ref = NULL WHERE id = ?",
        id,
      );
      here(sql, id, "p1");
      expect(playoffGames(sql, "p1", "blue", season).skater).toBe(1);
      // The league adopts the game: the hand-made row takes its fields and the sheet now matches.
      sql.exec(
        "UPDATE games SET source = 'league', game_ref = 'adopted' WHERE id = ?",
        id,
      );
      sheet(sql, id, "pp1");
      expect(playoffGames(sql, "p1", "blue", season).skater).toBe(1);
    }));
});

describe("the Game Day player sheet counter", () => {
  const type = (sql: SqlStorage, kind: "summer" | "fw") =>
    seasonAction(
      sql,
      manager,
      "m",
      { action: "season-type", season: SEASON, type: kind },
      NOW,
    );
  it("is none while the season has no minimum, lists a player short of it, and drops one who has met it", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      person(sql, "pa", "ref-a");
      person(sql, "pb", "ref-b");
      for (let i = 0; i < 4; i++) sheet(sql, game(sql), "ref-b");
      sheet(sql, game(sql), "ref-a");
      expect(playoffCounters(sql, "blue", ["pa", "pb"])).toBeNull();
      type(sql, "summer");
      const counters = playoffCounters(sql, "blue", ["pa", "pb"]);
      // The same count and minimum the Season page shows; "4 of 4" is met and says nothing.
      expect(counters?.get("pa")).toEqual({ games: 1, minimum: 4 });
      expect(counters?.has("pb")).toBe(false);
      expect(
        seasonView(sql, SEASON, NOW, false)?.playoff?.teams[0]?.players.find(
          (p) => p.personId === "pa",
        ),
      ).toMatchObject({ skaterGames: 1, short: true });
      type(sql, "fw");
      expect(playoffCounters(sql, "blue", ["pb"])?.get("pb")).toEqual({
        games: 4,
        minimum: 8,
      });
      expect(playoffCounters(sql, "other", ["pa"])).toBeNull();
    }));

  it("reads a past game's own league season when the team has since rolled over", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      type(sql, "summer");
      person(sql, "pa", "ref-a");
      sheet(sql, game(sql), "ref-a");
      sql.exec(
        "UPDATE league_seasons SET state='archived',archived_at=? WHERE season_ref=?",
        NOW,
        SEASON_ARGS[2],
      );
      expect(playoffCounters(sql, "blue", ["pa"])).toBeNull();
      expect(
        playoffCounters(sql, "blue", ["pa"], "2030-01-05", SEASON)?.get("pa"),
      ).toEqual({ games: 1, minimum: 4 });
    }));

  it("says exempt for an exempt player and keeps that after the count is met", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      person(sql, "pa", "ref-a");
      sheet(sql, game(sql), "ref-a");
      type(sql, "summer");
      seasonAction(
        sql,
        manager,
        "m",
        {
          action: "season-exempt",
          season: SEASON,
          teamId: "blue",
          personId: "pa",
        },
        NOW,
      );
      expect(playoffCounters(sql, "blue", ["pa"])?.get("pa")).toBe("exempt");
    }));
});

describe("the Game Day forfeit and discipline counts", () => {
  const row = (sql: SqlStorage, id: string) =>
    sql
      .exec<Record<string, SqlStorageValue>>(
        "SELECT * FROM games WHERE id = ?",
        id,
      )
      .one();
  it("gives the first step, and the step the next forfeit reaches once the team has forfeited", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      const next = game(sql, "scheduled");
      expect(forfeitConsequence(sql, row(sql, next))).toEqual({
        effect: "forfeit",
        games: 2,
        repeat: null,
      });
      game(sql, "forfeit");
      expect(forfeitConsequence(sql, row(sql, next))).toEqual({
        effect: "forfeit",
        games: 2,
        repeat: { ordinal: 2, effect: "playoff-ban", games: 10 },
      });
      game(sql, "forfeit");
      expect(forfeitConsequence(sql, row(sql, next))?.repeat).toEqual({
        ordinal: 3,
        effect: "season-forfeited",
        games: null,
      });
    }));

  it("counts three-penalty games and majors, and says nothing for a clean record", () =>
    inServer((sql, storage) => {
      setup(sql, storage);
      person(sql, "pa");
      const g = row(sql, game(sql, "scheduled"));
      expect(disciplineCounts(sql, g, "pa", "2030-01-05")).toBeNull();
      sql.exec(
        `INSERT INTO discipline_events (id, person_id, team_id, game_id, kind, local_date, ordinal, basis) VALUES ('e1', 'pa', 'blue', '${g.id}', 'three-penalty', '2030-01-01', 1, '{}')`,
      );
      expect(disciplineCounts(sql, g, "pa", "2030-01-05")).toMatchObject({
        threePenalty: 1,
        majors: 0,
      });
    }));
});
