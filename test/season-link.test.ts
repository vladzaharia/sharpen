import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NO_LEAGUE_TO_LINK } from "../src/copy";
import { confirm } from "../src/core/links";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import type { Who } from "../src/team/games";
import { currentRoster } from "../src/team/league/matching";
import type { LeagueSource } from "../src/team/league/source";
import { khlSource } from "../src/team/league/sources/khl/index";
import { SOURCE_RUNTIMES } from "../src/team/league/sources/runtimes";
import { setTeamSource } from "../src/team/league/stop";
import { teamModule } from "../src/team/module";
import { applyPlayerAction } from "../src/team/players";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { seasonAction } from "../src/team/season";
import { namespace } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const URL = "https://krakenhockeyleague.com/team/11260?season=2143";
const manager: Who = {
  access: { manager: true },
  actorId: "100000000000000300",
  rank: () => null,
};
const NOW = Date.UTC(2026, 11, 9, 20) / 1000;

let sequence = 0;
function inServer<T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
): Promise<T> {
  return runInDurableObject(
    namespace().getByName(`season-link-${sequence++}`),
    (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      return run(state.storage.sql, state.storage);
    },
  );
}
const link = (sql: SqlStorage, teamId: string, url = URL) =>
  applyPlayerAction(
    { sql, who: manager, now: NOW },
    { action: "season-link", teamId, url },
  );
const setSource = (sql: SqlStorage, teamId: string, source: string) =>
  sql.exec(
    "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES (?, ?, 'test', 0)",
    teamId,
    source,
  );
const stored = (sql: SqlStorage) =>
  sql
    .exec<{
      provider: string;
      league_ref: string;
    }>("SELECT provider, league_ref FROM team_league_links")
    .toArray();

/** A second source registered for the length of one run. */
function withFake<T>(
  identify: LeagueSource["identify"] | undefined,
  run: () => T,
): T {
  const runtimes = SOURCE_RUNTIMES as unknown as Record<string, LeagueSource>;
  runtimes.fake = { ...khlSource, id: "fake" as never, identify };
  try {
    return run();
  } finally {
    delete runtimes.fake;
  }
}

