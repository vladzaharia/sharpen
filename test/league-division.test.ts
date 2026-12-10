import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import { DIVISION_THIN } from "../src/team/league/division";
import { forgetDivisionSeason } from "../src/team/league/division-rows";
import type { FeedStatus } from "../src/team/league/feed";
import {
  type LeaguePort,
  leagueJobResponse,
  runLeagueJobs,
} from "../src/team/league/jobs";
import type {
  FeedResponse,
  LeagueDivisionRecord,
  PageKind,
} from "../src/team/league/provider";
import type { LeagueSource } from "../src/team/league/source";
import type { Cadence } from "../src/team/league/sources";
import { SOURCE_RUNTIMES } from "../src/team/league/sources/runtimes";
import { type PlanGate, planJobs } from "../src/team/league/sync";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";

const DAY = 24 * 3600;
const s = (ms: number) => Math.floor(ms / 1000);
/** Tuesday 1 January 2030, 12:00 league time. */
const NOW = s(Date.UTC(2030, 0, 1, 20));
const FULL: PlanGate = { scope: "full", disallowed: [] };
const LADDER = ["A", "B", "C", "D"];

/** A source with a division read: one page per division, its body is the division's record as JSON. */
const fake = {
  id: "divfake",
  name: "Division fake",
  cadence: {
    refresh: { every: "week", weekday: 1, hour: 6 },
    preGame: { before: 6 * 3600, when: "uncovered" },
    postGame: { after: [3] },
  } satisfies Cadence,
  divisionStats: true,
  divisionLadder: (division: string, known: readonly string[]) =>
    LADDER.includes(division) ? LADDER.filter((d) => known.includes(d)) : [],
  feed: {
    kinds: ["division", "robots"] as PageKind[],
    schedule: [] as PageKind[],
    leagueWide: [] as PageKind[],
    neverFetched: () => false,
    samples: { division: "/division/1" },
  },
  jobsFor(need: { kind: string; divisionRef?: string; link?: unknown }) {
    if (need.kind !== "division") return [];
    const link = need.link as {
      provider: string;
      leagueRef: string;
      seasonRef: string;
    };
    return [
      {
        kind: "division-stats",
        key: `${link.provider}:${link.leagueRef}:${link.seasonRef}:${need.divisionRef}`,
        cls: 1,
        payload: { divisionRef: need.divisionRef },
      },
    ];
  },
  pageOf: () => ({ page: "division", leagueWide: false }),
  request: async (job: { payload: { divisionRef?: string } }) => ({
    key: `division:${job.payload.divisionRef}`,
    url: `https://league.test/division/${job.payload.divisionRef}`,
    page: "division",
    accept: "json",
    ttlMs: 0,
    maxBytes: 100000,
  }),
  parse: (
    job: { payload: { divisionRef?: string } },
    response: { body: string },
  ) => ({
    batch: {
      coverage: { season: "77", complete: true },
      warnings: [],
      division: {
        divisionRef: job.payload.divisionRef,
        ...JSON.parse(response.body),
      } as LeagueDivisionRecord,
    },
  }),
  notFound: () => null,
} as unknown as LeagueSource;

