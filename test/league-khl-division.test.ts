import { runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import type { Env } from "../src/env";
import type { SavedGame } from "../src/team/coaching/saved-sheet";
import { savedSheetsDay } from "../src/team/coaching/saved-sheets";
import { startsMissing } from "../src/team/league/division";
import type { FeedStatus } from "../src/team/league/feed";
import {
  type LeaguePort,
  leagueJobResponse,
  leagueWake,
  runLeagueJobs,
} from "../src/team/league/jobs";
import type { FeedResponse } from "../src/team/league/provider";
import { allowed, parseRobots } from "../src/team/league/robots";
import { leagueSource, type SourceJob } from "../src/team/league/source";
import {
  parseDivisionDirectory,
  parseDivisionResults,
  parseDivisionStandings,
  parseTeamHeader,
  parseTeamSeasonStats,
} from "../src/team/league/sources/khl/khl-division";
import { type PlanGate, planJobs } from "../src/team/league/sync";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import standings10a from "./fixtures/khl/division_standings_10a.html?raw";
import standings10b from "./fixtures/khl/division_standings_10b.html?raw";
import schedule from "./fixtures/khl/division_team_schedule.html?raw";
import otherSchedule from "./fixtures/khl/division_team_schedule_24005.html?raw";
import stats10a from "./fixtures/khl/division_team_stats_22824.html?raw";
import stats10b from "./fixtures/khl/division_team_stats_24004.html?raw";
import statsEmpty from "./fixtures/khl/division_team_stats_empty.synth.html?raw";
import robots from "./fixtures/khl/robots.txt?raw";
import roster from "./fixtures/khl/team_roster.sample.html?raw";
import { namespace } from "./helpers";

const DAY = 24 * 3600;
const NOW = Math.floor(Date.UTC(2030, 0, 1, 20) / 1000);
const FULL: PlanGate = { scope: "full", disallowed: [] };
const source = leagueSource("khl");
afterEach(() => {
  vi.useRealTimers();
});

describe("the division pages", () => {
  it("lists every division and its standings page from the menu of any standings page", () => {
    const menu = (html: string) =>
      new Map(
        parseDivisionDirectory(html).map((d) => [
          d.divisionRef,
          d.standingsRef,
        ]),
      );
    expect(menu(standings10a).get("10B")).toBe("5033");
    expect(menu(standings10b).get("10A")).toBe("2421");
    expect(menu(standings10a).get("3A")).toBe("581");
    expect(menu(standings10a).has("99Z")).toBe(false);
    expect(menu(standings10a).size).toBeGreaterThan(20);
    expect(parseDivisionDirectory("<html></html>")).toEqual([]);
  });

  it("reads a division's teams and their games played", () => {
    const page = parseDivisionStandings(standings10b);
    expect(page.divisionRef).toBe("10B");
    expect(page.warnings).toEqual([]);
    expect(page.teams.map((team) => [team.leagueTeamRef, team.played])).toEqual(
      [
        ["24005", 11],
        ["24004", 11],
        ["24146", 0],
        ["24149", 0],
        ["24147", 0],
        ["24148", 0],
      ],
    );
    const a = parseDivisionStandings(standings10a);
    expect(a.divisionRef).toBe("10A");
    expect(a.teams).toHaveLength(6);
    expect(a.teams.every((team) => team.played > 0)).toBe(true);
  });

  it("reads a team's skaters and goalies", () => {
    const page = parseTeamSeasonStats(stats10b, "24004");
    expect(page.warnings).toEqual([]);
    expect(page.skaters.length).toBeGreaterThan(15);
    expect(page.skaters[0]).toEqual({
      leagueTeamRef: "24004",
      playerRef: "684790",
      name: "Jade Van Wieringen",
      number: 91,
      games: 7,
      goals: 0,
      assists: 0,
      pim: 0,
    });
    expect(page.goalies).toHaveLength(6);
    expect(page.goalies[0]).toEqual({
      leagueTeamRef: "24004",
      playerRef: "684763",
      name: "Kit McGee",
      number: 1,
      games: 3,
      savePct: 0.804,
      goalsAgainst: 18,
    });
    expect(
      parseTeamSeasonStats(stats10a, "22824").skaters.length,
    ).toBeGreaterThan(0);
  });

  it("reads a team with an empty stats table as having none, not as a broken page", () => {
    const page = parseTeamSeasonStats(statsEmpty, "24146");
    expect(page).toEqual({
      skaters: [],
      goalies: [],
      found: true,
      warnings: [],
    });
    const missing = parseTeamSeasonStats("<html></html>", "24146");
    expect(missing.found).toBe(false);
    expect(missing.warnings).toEqual(["stats: no stats table"]);
  });

  it("reads the team and division off a team page's heading", () => {
    expect(parseTeamHeader(stats10b)).toEqual({
      name: "Salish Stellers",
      division: "10B",
    });
    expect(parseTeamHeader(roster)).toSatisfy(
      (head: unknown) => head === null || typeof head === "object",
    );
  });

  it("dates a final game by the newest such day, and not at all when the weekday disagrees", () => {
    const start = (now: string, html = schedule) =>
      parseDivisionResults(html, "24004", Date.parse(now)).results.find(
        (game) => game.gameRef === "56804",
      )?.localStart;
    expect(start("2026-12-27T20:00:00Z")).toBe("2026-09-20T17:20");
    expect(start("2027-02-01T20:00:00Z")).toBe("2026-09-20T17:20");
    // By then the newest September 20 is a Monday.
    expect(start("2027-10-01T20:00:00Z")).toBeUndefined();
    for (const [there, without] of [
      ["Sun, Sep 20", "TBD"],
      ["5:20 PM", ""],
    ] as const) {
      const html = schedule.replaceAll(there, without);
      expect(html).not.toBe(schedule);
      const page = parseDivisionResults(html, "24004", Date.UTC(2026, 11, 27));
      expect(start("2026-12-27T20:00:00Z", html)).toBeUndefined();
      expect(page.warnings).toEqual([]);
    }
  });

  it("names neighbours from the label alone, nearest first, stronger first on a tie", () => {
    const near = source?.divisionNeighbours?.("10B") ?? [];
    expect(near.slice(0, 4)).toEqual(["10A", "10C", "10D", "9B"]);
    expect(near).not.toContain("10B");
    expect(source?.divisionNeighbours?.("4A")?.slice(0, 2)).toEqual([
      "4B",
      "4C",
    ]);
    expect(source?.divisionNeighbours?.("Main Division")).toEqual([]);
  });

  it("ranks a division from its label, stronger first, and not at all off the ladder", () => {
    const rank = source?.divisionRank;
    expect(rank?.("10A")).toBe(41);
    expect(rank?.("10B")).toBe(42);
    expect((rank?.("10B") ?? 0) - (rank?.("10A") ?? 0)).toBe(1);
    expect(rank?.("Main Division")).toBeUndefined();
    // Divisions 1 and 2 have no letter, and each is one step from the next.
    expect(rank?.("2")).toBe(12);
    expect((rank?.("3A") ?? 0) - (rank?.("2") ?? 0)).toBe(1);
    expect((rank?.("2") ?? 0) - (rank?.("1") ?? 0)).toBe(1);
    // A tier from 3 up with no letter is not on the ladder.
    expect(rank?.("10")).toBeUndefined();
  });

  it("asks only for pages robots.txt allows", () => {
    const rules = parseRobots(robots);
    for (const path of [
      "/standings/5033/?season=2143",
      "/team/24004/stats/?season=2143",
      "/team/24004/schedule/?season=2143",
    ])
      expect(allowed(rules, path)).toBe(true);
  });
});

type Run = {
  core: Core;
  sql: SqlStorage;
  urls: Map<string, string>;
  plan: (now?: number) => void;
  send: (now: number) => Promise<string[]>;
  answer: (jobId: string, body: string, now?: number) => void;
};
let sequence = 0;
async function inServer<T>(run: (run: Run) => Promise<T> | T): Promise<T> {
  const stub = namespace().getByName(`league-khl-division-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sent: string[] = [];
    const urls = new Map<string, string>();
    const keys = new Map<string, string>();
    const status = {
      day: "2030-01-01",
      fetch: "full",
      server: { sent: 0, reserve: 0, budget: 200 },
      all: { sent: 0, reserve: 0, budget: 1000 },
      hold: null,
      paused: false,
      disallowed: [],
      robotsReadAt: 0,
    } as unknown as FeedStatus;
    const feed = {
      request: async (
        _g: string,
        jobId: string,
        request: { key: string; url: string },
      ) => {
        sent.push(jobId);
        urls.set(jobId, request.url);
        keys.set(jobId, request.key);
      },
      reserve: async () => {},
      scope: async () => {},
      forget: async () => {},
      status: async () => structuredClone(status),
    };
    const port = {
      guildId: "g",
      fetch: "full",
      feed: () => feed,
    } as unknown as LeaguePort;
    const core = { storage: state.storage, league: port } as Core;
    return run({
      core,
      sql: state.storage.sql,
      urls,
      plan: (now = NOW) => planJobs(core, now, FULL),
      send: async (now) => {
        const before = sent.length;
        await runLeagueJobs(core, now * 1000);
        return sent
          .slice(before)
          .filter((id) => id.startsWith("division-stats"));
      },
      answer: (jobId, body, now = NOW) =>
        state.storage.transactionSync(() =>
          leagueJobResponse(
            core,
            jobId,
            {
              key: keys.get(jobId) ?? "",
              status: 200,
              body,
              fetchedAt: now * 1000,
              fromCache: false,
            } satisfies FeedResponse,
            now,
          ),
        ),
    });
  });
}

/** Our team plays in 10B of season 2143. No other team is stored: the season's menu names the neighbours. */
function seed(sql: SqlStorage) {
  sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Stellers')");
  sql.exec(
    "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES ('t1', 'khl', 'm', 0)",
  );
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES ('t1', 'khl', '9941', '2143', '24004', 'm', ?, 'auto')",
    NOW - 100,
  );
  sql.exec(
    "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, last_game_at) VALUES ('khl', '9941', '2143', 0, ?)",
    NOW + 30 * DAY,
  );
  sql.exec(
    "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, division, seen_at) VALUES ('khl', '9941', '2143', '24004', 'Team 24004', '10B', 0)",
  );
}
const jobs = (sql: SqlStorage) =>
  sql
    .exec<{ id: string; state: string }>(
      "SELECT id, state FROM league_jobs WHERE kind = 'division-stats' ORDER BY id",
    )
    .toArray();
const count = (sql: SqlStorage, table: string) =>
  sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n;

/** Runs one division's read to its end, answering each page; returns the URLs asked for, in order. */
async function readDivision(run: Run, now = NOW) {
  const asked: string[] = [];
  const answers: Record<string, string> = {
    standings: standings10b,
    "/team/24004/": stats10b,
    "/team/24005/": stats10b,
  };
  run.plan(now);
  for (let round = 0; round < 6; round++) {
    const sent = await run.send(now + round * 20);
    if (!sent.length) break;
    for (const id of sent) {
      const url = run.urls.get(id) as string;
      asked.push(url);
      const path = new URL(url).pathname;
      run.answer(
        id,
        path.startsWith("/standings/")
          ? path.includes("/2421/")
            ? standings10a
            : standings10b
          : path.includes("/schedule/")
            ? path.includes("/24005/")
              ? otherSchedule
              : schedule
            : (answers[path.slice(0, 12)] ?? stats10a),
        now + round * 20,
      );
    }
  }
  return asked;
}

describe("the division read of the league", () => {
  it("reads a division from the seed standings page, its own standings page and a page for each team that has played, then borrows a neighbour it was never told of", () =>
    inServer(async (run) => {
      seed(run.sql);
      const asked = await readDivision(run);
      // Our division: the seed page (the same page as its own standings page, which the feed serves from its copy)
      // and the two teams that have played (the other four have no games).
      expect(asked.slice(0, 4)).toEqual([
        "https://krakenhockeyleague.com/standings/5033/?season=2143",
        "https://krakenhockeyleague.com/standings/5033/?season=2143",
        "https://krakenhockeyleague.com/team/24004/stats/?season=2143",
        "https://krakenhockeyleague.com/team/24005/stats/?season=2143",
      ]);
      expect(asked.slice(4, 6)).toEqual([
        "https://krakenhockeyleague.com/team/24004/schedule/?season=2143",
        "https://krakenhockeyleague.com/team/24005/schedule/?season=2143",
      ]);
      expect(
        run.sql
          .exec(
            "SELECT home_ref, away_ref, home_score, away_score FROM division_results WHERE division_ref = '10B' AND game_ref = '57325'",
          )
          .one(),
      ).toMatchObject({
        home_ref: "24004",
        away_ref: "20923",
        home_score: 0,
        away_score: 14,
      });
      // Thin, so the nearest neighbour is read next, straight at the standings page the menu stored for it.
      expect(asked[6]).toBe(
        "https://krakenhockeyleague.com/standings/2421/?season=2143",
      );
      expect(count(run.sql, "division_pages")).toBeGreaterThan(20);
      expect(count(run.sql, "division_skaters")).toBeGreaterThan(30);
      expect(
        run.sql
          .exec<{ n: number }>(
            "SELECT COUNT(DISTINCT league_team_ref) AS n FROM division_skaters WHERE division_ref = '10B'",
          )
          .one().n,
      ).toBe(2);
    }));

  it("reads the results pages once more, once, where games were stored without their start", () =>
    inServer(async (run) => {
      // The pages name a day without its year.
      vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 20) });
      seed(run.sql);
      const later = NOW + 2 * DAY;
      await readDivision(run);
      const { storage } = run.core;
      const starts = () =>
        run.sql
          .exec(
            "SELECT division_ref, game_ref, local_start FROM division_results ORDER BY 1, 2",
          )
          .toArray();
      const whole = starts();
      expect(whole.some((row) => row.local_start !== null)).toBe(true);
      const read = () =>
        run.sql
          .exec("SELECT * FROM division_reads WHERE division_ref = '10B'")
          .toArray();
      const reads = read();
      // The neighbour's own weekly read is still under way beside it.
      const again = async (now: number) =>
        (await run.send(now)).filter((id) => id.includes(":starts:"));
      expect(startsMissing(storage)).toBe(false);

      // As an older release left them.
      run.sql.exec("UPDATE division_results SET local_start = NULL");
      storage.kv.delete("division-starts-read");
      expect(leagueWake(run.core, later * 1000)).toContain(later * 1000);
      run.plan(later);
      run.plan(later);
      expect(startsMissing(storage)).toBe(false);
      const sent = await again(later);
      const urls = sent.map((id) => run.urls.get(id) as string);
      expect(urls.length).toBeGreaterThan(1);
      expect(new Set(urls).size).toBe(urls.length);
      expect(urls.every((url) => /\/schedule\/\?season=2143$/.test(url))).toBe(
        true,
      );
      for (const id of sent)
        for (let twice = 0; twice < 2; twice++)
          run.answer(
            id,
            run.urls.get(id)?.includes("/24005/") ? otherSchedule : schedule,
            later,
          );
      expect(starts().filter((row) => row.division_ref === "10B")).toEqual(
        whole.filter((row) => row.division_ref === "10B"),
      );
      // The week's own read keeps its day, and pages that bring no start are not read again.
      expect(read()).toEqual(reads);
      run.sql.exec("UPDATE division_results SET local_start = NULL");
      run.plan(later + 60);
      expect(await again(later + 60)).toEqual([]);
      expect(leagueWake(run.core, later * 1000)).not.toContain(later * 1000);
    }));

  it("offers the learning store every game of a division it has read, by names from the results pages alone", () =>
    inServer(async (run) => {
      vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 20) });
      seed(run.sql);
      await readDivision(run);
      const offered: SavedGame[] = [];
      await savedSheetsDay({
        ...run.core,
        env: {
          HONE_SHEETS: {
            wants: async (games: SavedGame[]) => {
              offered.push(...games);
              return { films: 0, games: [] };
            },
          },
        } as unknown as Env,
      });
      const { starts } = run.sql
        .exec<{ starts: number }>(
          "SELECT COUNT(DISTINCT game_ref) AS starts FROM division_results WHERE local_start IS NOT NULL",
        )
        .one();
      expect(starts).toBeGreaterThan(4);
      expect(offered).toHaveLength(starts);
      // The linked team is known by its own name, its opponents by the page's.
      expect(offered).toContainEqual({
        start: "2026-11-01T15:45",
        home: "Team 24004",
        away: "Mad Hat Tricks",
      });
      // The list of teams that people choose from gets no longer.
      expect(count(run.sql, "league_teams")).toBe(1);
    }));

  it("stores a page once however often it is delivered, and a restart mid-division plans nothing twice", () =>
    inServer(async (run) => {
      seed(run.sql);
      run.plan();
      const [first] = await run.send(NOW);
      // A restart plans again while the first page is on its way.
      run.plan(NOW + 30);
      run.plan(NOW + 60);
      expect(jobs(run.sql)).toHaveLength(1);
      run.answer(first as string, standings10a);
      run.answer(first as string, standings10a);
      expect(jobs(run.sql).map((job) => job.state)).toEqual(["done", "due"]);
      const [second] = await run.send(NOW + 20);
      // Restart again with the second page waiting, then deliver the answer twice.
      run.plan(NOW + 40);
      expect(jobs(run.sql)).toHaveLength(2);
      run.answer(second as string, standings10b, NOW + 20);
      run.answer(second as string, standings10b, NOW + 20);
      expect(jobs(run.sql)).toHaveLength(4);
      expect(
        run.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM league_jobs WHERE kind = 'division-stats' AND state = 'due'",
          )
          .one().n,
      ).toBe(2);
      const [team] = await run.send(NOW + 40);
      run.plan(NOW + 50);
      const dirty = () =>
        run.sql
          .exec<{ team_id: string }>("SELECT team_id FROM lineup_dirty")
          .toArray()
          .map((row) => row.team_id);
      run.sql.exec("DELETE FROM lineup_dirty");
      run.answer(team as string, stats10b, NOW + 40);
      expect(dirty()).toEqual([]);
      run.sql.exec("DELETE FROM lineup_dirty");
      run.answer(team as string, stats10b, NOW + 40);
      expect(dirty()).toEqual([]);
      const players = count(run.sql, "division_skaters");
      expect(players).toBe(
        parseTeamSeasonStats(stats10b, "24004").skaters.length,
      );
      run.answer(team as string, stats10b, NOW + 41);
      expect(count(run.sql, "division_skaters")).toBe(players);
    }));

  it("skips a missing standings page with a warning and never counts the division as read", () =>
    inServer(async (run) => {
      seed(run.sql);
      run.plan();
      const [first] = await run.send(NOW);
      run.sql.exec(
        "UPDATE league_jobs SET request_key = 'k' WHERE id = ?",
        first,
      );
      leagueJobResponse(
        run.core,
        first as string,
        {
          key: "k",
          status: 404,
          body: "",
          fetchedAt: NOW * 1000,
          fromCache: false,
        } as FeedResponse,
        NOW,
      );
      const row = run.sql
        .exec<{ state: string; last_error: string }>(
          "SELECT state, last_error FROM league_jobs WHERE id = ?",
          first,
        )
        .one();
      expect(row.state).toBe("skipped");
      expect(row.last_error).toContain("missing");
      expect(count(run.sql, "division_reads")).toBe(0);
    }));

  it("leaves a division unread when its team stats page is missing", () =>
    inServer(async (run) => {
      seed(run.sql);
      run.plan();
      const [first] = await run.send(NOW);
      run.answer(first as string, standings10b);
      const [second] = await run.send(NOW + 20);
      run.answer(second as string, standings10b, NOW + 20);
      const [team] = await run.send(NOW + 40);
      run.sql.exec(
        "UPDATE league_jobs SET request_key = 'k' WHERE id = ?",
        team,
      );
      leagueJobResponse(
        run.core,
        team as string,
        {
          key: "k",
          status: 404,
          body: "",
          fetchedAt: NOW * 1000,
          fromCache: false,
        } as FeedResponse,
        NOW + 40,
      );
      expect(count(run.sql, "division_reads")).toBe(0);
    }));

  it("keeps a team that has played no games without rows", () =>
    inServer(async (run) => {
      seed(run.sql);
      run.sql.exec(
        "INSERT INTO division_skaters (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref, name, games, goals, assists, points, pim, fetched_at) VALUES ('khl', '9941', '2143', '10B', '24146', 'old', 'Old Row', 1, 0, 0, 0, 0, 0)",
      );
      await readDivision(run);
      expect(
        run.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM division_skaters WHERE league_team_ref = '24146'",
          )
          .one().n,
      ).toBe(0);
    }));

  it("stores a team whose stats table is empty as having no players", () =>
    inServer(async (run) => {
      seed(run.sql);
      run.plan();
      const [first] = await run.send(NOW);
      run.answer(first as string, standings10a);
      const [second] = await run.send(NOW + 20);
      run.answer(second as string, standings10b, NOW + 20);
      const [team] = await run.send(NOW + 40);
      run.answer(team as string, statsEmpty, NOW + 40);
      expect(jobs(run.sql).find((job) => job.id === team)?.state).toBe("done");
      expect(count(run.sql, "division_skaters")).toBe(0);
    }));

  it("declares the division read at full scope only", async () => {
    const job = {
      id: "j",
      kind: "division-stats",
      payload: { seasonRef: "2143", divisionRef: "10B" },
    } as unknown as SourceJob;
    await expect(
      source?.request(job, {
        scope: "schedule",
        guildId: "g",
        secret: async () => null,
      }),
    ).resolves.toBeNull();
  });
});
