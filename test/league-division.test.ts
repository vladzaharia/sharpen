import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import {
  DIVISION_THIN,
  divisionIsThin,
  divisionResults,
  divisionSkaters,
  divisionTeamPlayers,
} from "../src/team/league/division";
import {
  forgetDivisionSeason,
  pruneDivisionRows,
} from "../src/team/league/division-rows";
import type { FeedStatus } from "../src/team/league/feed";
import {
  type LeaguePort,
  leagueJobResponse,
  runLeagueJobs,
} from "../src/team/league/jobs";
import type { FeedResponse } from "../src/team/league/provider";
import { type PlanGate, planJobs } from "../src/team/league/sync";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { divisionFake, registerDivisionFake } from "./division-fake";
import { namespace } from "./helpers";

const DAY = 24 * 3600;
const s = (ms: number) => Math.floor(ms / 1000);
/** Tuesday 1 January 2030, 12:00 league time. */
const NOW = s(Date.UTC(2030, 0, 1, 20));
const FULL: PlanGate = { scope: "full", disallowed: [] };
const fake = divisionFake;

let unregister = () => {};
beforeAll(() => {
  unregister = registerDivisionFake();
});
afterAll(() => unregister());
type Ctx = {
  core: Core;
  sql: SqlStorage;
  sent: string[];
  status: FeedStatus;
  plan: (now?: number) => void;
  /** Runs the due jobs at `now`, sending each page; returns the jobs sent. */
  send: (now: number) => Promise<string[]>;
  /** Delivers `body` for the page a job waits on. */
  answer: (jobId: string, body: object, now?: number, status?: number) => void;
};
let sequence = 0;
async function inServer<T>(run: (ctx: Ctx) => Promise<T> | T): Promise<T> {
  const stub = namespace().getByName(`league-division-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sql = state.storage.sql;
    const sent: string[] = [];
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
      request: async (_g: string, jobId: string, request: { key: string }) => {
        sent.push(jobId);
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
      sql,
      sent,
      status,
      plan: (now = NOW) => planJobs(core, now, FULL),
      send: async (now) => {
        const before = sent.length;
        await runLeagueJobs(core, now * 1000);
        return sent.slice(before);
      },
      answer: (jobId, body, now = NOW, status = 200) =>
        state.storage.transactionSync(() =>
          leagueJobResponse(
            core,
            jobId,
            {
              key: keys.get(jobId) ?? "",
              status,
              body: JSON.stringify(body),
              fetchedAt: now * 1000,
              fromCache: false,
            } satisfies FeedResponse,
            now,
          ),
        ),
    });
  });
}

/** Our team ('t1') plays in division B of season 77; the league has a team in each division. Other seasons get their own team. */
function seed(sql: SqlStorage, divisions = ["A", "B", "C", "D"]) {
  sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Ice Owls')");
  link(sql, "t1", "77", "T-B");
  source(sql);
  for (const division of divisions)
    sql.exec(
      "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, division, seen_at) VALUES ('divfake', 'L1', '77', ?, ?, ?, 0)",
      `T-${division}`,
      `Team ${division}`,
      division,
    );
}
/** A link makes its team's source row from the registry, which does not hold the fake: the server sets it. */
function source(sql: SqlStorage) {
  sql.exec(
    "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES ('t1', 'divfake', 'm', 0) ON CONFLICT(team_id) DO UPDATE SET source = excluded.source",
  );
}
function link(sql: SqlStorage, team: string, season: string, ref: string) {
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES (?, 'divfake', 'L1', ?, ?, 'm', ?, 'auto')",
    team,
    season,
    ref,
    NOW - 100,
  );
  sql.exec(
    "INSERT OR IGNORE INTO league_seasons (provider, league_ref, season_ref, discovered_at, last_game_at) VALUES ('divfake', 'L1', ?, 0, ?)",
    season,
    NOW + 30 * DAY,
  );
}

const SEASON = { provider: "divfake", leagueRef: "L1", seasonRef: "77" };
type JobRow = {
  id: string;
  state: string;
  last_error: string | null;
  attempts: number;
  due_at: number;
};
const jobs = (sql: SqlStorage) =>
  sql
    .exec<JobRow>(
      "SELECT id, state, last_error, attempts, due_at FROM league_jobs WHERE kind = 'division-stats' ORDER BY id",
    )
    .toArray();
const roots = (sql: SqlStorage) =>
  jobs(sql).filter((job) => /:w[\d-]+$/.test(job.id));
const planned = (sql: SqlStorage) =>
  roots(sql)
    .map((job) => job.id.split(":")[4] as string)
    .sort();
const count = (sql: SqlStorage, table: string) =>
  sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n;
/** One division's stored skater-games, set directly, and read at `at`. */
const weigh = (sql: SqlStorage, division: string, games: number, at = NOW) => {
  sql.exec(
    "DELETE FROM division_skaters WHERE division_ref = ? AND provider = 'divfake'",
    division,
  );
  sql.exec(
    "INSERT INTO division_skaters (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref, name, games, goals, assists, points, pim, fetched_at) VALUES ('divfake', 'L1', '77', ?, ?, 'p1', 'P One', ?, 0, 0, 0, 0, ?)",
    division,
    `T-${division}`,
    games,
    at,
  );
  sql.exec(
    "INSERT OR REPLACE INTO division_reads (provider, league_ref, season_ref, division_ref, fetched_at) VALUES ('divfake', 'L1', '77', ?, ?)",
    division,
    at,
  );
};
const page = (division: string, games = 10, extra: object = {}) => ({
  teams: [`T-${division}`],
  skaters: [
    {
      leagueTeamRef: `T-${division}`,
      playerRef: `${division}-p1`,
      name: `${division} One`,
      games,
      goals: 3,
      assists: 2,
      pim: 4,
    },
  ],
  goalies: [
    {
      leagueTeamRef: `T-${division}`,
      playerRef: `${division}-g1`,
      name: `${division} Goalie`,
      games: 8,
      savePct: 0.9,
      goalsAgainst: 20,
    },
  ],
  results: [
    {
      gameRef: `${division}-g1`,
      homeRef: `T-${division}`,
      awayRef: "T-X",
      homeScore: 4,
      awayScore: 2,
      localStart: "2030-01-01T20:00",
    },
  ],
  ...extra,
});
const WEEK_LATER = NOW + 8 * DAY;

describe("the weekly division read: planning", () => {
  it("plans our own division and nothing else while it is not thin", () =>
    inServer(({ sql, plan }) => {
      seed(sql);
      weigh(sql, "B", DIVISION_THIN + 1, NOW - 8 * DAY);
      plan();
      expect(planned(sql)).toEqual(["B"]);
    }));

  it("names a job for the division and the week, sets both in its payload, and reads a division once a week", () =>
    inServer(({ sql, plan }) => {
      seed(sql);
      plan();
      plan(NOW + 3600);
      const [job] = roots(sql);
      expect(job?.id).toBe("division-stats:divfake:L1:77:B:w2029-12-31");
      expect(
        sql
          .exec<{ payload: string }>("SELECT payload FROM league_jobs")
          .toArray()
          .map((row) => JSON.parse(row.payload))
          .find((payload) => payload.divisionRef),
      ).toMatchObject({ divisionRef: "B", week: "w2029-12-31" });
      expect(jobs(sql)).toHaveLength(1);
      // Read and thick: inside the week nothing more; a week on, the next week's job.
      sql.exec("UPDATE league_jobs SET state = 'done'");
      weigh(sql, "B", DIVISION_THIN + 1);
      plan(NOW + 6 * DAY);
      expect(jobs(sql)).toHaveLength(1);
      plan(WEEK_LATER);
      expect(planned(sql)).toEqual(["B", "B"]);
    }));

  it("does not plan a division again while its read is on its way, whatever key the source gives its job", () =>
    inServer(({ sql, plan }) => {
      seed(sql);
      plan();
      // The week rolls over with the first read still waiting: no second job for the division.
      plan(NOW + 6 * DAY);
      expect(jobs(sql)).toHaveLength(1);
    }));

  it("borrows the nearest neighbours one at a time, each only while the one before is thin", () =>
    inServer(({ sql, plan }) => {
      seed(sql);
      weigh(sql, "B", 10, NOW - 8 * DAY);
      plan();
      // B is thin: its nearest neighbour (A) is planned, the next not yet.
      expect(planned(sql)).toEqual(["A", "B"]);
      sql.exec("UPDATE league_jobs SET state = 'done'");
      weigh(sql, "A", 10, NOW);
      plan();
      expect(planned(sql)).toEqual(["A", "B", "C"]);
      sql.exec("UPDATE league_jobs SET state = 'done'");
      weigh(sql, "C", 10, NOW);
      plan(NOW + 60);
      // Three neighbours at most; A and C are read, so D (the third) joins now.
      expect(planned(sql)).toEqual(["A", "B", "C", "D"]);
    }));

  it("stops borrowing once a neighbour is not thin", () =>
    inServer(({ sql, plan }) => {
      seed(sql);
      weigh(sql, "B", 10, NOW - 8 * DAY);
      weigh(sql, "A", DIVISION_THIN + 1, NOW - 8 * DAY);
      plan();
      expect(planned(sql)).toEqual(["A", "B"]);
    }));

  it("borrows nothing from a source with no neighbours", () =>
    inServer(({ sql, plan }) => {
      const neighbours = fake.divisionNeighbours;
      (fake as { divisionNeighbours?: unknown }).divisionNeighbours = undefined;
      try {
        seed(sql);
        weigh(sql, "B", 10, NOW - 8 * DAY);
        plan();
        expect(planned(sql)).toEqual(["B"]);
      } finally {
        (fake as { divisionNeighbours?: unknown }).divisionNeighbours =
          neighbours;
      }
    }));

  it("begins at most four divisions a day, across seasons", () =>
    inServer(({ sql, plan }) => {
      sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Ice Owls')");
      for (const season of ["71", "72", "73", "74", "75", "76"]) {
        link(sql, "t1", season, `T-${season}`);
        sql.exec(
          "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, division, seen_at) VALUES ('divfake', 'L1', ?, ?, 'Owls', 'A', 0)",
          season,
          `T-${season}`,
        );
      }
      source(sql);
      plan();
      expect(roots(sql)).toHaveLength(4);
      // The rest wait for the next day.
      plan(NOW + 60);
      expect(roots(sql)).toHaveLength(4);
    }));

  it("plans nothing for an archived season", () =>
    inServer(({ sql, plan }) => {
      seed(sql);
      sql.exec("UPDATE league_seasons SET state = 'archived'");
      plan();
      expect(jobs(sql)).toEqual([]);
    }));

  it("sends nothing for a page robots.txt bars and records why", () =>
    inServer(async ({ sql, status, plan, send }) => {
      seed(sql);
      status.disallowed = ["division"];
      plan();
      expect(await send(NOW)).toEqual([]);
      const [job] = jobs(sql);
      expect(job?.state).toBe("skipped");
      expect(job?.last_error).toMatch(/disallowed/);
      expect(count(sql, "division_skaters")).toBe(0);
      // Not asked for again the same week.
      plan(NOW + 3600);
      expect(await send(NOW + 3600)).toEqual([]);
      expect(jobs(sql)).toHaveLength(1);
    }));
});

describe("the weekly division read: storing", () => {
  it("stores a page once however often it is delivered, and fetches it once", () =>
    inServer(async ({ sql, plan, send, answer, sent }) => {
      seed(sql);
      plan();
      const [first] = await send(NOW);
      answer(first as string, page("B"));
      answer(first as string, page("B"));
      expect(count(sql, "division_skaters")).toBe(1);
      expect(count(sql, "division_goalies")).toBe(1);
      expect(
        sql.exec("SELECT local_start FROM division_results").toArray(),
      ).toEqual([{ local_start: "2030-01-01T20:00" }]);
      // Our division came back thin, so its neighbour is planned; ours is done.
      expect(jobs(sql).map((job) => [job.id.split(":")[4], job.state])).toEqual(
        [
          ["A", "due"],
          ["B", "done"],
        ],
      );
      plan(NOW + 60);
      await send(NOW + 60);
      expect(sent.filter((id) => id.includes(":B:"))).toHaveLength(1);
    }));

  it("keeps one set of rows when a restart plans again with the job waiting", () =>
    inServer(async ({ sql, plan, send, answer }) => {
      seed(sql);
      plan();
      const [first] = await send(NOW);
      plan(NOW + 30);
      plan(NOW + 60);
      expect(jobs(sql)).toHaveLength(1);
      answer(first as string, page("B", 5));
      answer(first as string, page("B", 9));
      expect(
        sql.exec<{ games: number }>("SELECT games FROM division_skaters").one()
          .games,
      ).toBe(5);
    }));

  it("names a later page for its week, so last week's page never stands in for it", () =>
    inServer(async ({ sql, plan, send, answer }) => {
      seed(sql);
      weigh(sql, "B", DIVISION_THIN + 1, NOW - 8 * DAY);
      plan();
      const [first] = await send(NOW);
      answer(first as string, page("B", 100, { next: ["2"] }));
      const second = jobs(sql).find((job) => job.id.endsWith(":w2029-12-31:2"));
      expect(second?.state).toBe("due");
      const [page2] = await send(NOW + 60);
      answer(page2 as string, page("B", 100), NOW + 60);
      expect(
        jobs(sql).find((job) => job.id.endsWith(":w2029-12-31:2"))?.state,
      ).toBe("done");
      // Next week: the root and its page 2 are new jobs, and page 2 is asked for again.
      plan(WEEK_LATER);
      const again = (await send(WEEK_LATER)).find((id) =>
        id.endsWith(":B:w2030-01-07"),
      );
      const results = page("B").results.map((game) => ({
        ...game,
        localStart: undefined,
      }));
      answer(
        again as string,
        page("B", 100, { next: ["2"], results }),
        WEEK_LATER,
      );
      expect(
        jobs(sql).find((job) => job.id.endsWith(":w2030-01-07:2"))?.state,
      ).toBe("due");
      // A page that lacks a game's start leaves the one that is known.
      expect(
        sql.exec("SELECT local_start FROM division_results").toArray(),
      ).toEqual([{ local_start: "2030-01-01T20:00" }]);
    }));

  it("tries a bad page once more a day later, then lets it go until next week, without ever failing the team", () =>
    inServer(async ({ sql, plan, send, answer }) => {
      seed(sql);
      plan();
      const [first] = await send(NOW);
      const bad = {
        teams: [],
        skaters: [
          {
            leagueTeamRef: "x",
            playerRef: "p",
            name: "n",
            games: 1,
            goals: 0,
            assists: 0,
            pim: 0,
          },
        ],
      };
      answer(first as string, bad);
      expect(count(sql, "division_skaters")).toBe(0);
      let [job] = jobs(sql);
      expect(job).toMatchObject({ state: "due", attempts: 1 });
      expect((job?.due_at ?? 0) - NOW).toBeGreaterThanOrEqual(DAY);
      const [retry] = await send(NOW + DAY);
      answer(retry as string, bad, NOW + DAY);
      [job] = jobs(sql);
      expect(job?.state).toBe("skipped");
      expect(
        sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM league_jobs WHERE state = 'failed'",
          )
          .one().n,
      ).toBe(0);
      expect(sql.exec("SELECT 1 FROM ca_alerts").toArray()).toEqual([]);
      // Not tried again this week.
      plan(NOW + 2 * DAY);
      expect(await send(NOW + 2 * DAY)).toEqual([]);
    }));

  it("skips a division page that is not there, and does not count the division as read", () =>
    inServer(async ({ sql, plan, send, answer }) => {
      seed(sql);
      sql.exec(
        "INSERT INTO division_pages VALUES ('divfake', 'L1', '77', 'B', 'obsolete')",
      );
      plan();
      const [first] = await send(NOW);
      answer(first as string, {}, NOW, 404);
      expect(count(sql, "division_pages")).toBe(0);
      plan(NOW + DAY);
      expect(await send(NOW + DAY)).toEqual([]);
      expect(count(sql, "division_reads")).toBe(0);
      expect(count(sql, "division_skaters")).toBe(0);
      expect(jobs(sql).map((job) => [job.id.split(":")[4], job.state])).toEqual(
        [["B", "skipped"]],
      );
      plan(WEEK_LATER);
      const [next] = await send(WEEK_LATER);
      expect(next).toBeDefined();
      expect(
        sql
          .exec(
            "SELECT json_extract(payload, '$.standingsRef') AS ref FROM league_jobs WHERE id = ?",
            next,
          )
          .one(),
      ).toEqual({ ref: null });
    }));

  it("does not count a missing team page as an empty division or borrow a neighbour", () =>
    inServer(async ({ sql, plan, send, answer }) => {
      seed(sql);
      plan();
      const [first] = await send(NOW);
      answer(first as string, { teams: [], next: ["team"] });
      expect(count(sql, "division_reads")).toBe(0);
      const [teamPage] = await send(NOW + 1);
      answer(teamPage as string, {}, NOW + 1, 404);
      expect(count(sql, "division_reads")).toBe(0);
      plan(NOW + DAY);
      expect(await send(NOW + DAY)).toEqual([]);
      expect(planned(sql)).toEqual(["B"]);
    }));

  it("leaves out a person who asked to be forgotten, when storing and when reading", () =>
    inServer(async ({ sql, plan, send, answer }) => {
      seed(sql);
      sql.exec(
        "INSERT INTO people (id, name, created_at) VALUES ('pp', 'Pat', 0)",
      );
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES ('pp', 'divfake', 'L1', 'B-p1', 'm', 0)",
      );
      weigh(sql, "B", 5);
      sql.exec("UPDATE division_skaters SET player_ref = 'B-p1'");
      expect(divisionSkaters(sql, SEASON, "B")).toHaveLength(1);
      sql.exec("INSERT INTO lineup_excluded (person_id, at) VALUES ('pp', 0)");
      expect(divisionSkaters(sql, SEASON, "B")).toEqual([]);
      sql.exec("DELETE FROM player_league_links WHERE person_id = 'pp'");
      expect(count(sql, "division_skaters")).toBe(0);
      plan(WEEK_LATER);
      const first = (await send(WEEK_LATER)).find((id) => id.includes(":B:"));
      answer(first as string, page("B"), WEEK_LATER);
      expect(count(sql, "division_skaters")).toBe(0);
      expect(count(sql, "division_goalies")).toBe(1);
    }));

  it("stores nothing for a response that comes after the season is archived, a link cleared or the team deleted", () =>
    inServer(async ({ sql, plan, send, answer }) => {
      seed(sql);
      plan();
      const [first] = await send(NOW);
      sql.exec("UPDATE league_seasons SET state = 'archived'");
      answer(first as string, page("B"));
      expect(count(sql, "division_skaters")).toBe(0);
      expect(count(sql, "division_reads")).toBe(0);
      expect(jobs(sql)[0]?.state).toBe("skipped");
    }));
});

describe("the weekly division read: removing", () => {
  it("removes the rows and the waiting jobs with a season, a cleared link and a deleted team", () =>
    inServer(({ sql, plan }) => {
      seed(sql);
      plan();
      for (const season of ["77", "78"])
        sql.exec(
          "INSERT INTO division_skaters (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref, name, games, goals, assists, points, pim, fetched_at) VALUES ('divfake', 'L1', ?, 'B', 'T-B', 'p', 'n', 1, 0, 0, 0, 0, 0)",
          season,
        );
      forgetDivisionSeason(sql, {
        provider: "divfake",
        league_ref: "L1",
        season_ref: "78",
      });
      expect(count(sql, "division_skaters")).toBe(1);
      expect(jobs(sql)).toHaveLength(1);
      forgetDivisionSeason(sql, {
        provider: "divfake",
        league_ref: "L1",
        season_ref: "77",
      });
      expect(jobs(sql)).toEqual([]);
      plan();
      expect(jobs(sql)).toHaveLength(1);
      sql.exec("DELETE FROM team_league_links");
      pruneDivisionRows(sql);
      expect(count(sql, "division_skaters")).toBe(0);
      expect(jobs(sql)).toEqual([]);
    }));

  it("is removed with the team", () =>
    inServer(({ sql, plan }) => {
      seed(sql);
      plan();
      weigh(sql, "B", 5);
      new Profiles(sql).deleteTeam("t1");
      expect(count(sql, "division_skaters")).toBe(0);
      expect(count(sql, "division_reads")).toBe(0);
      expect(jobs(sql)).toEqual([]);
    }));
});

describe("what a consumer reads", () => {
  it("lists a division's skaters, one team's players, its results and whether it is thin", () =>
    inServer(async ({ sql, plan, send, answer }) => {
      seed(sql);
      expect(divisionIsThin(sql, SEASON, "B")).toBe(true);
      plan();
      const [first] = await send(NOW);
      answer(first as string, page("B", DIVISION_THIN));
      expect(divisionIsThin(sql, SEASON, "B")).toBe(false);
      expect(divisionSkaters(sql, SEASON, "B")).toEqual([
        {
          leagueTeamRef: "T-B",
          playerRef: "B-p1",
          name: "B One",
          games: DIVISION_THIN,
          goals: 3,
          assists: 2,
          points: 5,
          pim: 4,
        },
      ]);
      expect(divisionTeamPlayers(sql, SEASON, "B", "T-B")).toEqual({
        skaters: divisionSkaters(sql, SEASON, "B"),
        goalies: [
          {
            leagueTeamRef: "T-B",
            playerRef: "B-g1",
            name: "B Goalie",
            games: 8,
            savePct: 0.9,
            goalsAgainst: 20,
          },
        ],
      });
      expect(divisionTeamPlayers(sql, SEASON, "B", "T-Z").skaters).toEqual([]);
      expect(divisionResults(sql, SEASON, "B")).toEqual([
        {
          gameRef: "B-g1",
          homeRef: "T-B",
          awayRef: "T-X",
          homeScore: 4,
          awayScore: 2,
          localStart: "2030-01-01T20:00",
        },
      ]);
    }));

  it("keeps person records out of the rows", () =>
    inServer(({ sql }) => {
      seed(sql);
      weigh(sql, "B", 10);
      expect(count(sql, "people")).toBe(0);
      expect(count(sql, "league_players")).toBe(0);
    }));
});