let unregister = () => {};
beforeAll(() => {
  const runtimes = SOURCE_RUNTIMES as Record<string, LeagueSource>;
  runtimes[fake.id] = fake;
  unregister = () => delete runtimes[fake.id];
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
  answer: (jobId: string, body: object, now?: number) => void;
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
      answer: (jobId, body, now = NOW) =>
        state.storage.transactionSync(() =>
          leagueJobResponse(
            core,
            jobId,
            {
              key: keys.get(jobId) ?? "",
              status: 200,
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

/** Our team, playing in division B, with teams in every division of the ladder. */
function seed(sql: SqlStorage, divisions = LADDER) {
  sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Ice Owls')");
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES ('t1', 'divfake', 'L1', '77', 'T-B', 'm', ?, 'auto')",
    NOW - 100,
  );
  sql.exec(
    "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES ('t1', 'divfake', 'm', 0)",
  );
  sql.exec(
    "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, last_game_at) VALUES ('divfake', 'L1', '77', 0, ?)",
    NOW + 30 * DAY,
  );
  for (const division of divisions)
    sql.exec(
      "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, division, seen_at) VALUES ('divfake', 'L1', '77', ?, ?, ?, 0)",
      `T-${division}`,
      `Team ${division}`,
      division,
    );
}

const jobs = (sql: SqlStorage) =>
  sql
    .exec<{ id: string; state: string; last_error: string | null }>(
      "SELECT id, state, last_error FROM league_jobs WHERE kind = 'division-stats' ORDER BY id",
    )
    .toArray();
const divisionsPlanned = (sql: SqlStorage) =>
  jobs(sql).map((job) => job.id.split(":")[4]);
const count = (sql: SqlStorage, table: string) =>
  sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n;
/** One division's stored skater-games, set directly. */
const weigh = (sql: SqlStorage, division: string, games: number) => {
  sql.exec(
    "DELETE FROM division_skaters WHERE division_ref = ? AND provider = 'divfake'",
    division,
  );
  sql.exec(
    "INSERT INTO division_skaters (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref, games, goals, assists, points, fetched_at) VALUES ('divfake', 'L1', '77', ?, ?, 'p1', ?, 0, 0, 0, ?)",
    division,
    `T-${division}`,
    games,
    NOW,
  );
  sql.exec(
    "INSERT OR REPLACE INTO division_reads (provider, league_ref, season_ref, division_ref, fetched_at) VALUES ('divfake', 'L1', '77', ?, ?)",
    division,
    NOW,
  );
};
const page = (division: string, games = 10) => ({
  skaterTeams: [`T-${division}`],
  skaters: [
    {
      leagueTeamRef: `T-${division}`,
      playerRef: `${division}-p1`,
      games,
      goals: 3,
      assists: 2,
    },
  ],
  results: [
    {
      gameRef: `${division}-g1`,
      homeRef: `T-${division}`,
      awayRef: "T-X",
      homeScore: 4,
      awayScore: 2,
    },
  ],
});

describe("a source with a division read", () => {
  const link = {
    teamId: "t1",
    provider: "divfake",
    leagueRef: "L1",
    seasonRef: "77",
    leagueTeamRef: "T-B",
  };
  const need = {
    kind: "division",
    link,
    divisionRef: "A",
    week: "w2030-01-07",
  } as const;

  it("plans one job on a page its feed rules know, at full scope only, and names its ladder purely", () => {
    const [spec] = fake.jobsFor(need, { scope: "full" });
    expect(spec?.key).not.toBe("");
    const { page } = fake.pageOf({
      kind: spec?.kind ?? "",
      payload: spec?.payload as never,
    });
    expect(fake.feed.kinds).toContain(page);
    expect(fake.feed.schedule).not.toContain(page);
    expect(fake.divisionLadder?.("B", ["A", "B"])).toEqual(["A", "B"]);
    expect(fake.divisionLadder?.("Z", ["A", "B"])).toEqual([]);
  });
});

describe("the weekly division read", () => {
  it("plans our division once and no other while it is not thin", () =>
    inServer(({ sql, plan }) => {
      seed(sql);
      weigh(sql, "B", DIVISION_THIN + 1);
      plan(NOW + 8 * DAY);
      // Read a week ago and not thin: only our own division comes back, nothing is borrowed.
      expect(divisionsPlanned(sql)).toEqual(["B"]);
    }));

  it("plans a division at most once a week", () =>
    inServer(({ sql, plan }) => {
      seed(sql);
      plan();
      plan(NOW + 3600);
      expect(divisionsPlanned(sql)).toEqual(["B"]);
      // Settled and read: nothing again inside the week, the next one a week on.
      sql.exec("UPDATE league_jobs SET state = 'done'");
      weigh(sql, "B", DIVISION_THIN + 1);
      plan(NOW + 6 * DAY);
      expect(jobs(sql)).toHaveLength(1);
      plan(NOW + 8 * DAY);
      expect(jobs(sql)).toHaveLength(2);
    }));

  it("borrows one step while our division is thin, and a second only when the nearer is thin too", () =>
    inServer(({ sql, plan }) => {
      seed(sql);
      plan();
      weigh(sql, "B", 10);
      sql.exec("UPDATE league_jobs SET state = 'done'");
      plan(NOW + 8 * DAY);
      expect(divisionsPlanned(sql).sort()).toEqual(["B", "B", "A"].sort());
      // Our division read and thin: its neighbour up the ladder is planned, not the one beyond.
      expect(jobs(sql).filter((job) => job.id.includes(":A:"))).toHaveLength(1);
      expect(jobs(sql).some((job) => job.id.includes(":C:"))).toBe(false);
      weigh(sql, "A", 10);
      sql.exec("UPDATE league_jobs SET state = 'done'");
      plan(NOW + 9 * DAY);
      // The nearer is itself thin, so a second step goes the same way; our own division was read a day ago.
      expect(divisionsPlanned(sql)).not.toContain("D");
    }));

  it("stops at the first step when the nearer division is not thin", () =>
    inServer(({ sql, plan }) => {
      seed(sql, ["A", "B", "C"]);
      weigh(sql, "B", 10);
      weigh(sql, "C", DIVISION_THIN + 1);
      sql.exec("UPDATE division_reads SET fetched_at = ?", NOW - 8 * DAY);
      plan();
      // B is thin, so its nearer division (the one up, A) is wanted; C is not asked for.
      expect(divisionsPlanned(sql).some((id) => id === "A")).toBe(true);
      expect(divisionsPlanned(sql)).not.toContain("C");
    }));

  it("goes down the ladder from the top division", () =>
    inServer(({ sql, plan }) => {
      seed(sql);
      sql.exec(
        "UPDATE team_league_links SET league_team_ref = 'T-A' WHERE team_id = 't1'",
      );
      weigh(sql, "A", 10);
      sql.exec("UPDATE division_reads SET fetched_at = ?", NOW - 8 * DAY);
      plan();
      expect(divisionsPlanned(sql).sort()).toEqual(["A", "B"]);
    }));

  it("borrows nothing from a source with no ladder", () =>
    inServer(({ sql, plan }) => {
      const ladder = fake.divisionLadder;
      (fake as { divisionLadder?: unknown }).divisionLadder = undefined;
      try {
        seed(sql);
        weigh(sql, "B", 10);
        sql.exec("UPDATE division_reads SET fetched_at = ?", NOW - 8 * DAY);
        plan();
        expect(divisionsPlanned(sql)).toEqual(["B"]);
      } finally {
        (fake as { divisionLadder?: unknown }).divisionLadder = ladder;
      }
    }));

  it("begins at most four divisions a day", () =>
    inServer(({ sql, plan }) => {
      seed(sql);
      for (const season of ["78", "79", "80"]) {
        sql.exec(
          "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, last_game_at) VALUES ('divfake', 'L1', ?, 0, ?)",
          season,
          NOW + 30 * DAY,
        );
      }
      plan();
      expect(jobs(sql).length).toBeLessThanOrEqual(4);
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

  it("stores a page once however often it is delivered, and fetches it once", () =>
    inServer(async ({ sql, plan, send, answer, sent }) => {
      seed(sql);
      plan();
      const [first] = await send(NOW);
      expect(first).toBeDefined();
      answer(first as string, page("B"));
      answer(first as string, page("B"));
      expect(count(sql, "division_skaters")).toBe(1);
      expect(count(sql, "division_results")).toBe(1);
      // Our division came back thin, so its neighbour is now planned; ours is done.
      expect(jobs(sql).map((job) => [job.id.split(":")[4], job.state])).toEqual(
        [
          ["A", "due"],
          ["B", "done"],
        ],
      );
      // A tick after the answer, or a restart that plans again, sends nothing more.
      plan(NOW + 60);
      const later = await send(NOW + 60);
      expect(later.some((id) => id.includes(":B:"))).toBe(false);
      expect(sent.filter((id) => id.includes(":B:"))).toHaveLength(1);
    }));

  it("sends a job again after a restart only until it is answered, and stores one set of rows", () =>
    inServer(async ({ sql, plan, send, answer }) => {
      seed(sql);
      plan();
      const [first] = await send(NOW);
      // The restart: planning runs again with the job still waiting; it is not planned twice.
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

  it("keeps a failed read for the normal retry and stores nothing", () =>
    inServer(async ({ sql, plan, send, answer }) => {
      seed(sql);
      plan();
      const [first] = await send(NOW);
      answer(first as string, {
        skaterTeams: [],
        skaters: [
          {
            leagueTeamRef: "x",
            playerRef: "p",
            games: 1,
            goals: 0,
            assists: 0,
          },
        ],
      });
      expect(count(sql, "division_skaters")).toBe(0);
      const [job] = jobs(sql);
      expect(job?.state).not.toBe("done");
      expect(job?.last_error).toBeTruthy();
    }));

  it("removes the rows with a season, a link and a team, and keeps another season's", () =>
    inServer(({ sql }) => {
      seed(sql);
      for (const season of ["77", "78"])
        sql.exec(
          "INSERT INTO division_skaters (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref, games, goals, assists, points, fetched_at) VALUES ('divfake', 'L1', ?, 'B', 'T-B', 'p', 1, 0, 0, 0, 0)",
          season,
        );
      sql.exec(
        "INSERT INTO division_reads (provider, league_ref, season_ref, division_ref, fetched_at) VALUES ('divfake', 'L1', '78', 'B', 0)",
      );
      forgetDivisionSeason(sql, {
        provider: "divfake",
        league_ref: "L1",
        season_ref: "78",
      });
      expect(
        sql
          .exec<{ season_ref: string }>(
            "SELECT season_ref FROM division_skaters",
          )
          .toArray()
          .map((row) => row.season_ref),
      ).toEqual(["77"]);
      expect(count(sql, "division_reads")).toBe(0);
      new Profiles(sql).deleteTeam("t1");
      expect(count(sql, "division_skaters")).toBe(0);
    }));

  it("keeps person records and client reads clear of the rows", () =>
    inServer(({ sql }) => {
      seed(sql);
      weigh(sql, "B", 10);
      const tables = sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'division_%' AND sql LIKE '%division_skaters%'",
        )
        .toArray();
      expect(tables).toEqual([]);
      expect(count(sql, "people")).toBe(0);
      expect(count(sql, "league_players")).toBe(0);
    }));
});
