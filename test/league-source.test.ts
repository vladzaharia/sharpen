import { env, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import type { Who } from "../src/team/games";
import type { FeedStatus, LeagueFeed } from "../src/team/league/feed";
import {
  leagueJobResponse,
  leagueReserve,
  runLeagueJobs,
  syncNow,
} from "../src/team/league/jobs";
import {
  emptyBatch,
  type FeedRequest,
  type FeedResponse,
} from "../src/team/league/provider";
import {
  jobId,
  type LeagueSource,
  leagueSource,
  leagueSources,
  type Need,
  type ParseCtx,
  type RequestCtx,
  type SourceJob,
  type SourceResult,
  stageKey,
} from "../src/team/league/source";
import {
  LEAGUE_SOURCE_IDS,
  LEAGUE_SOURCES,
  sourceOf,
} from "../src/team/league/sources";
import { SOURCE_RUNTIMES } from "../src/team/league/sources/runtimes";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";

const NOW = Date.UTC(2030, 0, 1, 20);
const s = (ms: number) => Math.floor(ms / 1000);

type Calls = {
  jobsFor: Need[];
  request: [SourceJob, Omit<RequestCtx, "secret">][];
  parse: [SourceJob, ParseCtx][];
  notFound: SourceJob[];
};
const calls: Calls = { jobsFor: [], request: [], parse: [], notFound: [] };
/** What the fake answers, set per test. */
const answers: {
  jobs: boolean;
  parse: (job: SourceJob) => SourceResult;
  notFound: string | null;
} = { jobs: true, parse: () => ({}), notFound: "gone" };
const completeBatch = (job: SourceJob) => {
  const batch = emptyBatch(job.payload.seasonRef);
  batch.coverage.complete = true;
  return { batch };
};
const descriptor = sourceOf(LEAGUE_SOURCE_IDS[0] as string);
/** A second source, known only to this test. */
const fake = {
  ...descriptor,
  id: "fake",
  name: "Fake league",
  jobsFor(need: Need) {
    calls.jobsFor.push(need);
    if (!answers.jobs) return [];
    return [
      {
        kind: "schedule-check",
        key: `${need.link.teamId}:${need.link.seasonRef}`,
        part: "list",
        cls: 4,
        payload: { step: "csv" },
      },
    ];
  },
  pageOf: () => ({ page: "schedule", leagueWide: false }),
  async request(job: SourceJob, { scope, guildId, secret }: RequestCtx) {
    calls.request.push([job, { scope, guildId }]);
    expect(await secret()).toBeNull();
    return {
      key: `fake:${job.payload.seasonRef}`,
      url: "https://fake.invalid/list",
      page: "schedule",
      accept: "text",
      ttlMs: 1,
      maxBytes: 1,
    } satisfies FeedRequest;
  },
  parse(job: SourceJob, _response: FeedResponse, ctx: ParseCtx) {
    calls.parse.push([job, ctx]);
    return answers.parse(job);
  },
  notFound(job: SourceJob) {
    calls.notFound.push(job);
    return answers.notFound;
  },
  sheet: { prefix: "fake-pages:" },
} as unknown as LeagueSource;

/** Adds a source to the runtime list for this file only; returns the call that removes it. */
function registerSource(source: LeagueSource): () => void {
  const runtimes = SOURCE_RUNTIMES as Record<string, LeagueSource>;
  if (Object.hasOwn(runtimes, source.id))
    throw new Error(`Source ${source.id} is registered.`);
  runtimes[source.id] = source;
  return () => delete runtimes[source.id];
}

let unregister = () => {};
beforeAll(() => {
  unregister = registerSource(fake);
  // The offer reads what the source's descriptor says it can do.
  (LEAGUE_SOURCES as unknown as Record<string, unknown>).fake = {
    ...LEAGUE_SOURCES.khl,
    id: "fake",
  };
});
afterAll(() => {
  unregister();
  delete (LEAGUE_SOURCES as unknown as Record<string, unknown>).fake;
});
const khl = leagueSource("khl") as LeagueSource;

const manager: Who = {
  access: { manager: true },
  actorId: "m",
  rank: () => null,
};
const status = (
  fetch: FeedStatus["fetch"] = "full",
  budget = 200,
): FeedStatus => ({
  day: "2030-01-01",
  fetch,
  server: { sent: 0, reserve: 0, budget },
  all: { sent: 0, reserve: 0, budget: 1000 },
  hold: null,
  paused: false,
  disallowed: [],
  robotsReadAt: 0,
});

type Ctx = {
  core: Core;
  sql: SqlStorage;
  team: string;
  sent: { provider: string; jobId: string; key: string }[];
  link: (provider: string) => void;
  row: (id: string) => { state: string; last_error: string | null };
  due: (id: string, provider: string) => void;
  /** A job waiting on `key`, answered with `status`. */
  answer: (key: string, status: number) => void;
};
let sequence = 0;
async function inServer(
  run: (ctx: Ctx) => Promise<void> | void,
  fetch = "full",
) {
  for (const list of Object.values(calls)) list.length = 0;
  answers.jobs = true;
  answers.parse = completeBatch;
  answers.notFound = "gone";
  const stub = namespace().getByName(`league-source-${sequence++}`);
  await runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sql = state.storage.sql;
    const team = new Profiles(sql).saveTeam({ name: "Ice Owls" });
    const sent: Ctx["sent"] = [];
    const feed = (provider: string) =>
      ({
        request: async (_guild: string, jobId: string, req: FeedRequest) => {
          sent.push({ provider, jobId, key: req.key });
        },
        reserve: async () => {},
        scope: async () => {},
        forget: async () => {},
        status: async () => status(),
      }) as unknown as Pick<
        LeagueFeed,
        "request" | "reserve" | "scope" | "status" | "image" | "forget"
      >;
    const core: Core = {
      storage: state.storage,
      league: { guildId: "g", fetch, feed },
    };
    await run({
      core,
      sql,
      team,
      sent,
      link: (provider) =>
        sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at, sync) VALUES (?, ?, 'L1', '77', 'T1', 'm', ?, 'auto')",
          team,
          provider,
          s(NOW),
        ) &&
        sql.exec(
          // A test source is not in the registry the trigger was built from, so the server sets it.
          "INSERT INTO team_league_sources (team_id, source, set_by, set_at) VALUES (?, ?, 'm', 0) ON CONFLICT(team_id) DO UPDATE SET source = excluded.source",
          team,
          provider,
        ),
      row: (id) =>
        sql
          .exec<{ state: string; last_error: string | null }>(
            "SELECT state, last_error FROM league_jobs WHERE id = ?",
            id,
          )
          .one(),
      due: (id, provider) =>
        sql.exec(
          "INSERT INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, ?, 'schedule-check', ?, ?, 5, 'due', ?)",
          id,
          team,
          JSON.stringify({
            provider,
            leagueRef: "L1",
            seasonRef: "77",
            leagueTeamRef: "T1",
          }),
          s(NOW),
          s(NOW),
        ),
      answer: (key, status) =>
        state.storage.transactionSync(() =>
          leagueJobResponse(
            core,
            "",
            { key, status, body: "", fetchedAt: NOW, fromCache: false },
            s(NOW),
          ),
        ),
    });
  });
}