describe("season link", () => {
  it("stores the league reference the KHL source names", () =>
    inServer((sql) => {
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      setSource(sql, team, "khl");
      expect(link(sql, team)).toEqual({ targetRef: "khl:9941:2143:11260" });
      expect(stored(sql)).toEqual([{ provider: "khl", league_ref: "9941" }]);
    }));

  it("links up to 12 seasons for one team", () =>
    inServer((sql) => {
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      setSource(sql, team, "khl");
      const season = (ref: number, teamRef = 11260) =>
        link(
          sql,
          team,
          `https://krakenhockeyleague.com/team/${teamRef}?season=${ref}`,
        );
      for (let ref = 2001; ref <= 2012; ref++) season(ref);
      expect(() => season(2013)).toThrow("A team links up to 12 seasons.");
      // Another league team for a linked season replaces it.
      season(2012, 11261);
      expect(stored(sql)).toHaveLength(12);

      // Only active seasons count: an archived one frees its place.
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, source_name, discovered_at, state) VALUES ('khl', '9941', '2001', 'Old', 0, 'archived')",
      );
      season(2013);
      expect(() => season(2014)).toThrow("A team links up to 12 seasons.");

      // A season nothing was imported for gives up its place after a week.
      sql.exec(
        "UPDATE team_league_links SET confirmed_at = 0 WHERE season_ref = '2002'",
      );
      season(2014);
      expect(
        sql
          .exec("SELECT 1 FROM team_league_links WHERE season_ref IN ('2002')")
          .toArray(),
      ).toEqual([]);
    }));

  it("counts a carried link as newer than last season's hand-made one, and keeps it its week", () =>
    inServer((sql, storage) => {
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      setSource(sql, team, "khl");
      for (const [season, player] of [
        ["2100", "old"],
        ["2143", "new"],
      ]) {
        sql.exec(
          "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, seen_at) VALUES ('khl', '9941', ?, '11260', 'Blue', 0)",
          season,
        );
        sql.exec(
          "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, first_seen, last_seen) VALUES ('khl', '9941', ?, '11260', ?, 0, 0)",
          season,
          player,
        );
        sql.exec(
          "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, first_game_at, started_at) VALUES ('khl', '9941', ?, 0, ?, ?)",
          season,
          Number(season),
          season === "2100" ? 1 : null,
        );
      }
      link(sql, team, "https://krakenhockeyleague.com/team/11260?season=2100");
      expect(
        seasonAction(
          sql,
          { manager: true, administrator: true },
          manager.actorId,
          { action: "season-link", season: "2143" },
          Math.floor(Date.now() / 1000) + 1,
          undefined,
          { storage },
        ),
      ).toEqual({ linked: 1 });
      expect(currentRoster(sql).map((row) => row.player_ref)).toEqual(["new"]);

      // Neither season is on the list, so a full one drops only links more than a week old.
      sql.exec("DELETE FROM league_seasons");
      for (let ref = 2001; ref <= 2010; ref++)
        link(
          sql,
          team,
          `https://krakenhockeyleague.com/team/11260?season=${ref}`,
        );
      expect(() => link(sql, team)).not.toThrow();
      expect(() =>
        link(sql, team, "https://krakenhockeyleague.com/team/1?season=2200"),
      ).toThrow("A team links up to 12 seasons.");
    }));

  it("makes the league's link current again after a calendar", () =>
    inServer((sql, storage) => {
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      const core = { storage, env: {} } as unknown as Core;
      const current = () =>
        sql
          .exec<{ provider: string }>(
            "SELECT provider FROM available_league_links ORDER BY confirmed_at DESC LIMIT 1",
          )
          .toArray()[0]?.provider;
      const choose = (source: string, after: number) =>
        setTeamSource(
          core,
          team,
          source,
          "m",
          Math.floor(Date.now() / 1000) + after,
        );
      const calendar = (after: number) => {
        choose("ical", after);
        sql.exec(
          "INSERT OR REPLACE INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'ical', 'cal-1', 'cal', 'team', 'm', ?)",
          team,
          (Math.floor(Date.now() / 1000) + after) * 1000,
        );
      };
      setSource(sql, team, "khl");
      link(sql, team);
      calendar(10);
      expect(current()).toBe("ical");
      choose("khl", 20);
      expect(current()).toBe("khl");

      // Stopped while the calendar link was the newer one, then the same league link confirmed again.
      sql.exec(
        "UPDATE team_league_links SET confirmed_at = ? - (provider = 'khl') * 1000",
        Date.now() - 1000,
      );
      choose("none", 30);
      confirm(sql, "team-league", team, "khl:9941:2143:11260", "m");
      expect(current()).toBe("khl");
    }));

  it("stores no link for a team with no league and a link no source names", () =>
    inServer((sql) => {
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      expect(() => link(sql, team, "https://example.com/team/1")).toThrow(
        "Paste a league team link with its season.",
      );
      setSource(sql, team, "none");
      expect(() =>
        applyPlayerAction(
          { sql, who: manager, now: NOW },
          {
            action: "season-link",
            teamId: team,
            seasonRef: "1",
            leagueTeamRef: "2",
          },
        ),
      ).toThrow(NO_LEAGUE_TO_LINK);
      expect(stored(sql)).toEqual([]);
    }));

  it("refuses a team whose source cannot identify a link", () =>
    inServer((sql) => {
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      setSource(sql, team, "fake");
      withFake(undefined, () =>
        expect(() => link(sql, team)).toThrow(NO_LEAGUE_TO_LINK),
      );
      expect(stored(sql)).toEqual([]);
    }));

  it("stores the league reference a second source names", () =>
    inServer((sql) => {
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      setSource(sql, team, "fake");
      withFake(
        () => ({ leagueRef: "cal-77", seasonRef: "5", leagueTeamRef: "6" }),
        () => expect(link(sql, team)).toEqual({ targetRef: "fake:cal-77:5:6" }),
      );
      expect(stored(sql)).toEqual([{ provider: "fake", league_ref: "cal-77" }]);
    }));

  it("changes nothing when the same link is submitted twice", () =>
    inServer((sql) => {
      const team = new Profiles(sql).saveTeam({ name: "Blue Team" });
      setSource(sql, team, "khl");
      link(sql, team);
      const audits = () =>
        sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM team_audit").one().n;
      const before = audits();
      link(sql, team);
      expect(stored(sql)).toHaveLength(1);
      expect(audits()).toBe(before);
    }));
});
