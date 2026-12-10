import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import type { Who } from "../src/team/games";
import type { FeedStatus, LeagueFeed } from "../src/team/league/feed";
import {
  leagueJobResponse,
  runLeagueJobs,
  syncNow,
} from "../src/team/league/jobs";
import { emptyBatch, type FeedRequest } from "../src/team/league/provider";
import {
  jobId,
  type LeagueSource,
  leagueSource,
  leagueSources,
  type Need,
  registerSource,
  type SourceJob,
  stageKey,
} from "../src/team/league/source";
import { LEAGUE_SOURCE_IDS, sourceOf } from "../src/team/league/sources";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";

const NOW = Date.UTC(2030, 0, 1, 20);
const s = (ms: number) => Math.floor(ms / 1000);

type Calls = {
  jobsFor: Need[];
  request: SourceJob[];
  parse: SourceJob[];
  notFound: SourceJob[];
};
const calls: Calls = { jobsFor: [], request: [], parse: [], notFound: [] };
const descriptor = sourceOf(LEAGUE_SOURCE_IDS[0] as string);
/** A second source, known only to this test. */
const fake = {
  ...descriptor,
  id: "fake",
  name: "Fake league",
  jobsFor(need: Need) {
    calls.jobsFor.push(need);
    return [
      {
        kind: "schedule-check",
        key: `${need.link.teamId}:${need.link.seasonRef}`,
        part: "list",
        page: "schedule",
        cls: 4,
        payload: { step: "csv" },
      },
    ];
  },
  request(job: SourceJob): FeedRequest {
    calls.request.push(job);
    return {
      key: `fake:${job.payload.seasonRef}`,
      url: "https://fake.invalid/list",
      page: "schedule",
      accept: "text",
      ttlMs: 1,
      maxBytes: 1,
    };
  },
  parse(job: SourceJob) {
    calls.parse.push(job);
    const batch = emptyBatch(job.payload.seasonRef);
    batch.coverage.complete = true;
    return { batch };
  },
  notFound(job: SourceJob) {
    calls.notFound.push(job);
    return "gone";
  },
  staging: { prefix: "fake-pages:" },
} as unknown as LeagueSource;

let unregister = () => {};
beforeAll(() => {
  unregister = registerSource(fake);
});
afterAll(() => {
  unregister();
});

const manager: Who = {
  access: { manager: true },
  actorId: "m",
  rank: () => null,
};
const status = (fetch: FeedStatus["fetch"] = "full"): FeedStatus => ({
  day: "2030-01-01",
  fetch,
  server: { sent: 0, reserve: 0, budget: 200 },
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
};
let sequence = 0;
async function inServer(run: (ctx: Ctx) => Promise<void> | void) {
  for (const list of Object.values(calls)) list.length = 0;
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
        status: async () => status(),
      }) as unknown as Pick<
        LeagueFeed,
        "request" | "reserve" | "scope" | "status" | "image"
      >;
    const core: Core = {
      storage: state.storage,
      league: { guildId: "g", fetch: "full", feed },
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

  it("asks nothing of a switched-off source", async () => {
    await inServer((ctx) => {
      ctx.link("fake");
      expect(() =>
        syncNow(
          ctx.core,
          manager,
          ctx.team,
          status("off"),
          "America/Los_Angeles",
          NOW,
        ),
      ).toThrow("League sync is off.");
      expect(calls.jobsFor).toEqual([]);
    });
  });

  it("sends, parses and settles a job through its own source", async () => {
    await inServer(async (ctx) => {
      // A linked registered source wakes the tick; the fake's job goes to the fake.
      ctx.link(LEAGUE_SOURCE_IDS[0] as string);
      ctx.due("fake-job", "fake");
      ctx.due("other-job", "nope");
      await runLeagueJobs(ctx.core, NOW);
      expect(calls.request.map((job) => job.id)).toEqual(["fake-job"]);
      expect(calls.request[0]?.page).toBe("schedule");
      expect(ctx.sent.find((one) => one.jobId === "fake-job")).toEqual({
        provider: "fake",
        jobId: "fake-job",
        key: "fake:77",
      });
      expect(ctx.row("fake-job").state).toBe("waiting");
      // An unknown source sends nothing.
      expect(ctx.row("other-job")).toEqual({
        state: "skipped",
        last_error: "scope",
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
      expect(calls.parse.map((job) => job.id)).toEqual(["fake-job"]);
      expect(ctx.row("fake-job").state).not.toBe("waiting");
      expect(ctx.row("other-job")).toEqual({
        state: "skipped",
        last_error: "scope",
      });
    });
  });
});