describe("league source contract", () => {
  it("names jobs kind:key[:when][:part]", () => {
    expect(jobId("sync", "t:77", "123", "ticker")).toBe("sync:t:77:123:ticker");
    expect(jobId("logo", "khl:L1:T1:a.png")).toBe("logo:khl:L1:T1:a.png");
    expect(jobId("results", "g1", undefined, "csv")).toBe("results:g1:csv");
  });

  it("has a runtime for every registered descriptor, and none for anything else", () => {
    for (const id of LEAGUE_SOURCE_IDS) {
      const source = leagueSource(id);
      expect(source?.id).toBe(id);
      expect(source?.name).toBe(sourceOf(id)?.name);
    }
    expect(leagueSource("upload")).toBeUndefined();
    expect(leagueSource("nope")).toBeUndefined();
    expect(leagueSources().map((source) => source.id)).toEqual([
      ...LEAGUE_SOURCE_IDS,
      "fake",
    ]);
    expect(() => registerSource(fake)).toThrow();
  });

  it("stages pages under the source's own prefix", () => {
    expect(stageKey("fake", "L1", "g1")).toBe("fake-pages:fake:L1:g1");
    expect(stageKey("nope", "L1", "g1")).toBeNull();
  });

  it("builds Sync now from the linked source's jobs", async () => {
    await inServer(async (ctx) => {
      ctx.link("fake");
      syncNow(
        ctx.core,
        manager,
        ctx.team,
        status(),
        "America/Los_Angeles",
        NOW,
      );
      expect(calls.jobsFor).toEqual([
        {
          kind: "sync",
          link: {
            teamId: ctx.team,
            provider: "fake",
            leagueRef: "L1",
            seasonRef: "77",
            leagueTeamRef: "T1",
          },
        },
      ]);
      const rows = ctx.sql
        .exec<{ id: string; kind: string; cls: number; payload: string }>(
          "SELECT id, kind, cls, payload FROM league_jobs WHERE id GLOB 'sync:*'",
        )
        .toArray();
      expect(rows).toEqual([
        {
          id: `sync:${ctx.team}:77:${NOW}:list`,
          kind: "schedule-check",
          cls: 4,
          payload: JSON.stringify({
            provider: "fake",
            leagueRef: "L1",
            seasonRef: "77",
            leagueTeamRef: "T1",
            syncNow: true,
            step: "csv",
          }),
        },
      ]);
    });
  });

  it("asks nothing of a source LEAGUE_SOURCES_OFF switches off", async () => {
    const feed = env.LEAGUE_FEEDS.getByName(
      "khl",
    ) as DurableObjectStub<LeagueFeed>;
    const off = await runInDurableObject(feed, async (instance: LeagueFeed) => {
      const own = instance as unknown as { env: Record<string, unknown> };
      const before = own.env;
      own.env = {
        ...before,
        LEAGUE_FETCH: "full",
        LEAGUE_SOURCES_OFF: " KHL ,x",
      };
      try {
        return await instance.status("g");
      } finally {
        own.env = before;
      }
    });
    expect(off.fetch).toBe("off");
    const khlJobsFor = khl.jobsFor;
    let asked = 0;
    khl.jobsFor = (...args) => {
      asked++;
      return khlJobsFor(...args);
    };
    try {
      await inServer((ctx) => {
        ctx.link("khl");
        expect(() =>
          syncNow(ctx.core, manager, ctx.team, off, "America/Los_Angeles", NOW),
        ).toThrow("League sync is off.");
      });
    } finally {
      khl.jobsFor = khlJobsFor;
    }
    expect(asked).toBe(0);
  });

  it("counts Sync now when the source plans no job", async () => {
    await inServer((ctx) => {
      ctx.link("fake");
      answers.jobs = false;
      expect(
        syncNow(
          ctx.core,
          manager,
          ctx.team,
          status(),
          "America/Los_Angeles",
          NOW,
        ),
      ).toEqual({ syncedAt: NOW });
      expect(calls.jobsFor).toHaveLength(1);
      expect(
        ctx.sql
          .exec("SELECT id FROM league_jobs WHERE id GLOB 'sync:*'")
          .toArray(),
      ).toEqual([]);
      // The cooldown holds: the sync counted.
      expect(() =>
        syncNow(
          ctx.core,
          manager,
          ctx.team,
          status(),
          "America/Los_Angeles",
          NOW + 1000,
        ),
      ).toThrow(/Synced at/);
    });
  });

  it("counts a 404 the source does not explain as a failure, and retries it", async () => {
    await inServer((ctx) => {
      answers.notFound = null;
      ctx.due("fake-job", "fake");
      ctx.sql.exec(
        "UPDATE league_jobs SET state = 'waiting', request_key = 'fake:77' WHERE id = 'fake-job'",
      );
      ctx.answer("fake:77", 404);
      expect(calls.notFound.map((job) => job.id)).toEqual(["fake-job"]);
      expect(ctx.row("fake-job")).toEqual({
        state: "due",
        last_error: "status 404",
      });
    });
  });

  it("settles a response with nothing to write, queues its next pages and reads the link and staged pages", async () => {
    await inServer((ctx) => {
      ctx.core.storage.kv.put("fake-pages:fake:L1:g9", { summary: 1 });
      let staged: unknown;
      answers.parse = (job) => {
        staged = calls.parse.at(-1)?.[1].stage.get("g9");
        return job.id === "fake-job"
          ? {
              next: [
                {
                  kind: "schedule-check",
                  key: "77",
                  part: "p2",
                  cls: 3,
                  payload: { pageNumber: 2 },
                },
              ],
              link: { zone: "Europe/Helsinki" },
            }
          : completeBatch(job);
      };
      ctx.due("fake-job", "fake");
      ctx.sql.exec(
        "UPDATE league_jobs SET state = 'waiting', request_key = 'fake:77' WHERE id = 'fake-job'",
      );
      ctx.answer("fake:77", 200);
      expect(ctx.row("fake-job")).toEqual({ state: "done", last_error: null });
      expect(calls.parse[0]?.[1].link).toEqual({
        teamId: ctx.team,
        provider: "fake",
        leagueRef: "L1",
        seasonRef: "77",
        leagueTeamRef: "T1",
        zone: "America/Los_Angeles",
      });
      expect(staged).toEqual({ summary: 1 });
      expect(
        ctx.sql
          .exec<{ id: string; cls: number; payload: string; state: string }>(
            "SELECT id, cls, payload, state FROM league_jobs WHERE id != 'fake-job'",
          )
          .toArray(),
      ).toEqual([
        {
          id: "schedule-check:77:p2",
          cls: 3,
          state: "due",
          payload: JSON.stringify({
            provider: "fake",
            leagueRef: "L1",
            seasonRef: "77",
            leagueTeamRef: "T1",
            pageNumber: 2,
          }),
        },
      ]);
      // A duplicate delivery finds nothing waiting.
      ctx.answer("fake:77", 200);
      expect(calls.parse).toHaveLength(1);
    });
  });

  it("charges Sync now's league-wide pages to the global ceiling only", async () => {
    await inServer((ctx) => {
      ctx.link("khl");
      // Full scope plans the schedule check, the ticker and the roster: two are charged to the server.
      expect(
        syncNow(
          ctx.core,
          manager,
          ctx.team,
          status("full", 2),
          "America/Los_Angeles",
          NOW,
        ),
      ).toEqual({ syncedAt: NOW });
      // Nothing is held back for a season the source has not confirmed.
      expect(leagueReserve(ctx.core, s(NOW))).toBe(0);
      ctx.sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, first_game_at, discovered_at) VALUES ('khl', 'L1', '77', 1, 1)",
      );
      expect(leagueReserve(ctx.core, s(NOW))).toBe(2);
    });
    expect(
      khl.pageOf({
        kind: "results",
        payload: { step: "ticker" } as SourceJob["payload"],
      }),
    ).toEqual({ page: "ticker", leagueWide: true });
    expect(
      khl.pageOf({ kind: "suspensions", payload: {} as SourceJob["payload"] }),
    ).toEqual({ page: "suspensions", leagueWide: true });
    expect(
      khl.pageOf({
        kind: "schedule-check",
        payload: {} as SourceJob["payload"],
      }),
    ).toEqual({ page: "schedule", leagueWide: false });
  });

  it("plans and sends no roster at schedule scope", async () => {
    await inServer((ctx) => {
      ctx.link("khl");
      syncNow(
        ctx.core,
        manager,
        ctx.team,
        status(),
        "America/Los_Angeles",
        NOW,
      );
      expect(
        ctx.sql
          .exec<{ kind: string }>(
            "SELECT kind FROM league_jobs WHERE id GLOB 'sync:*' ORDER BY id",
          )
          .toArray()
          .map((row) => row.kind),
      ).toEqual(["schedule-check", "results"]);
    }, "schedule");
    const roster = {
      id: "roster:t",
      kind: "roster",
      payload: {
        provider: "khl",
        leagueRef: "L1",
        seasonRef: "77",
        leagueTeamRef: "12",
      },
    };
    const ctx = { guildId: "g", secret: async () => null };
    expect(await khl.request(roster, { ...ctx, scope: "schedule" })).toBeNull();
    expect((await khl.request(roster, { ...ctx, scope: "full" }))?.page).toBe(
      "roster",
    );
  });

  it("reads the ticker with no season, and an unreadable suspensions page as incomplete", () => {
    const parseCtx: ParseCtx = {
      link: {
        teamId: "t",
        provider: "khl",
        leagueRef: "L1",
        seasonRef: "77",
        leagueTeamRef: "T1",
        zone: "America/Los_Angeles",
      },
      stage: { get: () => undefined },
    };
    const payload = {
      provider: "khl",
      leagueRef: "L1",
      seasonRef: "77",
      leagueTeamRef: "T1",
    };
    const response = {
      key: "k",
      status: 200,
      body: "<html></html>",
      fetchedAt: NOW,
      fromCache: false,
    };
    const ticker = khl.parse(
      {
        id: "results:t",
        kind: "results",
        payload: { ...payload, step: "ticker" },
      },
      response,
      parseCtx,
    );
    expect(ticker.batch?.coverage.season).toBe("");
    const suspensions = khl.parse(
      {
        id: "suspensions:p1",
        kind: "suspensions",
        payload: { ...payload, leagueTeamRef: "" },
      },
      response,
      parseCtx,
    );
    expect(suspensions.batch?.coverage.complete).toBe(false);
  });

  it("sends, parses and settles a job through its own source", async () => {
    await inServer(async (ctx) => {
      // A linked registered source wakes the tick; the fake's job goes to the fake.
      ctx.link(LEAGUE_SOURCE_IDS[0] as string);
      ctx.due("fake-job", "fake");
      ctx.due("other-job", "nope");
      await runLeagueJobs(ctx.core, NOW);
      expect(calls.request.map(([job]) => job.id)).toEqual(["fake-job"]);
      expect(calls.request[0]?.[1]).toEqual({ scope: "full", guildId: "g" });
      expect(ctx.sent.find((one) => one.jobId === "fake-job")).toEqual({
        provider: "fake",
        jobId: "fake-job",
        key: "fake:77",
      });
      expect(ctx.row("fake-job").state).toBe("waiting");
      // An unknown source sends nothing.
      expect(ctx.row("other-job")).toEqual({
        state: "skipped",
        last_error: "no source",
      });
      ctx.core.storage.transactionSync(() =>
        leagueJobResponse(
          ctx.core,
          "fake-job",
          {
            key: "fake:77",
            status: 404,
            body: "",
            fetchedAt: NOW,
            fromCache: false,
          },
          s(NOW),
        ),
      );
      expect(calls.notFound.map((job) => job.id)).toEqual(["fake-job"]);
      expect(calls.parse).toEqual([]);
      expect(ctx.row("fake-job")).toEqual({
        state: "done",
        last_error: "gone",
      });
    });
  });

  it("parses a 200 with the job's source, and an unknown source's answer with none", async () => {
    await inServer((ctx) => {
      for (const [id, provider] of [
        ["fake-job", "fake"],
        ["other-job", "nope"],
      ] as const) {
        ctx.due(id, provider);
        ctx.sql.exec(
          "UPDATE league_jobs SET state = 'waiting', request_key = ? WHERE id = ?",
          `${provider}:77`,
          id,
        );
      }
      for (const key of ["fake:77", "nope:77"])
        ctx.core.storage.transactionSync(() =>
          leagueJobResponse(
            ctx.core,
            "",
            { key, status: 200, body: "", fetchedAt: NOW, fromCache: false },
            s(NOW),
          ),
        );
      expect(calls.parse.map(([job]) => job.id)).toEqual(["fake-job"]);
      expect(ctx.row("fake-job").state).toBe("done");
      expect(ctx.row("other-job")).toEqual({
        state: "skipped",
        last_error: "no source",
      });
    });
  });
});
