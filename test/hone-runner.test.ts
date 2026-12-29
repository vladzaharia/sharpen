import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Env } from "../src/env";
import { replayResponse } from "../src/replay-route";
import { sha256Hex } from "../src/sha256";
import { admit, orderRecord } from "../src/team/coaching/admission";
import {
  type BudgetQuote,
  type BudgetRequest,
  getBudget,
  holdBudget,
} from "../src/team/coaching/budget";
import {
  emptyUsage,
  filmProtocol,
  openaiPacket,
  processingWindow,
  rinkFilmMinutes,
  screenRates,
  verificationPacket,
} from "../src/team/coaching/budget-pricing";
import {
  canonicalBlocks,
  handInWindow,
} from "../src/team/coaching/coordinator";
import type { FilmProfile } from "../src/team/coaching/film-limits";
import { forgetFilm } from "../src/team/coaching/forget";
import { forgottenIn } from "../src/team/coaching/forgotten";
import type { IcePrint, IceSession } from "../src/team/coaching/ice-api";
import {
  type Dispatch,
  jobs,
  runner,
  type Ticket,
  type Update,
  videoJobs,
  withdraw,
} from "../src/team/coaching/jobs";
import type { Choice } from "../src/team/coaching/places/choose";
import type { Lease, Message } from "../src/team/coaching/places/lease";
import { mapReader } from "../src/team/coaching/record/feet";
import {
  type Head,
  headKey,
  unpackPart,
} from "../src/team/coaching/record/form";
import type { RecordGrant } from "../src/team/coaching/record/grant";
import { numbersOf } from "../src/team/coaching/record/numbers";
import { keepRink, keptRink } from "../src/team/coaching/record/rinks";
import {
  lateWait,
  storedTally,
  storeWait,
  WAITS,
  type Waits,
} from "../src/team/coaching/record/store";
import { drainReplayCleanup } from "../src/team/coaching/replay-cleanup";
import type {
  ReplayManifest,
  ReplaySpot,
  ReplayTick,
} from "../src/team/coaching/replay-format";
import { validReplayManifest } from "../src/team/coaching/replay-format";
import type { ReplayHighlight } from "../src/team/coaching/replay-highlights";
import { clearFilm, stillsWait } from "../src/team/coaching/replay-transfer";
import {
  archivePrefix,
  gameReplays,
  type ReplayLocation,
  replayLocation,
} from "../src/team/coaching/replays";
import {
  cachePath,
  clipPath,
  type Runtime,
  uploadPath,
  videoUsage,
} from "../src/team/coaching/resources";
import { evidencePrefix } from "../src/team/coaching/run-evidence";
import type { Stored } from "../src/team/coaching/saver";
import { scoutFiles } from "../src/team/coaching/scout-take";
import type { Still } from "../src/team/coaching/stills";
import { recordOnly } from "../src/team/coaching/storage";
import type { ReviewedClip, RunRequest } from "../src/team/coaching/video-api";
import { liveWeights } from "../src/team/coaching/weights";
import { teamModule } from "../src/team/module";
import { forget as forgetLineupRows } from "../src/team/smartmatch/store";
import released from "../video/weights.json";
import questions from "./fixtures/asks/example.json" with { type: "json" };
import madeUp from "./fixtures/record/made-up.json";
import sheeted from "./fixtures/sheets/job.json";
import { guildId, userId, workshop } from "./helpers";
import { countedJobs } from "./helpers/hone-jobs";
import { iceNow, icePolicy, iceSchedule } from "./hone-ice-fixture";
import { expectLogs, outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const teamId = "test-team";
const now = Date.UTC(2030, 0, 20, 12) / 1000;
const startsAt = now - 6000;
const actor = {
  teamId,
  guildId,
  userId,
  now,
  staff: true,
  admin: false,
  review: false,
};
const runtime: Runtime = {
  HONE_PROCESSING: "on",
  HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
  HONE_LIVEBARN_PASSWORD: "test-only-password",
  HONE_OPENAI_API_KEY: "test-only-openai",
};
const pairCost = openaiPacket + verificationPacket;
function routingCost(windows: number, profile: FilmProfile) {
  const { action, wide } = screenRates(profile);
  return Math.ceil(windows / 4) * (action + wide);
}
const colors = {
  home: { primary: "#112233", secondary: "#fffeee" },
  away: { primary: "#ddccbb", secondary: "#123456" },
};
const recording = {
  venue: "Test arena",
  surface: "West",
  view: "pano",
} as const;
const request = (level: RunRequest["level"] = "own"): RunRequest => ({
  id: crypto.randomUUID(),
  level,
  feeds: [],
  recording,
  ...(level === "own"
    ? { gameId: "private-game" }
    : {
        fixture: {
          home: "Test home",
          away: "Test away",
          startsAt,
          minutes: 20,
        },
      }),
  assignment: {
    colors,
    expectedSide: "away",
    numbers:
      level === "own"
        ? [{ number: 18, personId: `${teamId}-a`, goalie: false }]
        : [],
  },
});
const film = env.HONE_FILM;
const db = <T>(fn: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => fn(state.storage.sql)),
  );
const balance = () => db((sql) => getBudget(sql, teamId, now));
const disable = () =>
  db((sql) => {
    sql.exec("UPDATE team_hone SET plus_enabled=0");
  });
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(async () => {
  vi.setSystemTime(now * 1000);
  // A platform timeout outlives a mock fetch and prevents workerd eviction.
  // Advance the runner's deadline with the fake clock instead.
  vi.spyOn(AbortSignal, "timeout").mockImplementation(
    () => new AbortController().signal,
  );
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (instance, { storage: { sql } }) => {
    Object.assign(instance, { env: runtime });
    seedTeam(sql, teamId);
    seedGame(sql, teamId, "private-game", 1, { a: [0, 0] });
    sql.exec(
      "UPDATE games SET home=0,starts_at=?,ends_at=?",
      startsAt,
      startsAt + 1200,
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES (?,1,1)",
      teamId,
    );
  });
});
afterEach(() => {
  expect(outbound).not.toHaveBeenCalled();
});

async function upload(req: RunRequest, angle: "rink" | "goalie", seconds = 60) {
  const id = crypto.randomUUID();
  const path = uploadPath(guildId, teamId, id);
  await db((sql) => {
    sql.exec(
      `INSERT INTO hone_uploads(id,team_id,owner,created,bytes,parts,completed)
      VALUES (?,?,?,?,1024,'[]',?)`,
      id,
      teamId,
      userId,
      now,
      now,
    );
  });
  await film.put(path, angle);
  req.feeds.push({ id, angle, offset: angle === "rink" ? 0 : -3, seconds });
  return path;
}

/** A review of one's own recording now asks questions. One held for clips, as
 * ordered before that, is still read to its end. */
function readingClips(
  sql: SqlStorage,
  id: string,
  screenWindows: number,
  limit: { rankedClips?: number },
  at: number,
) {
  const { request } = sql
    .exec("SELECT request FROM hone_budget_jobs WHERE job_id=?", id)
    .one();
  const { advice, ...order } = JSON.parse(String(request)) as BudgetRequest;
  sql.exec("DELETE FROM hone_budget_jobs WHERE job_id=?", id);
  const quote = holdBudget(
    sql,
    { ...order, ...limit, profile: "detailed", screenWindows },
    at,
    true,
  );
  sql.exec(
    "UPDATE hone_jobs SET quote=? WHERE id=?",
    JSON.stringify(quote),
    id,
  );
  return { ...quote, duplicate: false };
}

// The processor is local to this harness. Faults can interrupt a real R2
// write or RPC reply. Alarms, eviction and the ledger use Workers bindings.
async function setup(req = request(), policy = runtime) {
  const requester = { ...actor, now: Math.floor(Date.now() / 1000) };
  const quote = await db((sql) => {
    const cap = admit(sql, requester, policy, req, [], false).quote.totalMicros;
    const held = admit(sql, requester, policy, req, [], true, cap);
    if (!held.dispatch) throw new Error("Expected a new reservation");
    if (held.quote.advice)
      held.quote = readingClips(
        sql,
        req.id,
        Math.ceil((held.dispatch.endsAt - held.dispatch.startsAt) / 8),
        held.dispatch.kind === "scrimmage" ? { rankedClips: 96 } : {},
        requester.now,
      );
    const { startsAt, endsAt, previous, kind } = held.dispatch;
    const profile =
      req.level === "medium" || (kind === "practice" && !req.skills)
        ? "balanced"
        : "detailed";
    const windows = Math.ceil((endsAt - startsAt) / 8);
    if (previous) {
      expect(held.quote).not.toHaveProperty("screenWindows");
      expect(held.quote).not.toHaveProperty("profile");
    } else {
      expect(held.quote).toMatchObject({ screenWindows: windows, profile });
    }
    expect(held.quote).toMatchObject({
      protocol: 3,
      summary: false,
      anthropicMicros: 0,
      openaiMicros:
        (previous ? 0 : routingCost(windows, profile)) +
        held.quote.clips * pairCost,
    });
    return held.quote;
  });
  return runnerDriver({ guildId, teamId, id: req.id }, quote, policy);
}

function runnerDriver(ticket: Ticket, quote: BudgetQuote, policy: Runtime) {
  const stub = runner(env as Env, ticket);
  const updates: Update[] = [];
  const traffic: {
    method: string;
    path: string;
    auth: string | null;
    object: string | null;
    redirect?: string;
    body: string;
  }[] = [];
  let beforePost: () => unknown;
  let settle: () => void;
  const host = {
    film,
    weights: undefined as R2Bucket | undefined,
    coordinator: (env as Env).HONE_COORDINATOR,
    // What the saver says of the job's film, and what the store gives of it.
    lookFor: vi.fn(async (): Promise<Stored> => ({ state: "no" })),
    read: vi.fn(async (_film: object, _at: number) => new Response("").body),
    responses: new Map<string, () => Response>(),
    checkpoint: undefined as unknown,
    status: { state: "empty", protocol: 3, asks: 1, fetch: 1 } as Record<
      string,
      unknown
    >,
    // What answers handed over twice add to the program's bill.
    again: undefined as number | undefined,
    // What the app itself paid for the job's questions, when not what it reports.
    paid: undefined as number | undefined,
    // What it holds for a question whose answer never came.
    held: 0,
    // What a call for the next question brings, with the signal that ends it.
    ask: undefined as ((signal: AbortSignal) => Promise<Response>) | undefined,
    loseAck: false,
    // The Workshop takes the call, and its reply never arrives.
    broken: undefined as ((update: Update) => boolean) | undefined,
    // The call never comes back by itself: what would end it late is kept here.
    hung: undefined as ((update: Update) => boolean) | undefined,
    unanswered: [] as ((error: Error) => void)[],
    // How long the Workshop takes over every call, on the fake clock.
    slow: 0,
    postStatus: 202,
    unavailable: false,
    runtime: { ...policy },
  };
  const container = {
    running: false,
    start: vi.fn((_options: ContainerStartupOptions) => {
      container.running = true;
    }),
    destroy: vi.fn(async () => {
      container.running = false;
    }),
    setInactivityTimeout: vi.fn(async () => {}),
    getTcpPort: vi.fn((_port: number) => ({
      async fetch(url: string, init: RequestInit) {
        const path = new URL(url).pathname;
        const method = init.method ?? "GET";
        const body = await new Response(init.body).text();
        const headers = new Headers(init.headers);
        const auth = headers.get("Authorization");
        const object = headers.get("X-Hone-Object");
        if (path === "/ask")
          return host.ask && init.signal
            ? host.ask(init.signal)
            : new Response(null, { status: 409 });
        traffic.push({
          method,
          path,
          auth,
          object,
          redirect: init.redirect,
          body,
        });
        if (path === "/authorize" || path === "/read")
          return new Response(null, { status: 204 });
        const respond = host.responses.get(path);
        if (respond) return respond();
        if (path === "/status") {
          settle();
          return Response.json(host.status);
        }
        if (method === "PUT") return new Response(null, { status: 204 });
        if (path === "/run") {
          host.checkpoint = beforePost();
          if (!host.postStatus) throw new Error("Lost submission response");
          host.status = { state: "running" };
          return new Response(null, { status: host.postStatus });
        }
        return new Response(path, {
          headers: { "Content-Length": String(path.length) },
        });
      },
    })),
  };
  const getByName = vi.fn((guild: string) => ({
    async honeLifecycle(t: Ticket, update: Update) {
      updates.push(update);
      if (host.broken?.(update)) throw new Error("Workshop unavailable");
      if (host.hung?.(update))
        return new Promise<never>((_, reject) => {
          host.unanswered.push(reject);
          // Once the runner waits, its limit passes. Not a wall-clock wait.
          queueMicrotask(() => vi.advanceTimersByTime(30_000));
        });
      if (host.slow)
        await new Promise<void>((resolve) =>
          queueMicrotask(() => {
            vi.advanceTimersByTime(host.slow);
            resolve();
          }),
        );
      const reply = await (env as Env).WORKSHOPS.getByName(guild).honeLifecycle(
        t,
        update,
      );
      if (
        host.loseAck &&
        (update.action === "complete" || update.action === "failed")
      ) {
        host.loseAck = false;
        throw new Error("Lost receipt acknowledgement");
      }
      if (host.broken?.(update)) throw new Error("Network connection lost.");
      return reply;
    },
  }));
  const step = async () => {
    await runInDurableObject(stub, (instance, state) => {
      const { kv } = state.storage;
      beforePost = () => kv.get("run");
      settle = () => {
        const asks = kv.get<object>("asks");
        const { held } = host;
        const paid = host.paid ?? host.status.openaiMicros;
        // Only what the app can have paid itself.
        if (
          asks &&
          Number.isSafeInteger(paid) &&
          Number(paid) <= quote.openaiMicros
        )
          kv.put("asks", { ...asks, paid, own: paid, held, again: host.again });
      };
      Object.assign(instance, {
        ctx: {
          storage: state.storage,
          id: state.id,
          container: host.unavailable ? undefined : container,
        },
        env: {
          ...host.runtime,
          WORKSHOPS: { getByName },
          HONE_FILM: host.film,
          HONE_WEIGHTS: host.weights,
          HONE_COORDINATOR: host.coordinator,
          HONE_SAVER: { getByName: () => ({ lookFor: host.lookFor }) },
          HONE_STORE: { read: host.read },
        },
      });
    });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
  };
  const snapshot = () =>
    runInDurableObject(stub, async (_, { storage }) => ({
      alarm: await storage.getAlarm(),
      run: storage.kv.get("run"),
      closed: storage.kv.get("closed"),
    }));
  const start = () => stub.start(ticket);
  // The word that it reads after all is no submission.
  const posts = () =>
    traffic
      .filter((r) => r.method === "POST" && r.path !== "/read")
      .map((r) => JSON.parse(r.body));
  const job = () =>
    db((sql) => countedJobs(sql, teamId).find((j) => j.id === ticket.id));
  return {
    ticket,
    quote,
    stub,
    container,
    host,
    getByName,
    updates,
    traffic,
    start,
    step,
    posts,
    job,
    snapshot,
  };
}

describe("Hone+ runner", () => {
  it("does not treat a replacement upload as the previously accepted PUT", async () => {
    const req = request();
    delete req.recording;
    const source = await upload(req, "rink");
    const h = await setup(req);
    const path = "/input/0";
    h.host.responses.set(path, () => new Response(null, { status: 503 }));
    await h.start();
    await h.step();
    await h.step();
    const original = h.traffic.at(-1)?.object;
    expect(original).toMatch(/^[0-9a-f]{64}$/);
    await evictDurableObject(h.stub);
    // Same path and byte count, different bytes and object version.
    await film.put(source, "next");
    h.host.responses.set(
      path,
      () =>
        new Response(null, {
          status: h.traffic.at(-1)?.object === original ? 204 : 409,
        }),
    );
    await h.step();
    expect(h.traffic.at(-1)).toMatchObject({
      path,
      body: "next",
      object: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(h.traffic.at(-1)?.object).not.toBe(original);
    expect(h.posts()).toEqual([]);
    expect(await h.job()).toMatchObject({
      state: "failed",
      heldMicros: 0,
      paidMicros: h.quote.processingMicros + h.quote.attemptMicros,
    });
    expect(await film.head(source)).toBeNull();
    await closed(h);
  });

  it.each(["input", "cache"])(
    "retries a committed %s PUT with the same opaque object key after eviction and launches once",
    async (kind) => {
      const req = request(kind === "input" ? "own" : "deep");
      const path = kind === "input" ? "/input/0" : "/cache";
      if (kind === "input") {
        delete req.recording;
        await upload(req, "rink");
        await upload(req, "goalie");
      } else {
        const parent = await setup(request("medium"));
        await launch(parent);
        parent.host.status = complete();
        await parent.step();
        await closed(parent);
      }
      const h = await setup(req);
      let committed: string | null | undefined;
      h.host.responses.set(path, () => {
        const received = h.traffic.at(-1)?.object;
        if (committed === undefined) {
          committed = received;
          throw new Error("Lost response after processor accepted the input");
        }
        return new Response(null, {
          status: received === committed ? 204 : 409,
        });
      });
      await h.start();
      await h.step();
      await h.step();
      expect(committed).toMatch(/^[0-9a-f]{64}$/);
      expect(h.posts()).toEqual([]);
      expect((await h.snapshot()).run).toMatchObject({
        staged: 0,
        deliveryRetries: 1,
      });
      await evictDurableObject(h.stub);
      await h.start();
      await h.step();
      expect((await h.snapshot()).run).toMatchObject({ staged: 1 });
      const copies = h.traffic.filter(
        (r) => r.path === path && r.method === "PUT",
      );
      expect(copies).toHaveLength(2);
      expect(copies[0]).toEqual(copies[1]);
      expect(copies[1]).toMatchObject({
        object: committed,
        body: kind === "input" ? "rink" : "/cache",
      });
      if (kind === "input") {
        await h.step();
        const next = h.traffic.at(-1);
        expect(next).toMatchObject({ path: "/input/1", body: "goalie" });
        expect(next?.object).toMatch(/^[0-9a-f]{64}$/);
        expect(next?.object).not.toBe(committed);
      }
      await evictDurableObject(h.stub);
      await h.step();
      h.host.status = kind === "input" ? twoAngleReport() : unscreened(1, 0);
      await h.step();
      expect(h.posts()).toHaveLength(1);
      expect(h.container.start).toHaveBeenCalledTimes(1);
      expect(
        h.traffic
          .filter((r) => r.method !== "PUT")
          .every((r) => r.object === null),
      ).toBe(true);
      expect(await h.job()).toMatchObject({
        state: "complete",
        heldMicros: 0,
        clips: 1,
      });
      expect((await balance()).spent.downloads).toBe(kind === "input" ? 0 : 2);
      await closed(h);
    },
  );

  it("stages each angle once across eviction and starts one private review for concurrent duplicate tickets", async () => {
    const req = request();
    delete req.recording;
    await upload(req, "rink");
    await upload(req, "goalie");
    const rink = req.feeds[0];
    if (!rink) throw new Error("Missing rink feed");
    rink.panorama = true;
    const h = await setup(req);
    await Promise.all([h.start(), h.start()]);
    const initial = await h.snapshot();
    expect(initial.alarm).toBeGreaterThan(now * 1000);
    expect(initial.run).toMatchObject({ ticket: h.ticket, staged: 0 });
    await h.step();
    await h.step();
    const staged = await h.snapshot();
    expect(staged.run).toMatchObject({ staged: 1 });
    await evictDurableObject(h.stub);
    await h.start();
    expect(await h.snapshot()).toEqual(staged);
    await h.step();
    await h.step();
    expect(h.container.start).toHaveBeenCalledTimes(1);
    expect(h.host.checkpoint).toMatchObject({ launched: true, staged: 2 });
    expect(h.container.getTcpPort).toHaveBeenCalledWith(8080);
    expect(h.updates).toEqual([
      { action: "begin" },
      { action: "wait", waiting: false },
      { action: "check" },
    ]);
    expect(
      h.traffic.filter((r) => r.method === "PUT").map((r) => [r.path, r.body]),
    ).toEqual([
      ["/input/0", "rink"],
      ["/input/1", "goalie"],
    ]);
    expect(h.posts()).toEqual([
      {
        kind: "game",
        level: "own",
        archiveFirst: true,
        windowSeconds: processingWindow(h.quote) / 1000,
        startsAt,
        endsAt: startsAt + 1200,
        expectedSide: "away",
        numbers: [{ number: 18, goalie: false }],
        jerseyColors: colors,
        feeds: [
          { angle: "rink", offset: 0, seconds: 60, panorama: true },
          { angle: "goalie", offset: -3, seconds: 60 },
        ],
        downloads: 0,
        footageMinutes: 2,
        screenWindows: 150,
        profile: "detailed",
        maxClips: h.quote.clips,
        upgrade: false,
        openaiMicros: h.quote.openaiMicros,
      },
    ]);
    const { run } = await h.snapshot();
    expect(run).toMatchObject({ launched: true, staged: 2 });
    expect(JSON.stringify(run)).not.toContain("test-only");
    expect(JSON.stringify(run)).not.toContain(`${teamId}-a`);
    const token = h.container.start.mock.calls[0]?.[0].env?.HONE_RUN_TOKEN;
    expect(token).toBeTruthy();
    expect(h.container.start).toHaveBeenCalledWith({
      enableInternet: true,
      env: { HONE_RUN_TOKEN: token },
    });
    for (const request of h.traffic) {
      expect(request.auth).toBe(`Bearer ${token}`);
      expect(request.redirect).toBe("error");
    }
    h.host.status = twoAngleReport();
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete" });
    expect(await film.head(cachePath(guildId, teamId, req.id))).toBeNull();
    await closed(h);
  });
});

function reviewCost(
  primary: number,
  verificationMicros: number,
  screening = 0,
) {
  return {
    openaiMicros: screening + primary + verificationMicros,
    verificationMicros,
  };
}

function unscreened(count = 1, downloads = 2) {
  const clips: ReviewedClip[] = Array.from({ length: count }, (_, i) => {
    const at = 10 + i * 12;
    return {
      id: `play-${i}`,
      angle: "rink",
      start: at - 3,
      end: at + 4,
      at,
      score: 90,
      reads: [
        {
          side: "home",
          metric: "scout0",
          at,
          observed: true,
          confidence: 0.95,
          sideConfidence: 0.99,
        },
      ],
    };
  });
  return {
    state: "complete",
    reviewed: count,
    clips,
    cache: true,
    downloads,
    ...reviewCost(1200 * count, 1600 * count),
    coverage: {
      complete: false,
      mode: "clips",
      seconds: 180,
      sampledFrames: 900,
      intervals: [{ start: 0, end: 180 }],
    },
  };
}

// 180 covered seconds occupy 22 full eight-second bins and one partial bin.
// Wide and verification costs are subsets of the screening and overall totals.
function complete(count = 1, downloads = 2) {
  const strong = unscreened(count, downloads);
  const screening = {
    windows: 23,
    frames: 180,
    openaiMicros: 200,
    wideMicros: 100,
    reviewedSeconds: count * 7,
    reviewedFrames: count * 4,
    audited: 0,
  };
  return {
    ...strong,
    screening,
    openaiMicros: screening.openaiMicros + strong.openaiMicros,
  };
}

// Both uploads last a minute. The goalie feed starts three seconds early.
function twoAngleReport() {
  const result = complete(1, 0);
  result.coverage = {
    ...result.coverage,
    seconds: 60,
    sampledFrames: (60 + 57) * 5,
    intervals: [{ start: 0, end: 60 }],
  };
  Object.assign(result.screening, { windows: 8, frames: 60 });
  return result;
}

// Before protocol 3, each provider had its own total. Earlier holds also
// funded a fixed summary and had no screening or conditional cross-checks.
function legacyReport(count = 1, downloads = 2) {
  const { verificationMicros, ...result } = unscreened(count, downloads);
  return {
    ...result,
    openaiMicros: result.openaiMicros - verificationMicros,
    anthropicMicros: verificationMicros,
  };
}

function legacyScreening() {
  const { wideMicros, ...screening } = complete().screening;
  return {
    ...screening,
    openaiMicros: screening.openaiMicros - wideMicros,
    anthropicMicros: wideMicros,
  };
}

async function legacyReservation(
  req = request(),
  shape: "unscreened" | "screened" = "unscreened",
  launched = true,
) {
  const h = await setup(req);
  // Obtain a real lease and dispatch (including any pinned parent) before
  // restoring the old snapshot. No PUT or POST is issued on this path.
  if (launched) {
    await h.start();
    await h.step();
    expect(h.traffic).toEqual([]);
  }
  const quote: BudgetQuote = { ...h.quote, clips: 2 };
  delete quote.protocol;
  delete quote.profile;
  const unscreened = shape === "unscreened";
  if (unscreened) delete quote.screenWindows;
  const screen = Math.ceil((quote.screenWindows ?? 0) / 4) * 1_500;
  quote.summary = unscreened && !quote.upgrade;
  quote.openaiMicros =
    screen +
    quote.clips * 18_000 +
    (quote.summary ? (quote.level === "own" ? 350_000 : 65_000) : 0);
  quote.anthropicMicros = screen + quote.clips * 1_800;
  quote.totalMicros =
    quote.processingMicros +
    quote.attemptMicros +
    quote.recordingMicros +
    quote.openaiMicros +
    quote.anthropicMicros;
  await db((sql) => {
    const { request } = sql
      .exec<{ request: string }>(
        "SELECT request FROM hone_budget_jobs WHERE team_id=? AND job_id=?",
        teamId,
        h.ticket.id,
      )
      .one();
    const legacy = JSON.parse(request) as BudgetRequest;
    delete legacy.profile;
    if (unscreened) delete legacy.screenWindows;
    if (!quote.upgrade) legacy.rankedClips = quote.clips;
    sql.exec(
      "UPDATE hone_budget_jobs SET held=?,request=? WHERE team_id=? AND job_id=?",
      JSON.stringify(quote),
      JSON.stringify(legacy),
      teamId,
      h.ticket.id,
    );
    sql.exec(
      "UPDATE hone_jobs SET quote=? WHERE id=?",
      JSON.stringify(quote),
      h.ticket.id,
    );
  });
  if (launched) {
    await runInDurableObject(h.stub, (_, { storage }) => {
      const run = storage.kv.get<{ job: Dispatch }>("run");
      if (!run?.job) throw new Error("Missing original dispatch");
      run.job.quote = quote;
      storage.kv.put("run", {
        ...run,
        launched: true,
        staged: quote.upgrade ? 1 : req.feeds.length,
      });
    });
    h.host.status = { state: "running" };
    await restartBeforeDispatch(h);
  }
  return { ...h, quote };
}

type Harness = Awaited<ReturnType<typeof setup>>;
const billing = (h: Harness) =>
  db((sql) => {
    const row = sql
      .exec<{ request: string; held: string; actual: string | null }>(
        "SELECT request, held, actual FROM hone_budget_jobs WHERE team_id=? AND job_id=?",
        teamId,
        h.ticket.id,
      )
      .one();
    return {
      request: JSON.parse(row.request) as BudgetRequest,
      held: JSON.parse(row.held) as BudgetQuote,
      actual:
        row.actual === null ? null : (JSON.parse(row.actual) as BudgetQuote),
    };
  });

const storedExtras = (h: Harness) =>
  db(
    (sql) =>
      sql
        .exec<{ cache: number }>(
          "SELECT cache FROM hone_jobs WHERE team_id=? AND id=?",
          teamId,
          h.ticket.id,
        )
        .one().cache,
  );

async function launch(h: Harness) {
  await h.start();
  await h.step();
  await h.step();
  expect(h.posts()).toHaveLength(1);
}

// As a job that an older app started, whose questions were not counted here.
const forgetLedger = (h: Harness) =>
  runInDurableObject(h.stub, (_, { storage }) => {
    storage.kv.delete("asks");
  });

// Gives every live model file as one byte of the stated size.
function weightStore() {
  const list = liveWeights("review");
  const files = list.flatMap(({ form, ...w }) => (form ? [w, form] : [w]));
  const get = vi.fn(async (key: string) => ({
    size: files.find((w) => w.sha256 === key)?.bytes,
    body: new Response("x").body,
  }));
  return {
    bucket: { get } as unknown as R2Bucket,
    get,
    paths: list.map((w) => `/weights/${w.sha256}`),
  };
}

describe("who dressed", () => {
  const teams = [
    { skaters: [8, 9], goalies: [30] },
    { skaters: [4], goalies: [1] },
  ] as const;

  it("goes out with the job when it has arrived", async () => {
    const h = await setup();
    Object.assign(h.host.status, sheeted.status);
    await h.stub.takeSheets([...teams]);
    await keepRink(film, sheeted.job.recording, sheeted.job.rink);
    await launch(h);
    // The film program's tests hold this same job against its contract.
    expect(h.posts()[0]).toEqual({
      ...sheeted.job,
      windowSeconds: expect.any(Number),
      openaiMicros: expect.any(Number),
    });
    expect(sheeted.job.sheets).toEqual(teams);
    expect(JSON.stringify(await h.snapshot())).not.toContain("skaters");
  });

  it("is kept from a film program that does not say it takes them", async () => {
    const h = await setup();
    await h.stub.takeSheets([...teams]);
    await launch(h);
    expect(h.posts()[0]).not.toHaveProperty("sheets");
  });

  it("is left out when it has not", async () => {
    const h = await setup();
    Object.assign(h.host.status, { sheets: true });
    await launch(h);
    expect(h.posts()[0]).not.toHaveProperty("sheets");
  });
});

describe("the map of a rink's sheet", () => {
  const { recording, rink } = sheeted.job;
  beforeEach(async () => {
    for (const { key } of (await film.list({ prefix: "rinks/" })).objects)
      await film.delete(key);
  });

  it("is kept from a film program that does not say it takes one", async () => {
    const h = await setup();
    await keepRink(film, recording, rink);
    await launch(h);
    expect(h.posts()[0]).not.toHaveProperty("rink");
  });

  it.each([complete(0), failedReview()])(
    "that a review drew goes out with the next one of that sheet: $state",
    async (status) => {
      const first = await setup();
      Object.assign(first.host.status, sheeted.status);
      await launch(first);
      expect(first.posts()[0]).not.toHaveProperty("rink");
      first.host.status = { ...status, rink } as typeof first.host.status;
      await first.step();
      expect((await first.job())?.state).toBe(status.state);
      expect(await keptRink(film, recording)).toBe(rink);
      expect(
        await keptRink(film, { ...recording, surface: "East" }),
      ).toBeUndefined();
    },
  );

  it.each([undefined, "", 7, { kind: "rink-map" }, "x".repeat(16385)])(
    "that is none leaves the one there was",
    async (wrong) => {
      await keepRink(film, recording, rink);
      await keepRink(film, recording, wrong);
      expect(await keptRink(film, recording)).toBe(rink);
    },
  );

  it("that is longer than the program takes reads as none", async () => {
    await keepRink(film, recording, rink);
    const [file] = (await film.list({ prefix: "rinks/" })).objects;
    const key = file?.key ?? "";
    await film.put(key, "x".repeat(16384));
    expect(await keptRink(film, recording)).toHaveLength(16384);
    await film.put(key, "x".repeat(16385));
    expect(await keptRink(film, recording)).toBeUndefined();
  });

  it("that the store loses or cannot take holds nobody up", async () => {
    const down = {
      get: () => Promise.reject(new Error("down")),
      put: () => Promise.reject(new Error("down")),
    } as unknown as R2Bucket;
    await expect(keepRink(down, recording, rink)).resolves.toBeUndefined();
    await expect(keptRink(down, recording)).resolves.toBeUndefined();
  });
});

describe("Hone+ model files", () => {
  const sent = (h: Harness) =>
    h.traffic.filter((r) => r.path.startsWith("/weights/")).map((r) => r.path);
  const stepUntilRun = async (h: Harness) => {
    // A step hands over one file at most.
    const most = 6 + liveWeights("review").length;
    for (let i = 0; i < most && !h.posts().length; i++) await h.step();
    expect(h.posts()).toHaveLength(1);
  };

  it("hands each file over once, also after a restart in the middle", async () => {
    const h = await setup();
    const store = weightStore();
    h.host.weights = store.bucket;
    await h.start();
    for (let i = 0; i < 12 && !sent(h).length; i++) await h.step();
    expect((await h.snapshot()).run).toMatchObject({
      weights: { tried: ["finder"] },
    });
    await restartBeforeDispatch(h);
    await stepUntilRun(h);
    expect(sent(h)).toEqual(store.paths);
  });

  it("keeps the networks it began with when the store switches", async () => {
    const coordinator = () =>
      (env as unknown as Env).HONE_COORDINATOR.getByName("installation");
    const keeps = (c: string) =>
      runInDurableObject(coordinator(), (_, { storage }) =>
        storage.kv.put("networks", {
          v: 1,
          count: null,
          networks: [
            {
              part: "puck-judge",
              floor: released["puck-judge"].live,
              net: { sha256: c.repeat(64), bytes: 1 },
              since: 1,
              settled: true,
            },
          ],
        }),
      );
    const h = await setup();
    const store = weightStore();
    h.host.weights = {
      get: async (key: string) =>
        /^(a{64}|b{64})$/.test(key)
          ? { size: 1, body: new Response("x").body }
          : store.bucket.get(key),
    } as unknown as R2Bucket;
    await keeps("a");
    await h.start();
    for (let i = 0; i < 12 && !sent(h).length; i++) await h.step();
    await keeps("b");
    const most = 6 + liveWeights("review").length;
    for (let i = 0; i < most && !h.posts().length; i++) await h.step();
    expect(sent(h)).toContain(`/weights/${"a".repeat(64)}`);
    expect(sent(h)).not.toContain(`/weights/${"b".repeat(64)}`);
    await runInDurableObject(coordinator(), (_, { storage }) =>
      storage.kv.delete("networks"),
    );
  });

  it("takes the released network once the operator says released only", async () => {
    const coordinator = () =>
      (env as unknown as Env).HONE_COORDINATOR.getByName("installation");
    await runInDurableObject(coordinator(), (_, { storage }) =>
      storage.kv.put("networks", {
        v: 1,
        count: null,
        networks: [
          {
            part: "puck-judge",
            floor: released["puck-judge"].live,
            net: { sha256: "a".repeat(64), bytes: 1 },
            since: 1,
            settled: true,
          },
        ],
      }),
    );
    expect(await coordinator().netsNow()).toHaveLength(1);
    await coordinator().setNetworksWord(
      "released",
      "itself",
      "100000000000000900",
    );
    const h = await setup();
    const store = weightStore();
    h.host.weights = store.bucket;
    await h.start();
    for (let i = 0; i < 12 && !sent(h).length; i++) await h.step();
    expect((await h.snapshot()).run).toMatchObject({ nets: [] });
    await runInDurableObject(coordinator(), (_, { storage }) =>
      storage.deleteAll(),
    );
  });

  it("goes on to the review with an older container", async () => {
    const h = await setup();
    const store = weightStore();
    h.host.weights = store.bucket;
    for (const path of store.paths)
      h.host.responses.set(path, () => new Response(null, { status: 404 }));
    await h.start();
    await stepUntilRun(h);
    expect(sent(h)).toEqual(store.paths);
  });

  it("asks for no file once their time is over", async () => {
    const h = await setup();
    const store = weightStore();
    h.host.weights = store.bucket;
    await h.start();
    await h.step();
    await runInDurableObject(h.stub, (_, { storage }) => {
      const run = storage.kv.get<Record<string, unknown>>("run");
      storage.kv.put("run", { ...run, weights: { until: 0, tried: [] } });
    });
    await stepUntilRun(h);
    expect(store.get).not.toHaveBeenCalled();
  });
});

async function cachedUpgrade(cachedClips: number) {
  const medium = await setup(request("medium"));
  await launch(medium);
  medium.host.status = { ...complete(), cachedClips };
  await medium.step();
  await closed(medium);
  const key = cachePath(guildId, teamId, medium.ticket.id);
  const original = await film.head(key);
  expect(original).not.toBeNull();
  const deep = await setup(request("deep"));
  expect(deep.quote).not.toHaveProperty("screenWindows");
  expect(deep.quote).toMatchObject({
    upgrade: true,
    clips: cachedClips,
    openaiMicros: cachedClips * pairCost,
    anthropicMicros: 0,
  });
  return { medium, key, original, deep };
}

async function restartBeforeDispatch(h: Harness) {
  await evictDurableObject(h.stub);
  await evictDurableObject(workshop());
  // Restore the synthetic server policy only. Both objects reload their
  // original authorization from storage.
  await runInDurableObject(workshop(), (instance) => {
    Object.assign(instance, { env: h.host.runtime });
  });
}

async function closed(h: Harness) {
  const submissions = h.traffic.filter((r) => r.path === "/run");
  expect(submissions.length).toBeLessThanOrEqual(1);
  for (const { body } of submissions) {
    const run = JSON.parse(body);
    expect(h.quote.protocol).toBe(3);
    expect(run).toMatchObject({
      openaiMicros: h.quote.openaiMicros,
    });
    expect(run).not.toHaveProperty("openaiKey");
    expect(run).not.toHaveProperty("anthropicKey");
    expect(run).not.toHaveProperty("anthropicMicros");
    expect(run).not.toHaveProperty("skills");
    if (h.quote.screenWindows === undefined) {
      expect(run).not.toHaveProperty("screenWindows");
      expect(run).not.toHaveProperty("profile");
    } else {
      expect(run.screenWindows).toBe(h.quote.screenWindows);
      expect(run.profile).toBe(h.quote.profile);
    }
  }
  const before = h.traffic.length;
  await h.start();
  expect(await runDurableObjectAlarm(h.stub)).toBe(false);
  expect(await h.snapshot()).toEqual({
    alarm: null,
    run: undefined,
    closed: true,
  });
  expect(h.traffic).toHaveLength(before);
}

/** What an operator's deletion does to the lineup and the film, in one transaction. */
const forget = (person: string) =>
  runInDurableObject(workshop(), (_, { storage }) =>
    storage.transactionSync(() => {
      const at = Math.floor(Date.now() / 1000);
      forgetLineupRows(storage.sql, person, at);
      forgetFilm(storage.sql, person, at);
    }),
  );

describe("Hone+ receipts and private media", () => {
  it.each(["unchanged", "dispute", "forgotten", "absence and lost receipt"])(
    "keeps only personal clips accepted by Workshop at settlement (%s)",
    async (change) => {
      const h = await setup();
      await launch(h);
      const result = complete(2);
      const [personal, team] = result.clips;
      if (!personal || !team) throw new Error("Missing review");
      personal.reads.push({
        side: "away",
        metric: "touch",
        number: 18,
        numberConfidence: 0.99,
        at: personal.at,
        observed: true,
        confidence: 0.95,
        sideConfidence: 0.99,
      });
      const privateKey = clipPath(guildId, teamId, h.ticket.id, personal.id);
      const teamKey = clipPath(guildId, teamId, h.ticket.id, team.id);
      personal.stills = [[personal.at, "s", 0, 4]];
      h.host.responses.set(`/stills/${personal.id}`, () =>
        mediaResponse("jpeg"),
      );
      const pictures = privateKey.replace(/mp4$/, "stills");
      offerReplay(h, manifest(false, 5), result);
      await h.step();
      expect(await film.head(pictures)).not.toBeNull();
      expect(await film.head(privateKey)).not.toBeNull();
      const stored = await film.head(teamKey);
      expect(stored).not.toBeNull();
      await evictDurableObject(h.stub);
      await db((sql) => {
        if (change === "dispute")
          sql.exec(
            "UPDATE hone_numbers SET disputed=1 WHERE job=? AND number=18",
            h.ticket.id,
          );
        else if (change === "absence and lost receipt")
          sql.exec(
            "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES ('private-game',?,'no_show','confirm','test',0)",
            skater.personId,
          );
      });
      if (change === "forgotten") await forget(skater.personId);
      if (change === "absence and lost receipt") {
        h.host.loseAck = true;
        await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
        await evictDurableObject(h.stub);
      }
      await h.step();
      const kept = change === "unchanged";
      expect((await film.head(pictures)) !== null).toBe(kept);
      expect(await h.job()).toMatchObject({
        state: "complete",
        clips: kept ? 2 : 1,
        seen: kept ? 3 : 1,
        heldMicros: 0,
      });
      expect(
        await db((sql) =>
          sql
            .exec(
              "SELECT source FROM hone_clips WHERE job=? ORDER BY at",
              h.ticket.id,
            )
            .toArray(),
        ),
      ).toEqual([
        ...(kept ? [{ source: personal.id }] : []),
        { source: team.id },
      ]);
      expect(!!(await film.head(privateKey))).toBe(kept);
      if (change === "forgotten")
        expect(
          await db((sql) =>
            sql
              .exec(
                "SELECT job FROM hone_numbers WHERE person_id=?",
                skater.personId,
              )
              .toArray(),
          ),
        ).toEqual([]);
      expect((await film.head(teamKey))?.version).toBe(stored?.version);
      expect(await locateGame(h, skater)).toMatchObject({
        expected: { parts: 5, mapped: false },
      });
      expect(h.posts()).toHaveLength(1);
      expect((await balance()).spent).toMatchObject({
        downloads: 2,
        openaiMicros: result.openaiMicros,
        anthropicMicros: 0,
      });
      await closed(h);
    },
  );

  it.each([0, 41, 1.5, "2", true, null])(
    "keeps the Medium review but skips the packet for invalid cachedClips %j",
    async (cachedClips) => {
      const h = await setup(request("medium"));
      await launch(h);
      const result = complete();
      h.host.status = { ...result, cachedClips };
      await h.step();
      expect(h.updates.at(-1)).toMatchObject({
        action: "complete",
        cache: false,
      });
      expect(await storedExtras(h)).toBe(0);
      expect(h.traffic.some((r) => r.path === "/cache")).toBe(false);
      expect(
        await film.head(cachePath(guildId, teamId, h.ticket.id)),
      ).toBeNull();
      expect(await h.job()).toMatchObject({
        state: "complete",
        heldMicros: 0,
        clips: 1,
        seen: 1,
      });
      const clip = await film.get(
        clipPath(guildId, teamId, h.ticket.id, "play-0"),
      );
      expect(await clip?.text()).toBe("/clip/play-0");
      expect((await balance()).spent).toMatchObject({
        downloads: result.downloads,
        openaiMicros: result.openaiMicros,
        anthropicMicros: 0,
      });
      await closed(h);
    },
  );

  it.each([
    ["packet count", {}, { cachedClips: 3 }],
    [
      "screening charge",
      {},
      { screening: { ...complete(10).screening, openaiMicros: 201 } },
    ],
    [
      "wide share of an unchanged screening total",
      {},
      { screening: { ...complete(10).screening, wideMicros: 101 } },
    ],
    [
      "verification share of an unchanged total",
      {},
      { verificationMicros: 16_001 },
    ],
    [
      "swapped primary and verification shares",
      {},
      { verificationMicros: 12_000 },
    ],
    [
      "audit count",
      {},
      { screening: { ...complete(10).screening, audited: 1 } },
    ],
    ["added crossChecks", {}, { crossChecks: 9 }],
    ["explicit crossChecks matching the default", {}, { crossChecks: 10 }],
    ["removed crossChecks", { crossChecks: 9 }, {}],
    ["changed crossChecks", { crossChecks: 10 }, { crossChecks: 9 }],
    [
      "cachedClips moved to crossChecks",
      { cachedClips: 9 },
      { cachedClips: undefined, crossChecks: 9 },
    ],
  ] as const)(
    "rejects a changed Medium %s after eviction between clip batches",
    async (_, first, second) => {
      const h = await setup(request("medium"));
      await launch(h);
      // With ten primary reviews and nine retained cuts the same charges
      // fit either nine or ten independent checks. Only the first receipt
      // can authorize the remaining transfer.
      const result = { ...complete(10), cachedClips: 2 };
      result.clips = result.clips.slice(0, 9);
      h.host.status = { ...result, ...first };
      await h.step();
      expect((await h.snapshot()).run).toMatchObject({ received: 8 });
      await evictDurableObject(h.stub);
      h.host.status = { ...result, ...second };
      await h.step();
      expect(await h.job()).toMatchObject({
        state: "failed",
        heldMicros: 0,
        clips: 0,
      });
      expect(await storedExtras(h)).toBe(0);
      expect(h.traffic.filter((r) => r.path.startsWith("/clip/"))).toHaveLength(
        8,
      );
      expect(h.traffic.some((r) => r.path === "/cache")).toBe(false);
      for (const c of result.clips)
        expect(
          await film.head(clipPath(guildId, teamId, h.ticket.id, c.id)),
        ).toBeNull();
      expect((await balance()).spent).toMatchObject({
        downloads: result.downloads,
        openaiMicros: result.openaiMicros,
        anthropicMicros: 0,
      });
      await closed(h);
    },
  );

  it.each(["stable", "reordered", "verification changed"])(
    "binds a clip-only Deep upgrade to its first delivery order across eviction (%s)",
    async (order) => {
      const medium = await setup(request("medium"));
      await launch(medium);
      medium.host.status = { ...complete(), cachedClips: 9 };
      await medium.step();
      await closed(medium);
      expect(await storedExtras(medium)).toBe(9);
      const packet = cachePath(guildId, teamId, medium.ticket.id);
      const original = await film.head(packet);
      expect(original).not.toBeNull();
      const h = await setup(request("deep"));
      await h.start();
      await h.step();
      await h.step();
      await h.step();
      expect(h.posts()[0]).toMatchObject({
        upgrade: true,
        downloads: 0,
        feeds: [],
      });
      const result = unscreened(9, 0);
      h.host.status = result;
      const paths = result.clips.map((c) =>
        clipPath(guildId, teamId, h.ticket.id, c.id),
      );
      await h.step();
      expect((await h.snapshot()).run).toMatchObject({ received: 8 });
      expect(
        await film.head(clipPath(guildId, teamId, h.ticket.id, "play-0")),
      ).not.toBeNull();
      await evictDurableObject(h.stub);
      if (order === "reordered") result.clips.reverse();
      if (order === "verification changed") result.verificationMicros++;
      await h.step();
      const stable = order === "stable";
      expect(await h.job()).toMatchObject({
        state: stable ? "complete" : "failed",
        heldMicros: 0,
        clips: stable ? 9 : 0,
      });
      expect(
        h.traffic.filter((t) => t.path.startsWith("/clip/")).map((t) => t.path),
      ).toEqual(
        Array.from({ length: stable ? 9 : 8 }, (_, i) => `/clip/play-${i}`),
      );
      expect(h.posts()).toHaveLength(1);
      expect(h.traffic.filter((t) => t.method === "PUT")).toMatchObject([
        { path: "/cache" },
      ]);
      expect(replayRequests(h)).toEqual([]);
      for (const path of paths) expect(!!(await film.head(path))).toBe(stable);
      if (stable) expect(await film.head(packet)).toBeNull();
      else expect((await film.head(packet))?.version).toBe(original?.version);
      expect(
        await film.head(clipPath(guildId, teamId, medium.ticket.id, "play-0")),
      ).not.toBeNull();
      expect((await balance()).spent).toMatchObject({
        downloads: 2,
        openaiMicros: 28200,
        anthropicMicros: 0,
      });
      await closed(h);
    },
  );

  it("resumes a batched copy and retries a lost Workshop acknowledgement without a second charge", async () => {
    const req = request("medium");
    const source = await upload(req, "rink");
    const h = await setup(req);
    await h.start();
    await h.step();
    await h.step();
    await h.step();
    expect(h.posts()).toEqual([
      {
        kind: "game",
        level: "medium",
        windowSeconds: processingWindow(h.quote) / 1000,
        startsAt,
        endsAt: startsAt + 1200,
        expectedSide: "away",
        numbers: [],
        jerseyColors: colors,
        feeds: [{ angle: "rink", offset: 0, seconds: 60 }],
        recording,
        downloads: 2,
        footageMinutes: 21,
        screenWindows: 150,
        profile: "balanced",
        maxClips: h.quote.clips,
        upgrade: false,
        openaiMicros: h.quote.openaiMicros,
        livebarnEmail: runtime.HONE_LIVEBARN_EMAIL,
        livebarnPassword: runtime.HONE_LIVEBARN_PASSWORD,
      },
    ]);
    const result = { ...complete(9), cachedClips: 40 };
    h.host.status = result;
    await h.step();
    expect((await h.snapshot()).run).toMatchObject({ received: 8 });
    expect((await balance()).heldMicros).toBe(h.quote.totalMicros);
    await evictDurableObject(h.stub);
    h.host.loseAck = true;
    await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
    const saved = await h.snapshot();
    expect(saved.run).toMatchObject({
      receipt: {
        action: "complete",
        cache: true,
        cachedClips: 40,
        result: {
          verificationMicros: result.verificationMicros,
          screening: result.screening,
          usage: { openaiMicros: result.openaiMicros, anthropicMicros: 0 },
        },
      },
    });
    expect(await storedExtras(h)).toBe(40);
    expect(JSON.stringify(saved.run)).not.toContain("test-only");
    expect(saved.alarm).not.toBeNull();
    expect(h.container.running).toBe(false);
    const settled = await balance();
    expect(settled).toMatchObject({
      heldMicros: 0,
      spentMicros:
        h.quote.processingMicros +
        h.quote.attemptMicros +
        h.quote.recordingMicros +
        result.openaiMicros,
      spent: {
        downloads: 2,
        downloadMinutes: 60,
        openaiMicros: result.openaiMicros,
        anthropicMicros: 0,
      },
    });
    expect(await h.job()).toMatchObject({
      state: "complete",
      clips: 9,
      seen: 9,
    });
    const before = h.traffic.length;
    await evictDurableObject(h.stub);
    await h.step();
    expect(h.updates.map((u) => u.action)).toEqual([
      "begin",
      "wait",
      "check",
      "meter",
      "complete",
      "complete",
    ]);
    expect(h.updates[4]).toEqual(h.updates[5]);
    expect(await storedExtras(h)).toBe(40);
    expect(h.traffic).toHaveLength(before);
    expect(h.posts()).toHaveLength(1);
    expect(await balance()).toEqual(settled);
    expect(await h.job()).toMatchObject({
      state: "complete",
      clips: 9,
      seen: 9,
    });
    expect(await film.head(source)).toBeNull();
    expect(
      h.traffic.filter((r) => r.path.startsWith("/clip/")).map((r) => r.path),
    ).toEqual(result.clips.map((c) => `/clip/${c.id}`));
    for (const c of result.clips) {
      const object = await film.get(clipPath(guildId, teamId, req.id, c.id));
      expect(object?.httpMetadata).toMatchObject({
        contentType: "video/mp4",
        cacheControl: "private, no-store",
      });
      expect(await object?.text()).toBe(`/clip/${c.id}`);
    }
    const cache = await film.get(cachePath(guildId, teamId, req.id));
    expect(cache?.httpMetadata).toMatchObject({
      contentType: "application/zip",
      cacheControl: "private, no-store",
    });
    expect(await cache?.text()).toBe("/cache");
    await closed(h);
  });

  it("sends the recording account only on a funded recording and no recording credentials on a cached Deep run", async () => {
    const medium = await setup(request("medium"));
    await launch(medium);
    expect(medium.posts()[0]).toMatchObject({
      recording,
      livebarnEmail: runtime.HONE_LIVEBARN_EMAIL,
      livebarnPassword: runtime.HONE_LIVEBARN_PASSWORD,
    });
    medium.host.status = complete();
    await medium.step();
    await closed(medium);
    expect(await storedExtras(medium)).toBe(1);
    const zip = cachePath(guildId, teamId, medium.ticket.id);
    expect(await film.head(zip)).not.toBeNull();

    const deep = await setup(request("deep"));
    await deep.start();
    await deep.step();
    await deep.step();
    await evictDurableObject(deep.stub);
    await deep.step();
    expect(deep.traffic.filter((r) => r.method === "PUT")).toMatchObject([
      { path: "/cache", body: "/cache" },
    ]);
    expect(deep.posts()).toEqual([
      {
        kind: "game",
        level: "deep",
        windowSeconds: processingWindow(deep.quote) / 1000,
        startsAt,
        endsAt: startsAt + 1200,
        expectedSide: "away",
        numbers: [],
        jerseyColors: colors,
        feeds: [],
        downloads: 0,
        footageMinutes: 0,
        maxClips: deep.quote.clips,
        openaiMicros: deep.quote.openaiMicros,
        upgrade: true,
      },
    ]);
    expect(deep.quote).not.toHaveProperty("screenWindows");
    expect(deep.quote).toMatchObject({
      clips: 1,
      openaiMicros: pairCost,
      anthropicMicros: 0,
    });
    deep.host.status = {
      ...unscreened(1, 0),
      ...reviewCost(openaiPacket, verificationPacket),
    };
    await deep.step();
    expect(await deep.job()).toMatchObject({ state: "complete", clips: 1 });
    expect(await film.head(zip)).toBeNull();
    expect((await balance()).spent.downloads).toBe(2);
    await closed(deep);
  });
});

function replayKeys(prefix: string) {
  return film
    .list({ prefix })
    .then(({ objects }) => objects.map((o) => o.key.slice(prefix.length)));
}

function mediaResponse(body: string, bytes = body.length) {
  return new Response(body, { headers: { "Content-Length": String(bytes) } });
}

function motion(seconds: number, i: number) {
  return Array.from(
    { length: Math.ceil(seconds * 5) },
    (_, tick): ReplayTick => [
      i,
      18,
      56,
      90,
      tick ? null : [[1, 1900, 960, 45, 96, null, null, 1, 0, 0, 0, 0]],
    ],
  );
}

function offerReplay(
  h: Harness,
  replay: ReplayManifest,
  report:
    | ReturnType<typeof unscreened>
    | ReturnType<typeof legacyReport>
    | ReturnType<typeof failedReview>,
) {
  h.host.status = { ...report, replay };
  if (replay.lens)
    replay.parts.forEach(({ seconds }, i) => {
      h.host.responses.set(`/replay/${i}.json`, () =>
        mediaResponse(JSON.stringify(motion(seconds, i))),
      );
    });
}

function replayRequests(h: Harness) {
  return h.traffic
    .filter((r) => r.path.startsWith("/replay/"))
    .map((r) => r.path);
}

function manifest(mapped: boolean, count = 9): ReplayManifest {
  // A gap in the source and a fractional last segment must not change the game clock.
  return {
    version: 1,
    seconds: 1200,
    lens: mapped ? [-1, 20, 0.7] : undefined,
    parts: Array.from({ length: count }, (_, i) => ({
      start: 15 * i + (i >= 4 ? 5 : 0),
      seconds: i === count - 1 ? 14.04 : 15,
    })),
  };
}

function failedReview(uncertain = false) {
  return {
    state: "failed",
    error: "processing_failed",
    uncertain,
    downloads: 2,
    openaiMicros: 1200,
  };
}

const ownPrefix = (h: Harness) =>
  archivePrefix(guildId, teamId, h.ticket.id, true);
const skater = { ...actor, staff: false, personId: `${teamId}-a` };
const locateGame = (h: Harness, who = actor) =>
  db((sql) => replayLocation(sql, who, `game-${h.ticket.id}`, () => undefined));

const pass: ReplayHighlight = {
  kind: "pass",
  before: 13.5,
  at: 15.000001,
  after: 16,
};
const save: ReplayHighlight = { kind: "save", before: 21, at: 22, after: 23 };
const shot: ReplayHighlight = { kind: "shot", before: 9, at: 10, after: 11 };

async function checkHighlightAccess(
  location: ReplayLocation | undefined,
  expected?: ReplayHighlight[],
) {
  const index = await replayResponse(film, location, new URLSearchParams());
  expect(index.status).toBe(200);
  expect(index.headers.get("X-Replay-Highlights")).toBe(expected ? "1" : null);
  const moments = await replayResponse(
    film,
    location,
    new URLSearchParams("highlights=1"),
  );
  expect(moments.status).toBe(expected ? 200 : 404);
  if (expected) expect(await moments.json()).toEqual(expected);
}

async function stageMaster(h: Harness, master = manifest(false)) {
  h.host.status = { state: "running", downloads: h.quote.downloads, master };
  const prefix = ownPrefix(h);
  for (let i = 0; i < master.parts.length; i += 4) {
    await h.step();
    const next = Math.min(i + 4, master.parts.length);
    const done = next === master.parts.length;
    expect((await h.snapshot()).run).toMatchObject({
      master: {
        master: true,
        next,
        parts: master.parts.length,
        mapped: false,
        ...(done && { published: true }),
      },
    });
    expect(await film.head(`${prefix}index.json`)).toBeNull();
    if (!done) {
      expect(await film.head(`${prefix}master.json`)).toBeNull();
      await evictDurableObject(h.stub);
    }
  }
  const marker = await film.get(`${prefix}master.json`);
  expect(marker?.httpMetadata).toMatchObject({
    contentType: "application/json",
    cacheControl: "private, no-store",
  });
  expect(await marker?.json()).toEqual(master);
  expect(replayRequests(h)).toEqual(
    master.parts.map((_, i) => `/replay/${i}.mp4`),
  );
  expect(await locateGame(h, skater)).toBeUndefined();
  expect(await h.job()).toMatchObject({
    state: "running",
    coverage: null,
    clips: 0,
    heldMicros: h.quote.totalMicros,
  });
  return master;
}

describe("Hone+ analysis allowances", () => {
  it("keeps Quick read-only and runs the full review with no monthly policy", async () => {
    const before = await balance();
    const quick = await db((sql) =>
      holdBudget(
        sql,
        {
          teamId,
          jobId: "quick",
          fixtureId: "quick",
          level: "quick",
          minutes: 20,
          feeds: 1,
          downloads: 2,
          screenWindows: 150,
        },
        now,
      ),
    );
    expect(quick).toMatchObject({
      ...emptyUsage(),
      state: "quick",
      clips: 0,
      totalMicros: 0,
    });
    expect(quick).not.toHaveProperty("protocol");
    expect(quick).not.toHaveProperty("profile");
    expect(await db((sql) => jobs(sql, teamId))).toEqual([]);
    expect(await balance()).toEqual(before);
    const h = await setup(request());
    expect(h.quote).toMatchObject({
      clips: 384,
      providerMetered: true,
      processingMicros: 0,
      attemptMicros: 0,
    });
    expect((await billing(h)).request).toMatchObject({
      gamesRemaining: 1,
      profile: "detailed",
      rankedClips: 384,
    });
    await launch(h);
    expect(h.posts()[0]).toMatchObject({
      maxClips: 384,
      openaiMicros: routingCost(150, "detailed") + 384 * pairCost,
    });
    h.host.status = complete();
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    await closed(h);
  });

  it.each([
    ["medium", "balanced", 48],
    ["deep", "detailed", 120],
    ["game", "detailed", 384],
    ["playoff", "detailed", 384],
    ["scrimmage", "detailed", 96],
    ["practice", "balanced", 144],
    ["skills", "detailed", 60],
  ] as const)(
    "delivers a fully funded %s run with %s screening at its %i clip ceiling",
    async (plan, profile, clips) => {
      // One game remains, so the pool can cover the entire per-game limit.
      vi.setSystemTime(Date.UTC(2030, 0, 31, 20));
      const level = plan === "medium" || plan === "deep" ? plan : "own";
      const kind =
        level !== "own" ? "game" : plan === "skills" ? "practice" : plan;
      const session = kind === "practice" || kind === "scrimmage";
      const req = request(level);
      if (plan === "skills") req.skills = true;
      if (session) {
        req.assignment = {
          expectedSide: "home",
          numbers: [
            { number: 18, color: 9, goalie: false, personId: skater.personId },
          ],
        };
      }
      if (level === "own")
        await db((sql) => {
          if (session)
            sql.exec("UPDATE games SET kind=?,home=NULL,opponent=''", kind);
          else sql.exec("UPDATE games SET kind=?", kind);
        });
      const h = await setup(req);
      const wide = profile === "balanced" ? 1_500 : 15_000;
      const screen = 38 * (15_000 + wide);
      const openaiMicros = screen + clips * pairCost;
      expect(h.quote).toMatchObject({
        clips,
        profile,
        openaiMicros,
        screenWindows: 150,
      });
      const ledger = await billing(h);
      expect(ledger.request).toMatchObject({
        profile,
        rankedClips: clips,
        screenWindows: 150,
        gamesRemaining: 1,
      });
      expect(ledger.held).toEqual(h.quote);
      expect(ledger.actual).toBeNull();
      const totalMicros =
        openaiMicros +
        h.quote.recordingMicros +
        h.quote.attemptMicros +
        h.quote.processingMicros;
      expect(await balance()).toMatchObject({
        heldMicros: totalMicros,
        held: { openaiMicros, anthropicMicros: 0 },
      });
      await h.start();
      await h.step();
      await restartBeforeDispatch(h);
      await h.step();
      expect(h.posts()).toMatchObject([
        {
          kind,
          level,
          profile,
          screenWindows: 150,
          maxClips: clips,
          openaiMicros,
          windowSeconds: processingWindow(h.quote) / 1000,
        },
      ]);
      const result = complete(clips);
      // Space two-second cuts 3 seconds apart, all on the same game clock.
      for (const [i, clip] of result.clips.entries()) {
        const at = 10 + i * 3;
        Object.assign(clip, { at, start: at - 1, end: at + 1 });
        for (const read of clip.reads) {
          read.at = at;
          if (session) {
            read.metric = "touch";
            read.sweater = 9;
            read.number = 18;
            read.numberConfidence = 0.99;
          }
        }
      }
      Object.assign(result.coverage, {
        intervals: [{ start: 0, end: 1200 }],
        seconds: 1200,
        sampledFrames: 6000,
      });
      Object.assign(result.screening, {
        windows: 150,
        frames: 1200,
        openaiMicros: screen,
        // Every cut is retained, so the reviewed time is exactly theirs.
        reviewedSeconds: clips * 2,
        wideMicros: 38 * wide,
      });
      h.host.status = {
        ...result,
        openaiMicros,
        verificationMicros: clips * verificationPacket,
        cache: level === "medium",
        ...(level === "medium" && { cachedClips: 40 }),
      };
      for (let i = 0; i < clips; i += 8) {
        if (i === 8) await evictDurableObject(h.stub);
        await h.step();
      }
      expect(
        h.traffic.filter((t) => t.path.startsWith("/clip/")).map((t) => t.path),
      ).toEqual(result.clips.map((c) => `/clip/${c.id}`));
      expect(await h.job()).toMatchObject({
        state: "complete",
        clips,
        seen: clips,
        heldMicros: 0,
        paidMicros: totalMicros,
        coverage: { screening: { reviewed: clips } },
      });
      expect(await balance()).toMatchObject({
        spentMicros: totalMicros,
        heldMicros: 0,
        spent: { openaiMicros, anthropicMicros: 0 },
      });
      expect((await billing(h)).actual).toMatchObject({
        state: "settled",
        profile,
        protocol: 3,
        clips,
        openaiMicros,
      });
      await closed(h);
      if (level !== "medium") return;
      const deep = await setup(request("deep"));
      expect(deep.quote).toMatchObject({
        clips: 40,
        upgrade: true,
        openaiMicros: 40 * pairCost,
      });
      const upgrade = await billing(deep);
      expect(upgrade.request.rankedClips).toBe(clips + 40);
      expect(upgrade.request).not.toHaveProperty("profile");
      expect(upgrade.request).not.toHaveProperty("screenWindows");
      await deep.start();
      await deep.step();
      await deep.step();
      await evictDurableObject(deep.stub);
      await deep.step();
      expect(deep.posts()[0]).toMatchObject({
        maxClips: 40,
        upgrade: true,
        downloads: 0,
        feeds: [],
      });
      deep.host.status = {
        ...unscreened(40, 0),
        ...reviewCost(40 * openaiPacket, 40 * verificationPacket),
        clips: [],
        cache: false,
        coverage: result.coverage,
      };
      await deep.step();
      expect(await deep.job()).toMatchObject({
        state: "complete",
        clips: 0,
        paidMicros: deep.quote.attemptMicros + 40 * pairCost,
      });
      const { actual } = await billing(deep);
      expect(actual).toMatchObject({
        state: "settled",
        clips: 40,
        protocol: 3,
      });
      expect(actual).not.toHaveProperty("profile");
      expect(actual).not.toHaveProperty("screenWindows");
      expect(await storedExtras(h)).toBe(0);
      expect(
        await film.head(cachePath(guildId, teamId, h.ticket.id)),
      ).toBeNull();
      await closed(deep);
    },
  );
});

describe("Hone+ timeline screening", () => {
  it("will not deliver a completed report before this run has matched protocol 3", async () => {
    const req = request();
    const key = await upload(req, "rink");
    const h = await setup(req);
    await h.start();
    await h.step();
    await evictDurableObject(h.stub);
    offerReplay(h, manifest(true, 2), complete());
    await h.step();
    expect(h.traffic.map((r) => r.path)).toEqual(["/status"]);
    expect(await replayKeys(ownPrefix(h))).toEqual([]);
    expect(await film.head(key)).toBeNull();
    expect(await h.job()).toMatchObject({
      state: "failed",
      clips: 0,
      heldMicros: 0,
      paidMicros: h.quote.processingMicros + h.quote.attemptMicros,
    });
    await closed(h);
  });

  it.each([1, 2])(
    "rechecks the image after staging %i private angle(s) and before the next request",
    async (staged) => {
      const req = request();
      delete req.recording;
      const keys = [await upload(req, "rink"), await upload(req, "goalie")];
      const h = await setup(req);
      await h.start();
      await h.step();
      for (let i = 0; i < staged; i++) await h.step();
      await evictDurableObject(h.stub);
      h.host.status = { state: "empty", protocol: 2, asks: 1 };
      await h.step();
      expect(h.traffic.map((t) => t.path)).toEqual([
        "/status",
        "/input/0",
        ...(staged === 2 ? ["/status", "/input/1"] : []),
        "/status",
      ]);
      expect(h.updates.at(-1)).toMatchObject({
        action: "failed",
        error: "incompatible",
        uncertain: false,
        usage: { downloads: 0, openaiMicros: 0, anthropicMicros: 0 },
      });
      for (const key of keys) expect(await film.head(key)).toBeNull();
      await closed(h);
    },
  );

  for (const source of ["screened upload", "cached Deep upgrade"]) {
    it.each([undefined, 1, 2, "2", "3", 4])(
      `refuses a ${source} before staging with processor protocol %j`,
      async (protocol) => {
        const cached =
          source === "cached Deep upgrade" ? await cachedUpgrade(2) : null;
        const req = request();
        const uploadKey = cached ? null : await upload(req, "goalie");
        const h = cached?.deep ?? (await setup(req));
        const before = await balance();
        h.host.status =
          protocol === undefined
            ? { state: "empty" }
            : { state: "empty", protocol, asks: 1, fetch: 1 };
        await h.start();
        await h.step();
        await evictDurableObject(h.stub);
        await h.step();
        expect(h.traffic.map((r) => [r.method, r.path])).toEqual([
          ["GET", "/status"],
        ]);
        expect(h.updates.at(-1)).toEqual({
          action: "failed",
          uncertain: false,
          error: "incompatible",
          usage: {
            ...emptyUsage(),
            processingMicros: h.quote.processingMicros,
            attemptMicros: h.quote.attemptMicros,
            footageMinutes: h.quote.footageMinutes,
          },
        });
        const paidMicros = h.quote.processingMicros + h.quote.attemptMicros;
        expect(await h.job()).toMatchObject({
          state: "failed",
          heldMicros: 0,
          paidMicros,
          clips: 0,
        });
        expect(await balance()).toMatchObject({
          heldMicros: 0,
          spentMicros: before.spentMicros + paidMicros,
          spent: {
            openaiMicros: before.spent.openaiMicros,
            anthropicMicros: before.spent.anthropicMicros,
            downloads: before.spent.downloads,
          },
        });
        if (uploadKey) expect(await film.head(uploadKey)).toBeNull();
        if (cached)
          expect((await film.head(cached.key))?.version).toBe(
            cached.original?.version,
          );
        await closed(h);
      },
    );
  }

  it.each(["adjacent", "overlap", "gap", "legacy"] as const)(
    "checks screened coverage against the uploaded clock before copying clips (%s)",
    async (mode) => {
      const req = request("medium");
      delete req.recording;
      await upload(req, "rink", mode === "overlap" ? 7 : 5);
      await upload(req, "rink", 175);
      const second = req.feeds[1];
      if (!second) throw new Error("Missing second upload");
      // The second upload either covers [5,180) or misses the cut at [7,14).
      second.offset = mode === "gap" || mode === "legacy" ? 20 : 5;
      if (mode === "overlap") req.feeds.reverse();
      const h =
        mode === "legacy" ? await legacyReservation(req) : await setup(req);
      if (mode !== "legacy") {
        await h.start();
        await h.step();
        for (const _feed of req.feeds) await h.step();
        await h.step();
        expect(h.posts()).toHaveLength(1);
      }
      const result = mode === "legacy" ? legacyReport(1, 0) : complete(1, 0);
      if (mode === "overlap") result.coverage.sampledFrames += 10;
      h.host.status = result;
      const before = h.traffic.length;
      await h.step();
      const rejected = mode === "gap";
      expect(h.traffic.slice(before).map((r) => r.path)).toEqual(
        rejected ? ["/status"] : ["/status", "/clip/play-0", "/cache"],
      );
      expect(await h.job()).toMatchObject({
        state: rejected ? "failed" : "complete",
        clips: rejected ? 0 : 1,
        heldMicros: 0,
      });
      expect((await balance()).spent).toMatchObject({
        downloads: 0,
        openaiMicros: result.openaiMicros,
        anthropicMicros:
          "anthropicMicros" in result ? result.anthropicMicros : 0,
      });
      await closed(h);
    },
  );

  it.each([
    ["own", 0],
    ["medium", 1],
    ["deep", 2],
  ] as const)(
    "restores the %s authorization after eviction and settles once (strong reviews %i)",
    async (level, count) => {
      const req = request(level);
      if (req.fixture) req.fixture.minutes = 3;
      else
        await db((sql) => {
          sql.exec("UPDATE games SET ends_at=starts_at+180");
        });
      const h = await setup(req);
      // Six four-window batches cover the 23 started windows. There is
      // no synthesis or separate per-feed screening allowance.
      expect(h.quote).toMatchObject({
        screenWindows: 23,
        summary: false,
        upgrade: false,
        openaiMicros:
          routingCost(23, level === "medium" ? "balanced" : "detailed") +
          h.quote.clips * pairCost,
        anthropicMicros: 0,
      });
      await h.start();
      await h.step();
      await restartBeforeDispatch(h);
      await Promise.all([h.start(), h.start()]);
      await h.step();
      expect(h.posts()).toMatchObject([
        {
          level,
          startsAt,
          endsAt: startsAt + 180,
          screenWindows: 23,
          maxClips: h.quote.clips,
          openaiMicros: h.quote.openaiMicros,
        },
      ]);
      const result = complete(count, 1);
      // The minimum valid charge for the strong pass is one micro per
      // call, including when the pair publishes no finding.
      result.openaiMicros = result.screening.openaiMicros + 2 * count;
      result.verificationMicros = count;
      if (level === "deep") {
        result.clips = [];
        result.screening.audited = 1;
      }
      // A routing pass can leave a team recording, never a scored moment.
      h.host.status = !count
        ? {
            ...result,
            replay: { ...manifest(false, 2), seconds: 180 },
            highlights: [shot],
          }
        : result;
      h.host.loseAck = true;
      await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
      const receipt = h.updates.at(-1);
      if (receipt?.action !== "complete") throw new Error("Missing receipt");
      expect(receipt.result.screening).toEqual(result.screening);
      expect(receipt.result.coverage).toEqual(result.coverage);
      expect(receipt.result.reviewed).toBe(count);
      expect(receipt.result.verificationMicros).toBe(count);
      expect(receipt.result).not.toHaveProperty("crossChecks");
      expect(receipt.result.usage).toMatchObject({
        openaiMicros: 2 * (100 + count),
        anthropicMicros: 0,
      });
      const settled = await balance();
      expect(settled).toMatchObject({
        heldMicros: 0,
        spentMicros:
          h.quote.processingMicros +
          h.quote.attemptMicros +
          h.quote.recordingMicros +
          2 * (100 + count),
        spent: {
          downloads: 1,
          openaiMicros: 2 * (100 + count),
          anthropicMicros: 0,
        },
      });
      const before = h.traffic.length;
      await evictDurableObject(h.stub);
      await evictDurableObject(workshop());
      await h.step();
      expect(h.updates.at(-1)).toEqual(receipt);
      expect(h.traffic).toHaveLength(before);
      expect(h.container.start).toHaveBeenCalledTimes(1);
      expect(await balance()).toEqual(settled);
      const visible = await db((sql) => videoJobs(sql, teamId));
      expect(visible).toMatchObject([{ state: "complete", coverage: null }]);
      const [stored] = await db((sql) => jobs(sql, teamId));
      expect(stored?.coverage).toMatchObject({
        complete: false,
        sampledFrames: 900,
      });
      expect(stored?.coverage?.screening).toEqual({
        windows: 23,
        frames: 180,
        reviewed: count,
        reviewedFrames: count * 4,
        reviewedSeconds: count * 7,
        audited: level === "deep" ? 1 : 0,
      });
      if (!count) {
        expect(await replayKeys(ownPrefix(h))).toEqual([
          "0.mp4",
          "1.mp4",
          "index.json",
        ]);
        await checkHighlightAccess(await locateGame(h, skater), []);
      }
      expect(JSON.stringify(visible)).not.toMatch(
        /micros|cost|test-only|screenWindows|profile/i,
      );
      await closed(h);
    },
  );

  it.each(["unscreened", "screened"] as const)(
    "rejects an unlaunched %s hold before starting a container or sending film",
    async (shape) => {
      const req = request();
      const key = await upload(req, "rink");
      const h = await legacyReservation(req, shape, false);
      await h.start();
      await restartBeforeDispatch(h);
      await h.step();
      expect(h.container.start).not.toHaveBeenCalled();
      expect(h.traffic).toEqual([]);
      expect(h.updates.at(-1)).toEqual({
        action: "failed",
        uncertain: false,
        error: "incompatible",
        usage: emptyUsage(),
      });
      expect(await h.job()).toMatchObject({
        state: "failed",
        paidMicros: 0,
        heldMicros: 0,
      });
      expect(await balance()).toMatchObject({ spentMicros: 0, heldMicros: 0 });
      expect(await film.head(key)).toBeNull();
      await closed(h);
    },
  );

  it("honors an already launched legacy reservation without adding screening after eviction", async () => {
    const h = await legacyReservation();
    expect(h.quote).not.toHaveProperty("screenWindows");
    expect(h.quote.anthropicMicros).toBe(3_600);
    expect((await balance()).heldMicros).toBe(h.quote.totalMicros);
    await h.step();
    expect((await h.snapshot()).run).toMatchObject({ launched: true });
    await evictDurableObject(h.stub);
    h.host.status = { ...legacyReport(), anthropicMicros: 3_600 };
    await h.step();
    expect(h.updates.at(-1)).not.toHaveProperty("result.screening");
    const job = await h.job();
    expect(job).toMatchObject({ state: "complete", clips: 1, seen: 1 });
    expect(job?.coverage).not.toHaveProperty("screening");
    expect((await balance()).spent).toMatchObject({
      openaiMicros: 1200,
      anthropicMicros: 3_600,
    });
    expect(h.traffic.map((r) => r.path)).toEqual([
      "/status",
      "/status",
      "/clip/play-0",
    ]);
    await closed(h);
  });

  it("settles an already launched screened Deep upgrade at its original rate after eviction", async () => {
    const medium = await legacyReservation(request("medium"), "screened");
    medium.host.status = {
      ...legacyReport(),
      cachedClips: 2,
      screening: legacyScreening(),
    };
    await medium.step();
    await closed(medium);
    expect(await storedExtras(medium)).toBe(2);
    const packet = cachePath(guildId, teamId, medium.ticket.id);
    expect(await film.head(packet)).not.toBeNull();
    const deep = await legacyReservation(request("deep"), "screened");
    expect(deep.quote).toMatchObject({
      upgrade: true,
      clips: 2,
      openaiMicros: 36_000,
      anthropicMicros: 3_600,
    });
    deep.host.status = {
      ...legacyReport(1, 0),
      openaiMicros: 18_000,
      anthropicMicros: 1_800,
    };
    await deep.step();
    expect(await deep.job()).toMatchObject({
      state: "complete",
      clips: 1,
      heldMicros: 0,
      paidMicros: deep.quote.attemptMicros + 18_000 + 1_800,
    });
    expect(deep.traffic.map((r) => r.path)).toEqual([
      "/status",
      "/clip/play-0",
    ]);
    expect(await storedExtras(medium)).toBe(0);
    expect(await film.head(packet)).toBeNull();
    await closed(deep);
  });

  it.each([
    ["both original limits", 18_100, 1_900, "complete"],
    ["original primary exceeded", 18_101, 1_900, "failed"],
    ["original verification exceeded", 18_100, 1_901, "failed"],
    ["missing original primary", undefined, 1_900, "uncertain"],
    ["missing original verification", 18_100, undefined, "uncertain"],
  ] as const)(
    "checks both provider meters on an already launched screened job (%s)",
    async (_, openaiMicros, anthropicMicros, state) => {
      const h = await legacyReservation(request(), "screened");
      h.host.status = {
        ...legacyReport(),
        screening: legacyScreening(),
        openaiMicros,
        anthropicMicros,
      };
      h.host.loseAck = true;
      await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
      const original = await balance();
      expect(original).toMatchObject(
        state === "uncertain"
          ? { heldMicros: h.quote.totalMicros, spentMicros: 0 }
          : { heldMicros: 0, spent: { openaiMicros, anthropicMicros } },
      );
      await evictDurableObject(h.stub);
      await h.step();
      expect(h.updates.at(-1)).toEqual(h.updates.at(-2));
      expect(h.updates.at(-1)).not.toHaveProperty("result.verificationMicros");
      expect(await balance()).toEqual(original);
      expect(await h.job()).toMatchObject({
        state,
        clips: state === "complete" ? 1 : 0,
      });
      expect(h.traffic.map((r) => r.path)).toEqual(
        state === "complete" ? ["/status", "/clip/play-0"] : ["/status"],
      );
      await closed(h);
    },
  );

  it.each([3, 2])(
    "counts covered seconds in absolute eight-second bins across gaps (%i windows reported)",
    async (windows) => {
      const h = await setup(request("medium"));
      await launch(h);
      const result = complete(0);
      // [7,9) spans bins 0 and 1. [14,17) shares bin 1 and adds bin 2.
      result.coverage = {
        ...result.coverage,
        seconds: 5,
        sampledFrames: 25,
        intervals: [
          { start: 7, end: 9 },
          { start: 14, end: 17 },
        ],
      };
      result.screening = { ...result.screening, windows, frames: 5 };
      h.host.status = result;
      await h.step();
      expect(await h.job()).toMatchObject({
        state: windows === 3 ? "complete" : "failed",
        clips: 0,
        seen: 0,
        heldMicros: 0,
      });
      expect((await balance()).spent).toMatchObject({
        openaiMicros: 200,
        anthropicMicros: 0,
      });
      expect(h.traffic.map((r) => r.path)).toEqual([
        "/status",
        "/run",
        "/status",
      ]);
      await closed(h);
    },
  );

  it.each([
    [7, 1, "complete"],
    [8, 2, "complete"],
    [7, 2, "failed"],
    [8, 1, "failed"],
  ] as const)(
    "ties the optional fractional exposure to its own window (frames %i, windows %i)",
    async (frames, windows, state) => {
      const h = await setup(request("medium"));
      await launch(h);
      const result = complete(0);
      // All seven required seconds belong to bin 0. The only way to
      // enter bin 1 is to count an eighth exposure in its short fragment.
      result.coverage = {
        ...result.coverage,
        seconds: 7.8,
        sampledFrames: 39,
        intervals: [
          { start: 0, end: 7 },
          { start: 8.1, end: 8.9 },
        ],
      };
      result.screening = { ...result.screening, frames, windows };
      h.host.status = result;
      await h.step();
      expect(await h.job()).toMatchObject({
        state,
        clips: 0,
        seen: 0,
        heldMicros: 0,
      });
      await closed(h);
    },
  );

  async function rejected(h: Harness, totals: { openaiMicros: number }) {
    const { openaiMicros } = totals;
    const anthropicMicros = 0;
    const paidMicros =
      h.quote.processingMicros +
      h.quote.attemptMicros +
      h.quote.recordingMicros +
      openaiMicros;
    expect(h.updates.at(-1)).toMatchObject({
      action: "failed",
      error: "delivery",
      uncertain: false,
      usage: { openaiMicros, anthropicMicros, downloads: 2 },
    });
    expect(h.updates.some((u) => u.action === "complete")).toBe(false);
    expect(await h.job()).toMatchObject({
      state: "failed",
      coverage: null,
      heldMicros: 0,
      paidMicros,
      clips: 0,
      seen: 0,
    });
    expect(await balance()).toMatchObject({
      heldMicros: 0,
      spentMicros: paidMicros,
      spent: { openaiMicros, anthropicMicros, downloads: 2 },
    });
    expect(await storedExtras(h)).toBe(0);
    expect(await film.head(cachePath(guildId, teamId, h.ticket.id))).toBeNull();
    expect(h.posts()).toHaveLength(1);
    await closed(h);
  }

  it.each([
    ["missing", undefined],
    ["null", null],
    ["missing audit count", { audited: undefined }],
    ["routing grade", { score: 100 }],
    ["embedded strong count", { reviewed: 1 }],
    ["extra provider data", { provider: "test-only" }],
    ["non-numeric count", { windows: "23" }],
    ["missing last window", { windows: 22 }],
    ["invented window", { windows: 24 }],
    ["missing second", { frames: 179 }],
    ["duplicate second", { frames: 181 }],
    ["missing review time", { reviewedSeconds: 0 }],
    ["insufficient review frames", { reviewedFrames: 2 }],
    ["more audits than reviews", { audited: 2 }],
    ["missing combined charge", { openaiMicros: undefined }],
    ["missing wide share", { wideMicros: undefined }],
    [
      "legacy meter in place of wide",
      { wideMicros: undefined, anthropicMicros: 100 },
    ],
    ["additional legacy meter", { anthropicMicros: 0 }],
    ["unpaid main pass", { openaiMicros: 100 }],
    ["unpaid wide pass", { wideMicros: 0 }],
    ["unpaid last main batch", { openaiMicros: 105 }],
    ["unpaid last wide batch", { wideMicros: 5 }],
    ["wide exceeds combined", { wideMicros: 201 }],
    ["fractional charge", { openaiMicros: 200.5 }],
    ["fractional wide share", { wideMicros: 100.5 }],
    ["text wide share", { wideMicros: "100" }],
    ["null wide share", { wideMicros: null }],
  ] as const)(
    "rejects a malformed screening receipt before copying any scouting media (%s)",
    async (_, change) => {
      const h = await setup(request("medium"));
      await launch(h);
      const result = complete();
      offerReplay(h, manifest(true, 2), result);
      h.host.status.screening =
        change == null ? change : { ...result.screening, ...change };
      await h.step();
      expect(h.traffic.map((t) => t.path)).toEqual([
        "/status",
        "/run",
        "/status",
      ]);
      expect(
        await replayKeys(archivePrefix(guildId, teamId, h.ticket.id, false)),
      ).toEqual([]);
      expect(JSON.stringify(h.updates)).not.toContain("test-only");
      await rejected(h, result);
    },
  );

  it.each([
    [2, 18.999999, true],
    [2, 18.999998, false],
    [2, 19, false],
    [2, 20.999999, false],
    [1, 6.999998, false],
    [1, 6.999999, true],
    [1, 14, true],
    [1, 67, false],
  ] as const)(
    "checks reviewed duration before media transfer (retained %i, seconds %s)",
    async (retained, seconds, valid) => {
      const h = await setup(request("medium"));
      await launch(h);
      const result = complete(2);
      const [first, second] = result.clips;
      if (!first || !second) throw new Error("Missing reviews");
      // [7.000001, 14) and [12, 26) overlap by two seconds. Return them
      // out of order. An abstaining second pair can add up to 60 seconds.
      first.start = 7.000001;
      second.start = 12;
      result.clips = retained === 2 ? [second, first] : [first];
      result.screening.reviewedSeconds = seconds;
      offerReplay(h, manifest(true, 2), result);
      await h.step();
      if (!valid) {
        expect(h.traffic.map((t) => t.path)).toEqual([
          "/status",
          "/run",
          "/status",
        ]);
        await rejected(h, result);
        return;
      }
      expect(await h.job()).toMatchObject({
        state: "complete",
        clips: retained,
        coverage: { screening: { reviewed: 2, reviewedSeconds: seconds } },
      });
      expect(replayRequests(h)).toHaveLength(4);
      await closed(h);
    },
  );

  it.each([
    ["own", "a one-microsecond gap"],
    ["medium", "a one-microsecond gap"],
    ["own", "the start of the game"],
    ["medium", "the end of the game"],
  ] as const)(
    "refuses all screened %s media when a retained cut crosses %s",
    async (level, edge) => {
      const h = await setup(request(level));
      await launch(h);
      const result = complete(2);
      const cut = result.clips[0];
      if (!cut) throw new Error("Missing review");
      // Leave the other cut fully covered. A malformed screening receipt
      // must prevent that valid neighbor from being delivered as well.
      if (edge === "a one-microsecond gap") {
        // Both ends of [7, 14) are covered. Second 11 can still provide
        // one exposure, so all frame and window counts remain valid.
        result.coverage.seconds = 179.999999;
        result.coverage.intervals = [
          { start: 0, end: 11.25 },
          { start: 11.250001, end: 180 },
        ];
      } else if (edge === "the start of the game") {
        cut.start = -0.000001;
        result.screening.reviewedSeconds = 21.000001;
      } else {
        result.coverage.intervals = [
          { start: 0, end: 176 },
          { start: 1196, end: 1200 },
        ];
        Object.assign(cut, { start: 1196, at: 1199, end: 1200.000001 });
        for (const read of cut.reads) read.at = cut.at;
        result.screening.reviewedSeconds = 11.000001;
      }
      offerReplay(h, manifest(true, 2), result);
      await h.step();
      expect(h.traffic.map((t) => t.path)).toEqual([
        "/status",
        "/run",
        "/status",
      ]);
      await rejected(h, result);
    },
  );

  it.each([
    [0, 2, 0],
    [1, 2, 1],
    [1, 2 * openaiPacket, verificationPacket],
    [2, 2 * openaiPacket, 2 * verificationPacket],
  ] as const)(
    "settles two screened reviews with %i crossChecks and detailed charges %i and %i",
    async (crossChecks, primary, secondary) => {
      const h = await setup();
      await launch(h);
      const result = complete(2);
      const totals = reviewCost(
        primary,
        secondary,
        result.screening.openaiMicros,
      );
      const usage = { openaiMicros: totals.openaiMicros, anthropicMicros: 0 };
      h.host.status = {
        ...result,
        ...totals,
        crossChecks,
        clips: result.clips.slice(0, crossChecks),
      };
      await h.step();
      expect(h.updates.at(-1)).toMatchObject({
        action: "complete",
        result: {
          reviewed: 2,
          crossChecks,
          verificationMicros: totals.verificationMicros,
          usage,
        },
      });
      expect(await h.job()).toMatchObject({
        state: "complete",
        clips: crossChecks,
        coverage: {
          screening: { reviewed: 2, reviewedSeconds: 14, reviewedFrames: 8 },
        },
      });
      expect(h.traffic.filter((r) => r.path.startsWith("/clip/"))).toHaveLength(
        crossChecks,
      );
      expect(await balance()).toMatchObject({ heldMicros: 0, spent: usage });
      await closed(h);
    },
  );

  it.each([
    ["negative", { crossChecks: -1 }],
    ["fractional", { crossChecks: 0.5 }],
    ["more than reviewed", { crossChecks: 3 }],
    ["null", { crossChecks: null }],
    ["text", { crossChecks: "1" }],
    ["boolean", { crossChecks: true }],
    ["unconfirmed cut", { clips: complete(2).clips }],
    [
      "unconfirmed cut at zero",
      { crossChecks: 0, verificationMicros: 0, clips: complete().clips },
    ],
    ["missing verification share", { verificationMicros: undefined }],
    ["legacy meter on a new report", { anthropicMicros: 0 }],
    ["null verification share", { verificationMicros: null }],
    ["fractional verification share", { verificationMicros: 0.5 }],
    ["text verification share", { verificationMicros: "1" }],
    ["negative verification share", { verificationMicros: -1 }],
    [
      "checks exceed detailed total",
      { openaiMicros: 2_200, verificationMicros: 2_001 },
    ],
    ["primary under minimum", reviewCost(1, 1, 200)],
    // A film program from before read with the dearer one.
    ["primary over maximum", reviewCost(2 * verificationPacket + 1, 1, 200)],
    ["verification under minimum", reviewCost(2, 0, 200)],
    ["verification over maximum", reviewCost(2, verificationPacket + 1, 200)],
    ["verification charge at zero", { crossChecks: 0, verificationMicros: 1 }],
    [
      "missing zero verification share",
      { crossChecks: 0, verificationMicros: undefined },
    ],
  ] as const)(
    "rejects inconsistent screened crossChecks before any delivery (%s)",
    async (_, change) => {
      const h = await setup();
      await launch(h);
      // A sufficient total does not prove either detailed pass was paid.
      const report = {
        ...complete(2),
        clips: [],
        crossChecks: 1,
        verificationMicros: 1_000,
      };
      Object.assign(report, change);
      offerReplay(h, manifest(true, 2), report);
      h.host.status.highlights = [shot];
      const start = h.traffic.length;
      await h.step();
      expect(h.traffic.slice(start).map((t) => t.path)).toEqual(["/status"]);
      expect(await replayKeys(ownPrefix(h))).toEqual([]);
      await rejected(h, report);
    },
  );

  it.each([
    ["an image that asks OpenAI itself", "incompatible"],
    ["an image that asks in another way", "incompatible"],
    ["no key", "missing_key"],
  ])("stages nothing with %s", async (reason, error) => {
    const h = await setup();
    if (reason === "no key") h.host.runtime.HONE_OPENAI_API_KEY = "";
    else
      h.host.status = {
        state: "empty",
        protocol: 3,
        ...(reason.includes("another") && { asks: 2 }),
      };
    await h.start();
    await h.step();
    await h.step();
    expect(h.traffic.map((t) => t.path)).toEqual(["/status"]);
    expect(h.updates.at(-1)).toMatchObject({
      action: "failed",
      uncertain: false,
      error,
      usage: { openaiMicros: 0 },
    });
    expect(await h.job()).toMatchObject({ state: "failed", heldMicros: 0 });
    await closed(h);
  });

  it("ends a job with what was paid here when the film program's bill is higher", async () => {
    const h = await setup();
    await launch(h);
    const result = complete();
    h.host.status = result;
    h.host.paid = result.openaiMicros - 1;
    await h.step();
    expect(h.updates.at(-1)).toMatchObject({
      action: "failed",
      uncertain: false,
      error: "delivery",
      usage: { openaiMicros: h.host.paid },
    });
    expect(h.traffic.some((t) => t.path.startsWith("/clip/"))).toBe(false);
  });

  // One question of a stand-in film program, written as the real one writes it.
  const counting = (id: number, question: "read" | "check") => {
    const { header, bytes } = questions.question;
    const whole = Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0));
    const rest = whole.subarray(4 + new DataView(whole.buffer).getUint32(0));
    const head = new TextEncoder().encode(
      JSON.stringify({ ...header, id, step: "count", question }),
    );
    const data = new Uint8Array(4 + head.length + rest.length);
    new DataView(data.buffer).setUint32(0, head.length);
    data.set(head, 4);
    data.set(rest, 4 + head.length);
    return data;
  };

  it.each([
    [{ cheapFirst: true }, "gpt-6.1-terra", "gpt-6.2-sol"],
    // A film program from before does not say it.
    [{}, "gpt-6.2-sol", "gpt-6.1-terra"],
  ])(
    "asks the readers in the film program's order: %o",
    async (word, read, check) => {
      const h = await setup();
      // It reads itself, and does not stand by for another place.
      h.host.status = { state: "empty", protocol: 3, asks: 1, ...word };
      const list = [counting(1, "read"), counting(2, "check")];
      h.host.ask = async () => {
        const next = list.shift();
        return new Response(next ?? null, { status: next ? 200 : 409 });
      };
      // The count names the model that was asked.
      const models = ["gpt-6.1-terra", "gpt-6.2-sol"];
      outbound.mockImplementation(async (_, init) => {
        const { model } = JSON.parse(String(init?.body));
        return Response.json({ input_tokens: 1 + models.indexOf(model) });
      });
      h.host.responses.set(
        "/answer",
        () => new Response(null, { status: 204 }),
      );
      await launch(h);
      // Until every question has its answer.
      await runInDurableObject(h.stub, async (instance) => {
        const { asking } = instance as unknown as {
          asking: Map<number, Promise<void>>;
        };
        await Promise.all(asking.values());
      });
      outbound.mockReset();
      const asked = h.traffic
        .filter((t) => t.path === "/answer")
        .map((t) => JSON.parse(t.body))
        .sort((a, b) => a.id - b.id)
        .map(({ tokens }) => models[tokens - 1]);
      expect(asked).toEqual([read, check]);
    },
  );

  it("lets no question leave once the job ends", async () => {
    const h = await setup(request("medium"));
    let ended: AbortSignal | undefined;
    h.host.ask = (signal) => {
      ended = signal;
      return new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    };
    await launch(h);
    expect(ended?.aborted).toBe(false);
    const atReceipt: unknown[] = [];
    h.host.broken = ({ action }) => {
      if (action === "failed") atReceipt.push(ended?.aborted);
      return false;
    };
    h.container.running = false;
    await h.step();
    expect(new Set(atReceipt)).toEqual(new Set([true]));
    await closed(h);
  });

  it("ends a job that an older app started, with the bill of its own container", async () => {
    const h = await setup();
    await launch(h);
    await forgetLedger(h);
    h.host.status = complete();
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    await closed(h);
  });

  // One read came back broken at 900, and nobody confirmed the second.
  const passing = (change = {}) => {
    const result = complete();
    const passedOver = {
      plays: 1,
      action: 0,
      wide: 0,
      lost: { action: 0, wide: 0, read: 2, check: 0 },
      micros: 23_900,
      heldMicros: 23_000,
      ...change,
    };
    const answered = result.openaiMicros;
    const openaiMicros = answered + passedOver.micros;
    return { ...result, openaiMicros, offered: 2, passedOver };
  };
  const passes = async (word = true) => {
    const h = await setup();
    if (word) h.host.status.passOver = true;
    await launch(h);
    const run = h.traffic.find((t) => t.path === "/run");
    expect(JSON.parse(run?.body ?? "").passOver).toBe(word || undefined);
    return h;
  };

  it.each([
    ["with its hold", 0, 23_000],
    ["at its price once the answer came late", 1_500, 0],
  ])(
    "completes a review that passed a play over, %s",
    async (_, late, held) => {
      const h = await passes();
      const result = passing();
      h.host.status = result;
      h.host.paid = result.openaiMicros - 23_000 + late;
      h.host.held = held;
      await h.step();
      expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
      expect(await balance()).toMatchObject({
        heldMicros: 0,
        spent: { openaiMicros: h.host.paid + held },
      });
      await closed(h);
    },
  );

  it("keeps a finished review when a price lands between two looks at it", async () => {
    const h = await passes();
    const result = passing();
    h.host.status = result;
    h.host.paid = result.openaiMicros - 23_000;
    h.host.held = 23_000;
    const clip = `/clip/${result.clips[0]?.id}`;
    h.host.responses.set(clip, () => new Response(null, { status: 503 }));
    await h.step();
    expect((await h.job())?.state).toBe("running");
    h.host.responses.delete(clip);
    h.host.paid += 1_500;
    h.host.held = 0;
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    expect(await balance()).toMatchObject({
      heldMicros: 0,
      spent: { openaiMicros: result.openaiMicros },
    });
    await closed(h);
  });

  it.each([
    [
      "more than was asked",
      {},
      { lost: { ...passing().passedOver.lost, read: 1 } },
    ],
    ["more plays than were chosen", {}, { plays: 2 }],
    ["a hold that is not here", { paid: 3_000, held: 0 }, {}],
    ["less than is held here", { paid: 3_900, held: 23_001 }, {}],
    ["what an older film program cannot know", { word: false }, {}],
  ])(
    "books its own ledger when a receipt passes over %s",
    async (_, own, change) => {
      const {
        word,
        paid = 3_900,
        held = 23_000,
      } = own as {
        word?: boolean;
        paid?: number;
        held?: number;
      };
      const h = await passes(word);
      h.host.status = passing(change);
      h.host.paid = paid;
      h.host.held = held;
      await h.step();
      expect(h.updates.at(-1)).toMatchObject({
        action: "failed",
        usage: { openaiMicros: paid + held },
      });
    },
  );

  it("accepts both detailed review limits on top of the actual screening charges", async () => {
    const h = await setup();
    await launch(h);
    const totals = reviewCost(openaiPacket, verificationPacket, 200);
    h.host.status = { ...complete(), ...totals };
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    expect(await balance()).toMatchObject({
      heldMicros: 0,
      spent: { openaiMicros: totals.openaiMicros, anthropicMicros: 0 },
    });
    await closed(h);
  });

  it.each([
    [2, 1, 2],
    [2, 2, 1],
    // A film program from before read with the dearer one.
    [1, verificationPacket + 1, 1],
    [1, 1, verificationPacket + 1],
    [0, -1, 0],
    [0, 0, -1],
    [0, 1, 0],
    [0, 0, 1],
  ] as const)(
    "refuses inconsistent charges for %i pairs at primary %i and verification %i",
    async (count, primary, verification) => {
      const h = await setup();
      await launch(h);
      const result = complete(count);
      Object.assign(
        result,
        reviewCost(primary, verification, result.screening.openaiMicros),
      );
      offerReplay(h, manifest(true, 2), result);
      h.host.status.highlights = [shot];
      await h.step();
      expect(h.traffic.map((t) => t.path)).toEqual([
        "/status",
        "/run",
        "/status",
      ]);
      expect(await replayKeys(ownPrefix(h))).toEqual([]);
      expect(await locateGame(h, skater)).toBeUndefined();
      await rejected(h, result);
    },
  );

  for (const [level, profile, wideLimit] of [
    ["own", "detailed", 90_000],
    ["medium", "balanced", 9_000],
  ] as const) {
    // Only six batches ran. Moving one micro between passes keeps the
    // total identical, but neither pass may borrow from the other.
    it.each([
      [6, 6, true],
      [90_000, wideLimit, true],
      [90_001, wideLimit - 1, false],
      [89_999, wideLimit + 1, false],
      [5, wideLimit, false],
      [90_000, 5, false],
      [6, 90_000, profile === "detailed"],
    ] as const)(
      `checks six actual batches independently for ${profile} at %i main and %i wide micros`,
      async (main, wideMicros, valid) => {
        const h = await setup(request(level));
        await launch(h);
        await restartBeforeDispatch(h);
        const result = complete(0);
        const openaiMicros = main + wideMicros;
        Object.assign(result.screening, { openaiMicros, wideMicros });
        result.openaiMicros = openaiMicros;
        h.host.status = result;
        await h.step();
        if (!valid) {
          expect(h.traffic.map((t) => t.path)).toEqual([
            "/status",
            "/run",
            "/status",
          ]);
          return rejected(h, result);
        }
        expect(await h.job()).toMatchObject({
          state: "complete",
          clips: 0,
          seen: 0,
        });
        expect((await balance()).spent).toMatchObject({
          openaiMicros,
          anthropicMicros: 0,
        });
        await closed(h);
      },
    );
  }

  it("blocks a detailed wide charge on a balanced scouting run before copying clips, maps or cache", async () => {
    const h = await setup(request("medium"));
    await launch(h);
    expect(h.posts()[0]).toMatchObject({ profile: "balanced" });
    await restartBeforeDispatch(h);

    // This split fits six balanced batches in total and would be valid
    // for detailed screening. The saved authorization decides the rate.
    const report = complete();
    const wideMicros = 6 * 15_000;
    const screening = wideMicros + 6;
    Object.assign(report.screening, { wideMicros, openaiMicros: screening });
    Object.assign(
      report,
      reviewCost(openaiPacket, verificationPacket, screening),
    );
    offerReplay(h, manifest(true, 2), report);
    h.host.status.profile = "detailed";
    h.host.loseAck = true;
    await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
    const paid = await balance();
    await restartBeforeDispatch(h);
    await h.step();
    expect(await balance()).toEqual(paid);
    expect(h.updates.at(-1)).toEqual(h.updates.at(-2));
    expect(h.traffic.map((t) => t.path)).toEqual([
      "/status",
      "/run",
      "/status",
    ]);
    expect(
      await replayKeys(archivePrefix(guildId, teamId, h.ticket.id, false)),
    ).toEqual([]);
    expect(
      await film.head(clipPath(guildId, teamId, h.ticket.id, "play-0")),
    ).toBeNull();
    expect((await billing(h)).actual).toMatchObject({
      profile: "balanced",
      clips: 0,
      openaiMicros: report.openaiMicros,
    });
    await rejected(h, report);
  });

  it.each([0, 1])(
    "settles two cached Deep reviews with %i crossChecks after a lost receipt",
    async (crossChecks) => {
      const { medium, deep, key } = await cachedUpgrade(2);
      const before = await balance();
      await deep.start();
      await deep.step();
      await deep.step();
      await deep.step();
      const result = unscreened(2, 0);
      const totals = reviewCost(
        2 * openaiPacket,
        crossChecks * verificationPacket,
      );
      const usage = { openaiMicros: totals.openaiMicros, anthropicMicros: 0 };
      deep.host.status = {
        ...result,
        ...totals,
        crossChecks,
        clips: result.clips.slice(0, crossChecks),
      };
      deep.host.loseAck = true;
      await expect(deep.step()).rejects.toThrow("Lost receipt acknowledgement");
      const receipt = deep.updates.at(-1);
      expect(receipt).toMatchObject({
        action: "complete",
        result: {
          reviewed: 2,
          crossChecks,
          verificationMicros: totals.verificationMicros,
          usage,
        },
      });
      const paidMicros = deep.quote.attemptMicros + totals.openaiMicros;
      expect(await deep.job()).toMatchObject({
        state: "complete",
        clips: crossChecks,
        paidMicros,
        heldMicros: 0,
      });
      const settled = await balance();
      expect(settled).toMatchObject({
        spentMicros: before.spentMicros + paidMicros,
        heldMicros: 0,
        spent: {
          openaiMicros: before.spent.openaiMicros + totals.openaiMicros,
          anthropicMicros: 0,
        },
      });
      const traffic = deep.traffic.length;
      await evictDurableObject(deep.stub);
      await deep.step();
      expect(deep.updates.at(-1)).toEqual(receipt);
      expect(deep.traffic).toHaveLength(traffic);
      expect(await balance()).toEqual(settled);
      expect(await storedExtras(medium)).toBe(0);
      expect(await film.head(key)).toBeNull();
      await closed(deep);
    },
  );

  it.each([
    ["a screening charge", 1, complete(1, 0)],
    [
      "no verification split",
      1,
      { ...unscreened(1, 0), verificationMicros: undefined },
    ],
    [
      "one review over its limit",
      2,
      { ...unscreened(1, 0), ...reviewCost(1, verificationPacket + 1) },
    ],
    [
      "two verifications for one micro",
      2,
      { ...unscreened(2, 0), ...reviewCost(2, 1) },
    ],
    [
      "a verification charge without crossChecks",
      2,
      { ...unscreened(2, 0), crossChecks: 0, clips: [], verificationMicros: 1 },
    ],
    [
      "missing verification even with zero checks",
      2,
      {
        ...unscreened(2, 0),
        crossChecks: 0,
        clips: [],
        verificationMicros: undefined,
      },
    ],
    [
      "two cuts for one cross-check",
      2,
      {
        ...unscreened(2, 0),
        crossChecks: 1,
        ...reviewCost(2, verificationPacket),
      },
    ],
    [
      "one cross-check over its limit",
      2,
      {
        ...unscreened(2, 0),
        crossChecks: 1,
        clips: [],
        ...reviewCost(2, verificationPacket + 1),
      },
    ],
    [
      "one cross-check without its debit",
      2,
      { ...unscreened(2, 0), crossChecks: 1, clips: [], verificationMicros: 0 },
    ],
    [
      "two primary reviews for one micro",
      2,
      { ...unscreened(2, 0), crossChecks: 1, clips: [], ...reviewCost(1, 1) },
    ],
    [
      "one primary review over its limit",
      2,
      {
        ...unscreened(1, 0),
        crossChecks: 0,
        clips: [],
        // A film program from before read with the dearer one.
        ...reviewCost(verificationPacket + 1, 0),
      },
    ],
  ] as const)(
    "refuses %s on a cache-only Deep upgrade without replacing the Medium packet",
    async (_, count, report) => {
      const { medium, key, original, deep } = await cachedUpgrade(count);
      const before = await balance();
      await deep.start();
      await deep.step();
      await deep.step();
      await evictDurableObject(deep.stub);
      await deep.step();
      expect(deep.posts()).toMatchObject([
        { upgrade: true, feeds: [], downloads: 0 },
      ]);
      expect(deep.posts()[0]).not.toHaveProperty("screenWindows");
      deep.host.status = report;
      await deep.step();
      expect(deep.traffic.map((r) => r.path)).toEqual([
        "/status",
        "/cache",
        "/status",
        "/run",
        "/status",
      ]);
      const { openaiMicros } = report;
      expect(deep.updates.at(-1)).toMatchObject({
        action: "failed",
        error: "delivery",
        uncertain: false,
        usage: { downloads: 0, openaiMicros, anthropicMicros: 0 },
      });
      const paidMicros = deep.quote.attemptMicros + openaiMicros;
      expect(await deep.job()).toMatchObject({
        state: "failed",
        clips: 0,
        seen: 0,
        paidMicros,
        heldMicros: 0,
      });
      expect(await balance()).toMatchObject({
        heldMicros: 0,
        spentMicros: before.spentMicros + paidMicros,
        spent: {
          openaiMicros: before.spent.openaiMicros + openaiMicros,
          anthropicMicros: 0,
        },
      });
      for (const clip of report.clips)
        expect(
          await film.head(clipPath(guildId, teamId, deep.ticket.id, clip.id)),
        ).toBeNull();
      expect((await film.head(key))?.version).toBe(original?.version);
      expect(await storedExtras(medium)).toBe(count);
      expect(await medium.job()).toMatchObject({ state: "complete", clips: 1 });
      await closed(deep);
    },
  );

  it.each(["missing", "unexpected read", "more clips than authorized"])(
    "retains only the raw master after an invalid zero-review receipt (%s)",
    async (reason) => {
      const h = await setup();
      await launch(h);
      await stageMaster(h, manifest(false, 2));
      const prefix = ownPrefix(h);
      const original = await film.head(`${prefix}master.json`);
      await evictDurableObject(h.stub);
      const result = complete(0);
      offerReplay(h, manifest(true, 2), result);
      if (reason === "unexpected read") h.host.status.clips = complete().clips;
      else {
        delete h.host.status.screening;
        if (reason === "more clips than authorized")
          h.host.status.clips = unscreened(h.quote.clips + 1).clips;
      }
      h.host.status.highlights = [shot];
      h.host.loseAck = true;
      const before = h.traffic.length;
      await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
      expect(h.traffic.slice(before).map((t) => t.path)).toEqual(["/status"]);
      expect(h.updates.at(-1)).toMatchObject({
        action: "failed",
        archive: { parts: 2, master: true, mapped: false },
      });
      const paid = await balance();
      await evictDurableObject(h.stub);
      await h.step();
      expect(h.updates.at(-1)).toEqual(h.updates.at(-2));
      expect(await balance()).toEqual(paid);
      expect(await replayKeys(prefix)).toEqual([
        "0.mp4",
        "1.mp4",
        "master.json",
      ]);
      expect((await film.head(`${prefix}master.json`))?.version).toBe(
        original?.version,
      );
      expect(await locateGame(h, skater)).toMatchObject({
        master: true,
        replayOnly: true,
      });
      await checkHighlightAccess(await locateGame(h, skater));
      await rejected(h, result);
    },
  );
});

describe("One failed call to the Workshop", () => {
  function breakCalls(h: Harness, action: Update["action"], times = 1) {
    let left = times;
    h.host.broken = (update) => update.action === action && left-- > 0;
    const before = h.updates.length;
    return () => h.updates.slice(before).filter((u) => u.action === action);
  }

  async function waits(h: Harness, ms = 5000) {
    const { alarm, run } = await h.snapshot();
    expect(run).not.toHaveProperty("receipt");
    expect(alarm).toBe(Date.now() + ms);
  }

  // The coordinator does what is asked, and its first reply never arrives.
  function breakCoordinator(h: Harness, method: "authorize" | "release") {
    type Stub = ReturnType<Env["HONE_COORDINATOR"]["getByName"]>;
    const asked: unknown[][] = [];
    function lost<T>(name: string, args: unknown[], answer: T) {
      if (name === method && asked.push(args) === 1)
        throw new Error("Network connection lost.");
      return answer;
    }
    // A stub belongs to the object that asked for it, so each is made there.
    const real = () => (env as Env).HONE_COORDINATOR.getByName("installation");
    h.host.coordinator = {
      getByName: () => ({
        enter: (...args: Parameters<Stub["enter"]>) => real().enter(...args),
        authorize: async (...args: Parameters<Stub["authorize"]>) =>
          lost("authorize", args, await real().authorize(...args)),
        release: async (...args: Parameters<Stub["release"]>) =>
          lost("release", args, await real().release(...args)),
      }),
    } as unknown as Env["HONE_COORDINATOR"];
    return asked;
  }

  async function charged(h: Harness, openaiMicros: number) {
    expect(await balance()).toMatchObject({
      heldMicros: 0,
      spentMicros:
        h.quote.processingMicros +
        h.quote.attemptMicros +
        h.quote.recordingMicros +
        openaiMicros,
      spent: { openaiMicros, downloads: h.quote.downloads },
    });
  }

  it("charges a finished review once when the reply to its cost is lost", async () => {
    const { h } = await launchedUpload(request("medium"));
    const result = complete();
    h.host.status = result;
    const metered = breakCalls(h, "meter");
    await h.step();
    await waits(h);
    await h.step();
    // The Workshop had recorded the first one: the same usage, sent twice.
    expect(metered()).toEqual([metered()[0], metered()[0]]);
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    await charged(h, result.openaiMicros);
    await closed(h);
  });

  it.each([
    ["while the recording is copied", "running"],
    ["before a finished review is saved", "complete"],
  ] as const)("keeps a review when a check %s fails", async (_, phase) => {
    const h = await setup();
    await launch(h);
    const result = complete();
    if (phase === "complete") {
      await stageMaster(h, manifest(false, 2));
      offerReplay(h, manifest(true, 2), result);
    } else
      h.host.status = {
        state: "running",
        downloads: h.quote.downloads,
        master: manifest(false, 2),
      };
    breakCalls(h, "check");
    await h.step();
    await waits(h);
    await h.step();
    if (phase === "running") {
      expect((await h.snapshot()).run).toMatchObject({
        master: { published: true },
      });
      offerReplay(h, manifest(true, 2), result);
      await h.step();
    }
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    await charged(h, result.openaiMicros);
    await closed(h);
  });

  it.each(["meter", "check"] as const)(
    "keeps a failed review's recording when its %s call fails",
    async (action) => {
      const h = await setup();
      await launch(h);
      await stageMaster(h, manifest(false, 2));
      offerReplay(h, manifest(true, 2), failedReview());
      const asked = breakCalls(h, action);
      await h.step();
      await waits(h);
      await h.step();
      expect(asked().length).toBeGreaterThan(1);
      expect(await h.job()).toMatchObject({
        state: "failed",
        replayOnly: true,
      });
      await charged(h, failedReview().openaiMicros);
      await closed(h);
    },
  );

  it("keeps the recording when the cost of an unconfirmed review is not taken", async () => {
    const h = await setup();
    await launch(h);
    await stageMaster(h, manifest(false, 2));
    offerReplay(h, manifest(true, 2), failedReview(true));
    breakCalls(h, "meter");
    await h.step();
    await waits(h);
    await h.step();
    expect(await h.job()).toMatchObject({
      state: "failed",
      replayOnly: true,
    });
    await closed(h);
  });

  it("goes on when the note of a finished download is not taken", async () => {
    const h = await setup();
    await launch(h);
    h.host.status = { state: "running", downloads: h.quote.downloads };
    breakCalls(h, "meter");
    await h.step();
    await waits(h);
    await h.step();
    expect((await h.snapshot()).run).toMatchObject({
      recorded: h.quote.downloads,
    });
  });

  it("asks again before it answers the recorder", async () => {
    const h = await setup();
    await launch(h);
    h.host.status = {
      state: "recording",
      key: "ticket1",
      venue: "11",
      surface: "22",
      view: "pano",
      blocks: [startsAt - 1200, startsAt + 600],
    };
    breakCalls(h, "check");
    await h.step();
    await waits(h);
    expect(h.posts()).toHaveLength(1);
    await h.step();
    expect(h.posts().at(-1)).toEqual({ key: "ticket1", allow: true });
  });

  it.each(["budget", "cancelled", "forgotten"])(
    "ends at once on a refusal (%s)",
    async (reason) => {
      const { h } = await launchedUpload(request("medium"));
      await db((sql) => {
        sql.exec(
          reason === "budget"
            ? "UPDATE hone_budget_jobs SET actual=held,completed=0,settled_at=1 WHERE job_id=?"
            : reason === "cancelled"
              ? "UPDATE hone_jobs SET state='cancelled' WHERE id=?"
              : "DELETE FROM hone_jobs WHERE id=?",
          h.ticket.id,
        );
      });
      h.host.status = complete();
      const before = h.updates.length;
      await h.step();
      expect(h.updates.slice(before).map((u) => u.action)).toEqual([
        "meter",
        "failed",
      ]);
      expect((await h.snapshot()).closed).toBe(true);
    },
  );

  it("settles what was paid here once the time to hand a review in is over", async () => {
    const { h } = await launchedUpload(request("medium"));
    const result = complete();
    h.host.status = result;
    const metered = breakCalls(h, "meter", Number.POSITIVE_INFINITY);
    for (const ms of [5000, 10000, 20000]) {
      await h.step();
      await waits(h, ms);
      vi.setSystemTime(Date.now() + ms);
    }
    expect(metered()).toHaveLength(3);
    const { run } = await h.snapshot();
    vi.setSystemTime((run as { deadline: number }).deadline);
    await h.step();
    expect(metered()).toHaveLength(3);
    expect(await h.job()).toMatchObject({ state: "failed", heldMicros: 0 });
    expect((await balance()).spent).toMatchObject({
      openaiMicros: result.openaiMicros,
    });
    await closed(h);
  });

  it("asks the coordinator again before it answers the recorder", async () => {
    const h = await setup();
    await launch(h);
    h.host.status = {
      state: "recording",
      key: "ticket1",
      venue: "11",
      surface: "22",
      view: "pano",
      blocks: [startsAt - 1200, startsAt + 600],
    };
    const asked = breakCoordinator(h, "authorize");
    await h.step();
    await waits(h);
    expect(h.posts()).toHaveLength(1);
    await h.step();
    expect(asked).toEqual([asked[0], asked[0]]);
    expect(h.posts().at(-1)).toEqual({ key: "ticket1", allow: true });
  });

  it("tells the coordinator of a finished download again", async () => {
    const h = await setup();
    await launch(h);
    h.host.status = { state: "running", downloads: h.quote.downloads };
    const asked = breakCoordinator(h, "release");
    await h.step();
    await waits(h);
    await h.step();
    expect(asked).toEqual([asked[0], asked[0]]);
    expect((await h.snapshot()).run).toMatchObject({
      recorded: h.quote.downloads,
    });
  });

  it("waits longer each time in a row, across evictions", async () => {
    const { h } = await launchedUpload(request("medium"));
    h.host.status = complete();
    breakCalls(h, "meter", 5);
    // A finished review waits at most 20 seconds, so the container stays up.
    for (const ms of [5000, 10000, 20000, 20000, 20000]) {
      await h.step();
      await waits(h, ms);
      await evictDurableObject(h.stub);
      vi.setSystemTime(Date.now() + ms);
    }
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete" });
  });

  it("starts the waits over after an answer", async () => {
    const h = await setup();
    await launch(h);
    h.host.status = { state: "running", downloads: h.quote.downloads };
    breakCalls(h, "meter", 2);
    await h.step();
    await h.step();
    await waits(h, 10000);
    await h.step();
    expect((await h.snapshot()).run).not.toHaveProperty("unanswered");
  });

  async function late(h: Harness) {
    await runInDurableObject(h.stub, () => {
      for (const reject of h.host.unanswered) reject(new Error("Too late"));
    });
  }

  it("asks again after a call that never answers, and ends well", async () => {
    const { h } = await launchedUpload(request("medium"));
    h.host.status = complete();
    let left = 1;
    h.host.hung = (update) => update.action === "meter" && left-- > 0;
    await h.step();
    await waits(h);
    await h.step();
    await late(h);
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    await closed(h);
  });

  it("holds no container or place for a server that hangs past the deadline", async () => {
    const h = await setup();
    await launch(h);
    const leases = () =>
      runInDurableObject(
        (env as Env).HONE_COORDINATOR.getByName("installation"),
        (_, { storage }) => Object.keys(storage.kv.get("leases") ?? {}),
      );
    h.host.status = { state: "running", downloads: h.quote.downloads };
    h.host.hung = () => true;
    await h.step();
    await waits(h);
    expect(await leases()).toContain(h.stub.id.toString());
    await runInDurableObject(h.stub, (_, { storage }) => {
      const run = storage.kv.get<{ deadline: number }>("run");
      storage.kv.put("run", { ...run, deadline: Date.now() - 1 });
    });
    await h.step().catch(() => {});
    expect(h.container.running).toBe(false);
    expect(await leases()).not.toContain(h.stub.id.toString());
    expect((await h.snapshot()).alarm).not.toBeNull();
    h.host.hung = undefined;
    await h.step();
    await late(h);
    await closed(h);
  });

  it("frees a place whose grant never reached the job", async () => {
    const h = await setup();
    const gate = () => (env as Env).HONE_COORDINATOR.getByName("installation");
    const leases = () =>
      runInDurableObject(gate(), (_, { storage }) =>
        Object.keys(storage.kv.get("leases") ?? {}),
      );
    h.host.coordinator = {
      getByName: () => ({
        enter: async (...args: [string, boolean, number]) => {
          await gate().enter(...args);
          throw new Error("Network connection lost.");
        },
        release: (...args: [string, number | null, boolean]) =>
          gate().release(...args),
      }),
    } as unknown as Env["HONE_COORDINATOR"];
    await h.start();
    await h.step().catch(() => {});
    const token = h.stub.id.toString();
    expect(await leases()).toContain(token);
    await runInDurableObject(h.stub, (_, { storage }) => {
      const run = storage.kv.get<{ deadline: number }>("run");
      storage.kv.put("run", { ...run, deadline: Date.now() - 1 });
    });
    await h.step();
    expect(await leases()).not.toContain(token);
    // The same request, arriving late, takes nothing.
    expect(await gate().enter(token, true, Date.now() + 60000)).toBe(false);
    await closed(h);
  });

  it("hands in a finished review to a server that takes 13 seconds each time", async () => {
    const { h } = await launchedUpload(request("medium"));
    h.host.status = complete();
    h.host.slow = 13_000;
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    await closed(h);
  });

  it("never waits past the job's time", async () => {
    const h = await setup();
    await launch(h);
    h.host.status = { state: "running", downloads: h.quote.downloads };
    breakCalls(h, "meter");
    const { run } = await h.snapshot();
    const { deadline } = run as { deadline: number };
    vi.setSystemTime(deadline - 3000);
    await h.step();
    expect((await h.snapshot()).alarm).toBe(deadline);
  });

  // The review is finished 3 seconds before the job's time is up.
  async function finishedLate(refusals: number) {
    const { h } = await launchedUpload(request("medium"));
    h.host.status = complete();
    const metered = breakCalls(h, "meter", refusals);
    const { run } = await h.snapshot();
    const { deadline } = run as { deadline: number };
    vi.setSystemTime(deadline - 3000);
    const until = Date.now() + handInWindow;
    await h.step();
    expect((await h.snapshot()).run).toMatchObject({
      done: true,
      deadline: until,
    });
    return { h, metered, deadline, until };
  }

  it("takes a review finished just before the job's time is up", async () => {
    const { h, metered, deadline } = await finishedLate(3);
    for (const ms of [5000, 10000, 20000]) {
      await waits(h, ms);
      vi.setSystemTime(Date.now() + ms);
      await h.step();
    }
    expect(Date.now()).toBeGreaterThan(deadline);
    expect(metered()).toHaveLength(4);
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    await closed(h);
  });

  it("keeps the time to hand a review in across a restart, and gives no second one", async () => {
    const { h, until } = await finishedLate(2);
    await evictDurableObject(h.stub);
    vi.setSystemTime(Date.now() + 5000);
    await h.step();
    expect((await h.snapshot()).run).toMatchObject({ deadline: until });
    await evictDurableObject(h.stub);
    vi.setSystemTime(Date.now() + 10000);
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    await closed(h);
  });

  it("publishes nothing for a team cancelled while its review waits to be taken", async () => {
    const { h } = await finishedLate(1);
    await disable();
    vi.setSystemTime(Date.now() + 5000);
    await h.step();
    expect(await h.job()).toMatchObject({
      state: "cancelled",
      clips: 0,
      heldMicros: 0,
    });
    await closed(h);
  });

  it("counts a status cut off as one failed call", async () => {
    const { h } = await launchedUpload(request("medium"));
    h.host.status = complete();
    h.host.responses.set("/status", () => {
      h.host.responses.delete("/status");
      return new Response(
        new ReadableStream({
          pull: (c) => c.error(new Error("Connection reset")),
        }),
      );
    });
    await h.step();
    await waits(h);
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    await closed(h);
  });

  it.each([1_000, 18_000, 40_000])(
    "asks the container again before it sleeps, after writes of %i ms fail",
    async (ms) => {
      const { h } = await launchedUpload(request("medium"));
      h.host.status = complete();
      h.host.film = {
        put: async () => {
          vi.setSystemTime(Date.now() + ms);
          throw new Error("Took too long");
        },
        delete: film.delete.bind(film),
      } as unknown as R2Bucket;
      for (let i = 0; i < 7; i++) {
        const asked = Date.now();
        await h.step();
        const { alarm } = await h.snapshot();
        expect((alarm as number) - asked).toBeLessThan(45_000);
        vi.setSystemTime(alarm as number);
      }
      expect((await h.snapshot()).run).toMatchObject({ deliveryRetries: 7 });
    },
  );

  it("ends a transfer that hangs, and tries it again", async () => {
    const { h } = await launchedUpload(request("medium"));
    h.host.status = complete();
    // 10 seconds, and 64 MiB at 2 MiB a second.
    let limit = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const one = new AbortController();
      if (ms === 42_000) limit = one;
      return one.signal;
    });
    let hung = false;
    h.host.film = {
      put: (...args: Parameters<R2Bucket["put"]>) => {
        if (hung) return film.put(...args);
        hung = true;
        queueMicrotask(() => limit.abort());
        return new Promise(() => {});
      },
      delete: film.delete.bind(film),
    } as unknown as R2Bucket;
    await h.step();
    expect(hung).toBe(true);
    expect((await h.snapshot()).run).toMatchObject({ deliveryRetries: 1 });
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    await closed(h);
  });

  it.each([
    ["missing", () => new Response(null, { status: 404 })],
    [
      "too large",
      () =>
        new Response("x", {
          headers: { "Content-Length": String(65 * 1024 ** 2) },
        }),
    ],
  ])("ends at once on a file that is %s", async (_, answer) => {
    const { h } = await launchedUpload(request("medium"));
    const result = complete();
    h.host.status = result;
    for (const c of result.clips) h.host.responses.set(`/clip/${c.id}`, answer);
    await h.step();
    await closed(h);
    expect(await h.job()).toMatchObject({ state: "failed" });
  });

  it("writes no run back for a job stopped while its status arrives", async () => {
    const { h } = await launchedUpload(request("medium"));
    h.host.status = complete();
    let instance: { stop(): Promise<void> } | undefined;
    let stopped: Promise<void> | undefined;
    await runInDurableObject(h.stub, (i) => {
      instance = i as unknown as typeof instance;
    });
    h.host.responses.set(
      "/status",
      () =>
        new Response(
          new ReadableStream({
            async pull(c) {
              stopped ??= instance?.stop();
              await stopped;
              c.enqueue(
                new TextEncoder().encode(JSON.stringify(h.host.status)),
              );
              c.close();
            },
          }),
        ),
    );
    await h.step();
    await runInDurableObject(h.stub, () => stopped);
    expect(stopped).toBeDefined();
    expect((await h.snapshot()).run).toBeUndefined();
  });

  it("writes no run back for a job stopped while a clip is asked for", async () => {
    const { h } = await launchedUpload(request("medium"));
    h.host.status = complete();
    let instance: { stop(): Promise<void> } | undefined;
    let stopped = false;
    await runInDurableObject(h.stub, (i) => {
      instance = i as unknown as typeof instance;
    });
    h.host.responses.set("/clip/play-0", (async () => {
      await instance?.stop();
      stopped = true;
      return new Response("video", { headers: { "Content-Length": "5" } });
    }) as unknown as () => Response);
    await h.step();
    expect(stopped).toBe(true);
    expect((await h.snapshot()).run).toBeUndefined();
  });

  it("asks again when the check before the review fails", async () => {
    const h = await setup();
    breakCalls(h, "check");
    await h.start();
    await h.step();
    await h.step();
    await waits(h);
    expect(h.posts()).toHaveLength(0);
    expect((await balance()).spentMicros).toBe(0);
    await h.step();
    expect(h.posts()).toHaveLength(1);
    expect(await h.job()).not.toMatchObject({ state: "failed" });
  });
});

describe("Early team recording", () => {
  it.each(["invalid read", "missing provider debit"])(
    "rolls back rejected observations but keeps verified team film across a lost receipt (%s)",
    async (reason) => {
      // An old job with a missing provider meter is still handled by the
      // Workshop. Screened jobs must be refused before copying any new media.
      const uncertain = reason === "missing provider debit";
      const h = uncertain ? await legacyReservation() : await setup();
      if (!uncertain) await launch(h);
      await stageMaster(h, manifest(false, 2));
      const result = uncertain ? legacyReport(2) : complete(2);
      const last = result.clips[1]?.reads[0];
      if (!last) throw new Error("Missing review");
      if (uncertain) result.openaiMicros = 0;
      else last.confidence = 1.01;
      offerReplay(h, manifest(true, 2), result);
      h.host.status.highlights = [save];
      h.host.loseAck = true;
      await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
      // Workshop has rejected the receipt. Until the runner hears back,
      // even a staged sidecar must be inaccessible on the archived film.
      await checkHighlightAccess(await locateGame(h, skater));
      const committed = await balance();
      expect(committed.heldMicros).toBe(uncertain ? h.quote.totalMicros : 0);
      expect(committed.spent.openaiMicros).toBe(
        uncertain ? 0 : result.openaiMicros,
      );
      await evictDurableObject(h.stub);
      await h.step();
      expect(await balance()).toEqual(committed);
      expect(h.updates.at(-1)).toEqual(h.updates.at(-2));
      expect(await h.job()).toMatchObject({
        state: uncertain ? "uncertain" : "failed",
        replayOnly: true,
        clips: 0,
        seen: 0,
        coverage: null,
      });
      for (const clip of result.clips)
        expect(
          await film.head(clipPath(guildId, teamId, h.ticket.id, clip.id)),
        ).toBeNull();
      expect(await replayKeys(ownPrefix(h))).toEqual([
        "0.json",
        "0.mp4",
        "1.json",
        "1.mp4",
        "index.json",
      ]);
      expect(await locateGame(h, skater)).toMatchObject({
        expected: { parts: 2, mapped: true },
      });
      expect(h.posts()).toHaveLength(uncertain ? 0 : 1);
      await closed(h);
    },
  );

  for (const legacy of [false, true]) {
    it.each(["confirmed failure", "uncertain failure", "completion"])(
      `keeps the higher ${legacy ? "legacy" : "screened"} checkpoint on a decrease after eviction (%s)`,
      async (scenario) => {
        const h = legacy ? await legacyReservation() : await setup();
        if (!legacy) await launch(h);
        const replay = manifest(true, 5);
        const maximum = legacy
          ? { openaiMicros: 2000, anthropicMicros: 1800 }
          : { openaiMicros: 3800 };
        offerReplay(h, replay, {
          ...failedReview(scenario !== "confirmed failure"),
          ...maximum,
        });
        await h.step();
        expect((await h.snapshot()).run).toMatchObject({ replay: { next: 4 } });
        await evictDurableObject(h.stub);
        const lower =
          scenario === "completion"
            ? legacy
              ? legacyReport()
              : complete()
            : {
                ...failedReview(),
                ...maximum,
                openaiMicros: maximum.openaiMicros - 1,
              };
        offerReplay(h, replay, lower);
        await h.step();
        const row = await db((sql) =>
          sql
            .exec<{ metered: string; actual: string | null }>(
              "SELECT metered,actual FROM hone_budget_jobs WHERE team_id=? AND job_id=?",
              teamId,
              h.ticket.id,
            )
            .one(),
        );
        expect(JSON.parse(row.metered)).toMatchObject({
          anthropicMicros: 0,
          ...maximum,
        });
        expect(row.actual).toBeNull();
        expect(await h.job()).toMatchObject({
          state: "uncertain",
          heldMicros: h.quote.totalMicros,
          coverage: null,
          clips: 0,
        });
        expect(await replayKeys(ownPrefix(h))).toEqual([]);
        expect(await locateGame(h, skater)).toBeUndefined();
        expect(h.posts()).toHaveLength(legacy ? 0 : 1);
        await closed(h);
      },
    );
  }

  it("does not restore a withdrawn mapped replay when the uncertain receipt returns after eviction", async () => {
    const h = await setup();
    await launch(h);
    await forgetLedger(h);
    await stageMaster(h, manifest(false, 2));
    offerReplay(h, manifest(true, 2), failedReview(true));
    h.host.loseAck = true;
    await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
    expect(await locateGame(h, skater)).toEqual({
      fullGame: true,
      replayOnly: true,
      prefix: ownPrefix(h),
      seconds: 1200,
      expected: { parts: 2, mapped: true },
    });
    const ledger = () =>
      db((sql) =>
        sql
          .exec<{ held: string; metered: string; actual: string | null }>(
            "SELECT held, metered, actual FROM hone_budget_jobs WHERE team_id=? AND job_id=?",
            teamId,
            h.ticket.id,
          )
          .one(),
      );
    const original = await ledger();
    expect(original.actual).toBeNull();
    expect(JSON.parse(original.metered)).toMatchObject({
      downloads: 2,
      openaiMicros: 1200,
      anthropicMicros: 0,
    });
    await clearFilm(film, await db((sql) => withdraw(sql, actor, h.ticket.id)));
    expect(await locateGame(h)).toBeUndefined();
    await evictDurableObject(h.stub);
    await h.step();
    expect(await replayKeys(ownPrefix(h))).toEqual([]);
    expect(await locateGame(h, skater)).toBeUndefined();
    expect(await ledger()).toEqual(original);
    const retry = await db(
      (sql) => admit(sql, actor, runtime, request(), [], false).quote,
    );
    expect(retry).toMatchObject({
      jobId: h.ticket.id,
      duplicate: true,
      state: "held",
    });
    expect(await h.job()).toMatchObject({
      state: "uncertain",
      coverage: null,
      heldMicros: h.quote.totalMicros,
    });
    expect(h.posts()).toHaveLength(1);
    await closed(h);
  });

  it("withdraws a failed recording independently of a successful replacement for the same game", async () => {
    const h = await setup();
    await launch(h);
    await stageMaster(h, manifest(false, 2));
    h.host.status = failedReview();
    await h.step();
    await closed(h);
    const replacement = request();
    delete replacement.recording;
    const { h: next, source } = await launchedUpload(replacement);
    await stageMaster(next, manifest(false, 2));
    offerReplay(next, manifest(true, 2), complete(1, 0));
    await next.step();
    expect(await film.head(source)).toBeNull();
    expect(await locateGame(h)).toMatchObject({ master: true });
    const paid = await balance();
    const snapshot = await replayKeys(ownPrefix(next));
    expect(snapshot).toContain("index.json");
    await clearFilm(film, await db((sql) => withdraw(sql, actor, h.ticket.id)));
    expect(await replayKeys(ownPrefix(h))).toEqual([]);
    expect(await replayKeys(ownPrefix(next))).toEqual(snapshot);
    expect(await locateGame(h)).toBeUndefined();
    expect(await locateGame(next, skater)).toMatchObject({
      prefix: ownPrefix(next),
      expected: { mapped: true },
    });
    expect(await next.job()).toMatchObject({ state: "complete", clips: 1 });
    expect(await balance()).toEqual(paid);
    await closed(next);
  });

  it.each(["no poll", "partial master", "complete master"])(
    "retains both angles of a failed scrimmage review with %s before failure",
    async (phase) => {
      const req = request();
      req.assignment = { expectedSide: "home", numbers: [] };
      await db((sql) => {
        sql.exec(
          "UPDATE games SET kind='scrimmage',home=NULL,opponent='' WHERE id='private-game'",
        );
      });
      const h = await setup(req);
      await launch(h);
      const prefix = ownPrefix(h);
      const master = manifest(false, 5);
      if (phase === "partial master") {
        h.host.status = { state: "running", downloads: 2, master };
        await h.step();
        expect(await replayKeys(prefix)).toEqual([
          "0.mp4",
          "1.mp4",
          "2.mp4",
          "3.mp4",
        ]);
      } else if (phase === "complete master") await stageMaster(h, master);
      await evictDurableObject(h.stub);
      const replay = manifest(true, 5);
      offerReplay(h, replay, failedReview());
      await h.step();
      if (phase !== "complete master") {
        expect((await h.snapshot()).run).toMatchObject({ replay: { next: 4 } });
        expect(await locateGame(h, skater)).toBeUndefined();
        await evictDurableObject(h.stub);
        await h.step();
      }
      const expected = { parts: 5, mapped: true };
      expect(h.updates.at(-1)).toMatchObject({
        action: "failed",
        uncertain: false,
        archive: expected,
      });
      expect(await locateGame(h, skater)).toEqual({
        fullGame: true,
        replayOnly: true,
        prefix,
        expected,
        seconds: 1200,
      });
      expect(await locateGame(h)).toEqual({
        fullGame: true,
        replayOnly: true,
        prefix,
        expected,
        seconds: 1200,
      });
      expect(await h.job()).toMatchObject({
        replayOnly: true,
        state: "failed",
        heldMicros: 0,
        clips: 0,
        seen: 0,
        coverage: null,
      });
      const files = replay.parts.flatMap((_, i) => [`${i}.json`, `${i}.mp4`]);
      expect(replayRequests(h).sort()).toEqual(
        files.map((f) => `/replay/${f}`),
      );
      expect(await replayKeys(prefix)).toEqual([...files, "index.json"]);
      expect(await (await film.get(`${prefix}index.json`))?.json()).toEqual(
        replay,
      );
      expect(await (await film.get(`${prefix}4.json`))?.json()).toEqual(
        motion(14.04, 4),
      );
      expect((await balance()).spent).toMatchObject({
        openaiMicros: 1200,
        anthropicMicros: 0,
        downloads: 2,
      });
      await clearFilm(film, await db((sql) => withdraw(sql, actor, req.id)));
      expect(await replayKeys(prefix)).toEqual([]);
      expect(await locateGame(h)).toBeUndefined();
      await closed(h);
    },
  );

  it.each([
    "invalid map",
    "replaced clock",
    "deadline",
    "revoked grant",
    "moved game",
  ])(
    "never combines partial Auto data with the master after %s",
    async (reason) => {
      const h = await setup();
      await launch(h);
      const master = await stageMaster(h, manifest(false, 13));
      const prefix = ownPrefix(h);
      const other = archivePrefix(guildId, teamId, crypto.randomUUID(), true);
      await film.put(`${other}0.mp4`, "other recording");
      const replay = manifest(true, 13);
      const result = complete();
      offerReplay(h, replay, result);
      await h.step();
      expect((await h.snapshot()).run).toMatchObject({
        received: 1,
        replay: { next: 12, parts: 13, mapped: true },
      });
      const clip = clipPath(guildId, teamId, h.ticket.id, "play-0");
      expect(await film.head(clip)).not.toBeNull();
      expect(await film.head(`${prefix}11.json`)).not.toBeNull();
      expect(await locateGame(h)).toBeUndefined();
      await evictDurableObject(h.stub);
      if (reason === "invalid map")
        h.host.responses.set("/replay/12.json", () => mediaResponse("[]"));
      if (reason === "replaced clock")
        replay.parts[0] = { start: 1, seconds: 14 };
      if (reason === "deadline")
        vi.setSystemTime(now * 1000 + processingWindow(h.quote));
      if (reason === "revoked grant")
        await db((sql) => {
          sql.exec("UPDATE team_hone SET plus_granted=0");
        });
      if (reason === "moved game")
        await db((sql) => {
          sql.exec(
            "UPDATE games SET starts_at=starts_at-600, ends_at=ends_at-600",
          );
        });
      await h.step();
      const keep = reason !== "revoked grant" && reason !== "moved game";
      expect(
        replayRequests(h).filter((path) => path.endsWith("12.json")),
      ).toHaveLength(reason === "invalid map" ? 1 : 0);
      expect(await replayKeys(prefix)).toEqual(
        keep
          ? [...master.parts.map((_, i) => `${i}.mp4`).sort(), "master.json"]
          : [],
      );
      expect(await film.head(clip)).toBeNull();
      expect(await (await film.get(`${other}0.mp4`))?.text()).toBe(
        "other recording",
      );
      expect(await locateGame(h, skater)).toEqual(
        keep
          ? {
              prefix,
              seconds: 1200,
              fullGame: true,
              replayOnly: true,
              master: true,
              expected: { parts: 13, mapped: false },
            }
          : undefined,
      );
      expect(await h.job()).toMatchObject({
        state: "failed",
        heldMicros: 0,
        clips: 0,
        coverage: null,
      });
      expect((await balance()).spent).toMatchObject({
        downloads: 2,
        openaiMicros: result.openaiMicros,
        anthropicMicros: 0,
      });
      expect(h.posts()).toHaveLength(1);
      await closed(h);
    },
  );

  it.each(["shutdown", "expired", "revoked"])(
    "deletes a partial master on %s without publishing it, and settles what its questions can have cost",
    async (reason) => {
      const { h, source } = await launchedUpload(request());
      const prefix = ownPrefix(h);
      h.host.paid = 700;
      h.host.held = 300;
      h.host.status = {
        state: "running",
        downloads: 2,
        master: manifest(false),
      };
      await h.step();
      expect(await replayKeys(prefix)).toHaveLength(4);
      await evictDurableObject(h.stub);
      if (reason === "shutdown") h.container.running = false;
      if (reason === "expired")
        vi.setSystemTime(now * 1000 + processingWindow(h.quote));
      if (reason === "revoked") await disable();
      await h.step();
      expect(replayRequests(h)).toHaveLength(4);
      expect(await replayKeys(prefix)).toEqual([]);
      expect(await film.head(source)).toBeNull();
      expect(await locateGame(h)).toBeUndefined();
      expect(h.updates.at(-1)).toMatchObject({
        action: "failed",
        uncertain: false,
        usage: { openaiMicros: 1000, downloads: h.quote.downloads },
      });
      expect(await h.job()).toMatchObject({
        state: "failed",
        heldMicros: 0,
        coverage: null,
      });
      await closed(h);
    },
  );

  it("stores a playoff before review, resumes after eviction and adds Auto without copying any movie twice", async () => {
    await db((sql) => {
      sql.exec("UPDATE games SET kind='playoff' WHERE id='private-game'");
    });
    const h = await setup();
    await launch(h);
    expect(h.posts()[0]).toMatchObject({
      kind: "playoff",
      level: "own",
      archiveFirst: true,
      windowSeconds: processingWindow(h.quote) / 1000,
      startsAt,
      endsAt: startsAt + 1200,
      recording,
    });
    const master = await stageMaster(h);
    const prefix = ownPrefix(h);
    const movies = master.parts.map((_, i) => `${i}.mp4`);
    expect(await replayKeys(prefix)).toEqual([...movies, "master.json"]);
    const versions = () =>
      Promise.all(
        movies.map(async (f) => (await film.head(prefix + f))?.version),
      );
    const first = await versions();
    expect(first.every(Boolean)).toBe(true);
    await evictDurableObject(h.stub);
    await h.step();
    expect(h.updates.filter((u) => u.action === "meter")).toHaveLength(1);
    const replay = manifest(true);
    const report = complete(1);
    offerReplay(h, replay, report);
    h.host.status.highlights = [shot];
    h.host.loseAck = true;
    await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
    const paid = await balance();
    await evictDurableObject(h.stub);
    await h.step();
    expect(await balance()).toEqual(paid);
    expect(paid).toMatchObject({
      heldMicros: 0,
      spent: { downloads: 2, openaiMicros: 3000, anthropicMicros: 0 },
    });
    expect(await versions()).toEqual(first);
    expect(replayRequests(h)).toEqual([
      ...movies.map((f) => `/replay/${f}`),
      ...master.parts.map((_, i) => `/replay/${i}.json`),
    ]);
    expect(await film.head(`${prefix}master.json`)).toBeNull();
    await checkHighlightAccess(await locateGame(h, skater), [shot]);
    expect(await (await film.get(`${prefix}index.json`))?.json()).toEqual(
      replay,
    );
    expect(await (await film.get(`${prefix}8.json`))?.json()).toEqual(
      motion(14.04, 8),
    );
    expect(await locateGame(h, skater)).toEqual({
      fullGame: true,
      prefix,
      seconds: 1200,
      expected: { parts: 9, mapped: true },
    });
    expect(await h.job()).toMatchObject({
      state: "complete",
      coverage: { ...report.coverage, replay: { parts: 9, mapped: true } },
    });
    expect(h.posts()).toHaveLength(1);
    await closed(h);
  });

  it("adds only verified camera maps when a flat input covers the middle gap", async () => {
    const h = await setup();
    await launch(h);
    const preloaded = manifest(false, 3);
    await stageMaster(h, preloaded);
    const index = manifest(true, 3);
    index.parts = index.parts.map((p, i) =>
      i === 1 ? { ...p, plain: true } : p,
    );
    offerReplay(h, index, complete(1));
    await h.step();
    expect(replayRequests(h)).toEqual([
      "/replay/0.mp4",
      "/replay/1.mp4",
      "/replay/2.mp4",
      "/replay/0.json",
      "/replay/2.json",
    ]);
    expect(await film.head(`${ownPrefix(h)}1.json`)).toBeNull();
    expect(await (await film.get(`${ownPrefix(h)}index.json`))?.json()).toEqual(
      index,
    );
    expect(await h.job()).toMatchObject({ state: "complete" });
    await closed(h);
  });
  it.each(["deadline", "model failure", "unknown debit"])(
    "keeps only the verified master and preserves billing across withdrawal after %s",
    async (reason) => {
      const h = await setup();
      await launch(h);
      const master = await stageMaster(h);
      const prefix = ownPrefix(h);
      const lost = reason !== "model failure";
      h.host.paid = 1200;
      await evictDurableObject(h.stub);
      if (reason === "deadline")
        vi.setSystemTime(now * 1000 + processingWindow(h.quote));
      else h.host.status = failedReview(lost);
      h.host.loseAck = true;
      await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
      const receipt = {
        action: "failed",
        uncertain: false,
        error: lost ? "delivery" : "processing_failed",
        archive: { parts: 9, mapped: false, master: true },
      };
      expect((await h.snapshot()).run).toMatchObject({ receipt });
      const billed = await balance();
      await evictDurableObject(h.stub);
      await h.step();
      expect(h.updates.at(-1)).toEqual(h.updates.at(-2));
      expect(h.updates.at(-1)).toMatchObject(receipt);
      expect(h.posts()).toHaveLength(1);
      expect(await balance()).toEqual(billed);
      const state = "failed";
      const heldMicros = 0;
      const spentMicros =
        h.quote.processingMicros +
        h.quote.attemptMicros +
        h.quote.recordingMicros +
        // The deadline passed before the job said or asked anything.
        (reason === "deadline" ? 0 : 1200);
      expect(billed).toMatchObject({ heldMicros, spentMicros });
      expect(await h.job()).toMatchObject({
        state,
        heldMicros,
        paidMicros: spentMicros,
        replayOnly: true,
        clips: 0,
        seen: 0,
        coverage: null,
      });
      const [visible] = await db((sql) => videoJobs(sql, teamId));
      expect(visible).toMatchObject({
        state,
        replayOnly: true,
        coverage: null,
      });
      expect(JSON.stringify(visible)).not.toMatch(/micros|cost|test-only/i);
      expect(await replayKeys(prefix)).toEqual([
        ...master.parts.map((_, i) => `${i}.mp4`),
        "master.json",
      ]);
      const location = {
        fullGame: true,
        replayOnly: true,
        prefix,
        seconds: master.seconds,
        master: true,
        expected: { parts: 9, mapped: false },
      };
      expect(await locateGame(h, skater)).toEqual(location);
      expect(await locateGame(h)).toEqual(location);
      await checkHighlightAccess(await locateGame(h, skater));
      expect(await db((sql) => gameReplays(sql, skater))).toMatchObject([
        {
          id: `game-${h.ticket.id}`,
          game: "private-game",
          startsAt,
          seconds: 1200,
        },
      ]);
      expect(await locateGame(h, { ...actor, admin: true })).toBeUndefined();
      expect(await locateGame(h, { ...actor, review: true })).toBeUndefined();
      await db((sql) => {
        seedTeam(sql, "elsewhere");
        sql.exec(
          "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('elsewhere',1,1)",
        );
      });
      expect(
        await locateGame(h, { ...actor, teamId: "elsewhere" }),
      ).toBeUndefined();
      await disable();
      expect(await locateGame(h, skater)).toBeUndefined();
      await db((sql) => {
        sql.exec("UPDATE team_hone SET plus_enabled=1 WHERE team_id=?", teamId);
      });
      expect(await locateGame(h, skater)).toEqual(location);
      const paths = await db((sql) => withdraw(sql, actor, h.ticket.id));
      expect(await locateGame(h, skater)).toBeUndefined();
      expect(await db((sql) => gameReplays(sql, actor))).toEqual([]);
      await clearFilm(film, paths);
      expect(await replayKeys(prefix)).toEqual([]);
      expect(await db((sql) => withdraw(sql, actor, h.ticket.id))).toEqual([]);
      expect(await h.job()).toMatchObject({
        state,
        heldMicros,
        coverage: null,
      });
      expect(await h.job()).not.toHaveProperty("replayOnly");
      expect(await balance()).toEqual(billed);
      await closed(h);
    },
  );
});

async function launchedUpload(req: RunRequest) {
  const source = await upload(req, "rink", 180);
  const h = await setup(req);
  await h.start();
  await h.step();
  await h.step();
  await h.step();
  expect(h.posts()).toHaveLength(1);
  return { h, source };
}

describe("Replay delivery failures", () => {
  it.each([
    "network reset",
    "HTTP 503",
    "map connection reset after headers",
    "lost highlights acknowledgement",
    "lost index acknowledgement",
  ])("resumes delivery without replaying a model call (%s)", async (reason) => {
    const h = await setup();
    await launch(h);
    await stageMaster(h, manifest(false, 2));
    const prefix = ownPrefix(h);
    const replay = manifest(true, 2);
    const result = { ...complete(), highlights: [shot] };
    offerReplay(h, replay, result);
    const path = "/replay/1.json";
    const marker = `${prefix}index.json`;
    const sidecar = `${prefix}highlights.json`;
    const lostIndex = reason === "lost index acknowledgement";
    const copied = lostIndex || reason === "lost highlights acknowledgement";
    if (copied) {
      h.host.film = {
        put: async (
          key: string,
          data: string | ReadableStream,
          options?: R2PutOptions,
        ) => {
          const written = await film.put(key, data, options);
          if (key === (lostIndex ? marker : sidecar))
            throw new Error("Response lost after R2 commit");
          return written;
        },
        delete: film.delete.bind(film),
      } as unknown as R2Bucket;
    } else {
      h.host.responses.set(path, () => {
        if (reason === "network reset") throw new Error("Connection reset");
        if (reason === "HTTP 503") return new Response(null, { status: 503 });
        const stream = new ReadableStream({
          pull(controller) {
            controller.error(new Error("Connection reset after headers"));
          },
        });
        return new Response(stream, { headers: { "Content-Length": "128" } });
      });
    }
    await h.step();
    expect((await h.snapshot()).run).toMatchObject({
      received: 1,
      deliveryRetries: 1,
      replay: { next: copied ? 2 : 1 },
    });
    expect(!!(await film.head(sidecar))).toBe(copied);
    expect(!!(await film.head(marker))).toBe(lostIndex);
    expect(await locateGame(h, skater)).toBeUndefined();
    expect((await balance()).heldMicros).toBe(h.quote.totalMicros);
    await evictDurableObject(h.stub);
    h.host.film = film;
    offerReplay(h, replay, result);
    await h.step();
    expect(h.posts()).toHaveLength(1);
    expect(h.traffic.filter((t) => t.path === "/clip/play-0")).toHaveLength(1);
    expect(replayRequests(h)).toEqual([
      "/replay/0.mp4",
      "/replay/1.mp4",
      "/replay/0.json",
      path,
      ...(copied ? [] : [path]),
    ]);
    expect(await h.job()).toMatchObject({
      state: "complete",
      clips: 1,
      heldMicros: 0,
    });
    expect(await (await film.get(marker))?.json()).toEqual(replay);
    await checkHighlightAccess(await locateGame(h, skater), [shot]);
    expect(await replayKeys(prefix)).toEqual([
      "0.json",
      "0.mp4",
      "1.json",
      "1.mp4",
      "highlights.json",
      "index.json",
    ]);
    expect((await balance()).spent).toMatchObject({
      downloads: 2,
      openaiMicros: 3000,
      anthropicMicros: 0,
    });
    await closed(h);
  });

  it.each(["/clip/play-0", "/replay/1.mp4", "/cache"])(
    "retries a persistent 503 on %s until the time to hand in is over, then removes every scouting object",
    async (path) => {
      const h = await setup(request("medium"));
      await launch(h);
      const result = complete();
      offerReplay(h, manifest(true, 2), result);
      h.host.responses.set(
        path,
        () => new Response("offline", { status: 503 }),
      );
      for (const [i, ms] of [1000, 2000, 4000, 8000].entries()) {
        await h.step();
        expect(h.traffic.filter((r) => r.path === path)).toHaveLength(i + 1);
        const { alarm, run } = await h.snapshot();
        expect(run).toMatchObject({ deliveryRetries: i + 1 });
        expect(alarm).toBe(Date.now() + ms);
        expect((await balance()).heldMicros).toBe(h.quote.totalMicros);
        await evictDurableObject(h.stub);
      }
      const { run } = await h.snapshot();
      vi.setSystemTime((run as { deadline: number }).deadline - 1);
      await h.step();
      expect(h.traffic.filter((r) => r.path === path)).toHaveLength(5);
      expect(await h.job()).toMatchObject({
        state: "failed",
        coverage: null,
        heldMicros: 0,
        clips: 0,
      });
      expect(h.updates.at(-1)).not.toHaveProperty("archive");
      expect(h.updates.filter((u) => u.action === "meter")).toHaveLength(1);
      expect(h.posts()).toHaveLength(1);
      expect(
        await replayKeys(archivePrefix(guildId, teamId, h.ticket.id, false)),
      ).toEqual([]);
      expect(
        await film.head(clipPath(guildId, teamId, h.ticket.id, "play-0")),
      ).toBeNull();
      expect(
        await film.head(cachePath(guildId, teamId, h.ticket.id)),
      ).toBeNull();
      expect(await balance()).toMatchObject({
        heldMicros: 0,
        spent: { downloads: 2, openaiMicros: 3000, anthropicMicros: 0 },
      });
      await closed(h);
    },
  );

  it("counts the tries of a recording's parts one by one while the review runs", async () => {
    const h = await setup();
    await launch(h);
    const master = manifest(false, 3);
    h.host.status = { state: "running", downloads: h.quote.downloads, master };
    for (let i = 0; i < 3; i++) {
      const path = `/replay/${i}.mp4`;
      h.host.responses.set(path, () => {
        h.host.responses.delete(path);
        return new Response(null, { status: 503 });
      });
    }
    for (let i = 0; i < 3; i++) {
      await h.step();
      expect((await h.snapshot()).run).toMatchObject({
        deliveryRetries: 1,
        master: { next: i },
      });
      expect((await h.job())?.state).toBe("running");
      await evictDurableObject(h.stub);
    }
    await h.step();
    expect((await h.snapshot()).run).toMatchObject({
      master: { next: 3, published: true },
    });
  });

  it("keeps trying a finished review's file until the time to hand it in is over", async () => {
    const h = await setup();
    await launch(h);
    await stageMaster(h, manifest(false, 1));
    vi.setSystemTime(now * 1000 + processingWindow(h.quote) - 1000);
    offerReplay(h, manifest(false, 1), complete());
    h.host.responses.set(
      "/clip/play-0",
      () => new Response(null, { status: 502 }),
    );
    const until = Date.now() + handInWindow;
    await h.step();
    expect((await h.snapshot()).run).toMatchObject({
      deadline: until,
      deliveryRetries: 1,
    });
    vi.setSystemTime(until - 1);
    await h.step();
    expect(h.traffic.filter((r) => r.path === "/clip/play-0")).toHaveLength(2);
    expect(await h.job()).toMatchObject({
      state: "failed",
      heldMicros: 0,
      replayOnly: true,
    });
    expect(await locateGame(h, skater)).toMatchObject({ master: true });
    await closed(h);
  });
});

describe("Hone+ replay highlights", () => {
  it.each([
    [0, [shot], []],
    [1, [shot, pass], []],
    [1, [shot], [shot]],
  ] as const)(
    "limits highlights to %i crossChecks for two primary reviews (%j)",
    async (crossChecks, proposed, expected) => {
      const h = await setup();
      await launch(h);
      const report = complete(2);
      h.host.status = {
        ...report,
        clips: [],
        crossChecks,
        ...reviewCost(2400, crossChecks, report.screening.openaiMicros),
        replay: manifest(false, 2),
        highlights: proposed,
      };
      h.host.loseAck = true;
      await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
      // A positive routing charge alone cannot authorize any highlights.
      const sidecar = await film.get(`${ownPrefix(h)}highlights.json`);
      if (expected.length) expect(await sidecar?.json()).toEqual(expected);
      else expect(sidecar).toBeNull();
      await evictDurableObject(h.stub);
      await h.step();
      expect(await h.job()).toMatchObject({
        state: "complete",
        clips: 0,
        seen: 0,
      });
      await checkHighlightAccess(await locateGame(h, skater), [...expected]);
      await closed(h);
    },
  );

  // The pass spans adjacent parts. The recovery is after a gap, in the
  // final part delivered by the second alarm.
  const highlights: ReplayHighlight[] = [
    pass,
    { kind: "recovery", before: 65, at: 66, after: 67 },
  ];

  it.each([
    ["unchanged", { highlights }, "complete"],
    ["replaced", { highlights: [pass, save] }, "failed"],
    ["added", {}, "failed"],
    // The same data in another optional field cannot become new evidence.
    ["moved from the cache count", { cachedClips: highlights }, "failed"],
  ] as const)(
    "binds paid highlights without coaching reads across eviction when the list is %s",
    async (_, first, state) => {
      const h = await setup();
      await launch(h);
      const prefix = ownPrefix(h);
      const key = `${prefix}highlights.json`;
      const replay = manifest(true, 5);
      const report = { ...complete(2), clips: [] };
      offerReplay(h, replay, { ...report, ...first });
      const start = h.traffic.length;
      await h.step();
      expect((await h.snapshot()).run).toMatchObject({
        replay: { next: 4, parts: 5 },
      });
      expect(await film.head(key)).toBeNull();
      expect(await locateGame(h, skater)).toBeUndefined();
      await evictDurableObject(h.stub);
      const final = { ...report, highlights };
      offerReplay(h, replay, final);
      await h.step();
      const files = replay.parts.flatMap((_, i) => [
        `/replay/${i}.json`,
        `/replay/${i}.mp4`,
      ]);
      expect(h.traffic.slice(start).map((t) => t.path)).toEqual([
        "/status",
        ...files.slice(0, 8),
        "/status",
        ...(state === "complete" ? files.slice(8) : []),
      ]);
      expect(await h.job()).toMatchObject({
        state,
        clips: 0,
        seen: 0,
        heldMicros: 0,
      });
      expect((await balance()).spent).toMatchObject({
        openaiMicros: report.openaiMicros,
        anthropicMicros: 0,
      });
      if (state === "complete") {
        const item = await film.get(key);
        expect(item?.httpMetadata).toMatchObject({
          contentType: "application/json",
          cacheControl: "private, no-store",
        });
        expect(await item?.json()).toEqual(highlights);
        expect(await (await film.get(`${prefix}index.json`))?.json()).toEqual(
          replay,
        );
        const receipt = h.updates.at(-1);
        expect(receipt).toMatchObject({
          action: "complete",
          result: { clips: [], reviewed: 2 },
        });
        expect(receipt).not.toHaveProperty("result.highlights");
        await checkHighlightAccess(await locateGame(h, skater), highlights);
        const paths = await db((sql) => withdraw(sql, actor, h.ticket.id));
        expect(paths).toContain(key);
        await clearFilm(film, paths);
      }
      expect(await replayKeys(prefix)).toEqual([]);
      expect(await locateGame(h, skater)).toBeUndefined();
      await closed(h);
    },
  );

  it.each(["exact", "changed", "gap", "added", "flat"] as const)(
    "binds a measured puck path to one completed team film across eviction (%s)",
    async (condition) => {
      const h = await setup();
      await launch(h);
      const key = `${ownPrefix(h)}puck.json`;
      const paths = (at: number) => [
        Array.from({ length: 6 }, (_, i) => [
          at + i * 200000,
          400 + i * 10,
          792,
          32 * i,
          -1,
        ]),
      ];
      const puckPaths = paths(condition === "gap" ? 59400000 : 14400000);
      const replay = manifest(condition !== "flat", 5);
      const report = { ...complete(), clips: [], puckPaths };
      const initial =
        condition === "added" ? { ...report, puckPaths: undefined } : report;
      offerReplay(h, replay, initial);
      await h.step();
      expect(await film.head(key)).toBeNull();
      await evictDurableObject(h.stub);
      if (condition === "changed") report.puckPaths = paths(14401000);
      offerReplay(h, replay, report);
      await h.step();
      const changed = condition === "added" || condition === "changed";
      expect(await h.job()).toMatchObject({
        state: changed ? "failed" : "complete",
        clips: 0,
      });
      const file = await film.get(key);
      if (condition === "exact") {
        expect(file?.httpMetadata?.cacheControl).toBe("private, no-store");
        expect(await file?.json()).toEqual(puckPaths);
        expect(h.updates.at(-1)).not.toHaveProperty("result.puckPaths");
      } else expect(file).toBeNull();
      if (!changed) {
        const remove = await db((sql) => withdraw(sql, actor, h.ticket.id));
        if (condition === "exact") expect(remove).toContain(key);
        await clearFilm(film, remove);
      }
      expect(await replayKeys(ownPrefix(h))).toEqual([]);
      await closed(h);
    },
  );
  it.each(["own", "medium", "deep"] as const)(
    "never grants a clip access to %s highlights",
    async (level) => {
      const h = await setup(request(level));
      await launch(h);
      const report = { ...complete(), cache: false, highlights: [shot] };
      offerReplay(h, manifest(false, 2), report);
      await h.step();
      expect(await h.job()).toMatchObject({
        state: "complete",
        clips: 1,
        seen: 1,
      });
      const grant = await db((sql) => {
        const { id } = sql
          .exec<{ id: string }>(
            "SELECT id FROM hone_clips WHERE job=? AND source='play-0'",
            h.ticket.id,
          )
          .one();
        return replayLocation(sql, actor, id, () => undefined);
      });
      await checkHighlightAccess(grant);
      if (level === "own") {
        expect(grant?.prefix).toBe(ownPrefix(h));
        await checkHighlightAccess(await locateGame(h), [shot]);
      } else {
        const prefix = archivePrefix(guildId, teamId, h.ticket.id, false);
        expect(await replayKeys(prefix)).toEqual([
          "0.mp4",
          "1.mp4",
          "index.json",
        ]);
        expect(await replayKeys(ownPrefix(h))).toEqual([]);
      }
      await closed(h);
    },
  );

  it.each([
    ["over the clip ceiling", { reviewed: 385, highlights: [pass, save] }],
    ["missing count", { reviewed: undefined }],
    ["missing OpenAI debit", { openaiMicros: 0 }],
    ["missing verification debit", { verificationMicros: 0 }],
    ["missing verification field", { verificationMicros: undefined }],
  ] as const)(
    "keeps unverified highlights off the team recording (%s)",
    async (_, changes) => {
      const h = await setup(request());
      expect(h.quote.clips).toBe(384);
      await launch(h);
      h.host.status = {
        ...complete(),
        clips: [],
        replay: manifest(false, 2),
        highlights: [pass],
        ...changes,
      };
      h.host.loseAck = true;
      await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
      // Distinguish refusal before transfer from cleanup after the receipt.
      expect(await film.head(`${ownPrefix(h)}highlights.json`)).toBeNull();
      await evictDurableObject(h.stub);
      await h.step();
      expect(await h.job()).toMatchObject({ clips: 0, seen: 0 });
      await closed(h);
    },
  );

  it.each([
    ["no moments", []],
    ["more moments than reviewed", [shot, pass, save]],
    ["clip identifier", [pass, { ...save, id: "play-1" }]],
    ["team or jersey claim", [pass, { ...save, side: "home", number: 18 }]],
    ["unknown play", [pass, { ...save, kind: "penalty" }]],
    ["repeated frame time", [pass, { ...save, after: save.at }]],
    ["off the retained clock", [pass, { ...save, after: 29.04 }]],
    ["duplicate observation", [pass, pass]],
  ] as const)(
    "omits the whole invalid or empty list without losing paid team film (%s)",
    async (_, entries) => {
      const h = await setup();
      await launch(h);
      h.host.status = {
        ...complete(2),
        clips: [],
        replay: manifest(false, 2),
        highlights: entries,
      };
      await h.step();
      expect(await h.job()).toMatchObject({
        state: "complete",
        clips: 0,
        seen: 0,
      });
      expect(await replayKeys(ownPrefix(h))).toEqual([
        "0.mp4",
        "1.mp4",
        "index.json",
      ]);
      await checkHighlightAccess(await locateGame(h, skater), []);
      await closed(h);
    },
  );
});

describe("Hone+ replay transfer", () => {
  it.each([
    ["medium", -10, -7, -4, -7],
    ["medium", -8, 1, 3, -7],
    ["medium", -0.25, 0, 2, -0.01],
    ["medium", 1198, 1200, 1200, 1200],
    ["medium", 1198, 1199, 1208, 1207],
    ["medium", 1204, 1207, 1210, 1207],
    ["own", -8, 1, 3, -7],
    ["own", 1198, 1200, 1200, 1200],
  ] as const)(
    "does not grant neighboring footage on %s for an off-clock cut [%s, %s, %s] with a read at %s",
    async (level, start, at, end, observed) => {
      // A legacy report can discard an out-of-game cut individually. A
      // screened report can still have a read exactly at the final buzzer.
      const outside = start < 0 || end > 1200;
      const req = request(level);
      const h = outside ? await legacyReservation(req) : await setup(req);
      if (!outside) await launch(h);
      // The cut [1198, 1200) is wholly inside [1190, 1200).
      const screened = outside ? undefined : complete(2);
      if (screened) screened.screening.reviewedSeconds = 10;
      const result = screened ?? legacyReport(2);
      const [off, live] = result.clips;
      if (!off || !live) throw new Error("Missing reviews");
      const late = start > 0;
      if (late) result.coverage.intervals = [{ start: 1020, end: 1200 }];
      // The stronger off-clock decision must not displace a valid nearby
      // decision or gain access to its retained movie.
      Object.assign(off, { start, at, end, score: 100 });
      for (const read of off.reads) read.at = observed;
      Object.assign(
        live,
        late
          ? { start: 1190, at: 1199.5, end: 1200 }
          : { start: 0, at: 0, end: 10 },
      );
      for (const read of live.reads) read.at = live.at;
      offerReplay(
        h,
        {
          version: 1,
          seconds: 1200,
          parts: [{ start: late ? 1185 : 0, seconds: 15 }],
        },
        result,
      );
      await h.step();
      expect(await h.job()).toMatchObject({
        state: "complete",
        clips: 1,
        seen: 1,
        heldMicros: 0,
      });
      const stored = await db((sql) =>
        sql
          .exec<{ id: string; source: string }>(
            "SELECT id,source FROM hone_clips WHERE job=?",
            h.ticket.id,
          )
          .one(),
      );
      expect(stored.source).toBe(live.id);
      const grant = await db((sql) =>
        replayLocation(sql, actor, stored.id, () => undefined),
      );
      if (level === "own")
        expect(grant).toEqual({
          prefix: ownPrefix(h),
          seconds: 1200,
          expected: { parts: 1, mapped: false },
        });
      else
        expect(grant).toMatchObject({
          required: { start: live.start, end: live.end },
          window: late ? { start: 1130, end: 1200 } : { start: 0, end: 70 },
        });
      expect(
        h.traffic.filter((t) => t.path.startsWith("/clip/")).map((t) => t.path),
      ).toEqual([`/clip/${live.id}`]);
      expect(
        await film.head(clipPath(guildId, teamId, h.ticket.id, off.id)),
      ).toBeNull();
      expect(
        await film.head(cachePath(guildId, teamId, h.ticket.id)),
      ).toBeNull();
      expect(replayRequests(h)).toEqual(["/replay/0.mp4"]);
      await closed(h);
    },
  );

  it.each(["early master", "failed review"])(
    "discards an unsolicited full scouting recording on %s",
    async (stage) => {
      const h = await setup(request("medium"));
      await launch(h);
      h.host.status =
        stage === "early master"
          ? { state: "running", downloads: 2, master: manifest(false) }
          : { ...failedReview(), replay: manifest(true) };
      await h.step();
      expect(replayRequests(h)).toEqual([]);
      expect(
        await replayKeys(archivePrefix(guildId, teamId, h.ticket.id, false)),
      ).toEqual([]);
      expect(await replayKeys(ownPrefix(h))).toEqual([]);
      expect(await locateGame(h)).toBeUndefined();
      expect(h.updates.at(-1)).not.toHaveProperty("archive");
      expect(await h.job()).toMatchObject({ clips: 0, coverage: null });
      await closed(h);
    },
  );

  describe("the game's record", () => {
    const head = {
      ...madeUp.head,
      parts: { ...madeUp.head.parts, tally: madeUp.tally.part },
    } as unknown as Head;
    const rows = [[1, 18, 9, 3, 95, 50, 690]];
    const sent = Object.entries({
      ...madeUp.files,
      tally: { "0": madeUp.tally.file },
    }).flatMap(([part, minutes]) =>
      Object.entries(minutes).map(
        ([n, text]) =>
          [
            `/record/${part}/${n}`,
            Uint8Array.from(atob(text), (c) => c.charCodeAt(0)),
          ] as const,
      ),
    );
    // Its files without what was counted and the answers, for our color is not known here, and the head.
    const files = sent.length - 1;
    async function reviewed(mapped = true) {
      const h = await setup();
      await launch(h);
      offerReplay(h, manifest(mapped, 1), complete(0));
      h.host.status = {
        ...(h.host.status as object),
        record: head,
        numbers: rows,
      } as typeof h.host.status;
      for (const [path, data] of sent)
        h.host.responses.set(
          path,
          () =>
            new Response(data, {
              headers: { "Content-Length": String(data.byteLength) },
            }),
        );
      // A map that holds a sweater number, long enough to be sighted.
      h.host.responses.set("/replay/0.json", () =>
        mediaResponse(
          JSON.stringify(
            motion(14.04, 0).map(([a, b, c, d]) => [
              a,
              b,
              c,
              d,
              [[817, 1920, 960, 44, 110, null, null, 2, 0, 1, 0, 0, 1, 1, 18]],
            ]),
          ),
        ),
      );
      return h;
    }
    /** The sweater numbers in the stored map, and in what a page is told. */
    async function digits(h: Harness) {
      const stored = async (key: string) =>
        (await film.get(key))?.json<ReplayTick[]>();
      const read = mapReader(
        film,
        ownPrefix(h),
        await db((sql) => {
          const id = `game-${h.ticket.id}`;
          return {
            rows: numbersOf(sql, teamId, id),
            marks: forgottenIn(sql, teamId, id),
          };
        }),
        stored,
      );
      const of = (ticks?: ReplayTick[]) => [
        ...new Set(ticks?.flatMap((t) => (t[4] ?? []).map((s) => s.at(14)))),
      ];
      return {
        file: of(await stored(`${ownPrefix(h)}0.json`)),
        told: of(await read({ index: 0, start: 0, seconds: 14.04 })),
        sightings: !!(await film.head(`${ownPrefix(h)}sightings.json`)),
      };
    }
    const forget = (h: Harness) =>
      db((sql) => {
        sql.exec(
          `INSERT INTO hone_forgotten(team_id,film,number,color,at)
            SELECT team_id,'game-'||coalesce(game_id,id),18,0,0 FROM hone_jobs WHERE id=?`,
          h.ticket.id,
        );
      });
    const asBefore = { file: [18], told: [18], sightings: true };
    const stripped = { file: [null], told: [null], sightings: false };
    const kept = () =>
      db((sql) => [
        ...sql
          .exec("SELECT path,number FROM hone_paths ORDER BY path,first")
          .raw<[number, number | null]>(),
      ]);
    const unanswered = () => new Response(null, { status: 503 });
    const recordKeys = async (h: Harness) =>
      (await replayKeys(ownPrefix(h))).filter((k) => k.startsWith("record/"));
    /** The record's folder is cleared once more, and nothing is left to do. */
    async function done(h: Harness) {
      // One that wrote nothing has no alarm left.
      if ((await h.snapshot()).alarm !== null) await h.step();
      await closed(h);
    }
    const replayOf = (h: Harness) =>
      db(
        (sql) =>
          JSON.parse(
            sql
              .exec<{ coverage: string }>(
                "SELECT coverage FROM hone_jobs WHERE id=?",
                h.ticket.id,
              )
              .one().coverage,
          ).replay,
      );

    // The review itself tells our color, and the mark is read by it from then on.
    it.each([-1, 0])(
      "is kept when a number was left out before the film came (%i)",
      async (color) => {
        const h = await reviewed();
        const [clip] = complete(1, 0).clips;
        if (!clip) throw new Error("no clip");
        clip.reads.push({
          ...{ side: "away", metric: "touch", number: 18 },
          ...{ numberConfidence: 0.99, confidence: 0.95, sideConfidence: 0.99 },
          ...{ at: clip.at, observed: true, mapColor: 9 },
          seenAt: [clip.at - 0.2, clip.at + 0.2],
          jerseyPoints: [
            [900, 900],
            [910, 910],
          ],
        } as never);
        h.host.status = {
          ...(h.host.status as object),
          ...complete(1),
          clips: [clip],
        } as typeof h.host.status;
        await db((sql) =>
          sql.exec(
            `INSERT INTO hone_forgotten(team_id,film,number,color,at)
              SELECT team_id,'game-'||coalesce(game_id,id),44,?,0 FROM hone_jobs WHERE id=?`,
            color,
            h.ticket.id,
          ),
        );
        for (let i = 0; i < 3 && (await h.job())?.state === "running"; i++)
          await h.step();
        expect(await h.job()).toMatchObject({ state: "complete" });
        expect(await replayOf(h)).toMatchObject({ record: true });
        expect(await kept()).not.toEqual([]);
        await done(h);
      },
    );

    it("is kept beside the film, with its numbers in the table", async () => {
      const h = await reviewed();
      await h.step();
      expect(await h.job()).toMatchObject({ state: "complete" });
      expect(await replayOf(h)).toMatchObject({ record: true });
      expect(await recordKeys(h)).toHaveLength(files);
      expect(await kept()).toEqual([[1, 18]]);
      // The rows name paths that this made-up map does not have.
      expect(await digits(h)).toEqual(stripped);
      await done(h);
      expect(await recordKeys(h)).toHaveLength(files);
    });

    // Its places are on the rink, so it needs no lens, and it has no maps to strip.
    it.each(["complete", "failed"])(
      "is kept for a film without a lens: %s review",
      async (state) => {
        const h = await reviewed(false);
        if (state === "failed")
          h.host.status = {
            ...failedReview(),
            replay: manifest(false, 1),
            record: head,
            numbers: rows,
          };
        await h.step();
        expect((await h.job())?.state).toBe(state);
        expect(await replayOf(h)).toEqual({
          parts: 1,
          mapped: false,
          record: true,
        });
        expect(await recordKeys(h)).toHaveLength(files);
        expect(await kept()).toEqual([[1, 18]]);
        await done(h);
        expect(await recordKeys(h)).toHaveLength(files);
      },
    );

    it.each<[string, (h: Harness) => unknown, number]>([
      [
        "no rink's map fits",
        (h) => {
          h.host.status = {
            ...(h.host.status as object),
            record: undefined,
            numbers: [],
          } as typeof h.host.status;
        },
        1,
      ],
      ["a file is wrong", (h) => h.host.responses.delete("/record/clock/0"), 1],
      [
        "it is given up halfway",
        (h) => h.host.responses.set("/record/plays/0", unanswered),
        3,
      ],
    ])(
      "leaves the film's numbers as they were when %s",
      async (_, so, steps) => {
        const h = await reviewed();
        await so(h);
        for (let i = 0; i < steps; i++) await h.step();
        expect(await h.job()).toMatchObject({ state: "complete" });
        expect(await replayOf(h)).not.toHaveProperty("record");
        expect(await kept()).toEqual([]);
        expect(await digits(h)).toEqual(asBefore);
        await forget(h);
        expect(await digits(h)).toMatchObject({ told: [null] });
        await done(h);
      },
    );

    it("takes the numbers out on the next try when the bucket fails, with the film already cleared", async () => {
      const h = await reviewed();
      // The film somebody uploaded for this review.
      const source = uploadPath(guildId, teamId, "uploaded");
      await film.put(source, "film");
      await runInDurableObject(h.stub, (_, { storage }) => {
        const run = storage.kv.get("run") as {
          job: { request: { feeds: { id: string }[] } };
        };
        run.job.request.feeds.push({ id: "uploaded" });
        storage.kv.put("run", run);
      });
      const remove = film.delete.bind(film);
      const fail = vi.spyOn(film, "delete").mockImplementation(async (keys) => {
        if (String(keys).endsWith("/sightings.json")) throw new Error("Bucket");
        await remove(keys);
      });
      await expect(h.step()).rejects.toThrow("Bucket");
      fail.mockRestore();
      expect(await film.head(source)).toBeNull();
      expect(await digits(h)).toMatchObject({ file: [18] });
      await evictDurableObject(h.stub);
      await h.step();
      expect(await replayOf(h)).toMatchObject({ record: true });
      expect(await digits(h)).toEqual(stripped);
      await done(h);
    });

    it("is left out whole when a file is wrong, and the review stays", async () => {
      const h = await reviewed();
      h.host.responses.delete("/record/clock/0");
      await h.step();
      expect(await h.job()).toMatchObject({ state: "complete" });
      expect(await replayOf(h)).not.toHaveProperty("record");
      expect(await recordKeys(h)).toEqual([]);
      expect(await replayKeys(ownPrefix(h))).toContain("0.mp4");
      await done(h);
    });

    /** One try at the last file has failed: the review waits on the record. */
    async function waiting(path = "/record/plays/0") {
      const h = await reviewed();
      h.host.responses.set(path, unanswered);
      await h.step();
      expect((await h.job())?.state).toBe("running");
      return h;
    }
    const stored = <T>(h: Harness, key: string) =>
      runInDurableObject(h.stub, (_, state) => state.storage.kv.get<T>(key));
    type Waiting = {
      deadline: number;
      record: { until: number };
      review: unknown;
    };
    const change = (h: Harness, edit: (run: Waiting) => void) =>
      runInDurableObject(h.stub, (_, { storage }) => {
        const run = storage.kv.get<Waiting>("run") as Waiting;
        edit(run);
        storage.kv.put("run", run);
      });
    const without = async (h: Harness) => {
      expect(await h.job()).toMatchObject({ state: "complete", clips: 0 });
      expect((await billing(h)).actual).not.toBeNull();
      expect(await replayOf(h)).not.toHaveProperty("record");
      expect(await recordKeys(h)).toEqual([]);
      expect(await stored(h, "numbers")).toBeUndefined();
      await done(h);
    };

    it("gives a file three tries, then lets the review go without it", async () => {
      const h = await waiting();
      await h.step();
      expect((await h.job())?.state).toBe("running");
      expect(await stored(h, "numbers")).toEqual(rows);
      await h.step();
      await without(h);
    });

    it.each<[string, (h: Harness) => unknown]>([
      ["the container stops", (h) => (h.container.running = false)],
      [
        "the job's deadline passes",
        (h) =>
          change(h, (run) => {
            run.deadline = run.record.until = Date.now() - 1;
          }),
      ],
      [
        "its five minutes are over",
        (h) => change(h, (run) => (run.record.until = Date.now() - 1)),
      ],
    ])("publishes the review without it once %s", async (_, happen) => {
      const h = await waiting();
      const { record } = (await stored<Waiting>(h, "run")) as Waiting;
      expect(record.until).toBeLessThanOrEqual(Date.now() + 5 * 60_000);
      await happen(h);
      await evictDurableObject(h.stub);
      await h.step();
      await without(h);
    });

    it("holds nothing for a server that never answers", async () => {
      const h = await waiting();
      const leases = () =>
        runInDurableObject(
          (env as Env).HONE_COORDINATOR.getByName("installation"),
          (_, { storage }) => Object.keys(storage.kv.get("leases") ?? {}),
        );
      await change(h, (run) => {
        run.deadline = run.record.until = Date.now() - 1;
      });
      expect(await leases()).toContain(h.stub.id.toString());
      h.host.broken = () => true;
      for (let i = 0; i < 3; i++) await h.step().catch(() => {});
      expect(h.container.running).toBe(false);
      expect(await leases()).not.toContain(h.stub.id.toString());
      expect((await h.snapshot()).alarm).not.toBeNull();
      h.host.broken = undefined;
      await evictDurableObject(h.stub);
      await h.step();
      await without(h);
    });

    it("is not begun when the job has too little time left", async () => {
      const h = await reviewed();
      await runInDurableObject(h.stub, (_, { storage }) => {
        const run = storage.kv.get<{ deadline: number }>("run");
        // Its time to be handed in has begun and is almost over.
        const deadline = Date.now() + 30_000;
        storage.kv.put("run", { ...run, done: true, deadline });
      });
      await h.step();
      expect(h.traffic.filter((t) => t.path.startsWith("/record/"))).toEqual(
        [],
      );
      await without(h);
    });

    it.each([`/record/${Object.keys(madeUp.files)[0]}/0`, "/replay/0.json"])(
      "writes nothing more once stopped while %s arrives",
      async (path) => {
        const h = await reviewed();
        let instance: { stop(): Promise<void> } | undefined;
        let stopped: Promise<void> | undefined;
        await runInDurableObject(h.stub, (i) => {
          instance = i as unknown as typeof instance;
        });
        const answer = h.host.responses.get(path) as () => Response;
        h.host.responses.set(path, () => {
          const { body, headers } = answer();
          const through = new TransformStream({
            async transform(chunk, c) {
              stopped ??= instance?.stop();
              await stopped;
              c.enqueue(chunk);
            },
          });
          return new Response(body?.pipeThrough(through), { headers });
        });
        const put = vi.spyOn(film, "put");
        await h.step();
        // The stop can still be on its way when the step has ended.
        await runInDurableObject(h.stub, () => stopped);
        expect(stopped).toBeDefined();
        expect(put.mock.calls.filter(([k]) => k.includes("/record/"))).toEqual(
          [],
        );
        put.mockRestore();
        expect(await stored(h, "run")).toBeUndefined();
        expect(await stored(h, "numbers")).toBeUndefined();
        expect((await h.snapshot()).closed).toBe(true);
        // A write that was under way can land after the stop has cleared.
        if (path.startsWith("/record/"))
          await film.put(`${ownPrefix(h)}record/late.gz`, "late");
        if (path.startsWith("/record/")) await h.step();
        expect(await recordKeys(h)).toEqual([]);
        expect((await h.snapshot()).alarm).toBeNull();
      },
    );

    it.each([
      ["game", "UPDATE games SET status='cancelled'"],
      ["team", "UPDATE teams SET archived_at=1"],
    ])("is removed when the %s goes while it is taken", async (_, gone) => {
      const h = await waiting();
      await db((sql) => {
        sql.exec(gone);
      });
      await h.step();
      expect((await h.job())?.state).toBe("cancelled");
      expect(await recordKeys(h)).toEqual([]);
      expect(await kept()).toEqual([]);
      expect(await stored(h, "numbers")).toBeUndefined();
      await done(h);
    });

    it("is still kept when the reply to the completion is lost", async () => {
      const h = await reviewed();
      h.host.loseAck = true;
      await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
      await evictDurableObject(h.stub);
      await h.step();
      expect(await replayOf(h)).toMatchObject({ record: true });
      expect(await recordKeys(h)).toHaveLength(files);
      expect(await kept()).toEqual([[1, 18]]);
      // Which color is which side goes with the paths, for what is kept without the record.
      expect(h.updates.at(-1)).toMatchObject({
        numbers: { sides: head.sides },
      });
      await done(h);
    });

    const failed = async (recorded: boolean) => {
      const h = await reviewed();
      h.host.status = {
        ...failedReview(),
        replay: manifest(true, 1),
        ...(recorded && { record: head, numbers: rows }),
      };
      return h;
    };

    it.each([true, false])(
      "keeps it with a failed review's recording: %s",
      async (recorded) => {
        const h = await failed(recorded);
        await h.step();
        expect((await h.job())?.state).toBe("failed");
        // The review's own end, not that of a step that broke.
        expect(h.updates.at(-1)).toMatchObject({
          action: "failed",
          uncertain: false,
          error: "processing_failed",
          usage: { downloads: 2 },
        });
        expect(await recordKeys(h)).toHaveLength(recorded ? files : 0);
        expect(await kept()).toEqual(recorded ? [[1, 18]] : []);
        expect(await stored(h, "numbers")).toBeUndefined();
        if (recorded) await done(h);
        else await closed(h);
      },
    );

    it("is thrown away when somebody is forgotten during a failed review", async () => {
      const h = await failed(true);
      const last = h.host.responses.get("/record/plays/0") as () => Response;
      h.host.responses.set("/record/plays/0", unanswered);
      await h.step();
      await db((sql) => {
        sql.exec(
          `INSERT INTO hone_forgotten(team_id,film,number,color,at)
            SELECT team_id,'game-'||coalesce(game_id,id),18,9,0 FROM hone_jobs WHERE id=?`,
          h.ticket.id,
        );
      });
      h.host.responses.set("/record/plays/0", last);
      await h.step();
      expect((await h.job())?.state).toBe("failed");
      expect(await recordKeys(h)).toEqual([]);
      expect(await kept()).toEqual([]);
      await done(h);
    });

    it("is thrown away when somebody is forgotten while it is taken", async () => {
      const h = await reviewed();
      const last = h.host.responses.get("/record/plays/0") as () => Response;
      h.host.responses.set(
        "/record/plays/0",
        () => new Response(null, { status: 503 }),
      );
      await h.step();
      expect(await recordKeys(h)).not.toEqual([]);
      await db((sql) => {
        sql.exec(
          `INSERT INTO hone_forgotten(team_id,film,number,color,at)
            SELECT team_id,'game-'||coalesce(game_id,id),18,9,0 FROM hone_jobs WHERE id=?`,
          h.ticket.id,
        );
      });
      await evictDurableObject(h.stub);
      h.host.responses.set("/record/plays/0", last);
      await h.step();
      expect(await h.job()).toMatchObject({ state: "complete" });
      expect(await replayOf(h)).not.toHaveProperty("record");
      expect(await recordKeys(h)).toEqual([]);
      expect(await kept()).toEqual([]);
      // Refused after its maps were stored: they keep the other numbers.
      expect(await digits(h)).toMatchObject({ file: [18], sightings: true });
      await done(h);
    });

    it("clears once more what landed after it was left out", async () => {
      const h = await reviewed();
      h.host.responses.delete("/record/clock/0");
      await h.step();
      await film.put(`${ownPrefix(h)}record/late.gz`, "late");
      const list = vi.spyOn(film, "list").mockRejectedValueOnce(new Error());
      await h.step();
      expect((await h.snapshot()).alarm).not.toBeNull();
      list.mockRestore();
      await done(h);
      expect(await recordKeys(h)).toEqual([]);
      expect((await h.snapshot()).alarm).toBeNull();
    });

    it("clears what is left of a kept one that was removed", async () => {
      const h = await reviewed();
      await h.step();
      for (const key of await recordKeys(h))
        await film.delete(ownPrefix(h) + key);
      await film.put(`${ownPrefix(h)}record/late.gz`, "late");
      await done(h);
      expect(await recordKeys(h)).toEqual([]);
    });

    it.each([1, 2])(
      "keeps a finished review when check %i for its delivery fails",
      async (failing) => {
        const h = await reviewed();
        let checks = 0;
        h.host.broken = (u) =>
          u.action === "check" && !!u.delivery && ++checks === failing;
        await h.step();
        expect((await h.job())?.state).toBe("running");
        expect((await h.snapshot()).alarm).not.toBeNull();
        await h.step();
        expect(await h.job()).toMatchObject({ state: "complete" });
        expect(await replayOf(h)).toMatchObject({ record: true });
        await done(h);
      },
    );

    it("takes no numbers over what one stored value may hold", async () => {
      const h = await reviewed();
      h.host.status = {
        ...(h.host.status as object),
        numbers: Array.from({ length: 60_000 }, () => rows[0]),
      } as typeof h.host.status;
      h.host.responses.set("/record/plays/0", unanswered);
      await h.step();
      expect(await stored(h, "record")).toBeDefined();
      expect(await stored(h, "numbers")).toBeUndefined();
    });

    describe("what was counted", () => {
      const file = Uint8Array.from(atob(madeUp.tally.file), (c) =>
        c.charCodeAt(0),
      );
      const day = 86_400_000;
      const answer = (data: Uint8Array) => () =>
        new Response(data, {
          headers: { "Content-Length": String(data.byteLength) },
        });
      type Held = { until: number; data: ArrayBuffer };
      const held = (h: Harness) => stored<Held>(h, "tally");
      const counted = async (h: Harness) =>
        (await recordKeys(h)).filter((k) => k.includes("tally"));
      const read = async (h: Harness, own?: number | "both") => {
        const prefix = ownPrefix(h);
        const named = await (await film.get(headKey(prefix)))?.json<Head>();
        return named && storedTally(film, prefix, named, own);
      };
      /** We are the visitors, in the color of side a, once the film is out. */
      const known = (h: Harness) =>
        db((sql) => {
          sql.exec(`CREATE TRIGGER "colors ${h.ticket.id}" AFTER INSERT ON hone_studies
            WHEN NEW.source='game-${h.ticket.id}' BEGIN
              UPDATE hone_studies SET home_color=${head.sides.b},away_color=${head.sides.a} WHERE id=NEW.id;
            END`);
        });
      const ours = async () => {
        const h = await reviewed();
        await known(h);
        return h;
      };
      const unheard = (u: Update) =>
        u.action === "complete" || u.action === "failed";
      /** The record is stored, and the Workshop has not taken the review. */
      async function waits() {
        const h = await ours();
        h.host.broken = unheard;
        await expect(h.step()).rejects.toThrow();
        expect((await held(h))?.data.byteLength).toBe(file.length);
        expect(await counted(h)).toEqual([]);
        h.host.broken = undefined;
        return h;
      }
      const gone = async (h: Harness, parts: readonly Waits[] = WAITS) => {
        const keys = await recordKeys(h);
        const file = await film.get(headKey(ownPrefix(h)));
        const named = file && (await file.json<Head>());
        for (const part of WAITS) expect(await stored(h, part)).toBeUndefined();
        for (const part of parts) {
          expect(keys.filter((k) => k.includes(part))).toEqual([]);
          if (named) expect(named.parts).not.toHaveProperty(part);
        }
      };

      it("is stored for our side once the Workshop has answered", async () => {
        const h = await ours();
        await h.step();
        expect(await held(h)).toBeUndefined();
        expect(await counted(h)).toHaveLength(1);
        expect(await recordKeys(h)).toHaveLength(files + 2);
        const tally = await read(h, head.sides.a as number);
        expect(tally?.rows.length).toBeGreaterThan(0);
        expect(tally?.rows.every(([shift]) => shift >= 0)).toBe(true);
        expect(await read(h, head.sides.b as number)).toBeUndefined();
        await done(h);
        expect(await counted(h)).toHaveLength(1);
      });

      it("comes with the answers about our own players alone", async () => {
        const one = (path: number) => ({
          kind: "onTime",
          at: 100,
          path,
          shift: null,
          says: 1,
          sure: 80,
          weak: false,
          facts: {},
        });
        const h = await ours();
        const all = new Response(
          new Blob([JSON.stringify([one(3), one(1), one(4)])])
            .stream()
            .pipeThrough(new CompressionStream("gzip")),
        );
        h.host.responses.set(
          "/record/answers/0",
          answer(new Uint8Array(await all.arrayBuffer())),
        );
        h.host.broken = unheard;
        await expect(h.step()).rejects.toThrow();
        expect(await stored(h, "answers")).toBeDefined();
        expect(
          (await recordKeys(h)).filter((k) => k.includes("answers")),
        ).toEqual([]);
        h.host.broken = undefined;
        await h.step();
        const key = (await recordKeys(h)).find((k) => k.includes("answers"));
        const file = await film.get(ownPrefix(h) + key);
        expect(
          await unpackPart(
            "answers",
            await (file as R2ObjectBody).arrayBuffer(),
            head,
          ),
        ).toEqual([one(1)]);
        expect(await stored(h, "answers")).toBeUndefined();
        await done(h);
      });

      it("keeps the record when the job's entry for it is out of form", async () => {
        const h = await ours();
        const status = h.host.status as unknown as { record: Head };
        h.host.status = {
          ...status,
          record: {
            ...head,
            parts: { ...head.parts, tally: { ...madeUp.tally.part, files: 2 } },
          },
        } as unknown as typeof h.host.status;
        await h.step();
        expect(await replayOf(h)).toMatchObject({ record: true });
        // The answers beside the record's own files.
        expect(await recordKeys(h)).toHaveLength(files + 1);
        await done(h);
      });

      it("delivers the review without it when our color cannot be read", async () => {
        // Nor can the sure numbers be held against the sheet.
        expectLogs("film_sheet_check_failed");
        const h = await reviewed();
        const rename = (from: string, to: string) =>
          db((sql) => {
            sql.exec(`ALTER TABLE hone_reads RENAME COLUMN ${from} TO ${to}`);
          });
        await rename("jersey_points", "points_away");
        try {
          await h.step();
          expect(await h.job()).toMatchObject({ state: "complete" });
          expect(await replayOf(h)).toMatchObject({ record: true });
          expect(await counted(h)).toEqual([]);
          expect(await held(h)).toBeUndefined();
        } finally {
          await rename("points_away", "jersey_points");
        }
        await done(h);
      });

      it("outlives a restart before the answer is heard, and is stored once", async () => {
        const h = await ours();
        const put = vi.spyOn(film, "put");
        h.host.loseAck = true;
        await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
        expect(await held(h)).toBeDefined();
        await evictDurableObject(h.stub);
        const { run } = await h.snapshot();
        await h.step();
        expect(await counted(h)).toHaveLength(1);
        // The same finished review once more.
        await runInDurableObject(h.stub, async (_, { storage }) => {
          storage.kv.put("run", run);
          storage.kv.put("tally", {
            until: Date.now() + day,
            data: file.buffer,
          });
          storage.kv.delete("closed");
          await storage.setAlarm(Date.now() + 1);
        });
        await h.step();
        expect(
          put.mock.calls.filter(([key]) => key.includes("tally")),
        ).toHaveLength(1);
        put.mockRestore();
        expect(await held(h)).toBeUndefined();
        expect(await counted(h)).toHaveLength(1);
        await done(h);
      });

      it("takes the place of what an earlier try left", async () => {
        const h = await ours();
        await runInDurableObject(h.stub, (_, { storage }) => {
          storage.kv.put("tally", {
            until: Date.now() + day,
            data: new ArrayBuffer(9),
          });
        });
        h.host.broken = unheard;
        await expect(h.step()).rejects.toThrow();
        expect(new Uint8Array((await held(h))?.data as ArrayBuffer)).toEqual(
          file,
        );
      });

      it.each<[string, (h: Harness) => unknown]>([
        [
          "somebody is forgotten",
          (h) =>
            db((sql) => {
              sql.exec(
                `INSERT INTO hone_forgotten(team_id,film,number,color,at)
                  SELECT team_id,'game-'||coalesce(game_id,id),18,9,0 FROM hone_jobs WHERE id=?`,
                h.ticket.id,
              );
            }),
        ],
        [
          "the game is cancelled",
          () =>
            db((sql) => {
              sql.exec("UPDATE games SET status='cancelled'");
            }),
        ],
        [
          "the team is archived",
          () =>
            db((sql) => {
              sql.exec("UPDATE teams SET archived_at=1");
            }),
        ],
        ["Hone+ is switched off for the team", disable],
        [
          "Hone is switched off for the server",
          () =>
            db((sql) => {
              sql.exec("INSERT INTO server_hone(id,enabled) VALUES(1,0)");
            }),
        ],
        [
          "the film is deleted",
          async (h) => {
            for (const key of await recordKeys(h))
              await film.delete(ownPrefix(h) + key);
          },
        ],
        [
          "the job is not known any more",
          (h) =>
            db((sql) => {
              sql.exec("DELETE FROM hone_jobs WHERE id=?", h.ticket.id);
            }),
        ],
      ])("goes when %s in between", async (_, happen) => {
        const h = await waits();
        await happen(h);
        await h.step();
        await gone(h);
      });

      it.each([
        ["team", disable],
        [
          "server",
          () =>
            db((sql) => {
              sql.exec("INSERT INTO server_hone(id,enabled) VALUES(1,0)");
            }),
        ],
      ])(
        "goes when the %s switches Hone+ off after the review was taken",
        async (_, off) => {
          const h = await ours();
          h.host.loseAck = true;
          await expect(h.step()).rejects.toThrow();
          await off();
          await h.step();
          expect((await h.job())?.state).toBe("complete");
          await gone(h);
        },
      );

      it("goes when the server is deleted", async () => {
        const h = await waits();
        await h.stub.stop();
        await gone(h);
        expect(await recordKeys(h)).toEqual([]);
      });

      it("goes when our side is not known", async () => {
        const h = await reviewed();
        await h.step();
        expect(await replayOf(h)).toMatchObject({ record: true });
        await gone(h);
      });

      it.each(["scrimmage", "practice"])(
        "is stored for both sides and no team after a %s",
        async (kind) => {
          const h = await waits();
          await db((sql) => {
            sql.exec(
              "UPDATE games SET kind=?,opponent='' WHERE id=(SELECT game_id FROM hone_jobs WHERE id=?)",
              ...[kind, h.ticket.id],
            );
            sql.exec(
              "UPDATE hone_jobs SET kind=? WHERE id=?",
              ...[kind, h.ticket.id],
            );
          });
          await h.step();
          expect(await held(h)).toBeUndefined();
          const shifts = (await read(h, "both"))?.rows.map(([shift]) => shift);
          expect(shifts).toEqual(expect.arrayContaining([1, 3]));
          expect(Math.min(...(shifts ?? []))).toBeGreaterThan(0);
          expect(await read(h, head.sides.a as number)).toBeUndefined();
          await done(h);
        },
      );

      it("is stored for our side alone after a scrimmage against another team", async () => {
        const h = await waits();
        await db((sql) => {
          sql.exec(
            "UPDATE games SET kind='scrimmage' WHERE id=(SELECT game_id FROM hone_jobs WHERE id=?)",
            h.ticket.id,
          );
          sql.exec(
            "UPDATE hone_jobs SET kind='scrimmage' WHERE id=?",
            h.ticket.id,
          );
        });
        await h.step();
        expect(await held(h)).toBeUndefined();
        const shifts = (await read(h, head.sides.a as number))?.rows.map(
          ([shift]) => shift,
        );
        expect(shifts).toContain(1);
        expect(shifts).not.toContain(3);
        expect(await read(h, "both")).toBeUndefined();
        await done(h);
      });

      it("goes with a review that failed", async () => {
        const h = await failed(true);
        await h.step();
        expect((await h.job())?.state).toBe("failed");
        expect(await recordKeys(h)).toHaveLength(files);
        await gone(h);
      });

      it.each<[string, (h: Harness) => unknown, number]>([
        ["is refused", (h) => h.host.responses.delete("/record/clock/0"), 1],
        [
          "has used up its tries",
          (h) => h.host.responses.set("/record/plays/0", unanswered),
          3,
        ],
      ])("goes when the record %s", async (_, so, steps) => {
        const h = await ours();
        await so(h);
        await runInDurableObject(h.stub, (_, { storage }) => {
          storage.kv.put("tally", {
            until: Date.now() + day,
            data: file.buffer,
          });
        });
        for (let i = 0; i < steps; i++) await h.step();
        expect((await h.job())?.state).toBe("complete");
        await gone(h);
      });

      it("goes when another run has the job", async () => {
        const h = await setup();
        await h.start();
        await db((sql) => {
          sql.exec(
            "UPDATE hone_jobs SET state='cancelled' WHERE id=?",
            h.ticket.id,
          );
        });
        await runInDurableObject(h.stub, (_, { storage }) => {
          storage.kv.put("tally", {
            until: Date.now() + day,
            data: file.buffer,
          });
        });
        await h.step();
        await gone(h);
      });

      it("has a last date that needs no way out", async () => {
        const h = await waits();
        const { deadline } = (await stored<Waiting>(h, "run")) as Waiting;
        const { until } = (await held(h)) as Held;
        expect(until).toBeLessThanOrEqual(deadline + 3_600_000);
        expect(until).toBeLessThanOrEqual(Date.now() + day);
        h.host.broken = () => true;
        await expect(h.step()).rejects.toThrow();
        expect(await held(h)).toBeDefined();
        vi.setSystemTime(until);
        await expect(h.step()).rejects.toThrow();
        expect(await held(h)).toBeUndefined();
        expect((await h.snapshot()).run).toBeDefined();
      });

      it.each<[string, (h: Harness) => unknown]>([
        ["is started", (h) => h.start()],
        ["wakes", (h) => evictDurableObject(h.stub)],
      ])("is past its last date when the runner %s", async (_, wake) => {
        const h = await waits();
        const { until } = (await held(h)) as Held;
        vi.setSystemTime(until);
        await wake(h);
        expect(await held(h)).toBeUndefined();
      });

      it.each<[string, () => Uint8Array | Promise<Uint8Array>]>([
        ["is over its size", () => new Uint8Array(512 * 1024 + 1)],
        ["is not in form", () => file.slice(0, 40)],
      ])("is not put away when it %s, and the rest stays", async (_, wrong) => {
        const h = await ours();
        h.host.responses.set("/record/tally/0", answer(await wrong()));
        h.host.broken = unheard;
        await expect(h.step()).rejects.toThrow();
        expect(await held(h)).toBeUndefined();
        h.host.broken = undefined;
        await h.step();
        expect(await h.job()).toMatchObject({ state: "complete" });
        expect(await replayOf(h)).toMatchObject({ record: true });
        // The answers beside the record's own files.
        expect(await recordKeys(h)).toHaveLength(files + 1);
        await gone(h, ["tally"]);
        await done(h);
      });

      it("is told to nobody, also when it cannot be stored", async () => {
        const said = (["log", "info", "warn", "error", "debug"] as const).map(
          (name) => vi.spyOn(console, name),
        );
        const h = await waits();
        const { run } = await h.snapshot();
        const put = film.put.bind(film);
        const fail = vi
          .spyOn(film, "put")
          .mockImplementation(((key: string, ...rest: [never]) =>
            WAITS.some((part) => key.includes(part))
              ? Promise.reject(new Error("Bucket"))
              : put(key, ...rest)) as typeof film.put);
        await h.step();
        fail.mockRestore();
        expect(await h.job()).toMatchObject({ state: "complete" });
        expect(await replayOf(h)).toMatchObject({ record: true });
        await gone(h);
        const job = await db((sql) =>
          sql.exec("SELECT * FROM hone_jobs WHERE id=?", h.ticket.id).toArray(),
        );
        const told = JSON.stringify([
          run,
          h.updates,
          job,
          await h.job(),
          said.flatMap((spy) => spy.mock.calls),
        ]);
        for (const spy of said) spy.mockRestore();
        for (const word of ['"bins"', '"spread"', "ArrayBuffer"])
          expect(told).not.toContain(word);
      });
    });
  });

  it("requests Pano when a reservation made by an earlier client is resumed", async () => {
    const h = await setup();
    await db((sql) => {
      sql.exec(
        "UPDATE hone_jobs SET request=json_set(request,'$.recording.view','auto') WHERE id=?",
        h.ticket.id,
      );
    });
    await launch(h);
    expect(h.posts()[0]).toMatchObject({ recording });
    h.host.status = failedReview();
    await h.step();
    await closed(h);
  });

  it.each(["scrimmage", "practice", "game", "playoff"])(
    "sends only confirmed %s sweater links after a staging dispute and eviction",
    async (kind) => {
      const req = request();
      const competitive = kind === "game" || kind === "playoff";
      const goalie = kind !== "scrimmage";
      const first = {
        number: 18,
        goalie: false,
        ...(!competitive && { color: 9 }),
      };
      const second = { number: 0, goalie, ...(!competitive && { color: 16 }) };
      req.assignment = {
        expectedSide: competitive ? "away" : "home",
        ...(competitive && { colors }),
        numbers: [
          { ...first, personId: `${teamId}-a` },
          { ...second, personId: `${teamId}-b` },
        ],
      };
      await db((sql) => {
        if (competitive) sql.exec("UPDATE games SET kind=?", kind);
        else sql.exec("UPDATE games SET kind=?,home=NULL,opponent=''", kind);
      });
      const h = await setup(req);
      await h.start();
      await h.step();
      expect((await h.snapshot()).run).toMatchObject({
        job: {
          request: {
            assignment: {
              numbers: [second, first],
            },
          },
        },
      });
      await evictDurableObject(h.stub);
      await db((sql) => {
        sql.exec(
          "UPDATE hone_numbers SET disputed=1 WHERE job=? AND number=18",
          req.id,
        );
      });
      await h.start();
      await h.step();
      const [body] = h.posts();
      expect(body.numbers).toStrictEqual([second]);
      if (competitive) expect(body.jerseyColors).toEqual(colors);
      else expect(body).not.toHaveProperty("jerseyColors");
      expect(JSON.stringify([body, h.host.checkpoint])).not.toContain(
        "personId",
      );
      expect(JSON.stringify(body)).not.toContain(teamId);
      h.host.status = complete(0);
      await h.step();
      expect(h.posts()).toHaveLength(1);
      await closed(h);
    },
  );

  it.each(["scrimmage", "practice"])(
    "uses the Pano master and enforces archive eligibility for a scheduled %s",
    async (kind) => {
      const req = request();
      req.assignment = { expectedSide: "home", numbers: [] };
      req.recording = { ...recording, view: "auto" };
      await db((sql) => {
        sql.exec(
          "UPDATE games SET kind=?,home=NULL,opponent='' WHERE id=?",
          kind,
          req.gameId ?? "",
        );
      });
      const h = await setup(req);
      await launch(h);
      expect(h.posts()[0]).toMatchObject({
        kind,
        recording,
        numbers: [],
        windowSeconds: processingWindow(h.quote) / 1000,
      });
      if (kind === "scrimmage")
        expect(h.posts()[0]).toHaveProperty("archiveFirst", true);
      else expect(h.posts()[0]).not.toHaveProperty("archiveFirst");
      const replay: ReplayManifest = {
        version: 1,
        seconds: 1200,
        lens: [-1, 20, 0.7],
        parts: [
          { start: 0, seconds: 20 },
          { start: 1180, seconds: 20 },
        ],
      };
      const report = { ...complete(), clips: [], highlights: [shot] };
      offerReplay(h, replay, report);
      await h.step();
      const prefix = archivePrefix(guildId, teamId, req.id, true);
      const listings = await db((sql) => gameReplays(sql, actor));
      if (kind === "scrimmage") {
        await checkHighlightAccess(await locateGame(h, skater), [shot]);
        expect(listings).toMatchObject([
          { game: req.gameId, kind: "scrimmage", startsAt, seconds: 1200 },
        ]);
        expect(await (await film.get(`${prefix}index.json`))?.json()).toEqual(
          replay,
        );
      } else {
        expect(listings).toEqual([]);
        expect(replayRequests(h)).toEqual([]);
        expect(await replayKeys(prefix)).toEqual([]);
      }
      await closed(h);
    },
  );

  it.each(["plain", "mapped"])(
    "publishes a %s game upload only after all batches and withdraws the archive",
    async (mode) => {
      const req = request();
      delete req.recording;
      const { h, source } = await launchedUpload(req);
      const mapped = mode === "mapped";
      const replay = manifest(mapped);
      const prefix = archivePrefix(guildId, teamId, req.id, true);
      const files = replay.parts.flatMap((_, i) =>
        mapped ? [`${i}.json`, `${i}.mp4`] : [`${i}.mp4`],
      );
      // An empty highlight selection must not hide the team's own recording.
      const report = complete(0, 0);
      offerReplay(h, replay, report);
      expect(h.posts()[0]).toMatchObject({
        startsAt,
        endsAt: startsAt + 1200,
        downloads: 0,
      });
      for (const next of [4, 8]) {
        await h.step();
        const saved = await h.snapshot();
        expect(saved.run).toMatchObject({ replay: { next, parts: 9, mapped } });
        expect(saved.alarm).not.toBeNull();
        expect(await replayKeys(prefix)).toEqual(
          files.slice(0, mapped ? 2 * next : next),
        );
        expect(await db((sql) => gameReplays(sql, actor))).toEqual([]);
        expect(await h.job()).toMatchObject({
          state: "running",
          heldMicros: h.quote.totalMicros,
        });
        await evictDurableObject(h.stub);
        await h.start();
        expect(await h.snapshot()).toEqual(saved);
      }
      h.host.loseAck = true;
      await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
      const stored = { parts: 9, mapped };
      expect((await h.snapshot()).run).toMatchObject({
        receipt: { action: "complete", replay: stored },
      });
      await evictDurableObject(h.stub);
      await h.step();
      expect(h.posts()).toHaveLength(1);
      expect(replayRequests(h)).toEqual(files.map((f) => `/replay/${f}`));
      expect(h.updates.filter((u) => u.action === "meter")).toHaveLength(1);
      expect(h.updates.at(-1)).toEqual(h.updates.at(-2));
      expect(await film.head(source)).toBeNull();
      expect(await replayKeys(prefix)).toEqual([...files, "index.json"]);
      const index = await film.get(`${prefix}index.json`);
      expect(index?.httpMetadata).toMatchObject({
        contentType: "application/json",
        cacheControl: "private, no-store",
      });
      expect(await index?.json()).toEqual(replay);
      const movie = await film.get(`${prefix}8.mp4`);
      expect(movie?.httpMetadata).toMatchObject({
        contentType: "video/mp4",
        cacheControl: "private, no-store",
      });
      expect(await movie?.text()).toBe("/replay/8.mp4");
      if (mapped) {
        const map = await film.get(`${prefix}8.json`);
        expect(map?.httpMetadata).toMatchObject({
          contentType: "application/json",
          cacheControl: "private, no-store",
        });
        expect(await map?.json()).toEqual(motion(14.04, 8));
      }
      expect(await h.job()).toMatchObject({
        state: "complete",
        heldMicros: 0,
        clips: 0,
        coverage: { ...report.coverage, replay: stored },
      });
      const player = { ...actor, staff: false, personId: `${teamId}-a` };
      const [listing] = await db((sql) => gameReplays(sql, player));
      if (!listing) throw new Error("Missing game replay");
      expect(listing).toMatchObject({
        game: req.gameId,
        startsAt,
        seconds: 1200,
      });
      const locate = () =>
        db((sql) => replayLocation(sql, player, listing.id, () => undefined));
      expect(await locate()).toEqual({
        fullGame: true,
        prefix,
        seconds: 1200,
        expected: stored,
      });
      await checkHighlightAccess(await locate(), []);
      const paid = await balance();
      const paths = await db((sql) => withdraw(sql, actor, req.id));
      expect(await locate()).toBeUndefined();
      expect(await db((sql) => gameReplays(sql, player))).toEqual([]);
      expect(await film.head(`${prefix}index.json`)).not.toBeNull();
      await clearFilm(film, paths);
      expect(await replayKeys(prefix)).toEqual([]);
      expect(await db((sql) => withdraw(sql, actor, req.id))).toEqual([]);
      expect(await h.job()).toMatchObject({
        state: "withdrawn",
        coverage: null,
      });
      expect(await balance()).toEqual(paid);
      await closed(h);
    },
  );

  it.each([
    "oversized movie",
    "oversized map",
    "short map",
    "malformed map",
    "invalid spot",
    "changed manifest",
    "missing manifest",
    "revoked grant",
    "stopped processor",
  ])(
    "settles the confirmed partial debit and removes staged replay on %s",
    async (reason) => {
      const { h, source } = await launchedUpload(request());
      expect(h.quote.downloads).toBe(2);
      const result = complete(1, 1);
      const replay = manifest(true);
      offerReplay(h, replay, result);
      const prefix = archivePrefix(guildId, teamId, h.ticket.id, true);
      const foreign = `${archivePrefix(guildId, "other", h.ticket.id, true)}0.mp4`;
      const clip = clipPath(guildId, teamId, h.ticket.id, "play-0");
      await film.put(foreign, "other team");
      await h.step();
      expect(await film.head(clip)).not.toBeNull();
      expect(await replayKeys(prefix)).toHaveLength(8);
      const usage = {
        processingMicros: h.quote.processingMicros,
        attemptMicros: h.quote.attemptMicros,
        footageMinutes: h.quote.footageMinutes,
        downloads: 1,
        downloadMinutes: 30,
        recordingMicros: 0,
        openaiMicros: result.openaiMicros,
        anthropicMicros: 0,
      };
      expect((await h.snapshot()).run).toMatchObject({
        known: usage,
        replay: { next: 4 },
      });
      await evictDurableObject(h.stub);
      const badMap = "/replay/4.json";
      const badMovie = "/replay/4.mp4";
      switch (reason) {
        case "oversized movie":
          h.host.responses.set(badMovie, () =>
            mediaResponse("x", 64 * 1024 ** 2 + 1),
          );
          break;
        case "oversized map":
          h.host.responses.set(badMap, () =>
            mediaResponse(JSON.stringify(motion(15, 4)), 512 * 1024 + 1),
          );
          break;
        case "short map":
          h.host.responses.set(badMap, () =>
            mediaResponse(JSON.stringify(motion(15, 4).slice(1))),
          );
          break;
        case "malformed map":
          h.host.responses.set(badMap, () => mediaResponse("[malformed]"));
          break;
        case "invalid spot": {
          const ticks = motion(15, 4);
          const spot = ticks[0]?.[4]?.[0];
          if (!spot) throw new Error("Missing test spot");
          spot[1] = 3841;
          h.host.responses.set(badMap, () =>
            mediaResponse(JSON.stringify(ticks)),
          );
          break;
        }
        case "changed manifest":
          replay.parts[0] = { start: 0.25, seconds: 14.75 };
          break;
        case "missing manifest":
          h.host.status = result;
          break;
        case "revoked grant":
          await db((sql) => {
            sql.exec(
              "UPDATE team_hone SET plus_granted=0 WHERE team_id=?",
              teamId,
            );
          });
          break;
        case "stopped processor":
          h.container.running = false;
          break;
      }
      await h.step();
      const extra = replayRequests(h).slice(8);
      if (reason === "oversized movie")
        expect(extra).toEqual([badMap, badMovie]);
      else if (reason.includes("map") || reason === "invalid spot")
        expect(extra).toEqual([badMap]);
      else expect(extra).toEqual([]);
      expect(h.posts()).toHaveLength(1);
      expect(h.updates.at(-1)).toMatchObject({
        action: "failed",
        uncertain: false,
        usage,
      });
      expect(await h.job()).toMatchObject({
        state: "failed",
        clips: 0,
        heldMicros: 0,
        coverage: null,
      });
      expect(await balance()).toMatchObject({ spent: usage, heldMicros: 0 });
      expect(await replayKeys(prefix)).toEqual([]);
      expect(await film.head(clip)).toBeNull();
      expect(await film.head(source)).toBeNull();
      expect(await (await film.get(foreign))?.text()).toBe("other team");
      await closed(h);
    },
  );

  it.each(["unconfirmed side", "unknown", "unclear"])(
    "never retains scout replay for a clip the Workshop discards or marks unclear (%s)",
    async (reason) => {
      const h = await setup(request("medium"));
      await launch(h);
      const result = complete();
      const read = result.clips[0]?.reads[0];
      if (!read) throw new Error("Missing review");
      if (reason === "unconfirmed side") read.sideConfidence = 0.89;
      else if (reason === "unknown") read.observed = null;
      else read.confidence = 0.79;
      offerReplay(
        h,
        { version: 1, seconds: 1200, parts: [{ start: 0, seconds: 15 }] },
        result,
      );
      await h.step();
      const job = await h.job();
      expect(job).toMatchObject({
        state: "complete",
        clips: reason === "unconfirmed side" ? 0 : 1,
        seen: 0,
        heldMicros: 0,
      });
      expect(job?.coverage).not.toHaveProperty("replay");
      const prefix = archivePrefix(guildId, teamId, h.ticket.id, false);
      expect(await replayKeys(prefix)).toEqual([]);
      expect(
        await film.head(clipPath(guildId, teamId, h.ticket.id, "play-0")),
      ).toBeNull();
      expect(
        await film.head(cachePath(guildId, teamId, h.ticket.id)),
      ).toBeNull();
      expect(h.traffic.map((r) => r.path)).toEqual([
        "/status",
        "/run",
        "/status",
      ]);
      await closed(h);
    },
  );

  it.each([
    ["crosses the second start", 56.99, 1],
    ["crosses the first end", 73, 1.01],
    ["exceeds the last window", 180, 4.01],
    ["contains only unreviewed footage", 184, 10],
  ] as const)(
    "refuses an entire scouting archive when one part %s",
    async (_, start, seconds) => {
      const h = await setup(request("deep"));
      await launch(h);
      const result = overlappingReviews();
      offerReplay(
        h,
        {
          version: 1,
          seconds: 1200,
          parts: [
            { start: 0, seconds: 15 },
            { start, seconds },
          ],
        },
        result,
      );
      await h.step();
      expect(replayRequests(h)).toEqual([]);
      expect(await h.job()).toMatchObject({
        state: "failed",
        clips: 0,
        coverage: null,
        heldMicros: 0,
      });
      expect((await balance()).spent).toMatchObject({
        downloads: 2,
        openaiMicros: result.openaiMicros,
        anthropicMicros: 0,
      });
      expect(
        await replayKeys(archivePrefix(guildId, teamId, h.ticket.id, false)),
      ).toEqual([]);
      await closed(h);
    },
  );

  it("shares the exact overlap once while preserving separate scouting grants and expiry", async () => {
    const h = await setup(request("medium"));
    await launch(h);
    const replay: ReplayManifest = {
      version: 1,
      seconds: 1200,
      parts: [
        { start: 0, seconds: 15 },
        { start: 57, seconds: 17 },
        { start: 110, seconds: 15 },
        { start: 164, seconds: 20 },
      ],
    };
    offerReplay(h, replay, overlappingReviews());
    await h.step();
    expect(await h.job()).toMatchObject({
      state: "complete",
      clips: 2,
      seen: 2,
    });
    const prefix = archivePrefix(guildId, teamId, h.ticket.id, false);
    expect(replayRequests(h)).toEqual(
      [0, 1, 2, 3].map((i) => `/replay/${i}.mp4`),
    );
    const locations = (at: number) =>
      db((sql) => {
        const who = { ...actor, now: at };
        const resolve = (id: string) =>
          replayLocation(sql, who, id, () => undefined);
        const clips = sql
          .exec<{ id: string }>(
            "SELECT id FROM hone_clips WHERE job=? ORDER BY at",
            h.ticket.id,
          )
          .toArray();
        return {
          games: gameReplays(sql, who),
          full: resolve(`game-${h.ticket.id}`),
          clips: clips.map((c) => resolve(c.id)),
        };
      });
    expect(await locations(now)).toMatchObject({
      games: [],
      full: undefined,
      clips: [
        { prefix, window: { start: 0, end: 74 } },
        { prefix, window: { start: 57, end: 184 } },
      ],
    });
    expect((await locations(now + 30 * 86400)).clips).toEqual([
      undefined,
      undefined,
    ]);
    const paths = await db((sql) => withdraw(sql, actor, h.ticket.id));
    await clearFilm(film, paths);
    expect(await replayKeys(prefix)).toEqual([]);
    expect(await film.head(cachePath(guildId, teamId, h.ticket.id))).toBeNull();
    await closed(h);
  });

  it.each(["stable", "renumbered"])(
    "keeps only the retained scout window across alarms with %s source indices",
    async (indices) => {
      const h = await setup(request("medium"));
      await launch(h);
      const result = overlappingReviews();
      const [duplicate, chosen] = result.clips;
      if (!duplicate || !chosen) throw new Error("Missing reviews");
      // The same decision appears twice, one second apart. Only the stronger
      // read keeps its window [57, 184), including the shared context.
      Object.assign(duplicate, { start: 105, at: 119, end: 121, score: 80 });
      // Both reviewers saw [105, 121) and [117, 124) before de-duplication.
      result.screening.reviewedSeconds = 19;
      for (const read of duplicate.reads) read.at = duplicate.at;
      const replay: ReplayManifest = {
        version: 1,
        seconds: 1200,
        lens: [0, 20, 0],
        parts: [
          { start: 45, seconds: 12 },
          { start: 57, seconds: 15 },
          { start: 72, seconds: 15 },
          { start: 87, seconds: 15 },
          { start: 110, seconds: 15 },
          { start: 181, seconds: 3 },
        ],
      };
      offerReplay(h, replay, result);
      await h.step();
      expect((await h.snapshot()).run).toMatchObject({
        replay: { next: 4, parts: 5 },
      });
      await evictDurableObject(h.stub);
      const prefix = archivePrefix(guildId, teamId, h.ticket.id, false);
      if (indices === "renumbered") {
        // The retained intervals are identical, but source 4 would now refer
        // to the last part. Never mix two versions of the processor index.
        replay.parts.shift();
        offerReplay(h, replay, result);
        await h.step();
        expect(await h.job()).toMatchObject({ state: "failed", heldMicros: 0 });
        expect(await replayKeys(prefix)).toEqual([]);
        expect(replayRequests(h)).toHaveLength(8);
        await closed(h);
        return;
      }
      await h.step();
      expect(await h.job()).toMatchObject({
        state: "complete",
        clips: 1,
        seen: 1,
        coverage: { replay: { parts: 5, mapped: true } },
      });
      expect(replayRequests(h)).toEqual(
        [1, 2, 3, 4, 5].flatMap((i) => [
          `/replay/${i}.json`,
          `/replay/${i}.mp4`,
        ]),
      );
      expect(await (await film.get(`${prefix}index.json`))?.json()).toEqual({
        ...replay,
        parts: replay.parts.slice(1),
      });
      expect(await (await film.get(`${prefix}0.mp4`))?.text()).toBe(
        "/replay/1.mp4",
      );
      expect(await (await film.get(`${prefix}0.json`))?.json()).toEqual(
        motion(15, 1),
      );
      expect(
        await film.head(clipPath(guildId, teamId, h.ticket.id, duplicate.id)),
      ).toBeNull();
      expect(
        await film.head(clipPath(guildId, teamId, h.ticket.id, chosen.id)),
      ).not.toBeNull();
      expect(
        await film.head(cachePath(guildId, teamId, h.ticket.id)),
      ).toBeNull();
      await closed(h);
    },
  );
});

function overlappingReviews() {
  // Two eligible reads, granting [0, 74) and [57, 184).
  const result = complete(2);
  const second = result.clips[1];
  if (!second) throw new Error("Missing second review");
  Object.assign(second, { start: 117, at: 120, end: 124 });
  for (const read of second.reads) read.at = second.at;
  return result;
}

describe("Hone+ processing costs", () => {
  it("cancels a disabled reservation before starting any container", async () => {
    const h = await setup();
    await h.start();
    await disable();
    await h.step();
    expect(h.container.start).not.toHaveBeenCalled();
    expect(h.traffic).toEqual([]);
    expect(await h.job()).toMatchObject({
      state: "cancelled",
      heldMicros: 0,
      paidMicros: 0,
    });
    await closed(h);
  });
  it("releases the prelaunch hold if the begin reply is lost and access is revoked before redelivery", async () => {
    const h = await setup();
    await h.start();
    // The Workshop committed begin. Eviction lost its reply before the runner
    // could persist a dispatch or launch a container.
    await workshop().honeLifecycle(h.ticket, { action: "begin" });
    expect(await h.job()).toMatchObject({ state: "running" });
    await evictDurableObject(h.stub);
    await disable();
    await h.step();
    expect(h.container.start).not.toHaveBeenCalled();
    expect(h.traffic).toEqual([]);
    expect(await h.job()).toMatchObject({ heldMicros: 0, paidMicros: 0 });
    expect((await balance()).heldMicros).toBe(0);
    await closed(h);
  });

  it.each([
    "team disabled",
    "game duration revised",
    "shortened within the same bin after eviction",
  ])(
    "stops after staging and charges only the started container (%s)",
    async (change) => {
      const req = request();
      const path = await upload(req, "goalie");
      const h = await setup(req);
      await h.start();
      await h.step();
      await h.step();
      if (change === "shortened within the same bin after eviction") {
        await restartBeforeDispatch(h);
        expect((await h.snapshot()).run).toMatchObject({
          job: { quote: { screenWindows: 150 } },
        });
      }
      if (change === "team disabled") await disable();
      else
        await db((sql) => {
          sql.exec(
            "UPDATE games SET ends_at=ends_at+? WHERE id=?",
            change === "game duration revised" ? 1800 : -1,
            req.gameId ?? "",
          );
        });
      await h.step();
      expect(h.posts()).toEqual([]);
      expect(h.updates.map((u) => u.action)).toEqual([
        "begin",
        "wait",
        "check",
        "failed",
      ]);
      expect(h.updates.at(-1)).toMatchObject({
        action: "failed",
        uncertain: false,
        error: "disabled",
      });
      expect(await balance()).toMatchObject({
        heldMicros: 0,
        spent: {
          ...emptyUsage(),
          processingMicros: h.quote.processingMicros,
          attemptMicros: h.quote.attemptMicros,
          footageMinutes: h.quote.footageMinutes,
        },
      });
      expect(await film.head(path)).toBeNull();
      await closed(h);
    },
  );
  it.each(["missing container", "rejected start"])(
    "releases a hold without a running container (%s)",
    async (mode) => {
      const h = await setup();
      if (mode === "missing container") h.host.unavailable = true;
      else
        h.container.start.mockImplementation(() => {
          throw new Error("No instance started");
        });
      await h.start();
      await h.step();
      expect(h.traffic).toEqual([]);
      expect(h.updates.at(-1)).toMatchObject({
        error: mode === "rejected start" ? "stopped" : "expired",
      });
      expect(await h.job()).toMatchObject({
        state: "failed",
        heldMicros: 0,
        paidMicros: 0,
      });
      expect(await balance()).toMatchObject({
        spent: emptyUsage(),
        heldMicros: 0,
      });
      await closed(h);
    },
  );
  it("fails as the service's fault when the container exits as it starts", async () => {
    const h = await setup();
    h.container.start.mockImplementation(() => {});
    await h.start();
    await h.step();
    await h.step();
    expect(h.traffic).toEqual([]);
    expect(h.updates.at(-1)).toMatchObject({
      action: "failed",
      uncertain: false,
      error: "stopped",
      usage: { downloads: 0, downloadMinutes: 0, recordingMicros: 0 },
    });
    expect(await h.job()).toMatchObject({ state: "failed", heldMicros: 0 });
    await closed(h);
  });
  it("logs the processor's failure code and nothing else", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const h = await setup();
    await launch(h);
    h.host.status = failedReview();
    await h.step();
    expect(log.mock.calls).toContainEqual([
      '{"event":"film_review_failed","code":"processing_failed"}',
    ]);
  });
});

describe("Hone+ interrupted submissions", () => {
  for (const withReplay of [false, true]) {
    it.each([undefined, null, 0, "", "false", true, false])(
      `takes the bill of a terminal failure only for explicit false ${withReplay ? "with" : "without"} replay (uncertain=%j)`,
      async (value) => {
        const h = await setup();
        await launch(h);
        const failure = failedReview();
        const confirmed = value === false;
        h.host.held = confirmed ? 0 : 300;
        h.host.status = { ...failure, uncertain: value };
        if (withReplay) {
          // A replay spans two alarms. Restoring its transfer must not turn
          // an unconfirmed bill into a known one.
          h.host.status.replay = manifest(false, 5);
          await h.step();
          expect((await h.snapshot()).run).toMatchObject({
            replay: { next: 4 },
          });
          await evictDurableObject(h.stub);
        }
        await h.step();
        const spentMicros =
          h.quote.processingMicros +
          h.quote.attemptMicros +
          h.quote.recordingMicros +
          failure.openaiMicros +
          h.host.held;
        expect(await balance()).toMatchObject({ heldMicros: 0, spentMicros });
        expect(await h.job()).toMatchObject({
          state: "failed",
          heldMicros: 0,
          paidMicros: spentMicros,
          clips: 0,
          seen: 0,
        });
        expect(h.updates.at(-1)).toMatchObject({
          action: "failed",
          uncertain: false,
          error: confirmed ? failure.error : "delivery",
        });
        expect(!!(await film.head(`${ownPrefix(h)}index.json`))).toBe(
          withReplay,
        );
        await closed(h);
      },
    );
  }

  it.each([
    ["an answer given twice", 700, 300],
    ["what was paid here", 1000, 0],
  ])(
    "settles at the bill it had taken when a later one conflicts, for %s",
    async (_, paid, again) => {
      const h = await setup();
      await launch(h);
      h.host.paid = paid;
      h.host.again = again;
      const failure = { ...failedReview(false), openaiMicros: 1000 };
      // The replay takes a second alarm, by which the bill has changed.
      h.host.status = { ...failure, replay: manifest(false, 5) };
      await h.step();
      expect((await h.snapshot()).run).toMatchObject({
        known: { openaiMicros: 1000 },
      });
      h.host.status.openaiMicros = 900;
      await h.step();
      expect(h.updates.at(-1)).toMatchObject({
        action: "failed",
        uncertain: false,
        usage: { openaiMicros: 1000 },
      });
      expect(await h.job()).toMatchObject({ state: "failed", heldMicros: 0 });
      expect(await balance()).toMatchObject({
        heldMicros: 0,
        spent: { openaiMicros: 1000 },
      });
      await closed(h);
    },
  );

  it("leaves a bill that sank to the operator when it was never paid here", async () => {
    const h = await setup();
    await launch(h);
    h.host.paid = 700;
    h.host.status = {
      ...failedReview(true),
      openaiMicros: 1500,
      replay: manifest(false, 5),
    };
    await h.step();
    h.host.status.openaiMicros = 1400;
    h.host.status.uncertain = false;
    await h.step();
    expect(await h.job()).toMatchObject({
      state: "uncertain",
      heldMicros: h.quote.totalMicros,
    });
    await closed(h);
  });

  it("settles only the confirmed download blocks and model amounts on a known partial failure", async () => {
    const h = await setup();
    await launch(h);
    expect(h.quote.downloads).toBe(2);
    h.host.status = {
      state: "failed",
      error: "no_recording",
      uncertain: false,
      downloads: 1,
      openaiMicros: 125,
    };
    await h.step();
    expect(await h.job()).toMatchObject({ state: "failed", heldMicros: 0 });
    expect((await balance()).spent).toEqual({
      processingMicros: h.quote.processingMicros,
      attemptMicros: h.quote.attemptMicros,
      footageMinutes: h.quote.footageMinutes,
      downloads: 1,
      downloadMinutes: 30,
      recordingMicros: 0,
      openaiMicros: 125,
      anthropicMicros: 0,
    });
    await closed(h);
  });

  it.each([
    "stopped",
    "empty",
    "deadline",
    "lost response",
    "rejected",
    "unknown debit",
    "unknown debit with a higher bill",
    "over OpenAI ceiling",
    "unexpected second provider debit",
    "missing combined debit",
    "fractional debit",
  ])(
    "settles what its questions can have cost and never repeats POST /run after %s",
    async (reason) => {
      const h = await setup();
      if (reason === "lost response") h.host.postStatus = 0;
      if (reason === "rejected") h.host.postStatus = 503;
      // Neither asked anything yet.
      const early = reason === "lost response" || reason === "rejected";
      // The film program counted a question's hold, and its lower price came here later.
      const higher = reason === "unknown debit with a higher bill";
      h.host.paid = 700;
      h.host.held = 300;
      await launch(h);
      expect(h.host.checkpoint).toMatchObject({ launched: true });
      await evictDurableObject(h.stub);
      await h.start();
      if (!early) {
        await h.step();
        expect((await h.snapshot()).run).toMatchObject({ launched: true });
        if (reason === "stopped") h.container.running = false;
        if (reason === "empty") h.host.status = { state: "empty" };
        if (reason === "deadline") vi.setSystemTime((now + 7 * 3600) * 1000);
        if (reason.startsWith("unknown debit"))
          h.host.status = {
            state: "failed",
            uncertain: true,
            error: "no_recording",
            downloads: 1,
            openaiMicros: higher ? 1500 : 0,
          };
        if (reason === "over OpenAI ceiling")
          h.host.status = {
            ...complete(),
            openaiMicros: h.quote.openaiMicros + 1,
          };
        if (reason === "missing combined debit")
          h.host.status = { ...complete(), openaiMicros: undefined };
        if (reason === "fractional debit")
          h.host.status = { ...failedReview(), openaiMicros: 1.5 };
        if (reason === "unexpected second provider debit")
          h.host.status = {
            ...complete(),
            anthropicMicros: h.quote.anthropicMicros + 1,
          };
        await h.step();
      }
      expect(h.container.start).toHaveBeenCalledTimes(1);
      expect(h.posts()).toHaveLength(1);
      const openaiMicros = early ? 0 : higher ? 1500 : 1000;
      const { downloads } = h.quote;
      expect(h.updates.at(-1)).toMatchObject({
        action: "failed",
        uncertain: false,
        usage: { openaiMicros, anthropicMicros: 0, downloads },
      });
      expect(await h.job()).toMatchObject({ state: "failed", heldMicros: 0 });
      expect(await balance()).toMatchObject({
        heldMicros: 0,
        spent: { openaiMicros, downloads },
      });
      await closed(h);
    },
  );
});

describe("Hone+ delivery boundaries", () => {
  it("keeps the original ticket on duplicate start and refuses another team's or server's delivery", async () => {
    const h = await setup();
    await h.start();
    const before = await h.snapshot();
    for (const other of [
      { ...h.ticket, teamId: "other" },
      { ...h.ticket, guildId: "100000000000000007" },
    ]) {
      const foreign = runner(env as Env, other);
      expect(foreign.id.equals(h.stub.id)).toBe(false);
      await foreign.start(other);
      expect(await runDurableObjectAlarm(foreign)).toBe(true);
      expect(await runDurableObjectAlarm(foreign)).toBe(false);
      await h.stub.start(other);
      expect(await h.snapshot()).toEqual(before);
      expect(
        await workshop().honeLifecycle(other, {
          action: "failed",
          uncertain: true,
        }),
      ).toEqual({ state: "missing" });
    }
    expect(await h.job()).toMatchObject({
      state: "reserved",
      heldMicros: h.quote.totalMicros,
    });
    await h.step();
    await h.step();
    h.host.status = complete();
    await h.step();
    expect(h.getByName.mock.calls).toEqual([
      [guildId],
      [guildId],
      [guildId],
      [guildId],
      [guildId],
    ]);
    expect(await h.job()).toMatchObject({ state: "complete" });
    await closed(h);
  });

  it("never stages or deletes a matching upload in another team's bucket prefix", async () => {
    const req = request();
    const path = await upload(req, "rink");
    await film.delete(path);
    const other = uploadPath(guildId, "other", req.feeds[0]?.id ?? "");
    await film.put(other, "other team's upload");
    const h = await setup(req);
    await h.start();
    await h.step();
    await h.step();
    expect(h.traffic.map((r) => r.path)).toEqual(["/status"]);
    expect(h.updates.at(-1)).toMatchObject({
      action: "failed",
      uncertain: false,
      error: "input",
    });
    expect(await h.job()).toMatchObject({
      state: "failed",
      paidMicros: h.quote.processingMicros + h.quote.attemptMicros,
    });
    expect(await (await film.get(other))?.text()).toBe("other team's upload");
    await closed(h);
  });

  it("removes private clips and cache when access is revoked after submission while settling known costs", async () => {
    const h = await setup(request("medium"));
    const foreign = clipPath(guildId, "other", h.ticket.id, "play-0");
    await film.put(foreign, "other team's clip");
    await launch(h);
    await disable();
    h.host.status = complete();
    await h.step();
    expect(h.traffic.slice(-2).map((r) => r.path)).toEqual([
      "/clip/play-0",
      "/cache",
    ]);
    expect(await h.job()).toMatchObject({
      state: "cancelled",
      clips: 0,
      heldMicros: 0,
    });
    expect((await balance()).spent).toMatchObject({
      downloads: 2,
      openaiMicros: 3000,
      anthropicMicros: 0,
    });
    expect(
      await film.head(clipPath(guildId, teamId, h.ticket.id, "play-0")),
    ).toBeNull();
    expect(await film.head(cachePath(guildId, teamId, h.ticket.id))).toBeNull();
    expect(await (await film.get(foreign))?.text()).toBe("other team's clip");
    await closed(h);
  });
});

describe("Recording balance and media delivery", () => {
  const gate = () => (env as Env).HONE_COORDINATOR.getByName("installation");
  it.each(["admitted", "expired"])(
    "keeps queue time separate from funded processing across eviction (%s)",
    async (outcome) => {
      const h = await setup();
      // A hold stored before jobs ran on the standard rates paid for compute,
      // and keeps the window it paid for.
      const quote = {
        ...h.quote,
        processingMicros: 252_432,
        attemptMicros: 75_000,
        totalMicros: h.quote.totalMicros + 327_432,
      };
      delete quote.providerMetered;
      await db((sql) => {
        sql.exec(
          "UPDATE hone_budget_jobs SET held=? WHERE team_id=? AND job_id=?",
          JSON.stringify(quote),
          teamId,
          h.ticket.id,
        );
        sql.exec(
          "UPDATE hone_jobs SET quote=? WHERE id=?",
          JSON.stringify(quote),
          h.ticket.id,
        );
      });
      const blocker = crypto.randomUUID();
      const origin = Date.now();
      const window = processingWindow(quote);
      expect(window).toBe(914_000);
      expect(await gate().enter(blocker, true, origin + 6 * 3600000)).toBe(
        true,
      );
      await h.start();
      await h.step();
      const expires = origin + 10 * 3600000;
      expect((await h.snapshot()).run).toMatchObject({ expires });
      vi.setSystemTime(origin + window + 60000);
      await evictDurableObject(h.stub);
      await evictDurableObject(gate());
      await h.start();
      await h.step();
      const queued = await h.snapshot();
      expect(queued.run).toMatchObject({ expires });
      expect(queued.alarm).toBe(Date.now() + 15000);
      expect(h.traffic).toEqual([]);
      expect(h.container.start).not.toHaveBeenCalled();
      const waits = () => h.updates.filter((u) => u.action === "wait");
      expect(waits()).toEqual([{ action: "wait", waiting: true }]);
      expect(await h.job()).toMatchObject({ state: "running", waiting: true });
      expect(await balance()).toMatchObject({
        heldMicros: quote.totalMicros,
        spentMicros: 0,
      });
      await gate().release(blocker, 0, true);
      await evictDurableObject(h.stub);
      if (outcome === "expired") {
        vi.setSystemTime(expires);
        await h.step();
        expect(h.container.start).not.toHaveBeenCalled();
        expect(await h.job()).toMatchObject({
          state: "failed",
          paidMicros: 0,
          heldMicros: 0,
        });
        expect(h.updates.at(-1)).toEqual({
          action: "failed",
          uncertain: false,
          error: "expired",
          usage: emptyUsage(),
        });
      } else {
        const admitted = Date.now();
        // A restart between the two notes loses this one.
        await runInDurableObject(h.stub, (_, { storage }) => {
          const kept = storage.kv.get<{ waiting?: boolean }>("run");
          if (!kept) throw new Error("No run");
          delete kept.waiting;
          storage.kv.put("run", kept);
        });
        await h.step();
        expect(waits().at(-1)).toEqual({ action: "wait", waiting: false });
        expect(await h.job()).not.toHaveProperty("waiting");
        expect((await h.snapshot()).run).toMatchObject({
          admitted: true,
          deadline: admitted + window,
          started: admitted,
        });
        vi.setSystemTime(admitted + 12345);
        await evictDurableObject(h.stub);
        await h.step();
        expect(h.posts()).toHaveLength(1);
        expect(h.posts()[0]).toMatchObject({
          windowSeconds: window / 1000 - 13,
          archiveFirst: true,
          startsAt,
          endsAt: startsAt + 1200,
        });
        h.host.status = complete();
        await h.step();
        expect(await h.job()).toMatchObject({
          state: "complete",
          heldMicros: 0,
        });
      }
      expect(h.updates.filter((u) => u.action === "begin")).toHaveLength(1);
      await closed(h);
    },
  );

  it("pins the original window if the slot acknowledgement is lost before launch", async () => {
    const h = await setup();
    const origin = Date.now();
    const until = origin + processingWindow(h.quote);
    h.host.coordinator = {
      getByName: () => ({
        enter: async (key: string, recording: boolean, deadline: number) => {
          if (!(await gate().enter(key, recording, deadline)))
            throw new Error("Slot refused");
          throw new Error("Lost slot receipt");
        },
      }),
    } as unknown as Env["HONE_COORDINATOR"];
    await h.start();
    await expect(h.step()).rejects.toThrow("Lost slot receipt");
    expect((await h.snapshot()).run).toMatchObject({ deadline: until });
    expect(h.container.start).not.toHaveBeenCalled();
    await evictDurableObject(h.stub);
    await evictDurableObject(gate());
    h.host.coordinator = (env as Env).HONE_COORDINATOR;
    vi.setSystemTime(origin + 90000);
    await h.step();
    expect((await h.snapshot()).run).toMatchObject({
      admitted: true,
      deadline: until,
    });
    await h.step();
    expect(h.posts()[0]).toMatchObject({
      windowSeconds: (until - Date.now()) / 1000,
    });
    h.host.status = complete();
    await h.step();
    expect(h.posts()).toHaveLength(1);
    expect(await h.job()).toMatchObject({ state: "complete", heldMicros: 0 });
    await closed(h);
  });

  const offer = {
    state: "recording",
    key: "ticket1",
    venue: "11",
    surface: "22",
    view: "pano",
    blocks: [startsAt - 1200, startsAt + 600],
  };
  it.each(["prelaunch", "new recording", "complete", "failed", "revoked"])(
    "allows only authorized replay delivery after Pacific month rollover (%s)",
    async (phase) => {
      const midnight = Date.UTC(2030, 1, 1, 8);
      vi.setSystemTime(midnight - 1000);
      const h = await setup();
      expect(h.quote.month).toBe("2030-01");
      expect(
        await workshop().honeLifecycle(h.ticket, {
          action: "check",
          delivery: true,
        }),
      ).toEqual({
        state: "reserved",
        allowed: false,
        revision: expect.any(String),
      });
      await h.start();
      await h.step();
      if (phase !== "prelaunch") await h.step();
      await evictDurableObject(h.stub);
      vi.setSystemTime(midnight);
      if (phase === "prelaunch") {
        await h.step();
        expect(h.posts()).toEqual([]);
        expect(h.updates).toMatchObject([
          { action: "begin" },
          { action: "wait", waiting: false },
          { action: "check" },
          { action: "failed", error: "disabled" },
        ]);
      } else if (phase === "new recording") {
        h.host.status = offer;
        await h.step();
        expect(h.posts().at(-1)).toEqual({ key: offer.key, allow: false });
        h.host.status = {
          ...failedReview(),
          downloads: 0,
          openaiMicros: 0,
          error: "recording_conflict",
        };
        await h.step();
      } else {
        await stageMaster(h, manifest(false, 2));
        await evictDurableObject(h.stub);
        if (phase === "revoked") await disable();
        offerReplay(
          h,
          manifest(true, 2),
          phase === "failed" ? failedReview() : complete(0),
        );
        await h.step();
        const next = { ...actor, now: midnight / 1000 };
        if (phase === "revoked") {
          expect(await locateGame(h, next)).toBeUndefined();
          expect(await replayKeys(ownPrefix(h))).toEqual([]);
        } else {
          const location = await locateGame(h, next);
          expect(location).toEqual({
            fullGame: true,
            ...(phase === "failed" && { replayOnly: true }),
            prefix: ownPrefix(h),
            seconds: 1200,
            expected: { parts: 2, mapped: true },
          });
          await checkHighlightAccess(
            location,
            phase === "failed" ? undefined : [],
          );
          expect(await h.job()).toMatchObject({ state: phase, heldMicros: 0 });
        }
      }
      const checks = h.updates.filter((u) => u.action === "check");
      const delivered = phase !== "prelaunch" && phase !== "new recording";
      expect(checks).toEqual([
        { action: "check" },
        ...(phase === "new recording" ? [{ action: "check" }] : []),
        ...(delivered
          ? [
              { action: "check", delivery: true },
              { action: "check", delivery: true },
            ]
          : []),
      ]);
      expect(await balance()).toMatchObject({
        heldMicros: 0,
        spent: {
          downloads: delivered ? 2 : 0,
          openaiMicros: phase === "failed" ? 1200 : delivered ? 200 : 0,
          anthropicMicros: 0,
          processingMicros: h.quote.processingMicros,
        },
      });
      const nextMonth = await db((sql) =>
        getBudget(sql, teamId, midnight / 1000),
      );
      expect(nextMonth).toMatchObject({
        month: "2030-02",
        spentMicros: 0,
        heldMicros: 0,
      });
      await closed(h);
    },
  );

  it("claims the half hours of a camera whose clock is not ours", () => {
    // A game of an hour: its recordings begin some seconds early or late.
    const claim = (...blocks: number[]) =>
      canonicalBlocks(
        {
          guildId,
          teamId: "team",
          startsAt: 3600,
          endsAt: 7200,
          request: { recording: { view: "auto" } },
          quote: { downloads: 2 },
        } as unknown as Dispatch,
        {
          state: "recording",
          key: "key",
          venue: "1",
          surface: "2",
          view: "auto",
          blocks,
        },
      );
    // Early: the film ends inside the game, and the first recording ran over its half hour.
    expect(claim(3593, 5394)).toHaveLength(2);
    expect(claim(3570, 5370)).toHaveLength(2);
    // Late: the film begins inside the game.
    expect(claim(3605, 5405)).toHaveLength(2);
    expect(claim(3630, 5430)).toHaveLength(2);
    expect(claim(3569, 5370)).toEqual([]);
    expect(claim(3631, 5430)).toEqual([]);
    expect(claim(3570, 5401)).toEqual([]);
    expect(claim(3600)).toEqual([]);
  });

  it("claims a rink half hour for one team at a time, not for every team", () => {
    const claim = (teamId: string, recordOnly?: true) =>
      canonicalBlocks(
        {
          guildId,
          teamId,
          startsAt: 1800,
          endsAt: 3000,
          request: { recording: { view: "auto" }, recordOnly },
          quote: { downloads: 1 },
        } as unknown as Dispatch,
        {
          state: "recording",
          key: "key",
          venue: "1",
          surface: "2",
          view: "auto",
          blocks: [1800],
        },
      );
    expect(claim("first")).toHaveLength(1);
    expect(claim("first")).toEqual(claim("first"));
    expect(claim("second")).not.toEqual(claim("first"));
    // A reading for its record alone is in no review's way, and no review's
    // claim changed when it came.
    expect(claim("first", true)).not.toEqual(claim("first"));
    expect(claim("first")).toEqual([
      sha256Hex(
        new TextEncoder().encode(
          JSON.stringify([guildId, "first", 1, 2, "auto", 1800]),
        ),
      ),
    ]);
  });

  it("admits one buyer per subscription, keeps an uncertain half hour across restarts and refunds only confirmed unused blocks", async () => {
    const g = gate(),
      until = Date.now() + 30000;
    const first = crypto.randomUUID(),
      second = crypto.randomUUID();
    const pair = ["a".repeat(64), "b".repeat(64)];
    expect(
      await Promise.all([
        g.enter(first, true, until),
        g.enter(second, true, until),
      ]),
    ).toEqual([true, false]);
    expect(await g.enter("upload", false, until)).toBe(true);
    expect(await g.enter("third", false, until)).toBe(false);
    await g.release("third", null, true);
    expect(await g.authorize(first, pair)).toBe(true);
    await evictDurableObject(g);
    expect(await g.authorize(first, pair)).toBe(true);
    expect(await g.authorize(first, pair.slice(0, 1))).toBe(false);
    await g.release(first, 1, true);
    expect(await g.enter(second, true, until)).toBe(true);
    expect(await g.authorize(second, pair)).toBe(false);
    expect(await g.authorize(second, pair.slice(1))).toBe(true);
    await g.release(second, null, true);
    // A lost response must not turn a pending block into a free retry.
    await evictDurableObject(g);
    const other = crypto.randomUUID();
    expect(await g.enter(other, true, until)).toBe(true);
    expect(await g.authorize(other, pair.slice(1))).toBe(false);
    expect(await g.authorize(other, pair.slice(0, 1))).toBe(false);
    await g.release(other, 0, true);
  });
  it("lets the job that waited longest in first and forgets one that left", async () => {
    const g = gate(),
      until = Date.now() + 600000;
    const enter = (key: string, recording = true) =>
      g.enter(key, recording, until);
    // An upload works beside a recording.
    expect(await enter("working")).toBe(true);
    expect(await enter("upload", false)).toBe(true);
    for (const key of ["oldest", "newest"])
      expect(await enter(key)).toBe(false);
    // Asking again keeps a job's place.
    expect(await enter("oldest")).toBe(false);
    await evictDurableObject(g);
    await g.release("working", 0, true);
    expect(await enter("newest")).toBe(false);
    expect(await enter("oldest")).toBe(true);
    await g.release("oldest", 0, true);
    // One that stopped asking does not hold the others up.
    expect(await enter("next")).toBe(false);
    vi.setSystemTime(Date.now() + 120001);
    expect(await enter("next")).toBe(true);
    await g.release("next", 0, true);
    await g.release("upload", null, true);
  });
  it.each([
    ["before the last deploy", undefined, "complete"],
    ["of the form before", filmProtocol - 1, "complete"],
    ["of this form", filmProtocol, "complete"],
    ["of an unknown form", filmProtocol + 1, "failed"],
  ])("collects a finished answer %s", async (_, protocol, state) => {
    const h = await setup();
    await launch(h);
    h.host.status = { ...complete(), ...(protocol && { protocol }) };
    await h.step();
    expect(await h.job()).toMatchObject({ state });
    await closed(h);
  });
  it("checks provider ids and exact UTC half hours again before authorizing any download", async () => {
    const h = await setup();
    await launch(h);
    h.host.status = offer;
    await h.step();
    expect(h.posts().at(-1)).toEqual({ key: offer.key, allow: true });
    await evictDurableObject(h.stub);
    await h.step();
    expect(h.posts().at(-1)).toEqual({ key: offer.key, allow: true });
    h.host.status = { state: "running", downloads: 2 };
    await h.step();
    expect(h.updates.at(-1)).toMatchObject({
      action: "meter",
      usage: { downloads: 2, downloadMinutes: 60 },
    });
    const other = crypto.randomUUID();
    expect(await gate().enter(other, true, Date.now() + 20000)).toBe(true);
    await gate().release(other, null, true);
    h.host.status = complete();
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", heldMicros: 0 });
    await closed(h);
  });
  it("denies an extra block even if a remote quote asks for it", async () => {
    const h = await setup();
    await launch(h);
    h.host.status = { ...offer, blocks: [startsAt - 1800, ...offer.blocks] };
    await h.step();
    expect(h.posts().at(-1)).toEqual({ key: offer.key, allow: false });
    h.host.status = {
      state: "failed",
      error: "recording_conflict",
      uncertain: false,
      downloads: 0,
      openaiMicros: 0,
    };
    await h.step();
    expect((await balance()).spent.downloads).toBe(0);
    await closed(h);
  });
  it("settles confirmed costs after private clip writes fail for the whole hand-in time", async () => {
    const h = await setup();
    await launch(h);
    const result = complete();
    h.host.status = result;
    const put = vi.fn(async () => {
      throw new Error("clip write");
    });
    h.host.film = {
      put,
      delete: film.delete.bind(film),
    } as unknown as R2Bucket;
    for (const retry of [1, 2, 3]) {
      await h.step();
      expect(put).toHaveBeenCalledTimes(retry);
      expect((await h.snapshot()).run).toMatchObject({
        deliveryRetries: retry,
        received: 0,
      });
      expect((await balance()).heldMicros).toBe(h.quote.totalMicros);
      await evictDurableObject(h.stub);
    }
    const { run } = await h.snapshot();
    vi.setSystemTime((run as { deadline: number }).deadline - 1);
    await h.step();
    expect(put).toHaveBeenCalledTimes(4);
    expect(h.posts()).toHaveLength(1);
    const charged = await balance();
    expect(charged.heldMicros).toBe(0);
    expect(charged.spent).toMatchObject({
      downloads: 2,
      openaiMicros: result.openaiMicros,
      anthropicMicros: 0,
    });
    expect(await h.job()).toMatchObject({ state: "failed", clips: 0 });
    expect(h.updates.map((x) => x.action)).toEqual([
      "begin",
      "wait",
      "check",
      "meter",
      "failed",
    ]);
    await closed(h);
  });
});

describe("Still pictures", () => {
  // The only play of `complete` runs from 7 to 14 seconds.
  const clipKey = (h: Harness, id = "play-0", ext = "stills") =>
    clipPath(guildId, teamId, h.ticket.id, id).replace(/mp4$/, ext);
  const rows = (h: Harness) =>
    db((sql) =>
      sql
        .exec<{ source: string; stills: string | null }>(
          "SELECT source,stills FROM hone_clips WHERE job=? ORDER BY source",
          h.ticket.id,
        )
        .toArray()
        .map((r) => [r.source, r.stills && JSON.parse(r.stills)]),
    );
  const asked = (h: Harness) =>
    h.traffic.filter((t) => t.path.startsWith("/stills/")).map((t) => t.path);
  const small: Still[] = [
    [10, "s", 0, 4],
    [10, "l", 4, 4],
  ];
  const pictured = (count = 1) => {
    const result = complete(count);
    for (const clip of result.clips) clip.stills = [[clip.at, "s", 0, 8]];
    return result;
  };
  const offer = (h: Harness, path: string, body = "pictures") =>
    h.host.responses.set(path, () => mediaResponse(body));

  it("keeps stills with the film across eviction and repeated delivery, and takes them back with it", async () => {
    const h = await setup();
    await launch(h);
    await stageMaster(h, manifest(false, 2));
    const result = { ...complete(), highlights: [shot], stills: small };
    for (const clip of result.clips.slice(0, 1)) clip.stills = small;
    offerReplay(h, manifest(true, 2), result);
    offer(h, "/stills/play-0");
    offer(h, "/stills/replay");
    h.host.responses.set(
      "/replay/1.json",
      () => new Response(null, { status: 503 }),
    );
    await h.step();
    // Film and clip stills are stored; the game's are not yet.
    expect((await h.snapshot()).run).toMatchObject({
      pictured: ["play-0"],
      stored: expect.arrayContaining([clipKey(h)]),
    });
    const prefix = ownPrefix(h);
    expect(await film.head(`${prefix}stills.bin`)).toBeNull();
    await evictDurableObject(h.stub);
    offerReplay(h, manifest(true, 2), result);
    h.host.loseAck = true;
    await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
    await evictDurableObject(h.stub);
    await h.step();
    expect(asked(h)).toEqual(["/stills/play-0", "/stills/replay"]);
    expect(await rows(h)).toEqual([["play-0", small]]);
    expect(await (await film.get(clipKey(h)))?.text()).toBe("pictures");
    expect(await (await film.get(`${prefix}stills.json`))?.json()).toEqual(
      small,
    );
    expect(await (await film.get(`${prefix}stills.bin`))?.text()).toBe(
      "pictures",
    );
    await closed(h);
    await clearFilm(film, await db((sql) => withdraw(sql, actor, h.ticket.id)));
    expect(await film.head(clipKey(h))).toBeNull();
    expect(await film.head(clipKey(h, "play-0", "mp4"))).toBeNull();
    expect(await replayKeys(prefix)).toEqual([]);
  });

  const over = (size: "s" | "l", bytes: number) => ({
    stills: [[10, size, 0, bytes]] as Still[],
    body: "x".repeat(bytes),
  });
  it.each([
    ["no stills", { stills: undefined, body: "pictures" }],
    ["a small picture over its limit", over("s", 64 * 1024 + 1)],
    ["a large picture over its limit", over("l", 512 * 1024 + 1)],
    ["entries past the end", { stills: small, body: "short" }],
    [
      "a time outside the clip",
      { stills: [[60, "s", 0, 8]] as Still[], body: "pictures" },
    ],
    ["no file", { stills: small, body: undefined }],
  ])("completes the review without a pack: %s", async (_, pack) => {
    const h = await setup();
    await launch(h);
    const result = complete();
    for (const clip of result.clips.slice(0, 1)) clip.stills = pack.stills;
    h.host.status = result;
    h.host.responses.set("/stills/play-0", () =>
      pack.body === undefined
        ? new Response(null, { status: 404 })
        : mediaResponse(pack.body),
    );
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    expect(await rows(h)).toEqual([["play-0", null]]);
    expect(await film.head(clipKey(h))).toBeNull();
    expect(asked(h)).toHaveLength(pack.stills ? 1 : 0);
    await closed(h);
  });

  it("drops only the game pack when one of its pictures is over its limit", async () => {
    const h = await setup();
    await launch(h);
    await stageMaster(h, manifest(false, 2));
    const big = over("l", 512 * 1024 + 1);
    const result = { ...complete(), highlights: [shot], stills: big.stills };
    offerReplay(h, manifest(true, 2), result);
    offer(h, "/stills/replay", big.body);
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    expect(asked(h)).toEqual(["/stills/replay"]);
    const stored = await replayKeys(ownPrefix(h));
    expect(stored).toContain("highlights.json");
    expect(stored.filter((k) => k.startsWith("stills"))).toEqual([]);
    await closed(h);
  });

  it("waits for a broken pack once", async () => {
    const h = await setup();
    await launch(h);
    h.host.status = pictured(2);
    h.host.responses.set("/stills/play-0", () => {
      throw new DOMException("The operation timed out", "TimeoutError");
    });
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 2 });
    expect(asked(h)).toEqual(["/stills/play-0"]);
    expect(await rows(h)).toEqual([
      ["play-0", null],
      ["play-1", null],
    ]);
    await closed(h);
  });

  it("leaves no stills behind a review that fails after storing them", async () => {
    const h = await setup();
    await launch(h);
    h.host.status = pictured(2);
    offer(h, "/stills/play-0");
    h.host.responses.set(
      "/clip/play-1",
      () => new Response(null, { status: 503 }),
    );
    await h.step();
    expect(await film.head(clipKey(h))).not.toBeNull();
    await evictDurableObject(h.stub);
    const { run } = await h.snapshot();
    vi.setSystemTime((run as { deadline: number }).deadline - 1);
    await h.step();
    expect(await h.job()).toMatchObject({ state: "failed", clips: 0 });
    expect(await film.head(clipKey(h))).toBeNull();
    expect(await film.head(clipKey(h, "play-0", "mp4"))).toBeNull();
    await closed(h);
  });
});

describe("What made a review", () => {
  const hash = (c: string) => c.repeat(64);
  const versions = {
    finder: hash("a"),
    numbers: hash("b"),
    prompts: hash("c"),
    topics: hash("d"),
    rules: hash("e"),
    reader: "gpt-6.2-sol",
    checker: "gpt-6.1-terra",
  };
  const clipId = "rink-1-10000-0123456789abcdef";
  const table = (row: unknown[] = [clipId, "t1-4", 0, 2.5, 9, "home", null]) =>
    JSON.stringify({
      format: 1,
      part: "clip-tracks",
      columns: "clip track first last seen side color".split(" "),
      rows: [row],
    });
  const entry = (body: string, name = "clip-tracks-0") => ({
    name,
    bytes: body.length,
    sha256: sha256Hex(new TextEncoder().encode(body)),
  });
  const asked = (h: Harness) =>
    h.traffic.filter((t) => t.path.startsWith("/evidence/")).map((t) => t.path);
  const kept = async (h: Harness) =>
    (await replayKeys(ownPrefix(h))).filter((k) => k.startsWith("evidence/"));
  const receipt = (h: Harness) => {
    const done = h.updates.findLast((u) => u.action === "complete");
    return done?.action === "complete" ? done.receipt : undefined;
  };
  const run = (h: Harness) =>
    db(
      (sql) =>
        sql
          .exec("SELECT * FROM hone_runs WHERE job=?", h.ticket.id)
          .toArray()[0],
    );
  const offer = (h: Harness, evidence: unknown, body?: string) => {
    h.host.status = {
      ...complete(),
      versions,
      evidence,
    } as typeof h.host.status;
    if (body !== undefined)
      h.host.responses.set("/evidence/clip-tracks-0", () =>
        mediaResponse(body),
      );
  };

  it("lets the review go when the evidence takes too long, and writes none of it late", async () => {
    const h = await setup();
    await launch(h);
    const body = table();
    offer(h, [entry(body)], body);
    const late = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
      ms === 2 * stillsWait ? late.signal : new AbortController().signal,
    );
    h.host.responses.set(
      "/evidence/clip-tracks-0",
      () =>
        new Response(
          new ReadableStream({
            pull(c) {
              late.abort();
              // It arrives while the review is still on its way out: the hash
              // of it is taken after the wait has ended.
              c.enqueue(new TextEncoder().encode(body));
              c.close();
            },
          }),
          { headers: { "Content-Length": String(body.length) } },
        ),
    );
    const put = vi.spyOn(film, "put");
    await h.step();
    expect(receipt(h)).toMatchObject({ evidence: "missing" });
    expect(put.mock.calls.filter(([k]) => k.includes("/evidence/"))).toEqual(
      [],
    );
    put.mockRestore();
    expect(await kept(h)).toEqual([]);
    await closed(h);
  });

  it("lets the review go when deleting half an evidence set hangs", async () => {
    const h = await setup();
    await launch(h);
    const body = table();
    offer(h, [entry(body), entry(body, "clip-tracks-1")], body);
    h.host.responses.set("/evidence/clip-tracks-1", () =>
      mediaResponse("not the table"),
    );
    let last = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const one = new AbortController();
      if (ms === storeWait) last = one;
      return one.signal;
    });
    const remove = vi.spyOn(film, "delete").mockImplementationOnce(() => {
      queueMicrotask(() => last.abort());
      return new Promise<void>(() => {});
    });
    await h.step();
    expect(remove.mock.calls[0]?.[0]).toEqual([
      expect.stringContaining("evidence/clip-tracks-0.json"),
    ]);
    remove.mockRestore();
    expect(receipt(h)).toMatchObject({ evidence: "missing" });
    await closed(h);
  });

  it("keeps the versions and the evidence with the film across eviction, and takes them back with it", async () => {
    const h = await setup();
    await launch(h);
    const body = table();
    offer(h, [entry(body)], body);
    h.host.loseAck = true;
    await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
    await evictDurableObject(h.stub);
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    expect(asked(h)).toEqual(["/evidence/clip-tracks-0"]);
    expect(await kept(h)).toEqual(["evidence/clip-tracks-0.json"]);
    expect(receipt(h)).toMatchObject({
      versions,
      settings: expect.stringMatching(/^[0-9a-f]{64}$/),
      evidence: "stored",
      files: 1,
      bytes: body.length,
      digest: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    const saved = receipt(h);
    expect(await run(h)).toEqual({
      job: h.ticket.id,
      mode: "film",
      kind: "game",
      versions: JSON.stringify(versions),
      settings: saved?.settings,
      commit_sha: null,
      seconds: saved?.seconds,
      evidence: "stored",
      files: 1,
      bytes: body.length,
      digest: saved?.digest,
      at: expect.any(Number),
      expires: null,
    });
    await closed(h);
    await clearFilm(film, await db((sql) => withdraw(sql, actor, h.ticket.id)));
    await runInDurableObject(workshop(), (_, ctx) =>
      drainReplayCleanup(ctx.storage, film, guildId),
    );
    expect(await kept(h)).toEqual([]);
    expect(await run(h)).toBeUndefined();
  });

  const body = table();
  type Refused = { evidence: unknown; sent: string | undefined; asks: number };
  const refused = (
    evidence: unknown,
    sent: string | undefined,
    asks: number,
  ): Refused => ({ evidence, sent, asks });
  it.each<[string, Refused]>([
    ["no list", refused(undefined, undefined, 0)],
    [
      "too many files",
      refused(
        Array.from({ length: 33 }, (_, i) => entry(body, `tracks-${i}`)),
        undefined,
        0,
      ),
    ],
    [
      "a file over its limit",
      refused([{ ...entry(body), bytes: 512 * 1024 + 1 }], undefined, 0),
    ],
    ["a path for a name", refused([entry(body, "../film")], undefined, 0)],
    [
      "an unknown field",
      refused([{ ...entry(body), path: "x" }], undefined, 0),
    ],
    ["the same file twice", refused([entry(body), entry(body)], undefined, 0)],
    ["another size", refused([entry(body)], `${body} `, 1)],
    ["other content", refused([entry(body)], body.replace("12", "13"), 1)],
    [
      "a missing file",
      refused([entry(body), entry(body, "tracks-0")], body, 2),
    ],
    ...(
      [
        ["an account id", ["123456789012345678"]],
        ["words in a number's place", [clipId, "t1-4", "someone"]],
        ["a sentence", [clipId, "a b"]],
        ["a name for a clip", ["Shoresy"]],
        ["a name for a track", [clipId, "Shoresy"]],
      ] as const
    ).map(([name, row]) => {
      const bad = table([...row, ...Array(8 - row.length).fill(null)]);
      return [name, refused([entry(bad)], bad, 1)] as [string, Refused];
    }),
  ])("publishes the review without evidence: %s", async (_, bad) => {
    const h = await setup();
    await launch(h);
    offer(h, bad.evidence, bad.sent);
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    expect(receipt(h)).toMatchObject({
      versions,
      evidence: "missing",
      files: 0,
      bytes: 0,
      digest: null,
    });
    expect(await run(h)).toMatchObject({
      versions: JSON.stringify(versions),
      evidence: "missing",
      files: 0,
      digest: null,
    });
    expect(asked(h)).toHaveLength(bad.asks);
    expect(await kept(h)).toEqual([]);
    await closed(h);
  });

  it("keeps only the checked rows of a file that has them twice", async () => {
    const h = await setup();
    await launch(h);
    const clean = table();
    const body = clean.replace('"rows"', '"rows":[["Shoresy, 12"]],"rows"');
    offer(h, [entry(body)], body);
    await h.step();
    const saved = await film.get(`${ownPrefix(h)}evidence/clip-tracks-0.json`);
    expect(await saved?.text()).toBe(clean);
    expect(await run(h)).toMatchObject({
      evidence: "stored",
      bytes: clean.length,
      digest: sha256Hex(
        new TextEncoder().encode(
          JSON.stringify([["clip-tracks-0", entry(clean).sha256]]),
        ),
      ),
    });
    await closed(h);
  });

  it.each(["before the review", "while it runs"])(
    "keeps no evidence with a player forgotten %s",
    async (when) => {
      // Forgetting writes its audit row in the directory, and the alarm clears the files.
      const { WORKSHOPS, HONE_FILM } = env as Env;
      await runInDurableObject(workshop(), (instance, { storage }) => {
        Object.assign(instance, { env: { ...runtime, WORKSHOPS, HONE_FILM } });
        storage.kv.delete("member-sync");
      });
      const forget = async () =>
        workshop().platformForget(
          skater.personId ?? "",
          userId,
          await workshop().platformForgetLook(skater.personId ?? ""),
        );
      const req = request();
      if (when === "before the review") {
        // Only an earlier try at the game named them.
        await db((sql) => {
          sql.exec(
            `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
             VALUES('earlier',?,'private-game','["earlier"]','own','game',?,'failed',1,1,?,'t','x','Us','Them','away','{}','{}',0)`,
            teamId,
            userId,
            startsAt,
          );
          sql.exec(
            "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES('earlier',18,?,0)",
            skater.personId,
          );
        });
        await forget();
        if (req.assignment) req.assignment.numbers = [];
      }
      const h = await setup(req);
      await launch(h);
      if (when === "while it runs") await forget();
      const body = table();
      offer(h, [entry(body)], body);
      await h.step();
      expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
      expect(asked(h)).toHaveLength(1);
      expect(await run(h)).toMatchObject({
        evidence: "none",
        files: 0,
        bytes: 0,
        digest: null,
      });
      // The review's own reply sets the wake that clears the files.
      await runDurableObjectAlarm(workshop());
      await vi.waitFor(async () => expect(await kept(h)).toEqual([]));
      await closed(h);
    },
  );

  it.each([
    ["another list", { evidence: [entry(table(), "clip-tracks-1")] }],
    ["a list it does not take", { evidence: [{ name: "Shoresy" }] }],
    ["neither list nor versions", { evidence: undefined, versions: undefined }],
  ])("publishes a review whose restart finds %s", async (_, later) => {
    const h = await setup(request("medium"));
    await launch(h);
    const result = { ...complete(10), versions, evidence: [entry(table())] };
    h.host.status = result;
    await h.step();
    // What a try leaves that was cut off after it wrote a file.
    const key = `${evidencePrefix(guildId, teamId, h.ticket.id, false)}clip-tracks-0.json`;
    await film.put(key, table());
    await runInDurableObject(h.stub, (_, { storage }) => {
      const run = storage.kv.get<{ stored: string[] }>("run");
      run?.stored.push(key);
      storage.kv.put("run", run);
    });
    await evictDurableObject(h.stub);
    h.host.status = { ...result, ...later };
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 10 });
    expect(asked(h)).toEqual([]);
    expect(await run(h)).toMatchObject({ evidence: "missing", files: 0 });
    expect(await film.head(key)).toBeNull();
    await closed(h);
  });

  it("publishes a review of a game whose lineup cannot be read", async () => {
    const h = await setup();
    await launch(h);
    await db((sql) => {
      sql.exec(
        `INSERT INTO rosters(game_id,state,published_slots,updated_at) VALUES('private-game','published','[',1)
         ON CONFLICT(game_id) DO UPDATE SET state='published',published_slots='['`,
      );
    });
    const body = table();
    offer(h, [entry(body)], body);
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    expect(await run(h)).toMatchObject({ evidence: "stored" });
    await closed(h);
  });

  it("publishes a review that kept no evidence or sent unknown versions", async () => {
    const h = await setup();
    await launch(h);
    h.host.status = {
      ...complete(),
      versions: { ...versions, rules: "yesterday's" },
      evidence: [],
    } as typeof h.host.status;
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    expect(receipt(h)).toMatchObject({ versions: null, evidence: "none" });
    expect(await run(h)).toMatchObject({ versions: null, evidence: "none" });
    await closed(h);
  });
});

describe("Film writes that land late", () => {
  const listed = () =>
    film.list().then(({ objects }) => objects.map((o) => o.key).sort());
  const stored = <T>(h: Harness, read: (kv: SyncKvStorage) => T) =>
    runInDurableObject(h.stub, (_, { storage }) => read(storage.kv));
  const noted = (h: Harness) =>
    stored(h, (kv) => kv.get<{ keys: string[] }>("late")?.keys);
  const stop = (h: Harness) =>
    runInDurableObject(h.stub, (instance) => instance.stop());
  /** The bucket takes every byte of one file and never answers: the write is
   * given up at its limit, and lands when `land` is called. */
  function hang(h: Harness, chosen: (key: string) => boolean) {
    let limit = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
      limit = new AbortController();
      return limit.signal;
    });
    const late = { key: "", land: async (): Promise<unknown> => undefined };
    h.host.film = {
      get: film.get.bind(film),
      delete: film.delete.bind(film),
      put: (key: string, data: ReadableStream, options?: R2PutOptions) => {
        if (late.key || !chosen(key)) return film.put(key, data, options);
        const bytes = new Response(data).arrayBuffer();
        late.key = key;
        late.land = async () => film.put(key, await bytes, options);
        // The write's limit is made as soon as this returns.
        queueMicrotask(() => limit.abort());
        return new Promise(() => {});
      },
    } as unknown as R2Bucket;
    return late;
  }
  async function hungClip() {
    const { h } = await launchedUpload(request("medium"));
    h.host.status = complete();
    return { h, late: hang(h, (key) => key.startsWith("clips/")) };
  }
  async function hungMap() {
    const h = await setup();
    await launch(h);
    await stageMaster(h, manifest(false, 2));
    const result = { ...complete(), highlights: [shot] };
    offerReplay(h, manifest(true, 2), result);
    return { h, late: hang(h, (key) => key === `${ownPrefix(h)}1.json`) };
  }

  it.each([
    ["a clip", "switched off", hungClip],
    ["a clip", "stopped", hungClip],
    ["a map of the replay", "switched off", hungMap],
    ["a map of the replay", "stopped", hungMap],
  ])("clears %s that lands after the job is %s", async (_, ending, hung) => {
    const { h, late } = await hung();
    await h.step();
    expect((await h.snapshot()).run).toMatchObject({ deliveryRetries: 1 });
    // Another job of the same team.
    const other = [
      clipPath(guildId, teamId, "other-job", "play-0"),
      `${archivePrefix(guildId, teamId, "other-job", true)}1.json`,
    ];
    for (const key of other) await film.put(key, "kept");
    if (ending === "stopped") await stop(h);
    else {
      await disable();
      await h.step();
    }
    const ended = await listed();
    expect(ended).toEqual(expect.arrayContaining(other));
    expect(ended).not.toContain(late.key);
    // One name for each file, however often the job is stopped.
    const note = await noted(h);
    expect(note).toContain(late.key);
    expect(new Set(note).size).toBe(note?.length);
    if (ending === "stopped") {
      await stop(h);
      expect(await noted(h)).toEqual(note);
    }

    await late.land();
    expect(await film.head(late.key)).not.toBeNull();
    await evictDurableObject(h.stub);
    const queue = vi.fn();
    h.host.coordinator = {
      getByName: queue,
    } as unknown as typeof h.host.coordinator;
    const asked = [h.updates.length, h.traffic.length];
    await h.start();
    vi.setSystemTime(Date.now() + lateWait);
    await h.step();
    expect(await listed()).toEqual(ended);
    expect([h.updates.length, h.traffic.length]).toEqual(asked);
    expect(queue).not.toHaveBeenCalled();
    expect(await h.snapshot()).toEqual({
      alarm: null,
      run: undefined,
      closed: true,
    });
    expect(await stored(h, (kv) => [...kv.list()].map(([key]) => key))).toEqual(
      ["closed"],
    );
  });

  it.each([
    ["is kept", "play-0"],
    ["the Workshop gives back", "play-1"],
  ])(
    "clears only what goes when a finished review's late write is of a clip that %s",
    async (_, hung) => {
      const h = await setup();
      await launch(h);
      const result = complete(2);
      // Our side is not confirmed, so the Workshop gives the second clip back.
      for (const read of result.clips[1]?.reads ?? [])
        read.sideConfidence = 0.89;
      h.host.status = result;
      const clip = (id: string) => clipPath(guildId, teamId, h.ticket.id, id);
      const late = hang(h, (key) => key === clip(hung));
      while ((await h.snapshot()).run) await h.step();
      expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
      const kept = await listed();
      expect(kept).toContain(clip("play-0"));
      expect(kept).not.toContain(clip("play-1"));
      await late.land();
      expect(await film.head(late.key)).not.toBeNull();
      await evictDurableObject(h.stub);
      vi.setSystemTime(Date.now() + lateWait);
      await h.step();
      expect(await listed()).toEqual(kept);
      expect(await (await film.get(clip("play-0")))?.text()).toBe(
        "/clip/play-0",
      );
      expect(await h.snapshot()).toMatchObject({ alarm: null, closed: true });
    },
  );
});

describe("Open ice runner", () => {
  const role = "100000000000000038";
  const captainRoleId = "100000000000000039";
  const player = { id: userId, name: "A", roles: [role], permissions: "0" };
  const peer = { ...player, id: "100000000000000005", name: "B" };
  const captain = {
    ...player,
    id: "100000000000000006",
    name: "C",
    roles: [role, captainRoleId],
  };
  const policy = { ...env, ...icePolicy() };
  const surface = (who: typeof player) =>
    who === captain ? "gameday" : "player";
  const budget = () => db((sql) => getBudget(sql, teamId, iceNow));

  beforeEach(async () => {
    vi.setSystemTime(iceNow * 1000);
    await runInDurableObject(workshop(), (instance, { storage }) => {
      Object.assign(instance, { env: policy });
      const { sql, kv } = storage;
      kv.put("settings", {
        ...kv.get<Record<string, unknown>>("settings"),
        captainRoleId,
      });
      iceSchedule({ storage });
      sql.exec(
        "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES(?,?,'test',0)",
        teamId,
        role,
      );
      sql.exec(
        "UPDATE teams SET jerseys=? WHERE id=?",
        JSON.stringify({
          jerseyColors: {
            home: { primary: "#74c3e9", secondary: "#ce0e2d" },
            away: { primary: "#ececee", secondary: "#1258cf" },
          },
          loginJersey: "app",
        }),
        teamId,
      );
      for (const [who, number] of [
        [player, "00"],
        [peer, "8"],
        [captain, "22"],
      ] as const) {
        const person = `${teamId}-${who.name.toLowerCase()}`;
        sql.exec(
          "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,?,?)",
          who.id,
          person,
          JSON.stringify(who.roles),
        );
        sql.exec(
          `INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen)
           VALUES('p','l','s',?,?,?,1,1)`,
          `mine-${teamId}`,
          `ref-${person}`,
          number,
        );
      }
    });
  });

  async function reserve(kind: IceSession["kind"]) {
    const practice = kind === "stick-puck";
    const requester = practice ? player : captain;
    const session = async (who = requester, body?: Record<string, unknown>) => {
      const reply = await workshop().honeIce(who, surface(who), teamId, body);
      if ("error" in reply) throw new Error(reply.error);
      if (!("events" in reply.result)) throw new Error("Expected session list");
      const item = reply.result.events.find((event) => event.kind === kind);
      if (!item) throw new Error("Missing open ice session");
      return item;
    };
    const event = await session();
    expect(event).toMatchObject({
      going: false,
      requestable: true,
      venue: "Kraken Community Iceplex",
      surface: "Rink 2",
      startsAt: iceNow - (practice ? 5700 : 16200),
      endsAt: iceNow - (practice ? 4500 : 15000),
    });
    const id = crypto.randomUUID();
    const order = { id, sessionId: event.id };
    const preview = await workshop().honeIce(
      requester,
      surface(requester),
      teamId,
      { action: "preview", ...order },
    );
    if ("error" in preview) throw new Error(preview.error);
    if (!("confirmation" in preview.result))
      throw new Error("Expected preview");
    const { confirmation } = preview.result;
    const confirmed = { action: "run", ...order, confirmation };
    expect(await session(requester, confirmed)).toMatchObject({
      status: "reserved",
    });
    const quote = await db(
      (sql) =>
        JSON.parse(
          sql
            .exec<{ held: string }>(
              "SELECT held FROM hone_budget_jobs WHERE job_id=? AND team_id=?",
              id,
              teamId,
            )
            .one().held,
        ) as BudgetQuote,
    );
    const seconds = event.endsAt - event.startsAt;
    const h = runnerDriver({ id, teamId, guildId }, quote, policy);
    return { h, event, seconds, session, confirmed, requester };
  }

  describe("with film the store has", () => {
    const coordinator = () =>
      (env as Env).HONE_COORDINATOR.getByName("installation");
    const clear = () =>
      runInDurableObject(coordinator(), (_, { storage }) => {
        for (const key of ["sign-in-held", "sign-in-unanswered", "leases"])
          storage.kv.delete(key);
      });
    beforeEach(clear);
    afterEach(clear);
    const texts = ["first", "second one"];
    /** Two pieces: the film begins ten minutes before the review does. */
    const stored = (startsAt: number) => ({
      state: "stored" as const,
      film: { sheet: 2, start: startsAt - 600 },
      since: startsAt - 600,
      pieces: texts.map((text, i) => ({
        at: startsAt - 600 + 1200 * i,
        offset: 1200 * i,
        length: 1200,
        bytes: text.length,
        sha256: String(i).repeat(64),
      })),
    });
    async function ready() {
      const it = await reserve("stick-puck");
      const { h, event } = it;
      const film = stored(event.startsAt);
      h.host.status = { ...h.host.status, saved: true };
      h.host.lookFor.mockResolvedValue(film);
      h.host.read.mockImplementation(
        async (_film, at) =>
          new Response(texts[film.pieces.findIndex((p) => p.at === at)]).body,
      );
      return { ...it, film };
    }
    const until = async (h: Harness, there: () => boolean) => {
      for (let n = 0; n < 40 && !there(); n++) await h.step();
      expect(there()).toBe(true);
    };
    const run = (h: Harness) =>
      h.traffic
        .filter(({ path }) => path === "/run")
        .map(({ body }) => JSON.parse(body));
    const puts = (h: Harness) => h.traffic.filter((r) => r.method === "PUT");

    it("reads it there: no sign-in, no claim and no minutes, also while sign-in is held", async () => {
      expectLogs("livebarn_sign_in_refused");
      await coordinator().refuseSignIn();
      const { h, event, film } = await ready();
      expect(h.quote.downloads).toBe(1);
      await h.start();
      await until(h, () => run(h).length > 0);
      expect(h.host.lookFor.mock.calls).toEqual([
        [2, event.startsAt, event.endsAt],
      ]);
      expect(h.host.read.mock.calls).toEqual(
        film.pieces.map(({ at }) => [film.film, at]),
      );
      expect(puts(h)).toMatchObject(
        film.pieces.map(({ sha256 }, i) => ({
          path: `/input/${i}`,
          object: sha256,
          body: texts[i],
        })),
      );
      const [sent] = run(h);
      expect(sent).toMatchObject({
        recording: { view: "pano" },
        downloads: 0,
        feeds: [],
        saved: [
          { offset: -600, seconds: 1200 },
          { offset: 600, seconds: 1200 },
        ],
      });
      expect(sent).not.toHaveProperty("livebarnEmail");
      expect(sent).not.toHaveProperty("livebarnPassword");
      h.host.status = { ...failedReview(), downloads: 0 };
      await h.step();
      expect((await budget()).spent).toMatchObject({
        downloads: 0,
        downloadMinutes: 0,
      });
      expect(await h.job()).toMatchObject({ heldMicros: 0 });
    });

    it("waits without a place for film that is coming", async () => {
      const { h, film } = await ready();
      h.host.lookFor.mockResolvedValue({ state: "coming" });
      await h.start();
      for (let n = 0; n < 4; n++) {
        await h.step();
        vi.setSystemTime(Date.now() + 5 * 60_000);
      }
      expect(h.host.lookFor).toHaveBeenCalledTimes(4);
      expect(h.container.start).not.toHaveBeenCalled();
      expect(h.updates.filter(({ action }) => action === "wait")).toHaveLength(
        1,
      );
      // Nobody else is kept from the one place for a recording.
      await expect(
        coordinator().enter("another", true, Date.now() + 60_000),
      ).resolves.toBe(true);
      await coordinator().release("another", 0, true);
      h.host.lookFor.mockResolvedValue(film);
      await until(h, () => run(h).length > 0);
      expect(run(h)[0]).toMatchObject({ downloads: 0 });
    });

    it.each(["it never came", "the saver is silent", "it is too large"])(
      "buys its own when %s",
      async (why) => {
        const { h, film } = await ready();
        if (why === "it never came")
          h.host.lookFor.mockResolvedValue({ state: "no" });
        if (why === "the saver is silent")
          h.host.lookFor.mockRejectedValue(new Error("Silent"));
        if (why === "it is too large")
          h.host.lookFor.mockResolvedValue({
            ...film,
            pieces: film.pieces.map((p) => ({ ...p, bytes: 5 * 1024 ** 3 })),
          });
        await h.start();
        await until(h, () => run(h).length > 0);
        expect(h.host.lookFor).toHaveBeenCalledTimes(
          why === "the saver is silent" ? 5 : 1,
        );
        expect(h.host.read).not.toHaveBeenCalled();
        expect(run(h)[0]).toMatchObject({
          downloads: 1,
          livebarnEmail: policy.HONE_LIVEBARN_EMAIL,
        });
        expect(run(h)[0]).not.toHaveProperty("saved");
      },
    );

    it.each(["the store does not give it", "the image does not know it"])(
      "begins again and buys when %s",
      async (why) => {
        const { h } = await ready();
        if (why === "the store does not give it")
          h.host.read
            .mockImplementationOnce(async () => new Response("first").body)
            .mockRejectedValue(new Error("The bucket is away"));
        else h.host.status = { state: "empty", protocol: 3, asks: 1 };
        await h.start();
        await until(h, () => run(h).length > 0);
        expect(h.host.read).toHaveBeenCalledTimes(
          why === "the store does not give it" ? 4 : 0,
        );
        expect(h.container.start).toHaveBeenCalledTimes(2);
        expect(run(h)).toHaveLength(1);
        expect(run(h)[0]).toMatchObject({ downloads: 1 });
        expect(run(h)[0]).not.toHaveProperty("saved");
        expect(await h.job()).toMatchObject({ state: "running" });
        // Its new place is one for a recording: nobody else signs in beside it.
        await expect(
          coordinator().enter("another", true, Date.now() + 60_000),
        ).resolves.toBe(false);
      },
    );

    it.each(["fails", "never answers", "is cut off by a restart"])(
      "buys although the old container's end %s",
      async (how) => {
        const { h } = await ready();
        h.host.status = { state: "empty", protocol: 3, asks: 1 };
        h.container.destroy.mockImplementationOnce(async () => {
          if (how === "fails") throw new Error("Not now");
          if (how === "is cut off by a restart") h.container.running = false;
          // Once the runner waits, its limit passes. Not a wall-clock wait.
          queueMicrotask(() => vi.advanceTimersByTime(30_000));
          return new Promise<never>(() => {});
        });
        await h.start();
        await until(h, () => h.container.destroy.mock.calls.length > 0);
        // What the next step needs is written down, and nothing was sent to the old one.
        expect((await h.snapshot()).run).toMatchObject({ saved: null });
        await evictDurableObject(h.stub);
        await until(h, () => run(h).length > 0);
        expect(h.container.start).toHaveBeenCalledTimes(2);
        expect(run(h)).toHaveLength(1);
        expect(run(h)[0]).toMatchObject({ downloads: 1 });
        expect(await h.job()).toMatchObject({ state: "running" });
      },
    );

    it("buys once when the stored film is no good", async () => {
      expectLogs("stored_film_failed");
      const { h } = await ready();
      await h.start();
      await until(h, () => run(h).length > 0);
      const failed = {
        ...failedReview(),
        downloads: 0,
        openaiMicros: 0,
        committed: false,
      };
      h.host.status = failed;
      await h.step();
      expect(await h.job()).toMatchObject({ state: "running" });
      h.host.status = { state: "empty", protocol: 3, asks: 1, saved: true };
      await until(h, () => run(h).length > 1);
      expect(run(h)[1]).toMatchObject({ downloads: 1 });
      expect(run(h)[1]).not.toHaveProperty("saved");
      h.host.status = failed;
      await h.step();
      expect(run(h)).toHaveLength(2);
      expect(await h.job()).toMatchObject({ state: "failed" });
    });

    it("does not buy again what was already watched", async () => {
      const { h } = await ready();
      await h.start();
      await until(h, () => run(h).length > 0);
      h.host.status = {
        ...failedReview(),
        downloads: 0,
        openaiMicros: 0,
        committed: true,
      };
      await h.step();
      expect(await h.job()).toMatchObject({ state: "failed" });
      expect(h.container.start).toHaveBeenCalledTimes(1);
    });

    it("hears a store that takes nearly its whole time", async () => {
      const { h, film } = await ready();
      h.host.lookFor.mockImplementation(async () => {
        await new Promise<void>((resolve) =>
          queueMicrotask(() => {
            vi.advanceTimersByTime(14_000);
            resolve();
          }),
        );
        return film;
      });
      await h.start();
      await until(h, () => run(h).length > 0);
      expect(h.host.lookFor).toHaveBeenCalledTimes(1);
      expect(run(h)[0]).toMatchObject({ downloads: 0 });
    });
  });

  it.each([
    ["1227", "2270"],
    ["1227", "2272"],
    ["1228", "2271"],
  ])(
    "denies a different open ice recording %s/%s before any transfer",
    async (venue, surface) => {
      const { h, event } = await reserve("stick-puck");
      await launch(h);
      await evictDurableObject(h.stub);
      const key = "x".repeat(43);
      h.host.status = {
        state: "recording",
        key,
        venue,
        surface,
        view: "pano",
        blocks: [event.startsAt, event.startsAt + 1800],
      };
      await h.step();
      expect(h.posts().at(-1)).toEqual({ key, allow: false });
      h.host.status = {
        state: "failed",
        error: "recording_conflict",
        uncertain: false,
        downloads: 0,
        openaiMicros: 0,
      };
      await h.step();
      expect((await budget()).spent).toMatchObject({
        downloads: 0,
        downloadMinutes: 0,
      });
      expect(await h.job()).toMatchObject({ state: "failed", heldMicros: 0 });
      expect(await replayKeys(ownPrefix(h))).toEqual([]);
      expect(await h.snapshot()).toEqual({
        alarm: null,
        run: undefined,
        closed: true,
      });
    },
  );

  it.each(["stick-puck", "drop-in"] as const)(
    "sends the scheduled %s Pano without roster hints and keeps its private master on analysis failure",
    async (kind) => {
      const { h, event, seconds, session } = await reserve(kind);
      const practice = kind === "stick-puck";
      const profile = practice ? "balanced" : "detailed";
      const maxClips = practice ? 144 : 384;
      const screenWindows = Math.ceil(seconds / 8);
      const downloads = practice ? 1 : 2;
      const openaiMicros =
        routingCost(screenWindows, profile) + maxClips * pairCost;
      await launch(h);
      expect(h.posts()).toStrictEqual([
        {
          kind: practice ? "practice" : "scrimmage",
          level: "own",
          openIce: true,
          archiveFirst: true,
          fetch: true,
          startsAt: event.startsAt,
          endsAt: event.endsAt,
          windowSeconds: processingWindow(h.quote) / 1000,
          expectedSide: "home",
          numbers: [],
          feeds: [],
          recording: {
            venue: event.venue,
            surface: "Smartsheet Rink",
            view: "pano",
          },
          maxClips,
          screenWindows,
          profile,
          openaiMicros,
          downloads,
          footageMinutes: seconds / 60,
          upgrade: false,
          livebarnEmail: policy.HONE_LIVEBARN_EMAIL,
          livebarnPassword: policy.HONE_LIVEBARN_PASSWORD,
        },
      ]);
      const key = "x".repeat(43);
      h.host.status = {
        state: "recording",
        key,
        venue: "1227",
        surface: "2271",
        view: "pano",
        blocks: Array.from(
          { length: downloads },
          (_, i) => event.startsAt - (event.startsAt % 1800) + 1800 * i,
        ),
      };
      await h.step();
      expect(h.posts().at(-1)).toEqual({ key, allow: true });
      await stageMaster(h, { ...manifest(false, 2), seconds });
      expect(await session(peer)).not.toHaveProperty("replay");
      await evictDurableObject(h.stub);
      h.host.status = { ...failedReview(), downloads };
      await h.step();
      expect(await h.job()).toMatchObject({
        state: "failed",
        replayOnly: true,
        heldMicros: 0,
      });
      expect(await locateGame(h, { ...skater, now: iceNow })).toMatchObject({
        master: true,
        replayOnly: true,
        seconds,
      });
      expect(await replayKeys(ownPrefix(h))).toEqual([
        "0.mp4",
        "1.mp4",
        "master.json",
      ]);
      expect((await playback(h, peer, "sightings=1")).status).toBe(404);
      const movie = await playback(h, peer, "part=1");
      expect(movie.headers.get("Cache-Control")).toBe("private, no-store");
      expect(new TextDecoder().decode(await movie.arrayBuffer())).toBe(
        "/replay/1.mp4",
      );
      expect(await session(peer)).toMatchObject({
        going: false,
        replay: `game-${h.ticket.id}`,
        status: "failed",
        requestable: false,
      });
      expect((await budget()).spent).toMatchObject({
        downloads,
        downloadMinutes: downloads * 30,
        footageMinutes: seconds / 60,
        openaiMicros: 1200,
      });
    },
  );

  const links = () =>
    db((sql) =>
      sql
        .exec(
          "SELECT person_id,number,color FROM hone_numbers ORDER BY person_id",
        )
        .toArray(),
    );

  async function playback(h: Harness, who: typeof player, query = "") {
    const id = `game-${h.ticket.id}`;
    const { result } = await workshop().honeMedia(who, surface(who), teamId, {
      kind: "replay",
      id,
    });
    const loc = result && "replay" in result ? result.replay : undefined;
    const record = await workshop().honeRecord(who, surface(who), teamId, id);
    return replayResponse(
      film,
      loc,
      new URLSearchParams(query),
      null,
      record.result as RecordGrant,
    );
  }

  // One predecessor plus three reciprocal links produces a jump 285 ms
  // after the chosen tick in a 15-second part.
  // An unknown color remains a jump only, never an identity.
  type Print = [number: number, color: number];
  function tracks(h: Harness, part: number, ...prints: Print[]) {
    return tracksAt(h, part, 0, ...prints);
  }
  function tracksAt(
    h: Harness,
    part: number,
    first: number,
    ...prints: Print[]
  ) {
    const map = motion(15, part);
    for (let tick = 0; tick < 4; tick++) {
      const prev = Number(tick > 0);
      const spots = prints.map(
        ([number, color], i): ReplaySpot => [
          part * 10 + i + 1,
          1100 + i * 300,
          960,
          45,
          96,
          null,
          null,
          2,
          color,
          prev,
          0,
          0,
          prev,
          Number(tick < 3),
          number,
        ],
      );
      map[first + tick] = [part, 18, 56, 90, spots];
    }
    h.host.responses.set(`/replay/${part}.json`, () =>
      mediaResponse(JSON.stringify(map)),
    );
    return map;
  }

  async function review(kind: IceSession["kind"], cuts = 0) {
    const run = await reserve(kind);
    const { h, seconds } = run;
    await launch(h);
    const master = await stageMaster(h, {
      version: 1,
      seconds,
      parts: [0, 15].map((start) => ({ start, seconds: 15 })),
    });
    const report = complete(cuts, h.quote.downloads);
    Object.assign(report.coverage, {
      seconds: 30,
      sampledFrames: 150,
      intervals: [{ start: 0, end: 30 }],
    });
    Object.assign(report.screening, { windows: 4, frames: 30 });
    report.cache = false;
    for (const [i, c] of report.clips.entries())
      c.reads = [
        {
          side: "home",
          metric: "touch",
          at: c.at,
          observed: i === 0,
          confidence: 0.95,
          sideConfidence: 0.99,
          number: 0,
          sweater: i === 0 ? 14 : 4,
          numberConfidence: 0.99,
          seenAt: [c.at - 0.2, c.at + 0.2],
        },
      ];
    offerReplay(h, { ...master, lens: [-1, 20, 0.7] }, report);
    return { ...run, report };
  }

  it("keeps sightings 15 seconds apart on either side of the cut available only for self matching", async () => {
    const { h, session, event } = await review("stick-puck");
    tracks(h, 0, [0, 14]);
    tracks(h, 1, [0, 14]);
    await h.step();
    expect(await links()).toEqual([]);
    const catalog = await session(player);
    expect(catalog.prints).toStrictEqual([{ number: 0, color: 14, at: 0.285 }]);
    const claimed = await session(player, {
      action: "match",
      version: catalog.version,
      sessionId: event.id,
      number: 0,
      color: 14,
    });
    expect(claimed.prints).toStrictEqual([
      { number: 0, color: 14, at: 0.285, mine: "manual" },
    ]);
  });

  it("does not match a player forgotten while their session is reviewed", async () => {
    const { h } = await review("drop-in", 1);
    tracks(h, 0, [0, 14]);
    await forget(`${teamId}-a`);
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete" });
    expect(await links()).toEqual([]);
  });

  it.each(["stick-puck", "drop-in"] as const)(
    "publishes only validated %s prints once through lost acknowledgement and cold retry",
    async (kind) => {
      const { h, session, confirmed, requester, report, event } =
        await review(kind);
      const first = tracks(h, 0, [0, 14], [0, 4], [8, 14], [22, 0]);
      // Only the final map is retried. Neither a provisional jump nor
      // the payable recording becomes available during this interruption.
      h.host.responses.set(
        "/replay/1.json",
        () => new Response(null, { status: 503 }),
      );
      await h.step();
      expect((await h.snapshot()).run).toMatchObject({
        deliveryRetries: 1,
        replay: { next: 1 },
      });
      expect((await budget()).heldMicros).toBe(h.quote.totalMicros);
      expect(await links()).toEqual([]);
      expect((await playback(h, peer)).status).toBe(404);
      await evictDurableObject(h.stub);
      // At 5 Hz, tick 25 in part two is exactly 20 s after the first jump.
      tracksAt(h, 1, 25, [0, 14]);
      h.host.loseAck = true;
      await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
      const paid = await budget();
      const total =
        h.quote.processingMicros +
        h.quote.attemptMicros +
        h.quote.recordingMicros +
        report.openaiMicros;
      expect(paid).toMatchObject({
        heldMicros: 0,
        spentMicros: total,
        own: { spentMicros: total },
        scout: { spentMicros: 0, heldMicros: 0 },
        spent: {
          downloads: h.quote.downloads,
          downloadMinutes: 30 * h.quote.downloads,
          openaiMicros: report.openaiMicros,
        },
      });
      const jumps = [
        [285, 0, 4],
        [285, 0, 14],
        [285, 8, 14],
        [285, 22],
        [20285, 0, 14],
      ];
      expect(h.updates.at(-1)).toMatchObject({
        action: "complete",
        ice: jumps,
      });
      const attempts = h.traffic.length;
      await restartBeforeDispatch(h);
      await h.step();
      expect(h.updates.at(-1)).toEqual(h.updates.at(-2));
      expect((await session(requester, confirmed)).status).toBe("complete");
      await h.start();
      expect(await h.snapshot()).toEqual({
        alarm: null,
        run: undefined,
        closed: true,
      });
      expect(h.traffic).toHaveLength(attempts);
      expect(await budget()).toEqual(paid);
      expect(await links()).toEqual([
        { person_id: `${teamId}-a`, number: 0, color: 14 },
      ]);
      const replay = `game-${h.ticket.id}`;
      const prints: IcePrint[] = [
        { number: 0, color: 14, at: 0.285, mine: "auto" },
        { number: 0, color: 4, at: 0.285 },
        { number: 8, color: 14, at: 0.285 },
      ];
      expect((await session(player)).prints).toStrictEqual(prints);
      const other = await session(peer);
      expect(other).toMatchObject({
        replay,
        going: false,
        reviewed: 0,
        observations: 0,
      });
      expect(other.prints).toStrictEqual(
        prints.with(0, { number: 0, color: 14, at: 0.285, taken: true }),
      );
      expect(await session(captain)).toMatchObject({ replay });
      expect(await replayKeys(ownPrefix(h))).toEqual([
        "0.json",
        "0.mp4",
        "1.json",
        "1.mp4",
        "index.json",
        "sightings.json",
      ]);
      expect(replayRequests(h)).toEqual([
        "/replay/0.mp4",
        "/replay/1.mp4",
        "/replay/0.json",
        "/replay/1.json",
        "/replay/1.json",
      ]);
      const index = await playback(h, peer);
      expect(index.headers.get("Cache-Control")).toBe("private, no-store");
      expect(await index.json()).toMatchObject({
        seconds: event.endsAt - event.startsAt,
        lens: [-1, 20, 0.7],
      });
      expect(await (await playback(h, captain, "sightings=1")).json()).toEqual(
        jumps,
      );
      expect(
        await (await playback(h, peer, "part=0&map=1&tracks=1")).json(),
      ).toEqual(first);
      const claimed = await session(peer, {
        action: "match",
        version: other.version,
        sessionId: event.id,
        number: 8,
        color: 14,
      });
      expect(claimed.prints?.find((p) => p.number === 8)?.mine).toBe("manual");
      expect(await links()).toEqual([
        { person_id: `${teamId}-a`, number: 0, color: 14 },
        { person_id: `${teamId}-b`, number: 8, color: 14 },
      ]);
    },
  );

  it.each([0, 1])(
    "keeps a duplicate same-color jersey unassigned across the entire session (collision in part %i)",
    async (part) => {
      const { h, event, session } = await review("drop-in", 2);
      tracks(h, 0, [0, 14], ...(part === 0 ? [[0, 14] as Print] : []));
      h.host.responses.set(
        "/replay/1.json",
        () => new Response(null, { status: 503 }),
      );
      await h.step();
      await evictDurableObject(h.stub);
      tracks(h, 1, [0, 14], [0, 4], ...(part === 1 ? [[0, 14] as Print] : []));
      await h.step();
      expect(await h.job()).toMatchObject({
        state: "complete",
        clips: 1,
        seen: 1,
      });
      expect(await links()).toEqual([]);
      const fresh = await session(player);
      expect(fresh.prints?.map((p) => [p.number, p.color])).toEqual([[0, 4]]);
      expect(fresh.personal).toBeUndefined();
      expect((await playback(h, peer)).status).toBe(200);
      expect(
        await film.head(clipPath(guildId, teamId, h.ticket.id, "play-0")),
      ).toBeNull();
      const red = await session(peer, {
        action: "match",
        version: (await session(peer)).version,
        sessionId: event.id,
        number: 0,
        color: 4,
      });
      expect(red.personal).toBe(1);
    },
  );

  const clip = (who: typeof player, id: string) =>
    workshop().honeMedia(who, surface(who), teamId, { kind: "clip", id });

  it.each(["stick-puck", "drop-in"] as const)(
    "separates two reviewed #0 sweaters on %s without opening either private clip to teammates",
    async (kind) => {
      const { h, event, session } = await review(kind, 2);
      tracks(h, 0, [0, 14]);
      tracks(h, 1, [0, 4]);
      await h.step();
      expect(await h.job()).toMatchObject({
        state: "complete",
        clips: 2,
        seen: 2,
      });
      const [sky, red] = await db((sql) =>
        sql
          .exec<{ id: string }>(
            "SELECT id FROM hone_clips WHERE job=? ORDER BY at",
            h.ticket.id,
          )
          .toArray(),
      );
      if (!sky || !red) throw Error("Missing observed clips");
      expect(await session(player)).toMatchObject({
        personal: 1,
        observations: 2,
        reviewed: 2,
      });
      const before = await session(peer);
      expect(before).not.toHaveProperty("personal");
      const path = (i: number) =>
        clipPath(guildId, teamId, h.ticket.id, `play-${i}`);
      expect(await clip(player, sky.id)).toEqual({ result: { key: path(0) } });
      expect(await clip(captain, sky.id)).toEqual({ result: { key: path(0) } });
      expect(await clip(peer, sky.id)).toHaveProperty("error");
      expect(await clip(player, red.id)).toHaveProperty("error");
      expect(await clip(peer, red.id)).toHaveProperty("error");
      const claim = { sessionId: event.id, number: 0, color: 4 };
      const claimed = await session(peer, {
        ...claim,
        action: "match",
        version: before.version,
      });
      expect(claimed.personal).toBe(1);
      expect(await clip(peer, red.id)).toEqual({ result: { key: path(1) } });
      expect(await clip(captain, red.id)).toEqual({ result: { key: path(1) } });
      expect(await clip(peer, sky.id)).toHaveProperty("error");
      expect(await clip(player, red.id)).toHaveProperty("error");
      expect((await film.head(path(1)))?.httpMetadata?.cacheControl).toBe(
        "private, no-store",
      );
      const listing = (personId: string) =>
        db((sql) => gameReplays(sql, { ...skater, now: iceNow, personId }));
      expect(await listing(`${teamId}-a`)).toMatchObject([
        { sessionId: event.id, myNumber: 0, myColor: 14 },
      ]);
      expect(await listing(`${teamId}-b`)).toMatchObject([
        { sessionId: event.id, myNumber: 0, myColor: 4 },
      ]);
      const removed = await session(peer, {
        ...claim,
        action: "unmatch",
        version: claimed.version,
      });
      expect(removed).not.toHaveProperty("personal");
      expect(await clip(peer, red.id)).toHaveProperty("error");
      expect((await playback(h, peer)).status).toBe(200);
      expect(await clip(player, sky.id)).toEqual({ result: { key: path(0) } });
      await disable();
      expect((await playback(h, peer, "part=0")).status).toBe(404);
      expect((await playback(h, captain, "sightings=1")).status).toBe(404);
      expect(await clip(player, sky.id)).toHaveProperty("error");
    },
  );

  it.each(["revoked", "invalid map", "rejected receipt"])(
    "withholds all links and coaching after storing the open ice master (%s)",
    async (reason) => {
      const { h, session, report } = await review("stick-puck", 2);
      tracks(h, 0, [0, 14]);
      tracks(h, 1, [0, 14]);
      if (reason === "revoked") await disable();
      if (reason === "invalid map") tracks(h, 1, [100, 14]);
      if (reason === "rejected receipt") {
        const cut = report.clips[1];
        if (!cut) throw Error("Missing second cut");
        cut.id = "play-0";
      }
      await h.step();
      // Duplicate clip IDs fail inside Workshop after it has tried the
      // automatic assignment. The whole transaction must roll back.
      expect(h.updates.at(-1)?.action).toBe(
        reason === "rejected receipt" ? "complete" : "failed",
      );
      expect(await links()).toEqual([]);
      expect(await h.job()).toMatchObject({
        state: "failed",
        clips: 0,
        seen: 0,
        heldMicros: 0,
      });
      expect((await billing(h)).actual).toMatchObject({
        state: "settled",
        clips: 0,
        downloads: 1,
        openaiMicros: report.openaiMicros,
      });
      for (const id of ["play-0", "play-1"])
        expect(
          await film.head(clipPath(guildId, teamId, h.ticket.id, id)),
        ).toBeNull();
      if (reason === "revoked") {
        expect(await replayKeys(ownPrefix(h))).toEqual([]);
        await db((sql) => {
          sql.exec("UPDATE team_hone SET plus_enabled=1");
        });
        expect((await playback(h, player)).status).toBe(404);
      } else {
        expect((await playback(h, peer)).status).toBe(200);
        if (reason === "invalid map") {
          expect(await replayKeys(ownPrefix(h))).toEqual([
            "0.mp4",
            "1.mp4",
            "master.json",
          ]);
          expect((await playback(h, peer, "sightings=1")).status).toBe(404);
        }
      }
      const failed = await session(player);
      expect(failed).not.toHaveProperty("version");
      expect(failed).not.toHaveProperty("prints");
      expect(failed).not.toHaveProperty("personal");
    },
  );

  it("keeps ambiguous colors and a single jump with an unverified read manual", async () => {
    const { h, session, report } = await review("drop-in", 1);
    const read = report.clips[0]?.reads[0];
    if (!read) throw new Error("Missing observation");
    read.number = 8;
    read.numberConfidence = 0.919;
    // Both #0s are team colors with two clear jumps. #8 has one jump
    // and a weak review. None has enough evidence to name a teammate.
    tracks(h, 0, [0, 14], [0, 1], [8, 14]);
    tracks(h, 1, [0, 14], [0, 1]);
    await h.step();
    expect(await h.job()).toMatchObject({
      state: "complete",
      clips: 0,
      seen: 0,
    });
    expect(
      await film.head(clipPath(guildId, teamId, h.ticket.id, "play-0")),
    ).toBeNull();
    expect(await links()).toEqual([]);
    const choices = [
      { number: 0, color: 1, at: 0.285 },
      { number: 0, color: 14, at: 0.285 },
      { number: 8, color: 14, at: 0.285 },
    ];
    expect((await session(player)).prints).toStrictEqual(choices);
    expect((await session(peer)).prints).toStrictEqual(choices);
    expect((await billing(h)).actual).toMatchObject({
      clips: 1,
      openaiMicros: report.openaiMicros,
    });
  });
});

describe("Hone+ growing film index", () => {
  const halves = [5, 9];
  const whole = manifest(false);
  const upTo = (n: number) => ({ ...whole, parts: whole.parts.slice(0, n) });
  const reading = (n: number, have?: number) => ({
    state: "running",
    downloads: n,
    master: upTo(halves[n - 1] as number),
    fetched: halves.slice(0, n),
    ...(have !== undefined && { film: { have } }),
  });
  const stored = async (h: Harness) =>
    (await film.get(`${ownPrefix(h)}master.json`))?.json();
  const movies = (h: Harness, from = 0) =>
    h.traffic
      .slice(from)
      .filter((r) => r.path.startsWith("/replay/"))
      .map((r) => r.path);

  // Takes the parts a restarted program is handed, and counts them.
  function taking(h: Harness, count: number) {
    const got: string[] = [];
    for (let n = 0; n < count; n++)
      h.host.responses.set(`/film/${n}`, () => {
        got.push(`/film/${n}`);
        return new Response(null, { status: 204 });
      });
    return got;
  }
  // The container is gone; a new one is started and told to run.
  async function lose(h: Harness) {
    h.container.running = false;
    h.host.status = { state: "empty", protocol: 3, asks: 1, fetch: 1 };
    await h.step();
    await evictDurableObject(h.stub);
    await h.step();
    await h.step();
  }
  async function firstHalf(h: Harness) {
    await launch(h);
    h.host.status = reading(1);
    await h.step();
    expect(await film.head(`${ownPrefix(h)}master.json`)).toBeNull();
    await h.step();
  }
  async function hand(h: Harness, halfHours: number) {
    const parts = halves[halfHours - 1] as number;
    const got = taking(h, parts);
    h.host.status = reading(halfHours, 0);
    await h.step();
    h.host.status = reading(halfHours, 4);
    await h.step();
    if (parts > 8) {
      h.host.status = reading(halfHours, 8);
      await h.step();
    }
    expect(got).toEqual(Array.from({ length: parts }, (_, n) => `/film/${n}`));
  }
  async function finishes(h: Harness) {
    offerReplay(h, whole, complete());
    for (let i = 0; i < 5 && !(await h.snapshot()).closed; i++) await h.step();
    expect(await h.job()).toMatchObject({ state: "complete" });
    expect(await (await film.get(`${ownPrefix(h)}index.json`))?.json()).toEqual(
      whole,
    );
  }

  it("grows by whole half hours and ends as the whole index", async () => {
    const h = await setup();
    await firstHalf(h);
    const partial = await stored(h);
    expect(partial).toEqual({ ...upTo(5), more: true });
    expect(validReplayManifest(partial)).toBe(false);
    for (let n = 0; n < 5; n++)
      expect(await film.head(`${ownPrefix(h)}${n}.mp4`)).not.toBeNull();
    // The same report again copies nothing twice.
    await h.step();
    h.host.status = reading(2);
    await h.step();
    await h.step();
    expect(await stored(h)).toEqual(whole);
    expect(movies(h)).toEqual(whole.parts.map((_, n) => `/replay/${n}.mp4`));
    await finishes(h);
  });

  it("begins again after the first half hour without recording it twice", async () => {
    const h = await setup();
    await firstHalf(h);
    await lose(h);
    const again = h.posts().at(-1);
    expect(again.film).toEqual({ blocks: [{ offset: 0, seconds: 80 }] });
    expect(again.livebarnEmail).toBe(runtime.HONE_LIVEBARN_EMAIL);
    await hand(h, 1);
    const before = h.traffic.length;
    h.host.status = reading(2, 5);
    await h.step();
    expect(movies(h, before)).toEqual(
      [5, 6, 7, 8].map((n) => `/replay/${n}.mp4`),
    );
    expect(await stored(h)).toEqual(whole);
    await finishes(h);
  });

  it.each([
    ["did not arrive", 1],
    ["broke a job the released ones then finished", 1],
    ["and the released ones both broke a job", 0],
  ])("counts a network that %s", async (what, times) => {
    const coordinator = (env as Env).HONE_COORDINATOR.getByName("installation");
    const judge = {
      part: "puck-judge",
      floor: released["puck-judge"].live,
      net: { sha256: "a".repeat(64), bytes: 1 },
      since: 1,
      settled: true,
    };
    await runInDurableObject(coordinator, (_, { storage }) =>
      storage.kv.put("networks", { v: 1, count: null, networks: [judge] }),
    );
    const h = await setup();
    const store = weightStore();
    h.host.weights = {
      get: async (key: string) =>
        key === judge.net.sha256
          ? what === "did not arrive"
            ? null
            : { size: 1, body: new Response("x").body }
          : store.bucket.get(key),
    } as unknown as R2Bucket;
    // One step for each file the program is handed, then the job.
    await h.start();
    for (let i = 0; i < 20 && !h.posts().length; i++) await h.step();
    expect(h.posts()).toHaveLength(1);
    h.host.status = reading(1);
    await h.step();
    await h.step();
    if (what === "did not arrive") {
      h.host.status = reading(2);
      await h.step();
      await h.step();
      await finishes(h);
    } else {
      await lose(h);
      if (times) {
        for (let i = 0; i < 20 && h.posts().length < 2; i++) await h.step();
        await hand(h, 1);
        await finishes(h);
      } else {
        h.container.running = false;
        for (let i = 0; i < 3 && !(await h.snapshot()).closed; i++)
          await h.step();
        expect(await h.job()).toMatchObject({ state: "failed" });
      }
    }
    await runInDurableObject(coordinator, (_, { storage }) => {
      expect(storage.kv.get("networks-failed") ?? []).toHaveLength(times);
      return storage.deleteAll();
    });
  });

  it("does not begin again to buy the rest while sign-in is held", async () => {
    expectLogs("livebarn_sign_in_refused");
    const coordinator = (env as Env).HONE_COORDINATOR.getByName("installation");
    const h = await setup();
    await firstHalf(h);
    await coordinator.refuseSignIn();
    try {
      h.container.running = false;
      h.host.status = { state: "empty", protocol: 3, asks: 1, fetch: 1 };
      for (let i = 0; i < 3 && !(await h.snapshot()).closed; i++)
        await h.step();
      expect((await h.snapshot()).closed).toBe(true);
      expect(h.posts()).toHaveLength(1);
    } finally {
      await runInDurableObject(coordinator, (_, { storage }) =>
        storage.kv.delete("sign-in-held"),
      );
    }
  });

  it("begins again after the last half hour with no sign-in", async () => {
    const h = await setup();
    await firstHalf(h);
    h.host.status = reading(2);
    await h.step();
    await h.step();
    await lose(h);
    const again = h.posts().at(-1);
    expect(again.film.blocks).toHaveLength(2);
    expect(again).not.toHaveProperty("livebarnEmail");
    await hand(h, 2);
    await finishes(h);
  });

  it("drops a half hour that was only partly written", async () => {
    const h = await setup();
    await firstHalf(h);
    // Three parts of the second half hour are stored, the fourth is not.
    h.host.responses.set(
      "/replay/8.mp4",
      () => new Response(null, { status: 503 }),
    );
    h.host.status = reading(2);
    await h.step();
    expect(await film.head(`${ownPrefix(h)}7.mp4`)).not.toBeNull();
    await lose(h);
    expect(await stored(h)).toEqual({ ...upTo(5), more: true });
    expect(await replayKeys(ownPrefix(h))).toEqual([
      "0.mp4",
      "1.mp4",
      "2.mp4",
      "3.mp4",
      "4.mp4",
      "master.json",
    ]);
    expect(h.posts().at(-1).film.blocks).toHaveLength(1);
  });

  it("settles a job that began again at what was paid, above the bill", async () => {
    const h = await setup();
    await firstHalf(h);
    await lose(h);
    await hand(h, 1);
    const result = complete();
    // More than one clip can cost: the cap is for the program's own bill.
    const paid = result.openaiMicros + openaiPacket;
    h.host.paid = paid;
    offerReplay(h, whole, result);
    for (let i = 0; i < 5 && !(await h.snapshot()).closed; i++) await h.step();
    expect(await h.job()).toMatchObject({ state: "complete", clips: 1 });
    expect(h.updates.at(-1)).toMatchObject({
      action: "complete",
      result: {
        billed: result.openaiMicros,
        usage: { openaiMicros: paid },
      },
    });
  });

  it("leaves no ledger for a job stopped while its stored film is read", async () => {
    const h = await setup();
    await firstHalf(h);
    h.container.running = false;
    h.host.status = { state: "empty", protocol: 3, asks: 1, fetch: 1 };
    await h.step();
    let instance: { stop(): Promise<void> } | undefined;
    await runInDurableObject(h.stub, (i) => {
      instance = i as unknown as typeof instance;
    });
    let stopped: Promise<void> | undefined;
    h.host.film = {
      get: async (key: string) => {
        stopped ??= instance?.stop();
        await stopped;
        return film.get(key);
      },
      put: film.put.bind(film),
      delete: film.delete.bind(film),
    } as unknown as R2Bucket;
    for (let i = 0; i < 3 && !stopped; i++) await h.step();
    expect(stopped).toBeDefined();
    await runInDurableObject(h.stub, (_, { storage }) => {
      expect(storage.kv.get("asks")).toBeUndefined();
    });
    expect(h.posts()).toHaveLength(1);
  });

  it("begins again once: a second lost container ends the job and leaves no film", async () => {
    const h = await setup();
    await firstHalf(h);
    await lose(h);
    h.container.running = false;
    for (let i = 0; i < 3 && !(await h.snapshot()).closed; i++) await h.step();
    expect(await h.job()).toMatchObject({ state: "failed" });
    expect(await replayKeys(ownPrefix(h))).toEqual([]);
    expect(h.posts()).toHaveLength(2);
  });

  it("sends a part again when its answer was lost, and starts once for two tickets", async () => {
    const h = await setup();
    await Promise.all([h.start(), h.start()]);
    await h.step();
    await h.step();
    h.host.status = reading(1);
    await h.step();
    await h.step();
    await lose(h);
    let tries = 0;
    taking(h, 5);
    h.host.responses.set("/film/0", () => {
      if (!tries++) throw new Error("Lost");
      return new Response(null, { status: 204 });
    });
    h.host.status = reading(1, 0);
    await h.step();
    await h.step();
    expect(h.traffic.filter((r) => r.path === "/film/0")).toHaveLength(2);
    expect(h.posts()).toHaveLength(2);
  });

  it("stops while film is handed over and leaves nothing behind", async () => {
    const h = await setup();
    await firstHalf(h);
    await lose(h);
    taking(h, 5);
    h.host.status = reading(1, 0);
    await h.step();
    await disable();
    h.host.status = reading(1, 4);
    for (let i = 0; i < 3 && !(await h.snapshot()).closed; i++) await h.step();
    expect(await replayKeys(ownPrefix(h))).toEqual([]);
    expect(h.traffic.filter((r) => r.path === "/film/4")).toHaveLength(0);
  });

  const masterKeys = async (h: Harness) =>
    (await film.list({ prefix: ownPrefix(h) })).objects.map((o) => o.key);

  it("takes a finished review while the index is half grown", async () => {
    const h = await setup();
    await firstHalf(h);
    await finishes(h);
  });

  it("clears a late write of any part it ever named after a rewind and a stop", async () => {
    const h = await setup();
    await firstHalf(h);
    h.host.status = reading(2);
    h.host.responses.set(
      "/replay/8.mp4",
      () => new Response(null, { status: 503 }),
    );
    await h.step();
    // Saved before the writes, not after them.
    await runInDurableObject(h.stub, (_, { storage }) => {
      expect(storage.kv.get("run")).toMatchObject({
        master: { parts: 9, reach: 9 },
      });
    });
    await lose(h);
    await runInDurableObject(h.stub, (_, { storage }) => {
      expect(storage.kv.get("run")).toMatchObject({
        master: { parts: 5, reach: 9 },
      });
      // A write that was cut off, and lands after the stop.
      storage.kv.put("writing", 1);
    });
    await h.stub.stop();
    await film.put(`${ownPrefix(h)}8.mp4`, "late");
    // The sweep that follows, once the last write could have landed.
    await h.step();
    expect(await masterKeys(h)).not.toContain(`${ownPrefix(h)}8.mp4`);
  });

  it("sends a part the program is still taking again, and gives up without progress", async () => {
    const h = await setup();
    await firstHalf(h);
    await lose(h);
    const got = taking(h, 5);
    let busy = true;
    h.host.responses.set("/film/0", () => {
      got.push("/film/0");
      const status = busy ? 409 : 204;
      busy = false;
      return new Response(null, { status });
    });
    h.host.status = reading(1, 0);
    await h.step();
    expect((await h.snapshot()).closed).toBeFalsy();
    for (let i = 0; i < 6 && !(await h.snapshot()).closed; i++) await h.step();
    expect(got.filter((path) => path === "/film/0")).toHaveLength(3);
    expect(await h.job()).toMatchObject({ state: "failed" });
  });

  it("waits for a new program that misses one status", async () => {
    const h = await setup();
    await firstHalf(h);
    h.host.status = { state: "empty", protocol: 3, asks: 1, fetch: 1 };
    await h.step();
    await runInDurableObject(h.stub, (_, { storage }) => {
      expect(storage.kv.get("run")).toMatchObject({
        restarted: true,
        started: expect.any(Number),
      });
    });
  });

  it("begins again after the store does not answer a lost container", async () => {
    const h = await setup();
    await firstHalf(h);
    h.host.status = reading(2);
    h.host.responses.set(
      "/replay/8.mp4",
      () => new Response(null, { status: 503 }),
    );
    await h.step();
    let failures = 2;
    h.host.film = {
      get: async (key: string) => {
        if (failures-- > 0) throw new Error("Network connection lost.");
        return film.get(key);
      },
      put: film.put.bind(film),
      delete: film.delete.bind(film),
    } as unknown as R2Bucket;
    h.container.running = false;
    await h.step();
    expect((await h.snapshot()).closed).toBeFalsy();
    await lose(h);
    expect(h.posts().at(-1).film.blocks).toHaveLength(1);
  });

  it("writes no run back for a job stopped while the recording is released", async () => {
    const h = await setup();
    await launch(h);
    let instance: { stop(): Promise<void> } | undefined;
    await runInDurableObject(h.stub, (i) => {
      instance = i as unknown as typeof instance;
    });
    const real = () => (env as Env).HONE_COORDINATOR.getByName("installation");
    let stopped = false;
    h.host.coordinator = {
      getByName: () => ({
        release: async (
          ...args: [string, number | null, boolean]
        ): Promise<unknown> => {
          if (args[1] !== null && !stopped) {
            stopped = true;
            await instance?.stop();
          }
          return real().release(...args);
        },
      }),
    } as unknown as Env["HONE_COORDINATOR"];
    h.host.status = { state: "running", downloads: 2, master: whole };
    await h.step();
    expect(stopped).toBe(true);
    expect((await h.snapshot()).run).toBeUndefined();
  });
});

describe("Hone+ a game at another place", () => {
  const minute = 60_000;
  const times = [
    { offset: 0, seconds: 80.5 },
    { offset: 80.5, seconds: 54.04 },
  ];
  const ends = [5, 9];
  const whole = manifest(false);
  const program = "0123456789abcdef";
  const loading = (n: number, more: object = {}) => ({
    state: "running",
    downloads: 2,
    halves: times,
    fetched: ends.slice(0, n),
    ...(n && {
      master: { ...whole, parts: whole.parts.slice(0, ends[n - 1]) },
    }),
    ...more,
  });
  const files = (h: Harness, path: RegExp) =>
    h.traffic.filter((r) => path.test(r.path)).map((r) => r.path);
  const runs = (h: Harness) =>
    h.traffic.filter((r) => r.path === "/run").map((r) => JSON.parse(r.body));
  const leases = (h: Harness) =>
    runInDurableObject(
      h.stub,
      (_, { storage }) => storage.kv.get<Lease[]>("leases") ?? [],
    );
  type Kept = { away?: number; parked?: true; deadline: number };
  const kept = async (h: Harness) => (await h.snapshot()).run as Kept;

  /** The real coordinator, but for the choice, and with a call that can fail. */
  function choosing(h: Harness, ...choices: Choice[]) {
    const real = () => (env as Env).HONE_COORDINATOR.getByName("installation");
    const calls: string[] = [];
    const told = { calls, fails: "" };
    const note = (name: string) => {
      calls.push(name);
      if (told.fails !== name) return;
      told.fails = "";
      throw new Error("Network connection lost.");
    };
    h.host.coordinator = {
      getByName: () => ({
        choose: async () => {
          note("choose");
          return choices.length > 1 ? choices.shift() : choices[0];
        },
        free: async (token: string) => {
          note("free");
          await real().free(token);
        },
        leave: async (token: string, said: number) => {
          note("leave");
          await real().leave(token, said);
        },
        enter: async (...args: [string, boolean, number]) => {
          note("enter");
          return real().enter(...args);
        },
        authorize: async (token: string, blocks: string[]) =>
          real().authorize(token, blocks),
        release: async (...args: [string, number | null, boolean]) =>
          real().release(...args),
        maySignIn: async () => real().maySignIn(),
      }),
    } as unknown as Env["HONE_COORDINATOR"];
    return told;
  }
  const own: Choice = { place: "own", package: "package" };

  /** The film program and its courier at the other place. */
  async function place(h: Harness) {
    const { pass = "" } = (await h.stub.hand("own")) ?? {};
    const hash = sha256Hex(new TextEncoder().encode(pass));
    const say = (message: Message) => h.stub.lease(1, hash, message);
    const at = {
      say,
      pass,
      /** Said once it was told to run. */
      status: undefined as Record<string, unknown> | undefined,
      run: undefined as Record<string, unknown> | undefined,
      film: [] as number[],
      asked: [] as string[],
      paused: false,
      /** Its questions were paid here, all but what the test says. */
      books: true,
      /** The film program answers nothing, while its courier still asks. */
      hangs: false,
      /** Takes no more parts than these, and says nothing about the next. */
      parts: 9,
      questions: [] as Uint8Array<ArrayBuffer>[],
      answers: [] as Record<string, unknown>[],
      begin: (id = program) =>
        say({ do: "begin", package: "package", program: id, walls: true }),
      step: async () => {
        let over = false;
        const pump = (async () => {
          while (!over) {
            const { status, json } = await say({
              do: "calls",
              have: [],
              paused: at.paused,
            });
            if (status === 410) return;
            const { calls = [] } = (json ?? {}) as { calls?: About[] };
            await Promise.all(calls.map(serve));
          }
        })();
        await h.step();
        over = true;
        // Something it does not have: this is answered at once, and the call before it with nothing.
        await say({ do: "calls", have: ["none"], paused: false });
        await pump;
      },
    };
    type About = { id: string; method: string; path: string; length: number };
    const reply = async (path: string, body: string): Promise<Response> => {
      const none = new Response(null, { status: 204 });
      if (path === "/status") {
        if (at.hangs) return new Response(null, { status: 503 });
        if (!at.run)
          return Response.json({
            state: "empty",
            protocol: 3,
            asks: 1,
            fetch: 1,
          });
        const { openaiMicros } = at.status ?? {};
        if (at.books && typeof openaiMicros === "number")
          await runInDurableObject(h.stub, (_, { storage: { kv } }) => {
            const asks = kv.get<{ paid: number }>("asks");
            if (asks)
              kv.put("asks", {
                ...asks,
                paid: Math.max(asks.paid, openaiMicros),
              });
          });
        let have = 0;
        while (at.film.includes(have)) have++;
        return Response.json(
          at.status ?? {
            state: "running",
            downloads: 2,
            film: { have },
            fetched: [],
          },
        );
      }
      if (path === "/run") {
        at.run = JSON.parse(body);
        return new Response(null, { status: 202 });
      }
      const [, part] = path.match(/^\/film\/(\d+)$/) ?? [];
      if (part) {
        if (at.film.length >= at.parts)
          return new Response(null, { status: 503 });
        at.film.push(Number(part));
        return none;
      }
      if (path.startsWith("/ask")) {
        const next = at.questions.shift();
        return next
          ? new Response(next, {
              headers: { "Content-Length": String(next.length) },
            })
          : new Response(null, { status: 409 });
      }
      if (path === "/answer") {
        at.answers.push(JSON.parse(body));
        return none;
      }
      return h.host.responses.get(path)?.() ?? new Response(path);
    };
    const serve = async ({ id, method, path, length }: About) => {
      at.asked.push(`${method} ${path}`);
      const body = length
        ? await new Response(
            (await say({ do: "body", id })).body as ReadableStream,
          ).text()
        : "";
      const answer = await reply(path, body);
      const bytes = new Uint8Array(await answer.arrayBuffer());
      const piece = {
        k: 0,
        of: 1,
        size: bytes.length,
        status: answer.status,
        type: answer.headers.get("Content-Type") ?? "",
        headers: {},
      };
      await say({ do: "piece", id, piece });
      const held = { mark: "mark", bytes };
      // The same piece twice: the second changes nothing.
      await say({ do: "landed", id, piece, held });
      await say({ do: "landed", id, piece, held });
    };
    return at;
  }
  /** The first half hour is in R2 and the other place has the job. */
  async function away(h: Harness, ...choices: Choice[]) {
    const told = choosing(h, ...(choices.length ? choices : [own]));
    await launch(h);
    expect(runs(h)[0].fetch).toBe(true);
    h.host.status = loading(1);
    await until(h.step, () => told.calls.includes("choose"));
    return told;
  }
  const until = async (
    step: () => Promise<unknown>,
    done: () => Promise<unknown> | unknown,
  ) => {
    for (let i = 0; i < 25 && !(await done()); i++) await step();
    expect(await done()).toBeTruthy();
  };
  /** The container was told to read, or began again with the film, and ends the job. */
  async function endsAtContainer(h: Harness) {
    h.host.status = loading(2, { film: { have: 9 } });
    await until(h.step, async () => {
      const master = await film.get(`${ownPrefix(h)}master.json`);
      return master && !("more" in ((await master.json()) as object));
    });
    offerReplay(h, whole, complete());
    await until(h.step, async () => (await h.snapshot()).closed);
    expect(await h.job()).toMatchObject({ state: "complete" });
    expect(await (await film.get(`${ownPrefix(h)}index.json`))?.json()).toEqual(
      whole,
    );
    const { objects } = await film.list({ prefix: `lease/${h.stub.id}/` });
    expect(objects).toEqual([]);
  }

  it("is read there while the container downloads on, and the container goes", async () => {
    const h = await setup();
    const { calls } = await away(h);
    expect(await kept(h)).toMatchObject({ away: 1 });
    expect(await leases(h)).toMatchObject([{ n: 1, place: "own" }]);
    const at = await place(h);
    // Not taken yet: the container stays.
    h.host.status = loading(1);
    await h.step();
    expect(h.container.running).toBe(true);
    await at.begin();
    await until(at.step, () => at.film.length === 5);
    // It is told all half hours before the second is cut, and signs in nowhere.
    expect(at.run?.film).toEqual({ blocks: times });
    for (const name of ["fetch", "livebarnEmail", "livebarnPassword"])
      expect(at.run).not.toHaveProperty(name);
    expect(h.container.running).toBe(true);
    h.host.status = loading(2);
    await until(at.step, () => at.film.length === 9);
    await until(at.step, () => !h.container.running);
    expect(calls.filter((name) => name === "leave")).toHaveLength(1);
    expect(at.film.toSorted()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    at.status = { ...complete(), replay: whole };
    await until(at.step, async () => (await h.snapshot()).closed);
    expect(await h.job()).toMatchObject({ state: "complete" });
    expect(await leases(h)).toMatchObject([
      { ended: { why: "done" }, step: 3 },
    ]);
    // Each file left the container once, and the container never read.
    expect(files(h, /^\/replay\//)).toEqual(
      whole.parts.map((_, n) => `/replay/${n}.mp4`),
    );
    expect(files(h, /^\/read$/)).toEqual([]);
    expect(runs(h)).toHaveLength(1);
    expect(calls.filter((name) => name === "choose")).toHaveLength(1);
    expect((await at.begin()).status).toBe(410);
  });

  it("is read at the container when the place is gone and takes no offer", async () => {
    const h = await setup();
    await away(h);
    expect(await leases(h)).toMatchObject([{ n: 1, place: "own" }]);
    vi.setSystemTime(Date.now() + 90_000);
    await until(h.step, () => files(h, /^\/read$/).length === 1);
    expect(await leases(h)).toMatchObject([
      { place: "own", ended: { why: "start" } },
      { place: "container" },
    ]);
    await endsAtContainer(h);
  });

  it("is given every network, then the forms for the chip", async () => {
    const h = await setup();
    const store = weightStore();
    await away(h);
    h.host.weights = store.bucket;
    const at = await place(h);
    await at.begin();
    await until(at.step, () => at.run);
    const chips = liveWeights("review").flatMap(({ form }) =>
      form ? [`/weights/${form.sha256}`] : [],
    );
    expect(chips.length).toBeGreaterThan(0);
    expect(at.asked.filter((call) => call.includes("/weights/"))).toEqual(
      [...store.paths, ...chips].map((path) => `PUT ${path}`),
    );
  });

  it("waits for a place while the download goes on, then reads here", async () => {
    const h = await setup();
    const wait: Choice = { place: "wait" };
    const { calls } = await away(h, wait, wait, { place: "container" });
    expect(files(h, /^\/read$/)).toEqual([]);
    h.host.status = loading(2);
    await h.step();
    await h.step();
    expect(files(h, /^\/replay\//)).toHaveLength(9);
    // Asked every 15 seconds, not at every look.
    expect(calls.filter((name) => name === "choose")).toHaveLength(1);
    vi.setSystemTime(Date.now() + 15_000);
    await h.step();
    expect(files(h, /^\/read$/)).toEqual([]);
    vi.setSystemTime(Date.now() + 15_000);
    await h.step();
    await h.step();
    expect(files(h, /^\/read$/)).toHaveLength(1);
    expect(await leases(h)).toEqual([]);
    await endsAtContainer(h);
  });

  it("ends at its deadline while it waits for a place", async () => {
    const h = await setup();
    await away(h, { place: "wait" });
    vi.setSystemTime((await kept(h)).deadline);
    await until(h.step, async () => (await h.snapshot()).closed);
    expect(await h.job()).toMatchObject({ state: "failed" });
    expect(h.container.running).toBe(false);
  });

  it("moves on in the middle of a half hour when the place falls silent", async () => {
    const h = await setup();
    const { calls } = await away(h);
    const at = await place(h);
    await at.begin();
    at.parts = 2;
    await until(at.step, () => at.film.length === 2);
    expect(await film.head(`${ownPrefix(h)}8.mp4`)).toBeNull();
    vi.setSystemTime(Date.now() + 6 * minute);
    h.host.status = loading(1);
    await until(h.step, () => files(h, /^\/read$/).length);
    expect(await leases(h)).toMatchObject([
      { place: "own", ended: { why: "silent" }, step: 3 },
      { place: "container" },
    ]);
    expect((await kept(h)).away).toBeUndefined();
    expect(calls).toContain("free");
    // What it sends now is of a lease that is over.
    const piece = { k: 0, of: 1, size: 0, status: 204, type: "", headers: {} };
    expect(await at.say({ do: "piece", id: "0", piece })).toEqual({
      status: 410,
    });
    await endsAtContainer(h);
    expect(runs(h)).toHaveLength(1);
    expect(files(h, /^\/replay\//)).toHaveLength(9);
    expect(calls.filter((name) => name === "choose")).toHaveLength(1);
  });

  it.each(["ended", "calls gone", "folder deleted", "next lease"])(
    "goes on after a restart in the middle of moving on: %s",
    async (step) => {
      const h = await setup();
      const told = await away(h);
      const at = await place(h);
      await at.begin();
      await until(at.step, () => at.film.length === 5);
      const list = env.HONE_FILM.list.bind(env.HONE_FILM);
      let failed = false;
      if (step === "calls gone")
        vi.spyOn(env.HONE_FILM, "list").mockImplementation(async (options) => {
          if (failed || !options?.prefix?.startsWith("lease/"))
            return list(options);
          failed = true;
          throw new Error("Unavailable");
        });
      if (step === "folder deleted") told.fails = "free";
      expect(await h.stub.drop("own")).toBe(true);
      if (step !== "ended") await h.step();
      const all = await leases(h);
      expect(all.map((lease) => lease.step)).toEqual(
        {
          ended: [1],
          "calls gone": [2],
          "folder deleted": [3],
          "next lease": [3, undefined],
        }[step],
      );
      await evictDurableObject(h.stub);
      await until(h.step, () => files(h, /^\/read$/).length);
      expect(await leases(h)).toMatchObject([
        { ended: { why: "silent" }, step: 3 },
        { n: 2, place: "container" },
      ]);
      await endsAtContainer(h);
      expect(files(h, /^\/read$/)).toHaveLength(1);
      expect(runs(h)).toHaveLength(1);
    },
  );

  it.each([
    ["began anew", "again"],
    ["says that it failed", "program"],
    ["lost the job", "program"],
  ])("moves on when the program there %s", async (what, why) => {
    const h = await setup();
    await away(h);
    const at = await place(h);
    await at.begin();
    await until(at.step, () => at.film.length === 5);
    if (why === "again")
      expect((await at.begin("fedcba9876543210")).status).toBe(410);
    else if (what === "lost the job") at.run = undefined;
    else at.status = failedReview();
    await at.step();
    await until(h.step, () => files(h, /^\/read$/).length);
    expect(await leases(h)).toMatchObject([{ ended: { why } }, { n: 2 }]);
    // The container was told to pass over when it began.
    await runInDurableObject(h.stub, (_, { storage }) => {
      expect(storage.kv.get("asks")).toMatchObject({ passesOver: true });
    });
    await endsAtContainer(h);
  });

  it.each(["is lost while it hands in", "gives a lower bill"])(
    "keeps the bill of a place that %s after a price came late",
    async (what) => {
      const h = await setup();
      await away(h);
      const at = await place(h);
      await at.begin();
      h.host.status = loading(2);
      await until(at.step, () => at.film.length === 9);
      const book = (paid: number, held: number) =>
        runInDurableObject(h.stub, (_, { storage: { kv } }) => {
          const asks = kv.get<object>("asks");
          kv.put("asks", { ...asks, passesOver: true, paid, own: paid, held });
        });
      const result = complete();
      const paid = result.openaiMicros + 900;
      const bill = paid + 23_000;
      at.books = false;
      await book(paid, 23_000);
      at.status = {
        ...result,
        openaiMicros: bill,
        offered: 2,
        replay: whole,
        passedOver: {
          plays: 1,
          action: 0,
          wide: 0,
          lost: { action: 0, wide: 0, read: 2, check: 0 },
          micros: 23_900,
          heldMicros: 23_000,
        },
      };
      const clip = `/clip/${result.clips[0]?.id}`;
      h.host.responses.set(clip, () => new Response(null, { status: 503 }));
      await until(at.step, async () => "known" in (await kept(h)));
      expect(await kept(h)).toMatchObject({
        away: 1,
        known: { openaiMicros: bill },
      });
      await book(paid + 1_500, 0);
      h.host.responses.delete(clip);
      if (what === "gives a lower bill") {
        at.status = { ...complete(), replay: whole };
        await until(at.step, async () => (await h.snapshot()).closed);
        expect(await h.job()).toMatchObject({
          state: "uncertain",
          heldMicros: h.quote.totalMicros,
        });
        return;
      }
      await h.stub.drop("own");
      h.host.paid = paid + 1_500;
      h.host.status = { state: "empty", protocol: 3, asks: 1, fetch: 1 };
      await until(h.step, () => runs(h).length === 2);
      await endsAtContainer(h);
      expect(await balance()).toMatchObject({
        heldMicros: 0,
        spent: { openaiMicros: bill },
      });
    },
  );

  it("starts a container once more, in a place of its own, when all film was in R2", async () => {
    const h = await setup();
    const { calls } = await away(h);
    const at = await place(h);
    await at.begin();
    h.host.status = loading(2);
    await until(at.step, () => at.film.length === 9);
    const { deadline } = await kept(h);
    vi.setSystemTime(Date.now() + 6 * minute);
    h.host.status = { state: "empty", protocol: 3, asks: 1, fetch: 1 };
    await until(h.step, () => runs(h).length === 2);
    expect(calls.filter((name) => name === "enter")).toHaveLength(2);
    expect(h.container.start).toHaveBeenCalledTimes(2);
    expect((await kept(h)).deadline).toBe(deadline);
    const [, again] = runs(h);
    expect(again.film.blocks).toHaveLength(2);
    expect(again).not.toHaveProperty("fetch");
    expect(again).not.toHaveProperty("livebarnEmail");
    await endsAtContainer(h);
  });

  it("goes back to a container that begins again when it is lost in its download", async () => {
    const h = await setup();
    await away(h);
    const at = await place(h);
    await at.begin();
    await until(at.step, () => at.film.length === 5);
    h.container.running = false;
    h.host.status = { state: "empty", protocol: 3, asks: 1, fetch: 1 };
    await until(at.step, () => runs(h).length === 2);
    expect(await leases(h)).toMatchObject([
      { ended: { why: "stopped" } },
      { n: 2, place: "container" },
    ]);
    expect(runs(h)[1].film.blocks).toHaveLength(1);
    await endsAtContainer(h);
  });

  it("opens to one of two that ask at once", async () => {
    const h = await setup();
    await away(h);
    const both = await Promise.all([place(h), place(h)]);
    const begun = await Promise.all(both.map((at) => at.begin()));
    expect(begun.map(({ status }) => status).toSorted()).toEqual([200, 404]);
  });

  it("reads in the container when its image does not know the other places", async () => {
    const h = await setup();
    const { calls } = choosing(h, own);
    h.host.status = { state: "empty", protocol: 3, asks: 1 };
    await launch(h);
    expect(runs(h)).toHaveLength(1);
    expect(runs(h)[0]).not.toHaveProperty("fetch");
    h.host.status = { state: "running", downloads: 2, master: whole };
    await endsAtContainer(h);
    expect(calls).not.toContain("choose");
    expect(files(h, /^\/read$/)).toEqual([]);
  });

  it("never sends film to an image that does not know it", async () => {
    const h = await setup();
    await away(h, { place: "wait" });
    h.host.status = { state: "empty", protocol: 3, asks: 1 };
    await until(h.step, async () => (await h.snapshot()).closed);
    expect(await h.job()).toMatchObject({ state: "failed" });
    expect(runs(h)).toHaveLength(1);
  });

  it("moves on when the program there hangs, but not in a pause", async () => {
    const h = await setup();
    await away(h);
    const at = await place(h);
    await at.begin();
    await until(at.step, () => at.film.length === 5);
    at.hangs = true;
    const later = async () => {
      vi.setSystemTime(Date.now() + 2 * minute);
      await at.say({ do: "calls", have: ["none"], paused: at.paused });
      await at.step();
    };
    await at.step();
    await later();
    // An answer in between begins the count again, and so does a pause.
    at.hangs = false;
    await at.step();
    at.hangs = true;
    await later();
    await later();
    at.paused = true;
    for (let i = 0; i < 4; i++) await later();
    at.paused = false;
    await later();
    await later();
    expect((await leases(h))[0]?.ended).toBeUndefined();
    await later();
    await later();
    await until(h.step, () => files(h, /^\/read$/).length);
    expect(await leases(h)).toMatchObject([
      { ended: { why: "program" } },
      { place: "container" },
    ]);
    await endsAtContainer(h);
  });

  it("ends as silent a place whose line is gone, not as a broken program", async () => {
    const h = await setup();
    await away(h);
    const at = await place(h);
    await at.begin();
    await until(at.step, () => at.film.length === 5);
    await runInDurableObject(h.stub, (instance) => {
      const { leases } = instance as unknown as { leases: { ask: unknown } };
      leases.ask = () => Promise.reject(new Error("line dead"));
    });
    // Nothing is said from here on: over five minutes, under the six of silence.
    vi.setSystemTime(Date.now() + 10_000);
    await h.step();
    vi.setSystemTime(Date.now() + 5 * minute + 20_000);
    await until(h.step, () => files(h, /^\/read$/).length);
    expect(await leases(h)).toMatchObject([
      { ended: { why: "silent" } },
      { place: "container" },
    ]);
    await endsAtContainer(h);
  });

  it("doubts the networks of a job whose place breaks after its container stood down", async () => {
    const judge = {
      part: "puck-judge",
      floor: released["puck-judge"].live,
      net: { sha256: "a".repeat(64), bytes: 1 },
      since: 1,
      settled: true,
    };
    const h = await setup();
    await away(h);
    const at = await place(h);
    await at.begin();
    h.host.status = loading(2);
    await until(at.step, () => at.film.length === 9);
    const run = () =>
      runInDurableObject(h.stub, (_, { storage: { kv } }) =>
        kv.get<Record<string, unknown>>("run"),
      );
    await until(h.step, async () => (await run())?.parked);
    await runInDurableObject(h.stub, (_, { storage: { kv } }) => {
      const run = kv.get<object>("run");
      const weights = { until: 0, spent: 0, tried: [] };
      kv.put("run", {
        ...run,
        nets: [judge],
        weights: { ...weights, arrived: ["puck-judge"] },
      });
    });
    at.status = failedReview();
    await at.step();
    await until(h.step, async () => !(await run())?.away);
    expect(await run()).toMatchObject({ nets: [], doubted: [judge] });
  });

  it("moves on after two hours, however much is said there", async () => {
    const h = await setup();
    await away(h);
    const at = await place(h);
    await at.begin();
    await until(at.step, () => at.film.length === 5);
    const end = (await leases(h))[0]?.until ?? 0;
    while (Date.now() + 5 * minute < end) {
      vi.setSystemTime(Date.now() + 5 * minute);
      await at.say({ do: "calls", have: ["none"], paused: false });
    }
    await at.step();
    expect((await leases(h))[0]?.ended).toBeUndefined();
    vi.setSystemTime(end);
    await until(h.step, () => files(h, /^\/read$/).length);
    expect(await leases(h)).toMatchObject([
      { ended: { why: "time" } },
      { place: "container" },
    ]);
    await endsAtContainer(h);
  });

  it("never replaces a file of the container with a late one from there", async () => {
    const h = await setup();
    await away(h);
    const at = await place(h);
    await at.begin();
    h.host.status = loading(2);
    await until(at.step, () => at.film.length === 9);
    const put = vi.spyOn(env.HONE_FILM, "put");
    at.status = { ...complete(), replay: whole };
    await until(at.step, async () => (await h.snapshot()).closed);
    const wrote = put.mock.calls.filter(([key]) =>
      key.startsWith(ownPrefix(h)),
    );
    expect(wrote.map(([key]) => key)).toContain(`${ownPrefix(h)}index.json`);
    for (const [, , options] of wrote)
      expect(options?.onlyIf).toEqual({ etagDoesNotMatch: "*" });
    put.mockRestore();
    // The store keeps to it: the first file stays, whoever comes after.
    const key = `${ownPrefix(h)}late`;
    const once = { onlyIf: { etagDoesNotMatch: "*" } };
    expect(await film.put(key, "container")).not.toBeNull();
    expect(await film.put(key, "late", once)).toBeNull();
    expect(await (await film.get(key))?.text()).toBe("container");
    await film.delete(key);
    expect(await film.put(key, "first", once)).not.toBeNull();
  });

  it.each([
    ["had it", false],
    ["still waits for it", true],
  ])("pays an answer once when the place before %s", async (_, waits) => {
    const question = (step: string) => {
      const words = new TextEncoder().encode("What?");
      const header = new TextEncoder().encode(
        JSON.stringify({
          id: 1,
          step,
          question: "action",
          form: null,
          text: words.length,
          pictures: [4],
        }),
      );
      const size = new Uint8Array(4);
      new DataView(size.buffer).setUint32(0, header.length);
      return Uint8Array.of(...size, ...header, ...words, 0xff, 0xd8, 0xff, 1);
    };
    let held = waits;
    const paid = vi.fn(async (url: string, init: RequestInit) => {
      while (held && url.endsWith("/responses")) await scheduler.wait(1);
      return Response.json(
        url.endsWith("/input_tokens")
          ? { input_tokens: 9 }
          : {
              model: JSON.parse(String(init.body)).model,
              status: "completed",
              output: [
                {
                  type: "message",
                  status: "completed",
                  content: [{ type: "output_text", text: '{"windows":[]}' }],
                },
              ],
              usage: { input_tokens: 9, output_tokens: 9 },
            },
      );
    });
    const sent = () =>
      paid.mock.calls.filter(([url]) => url.endsWith("/responses"));
    vi.stubGlobal("fetch", paid);
    try {
      const h = await setup();
      await away(h);
      const at = await place(h);
      await at.begin();
      at.questions.push(question("count"), question("answer"));
      const text = '{"windows":[]}';
      if (waits) await until(at.step, () => sent().length);
      else {
        await until(at.step, () => at.answers.length === 2);
        expect(at.answers[1]).toMatchObject({ id: 1, text });
      }
      expect(sent()).toHaveLength(1);
      await h.stub.drop("own");
      const here = [question("count"), question("answer")];
      const answers: Record<string, unknown>[] = [];
      h.host.ask = async () => {
        const next = here.shift();
        return next
          ? new Response(next, {
              headers: { "Content-Length": String(next.length) },
            })
          : new Response(null, { status: 409 });
      };
      h.host.responses.set("/answer", () => {
        const { body } = h.traffic.at(-1) ?? {};
        answers.push(JSON.parse(String(body)));
        return new Response(null, { status: 204 });
      });
      h.host.status = loading(1);
      await until(h.step, () => !here.length);
      held = false;
      await until(
        () => scheduler.wait(1),
        () => answers.length === 2,
      );
      expect(answers[1]).toMatchObject({ id: 1, text });
      // Left in the middle, the job's work reaches into the next test.
      await endsAtContainer(h);
      expect(sent()).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("never leaves the container with a film somebody uploaded", async () => {
    const req = request();
    delete req.recording;
    await upload(req, "rink");
    const h = await setup(req);
    const { calls } = choosing(h, own);
    await h.start();
    await until(h.step, () => runs(h).length);
    expect(runs(h)[0]).not.toHaveProperty("fetch");
    h.host.status = loading(1, { downloads: 0 });
    delete (h.host.status as { master?: unknown }).master;
    await h.step();
    await h.step();
    expect(calls).not.toContain("choose");
    expect(await leases(h)).toEqual([]);
    expect(await h.stub.hand("own")).toBeNull();
  });
});

describe("a refused LiveBarn sign-in", () => {
  const coordinator = () =>
    (env as Env).HONE_COORDINATOR.getByName("installation");
  const clear = () =>
    runInDurableObject(coordinator(), (_, { storage }) => {
      storage.kv.delete("sign-in-held");
      storage.kv.delete("sign-in-unanswered");
      storage.kv.delete("leases");
    });
  beforeEach(clear);
  afterEach(clear);

  async function refusedBy(error: string) {
    const h = await setup();
    await h.start();
    await h.step();
    await h.step();
    expect(h.posts()).toHaveLength(1);
    h.host.status = { ...failedReview(), error, downloads: 0, openaiMicros: 0 };
    await h.step();
    return h;
  }

  it("starts no other recording that day, uncharged, while an upload goes through", async () => {
    expectLogs("livebarn_sign_in_refused");
    const first = await refusedBy("sign_in_refused");
    expect(await first.job()).toMatchObject({ state: "failed", heldMicros: 0 });
    expect(await coordinator().maySignIn()).toBe(false);

    const next = await setup();
    await next.start();
    await next.step();
    expect(next.container.start).not.toHaveBeenCalled();
    expect(await next.job()).toMatchObject({
      state: "failed",
      heldMicros: 0,
      error: "LiveBarn is unavailable.",
    });
    expect((await balance()).spentMicros).toBe(0);

    const req = { ...request(), recording: undefined };
    await upload(req, "rink");
    const own = await setup(req);
    await own.start();
    await own.step();
    expect(own.container.start).toHaveBeenCalledOnce();
  });

  it("does not end a job whose film is stored when it begins again", async () => {
    expectLogs("livebarn_sign_in_refused");
    await coordinator().refuseSignIn();
    const h = await setup();
    await h.start();
    await runInDurableObject(h.stub, (_, { storage }) => {
      const run = storage.kv.get<object>("run");
      storage.kv.put("run", { ...run, master: { published: true } });
    });
    await h.step();
    expect(h.container.start).toHaveBeenCalledOnce();
    expect(await h.job()).not.toMatchObject({ state: "failed" });
  });

  it("keeps a hold when an older claim is heard again", async () => {
    expectLogs("livebarn_sign_in_refused");
    const blocks = ["b".repeat(64)];
    await coordinator().enter("older", true, Date.now() + 60_000);
    await coordinator().authorize("older", blocks);
    await coordinator().refuseSignIn();
    expect(await coordinator().authorize("older", blocks)).toBe(true);
    expect(await coordinator().maySignIn()).toBe(false);
  });

  it("takes an older container's word as before and holds nothing", async () => {
    const h = await refusedBy("unauthorized");
    expect(await h.job()).toMatchObject({
      state: "failed",
      error: "Recording access failed.",
    });
    expect(await coordinator().maySignIn()).toBe(true);
  });

  it("allows a few unanswered passwords a day, and then none", async () => {
    expectLogs("livebarn_sign_in_refused");
    const h = await refusedBy("sign_in_unanswered");
    expect(await h.job()).toMatchObject({
      state: "failed",
      heldMicros: 0,
      error: "LiveBarn is unavailable.",
    });
    // The same job heard again is not a second password.
    await coordinator().unansweredSignIn("again");
    await coordinator().unansweredSignIn("again");
    expect(await coordinator().maySignIn()).toBe(true);
    await coordinator().unansweredSignIn("third");
    expect(await coordinator().maySignIn()).toBe(false);
  });

  it("counts unanswered passwords anew each day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-01T20:00:00Z"));
      await coordinator().unansweredSignIn("one");
      await coordinator().unansweredSignIn("two");
      vi.setSystemTime(new Date("2026-12-02T20:00:00Z"));
      await coordinator().unansweredSignIn("three");
      expect(await coordinator().maySignIn()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("adds up holds that follow one another", async () => {
    expectLogs("livebarn_sign_in_refused");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const at = (when: string) => vi.setSystemTime(new Date(when));
      // 6 AM in Los Angeles is 14:00 UTC.
      at("2026-12-01T20:00:00Z");
      await coordinator().refuseSignIn();
      at("2026-12-02T15:00:00Z");
      await coordinator().refuseSignIn();
      const held = await coordinator().signInHold();
      // 18 hours of the first and 23 of the second.
      expect((held?.until ?? 0) - (held?.from ?? 0)).toBe(41 * 3_600_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is over once a container has signed in", async () => {
    expectLogs("livebarn_sign_in_refused");
    await coordinator().refuseSignIn();
    const token = "job";
    await coordinator().enter(token, true, Date.now() + 60_000);
    await coordinator().authorize(token, ["a".repeat(64)]);
    expect(await coordinator().maySignIn()).toBe(true);
  });
});

describe("a reading of another team's game for its record alone", () => {
  const head = madeUp.head as unknown as Head;
  const sent = Object.entries(madeUp.files).flatMap(([part, minutes]) =>
    Object.entries(minutes).map(
      ([n, text]) =>
        [
          `/record/${part}/${n}`,
          Uint8Array.from(atob(text as string), (c) => c.charCodeAt(0)),
        ] as const,
    ),
  );
  const game = {
    key: "league-game-7",
    home: "p:one",
    away: "p:two",
    homeName: "One",
    awayName: "Two",
    startsAt: now - 86400,
    minutes: 20,
    rink: "Sno-King Renton Large Ice",
    venue: "Sno-King Renton",
    surface: "Large Ice",
  };
  const order = () =>
    runInDurableObject(workshop(), (_, { storage }) =>
      orderRecord(storage, runtime, { guildId, teamId }, game, now),
    );
  const row = (id: string) =>
    db((sql) =>
      sql
        .exec<{
          state: string;
          active: number;
          coverage: string | null;
        }>("SELECT state,active,coverage FROM hone_jobs WHERE id=?", id)
        .toArray()
        .at(0),
    );
  const drain = () =>
    runInDurableObject(workshop(), (_, { storage }) =>
      drainReplayCleanup(storage, film, guildId),
    );
  /** Every table with a row that names the job. */
  const holding = (id: string) =>
    db((sql) =>
      sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'",
        )
        .toArray()
        .filter(({ name }) =>
          JSON.stringify(
            sql.exec(`SELECT * FROM "${name}"`).toArray(),
          ).includes(id),
        )
        .map(({ name }) => name)
        .sort(),
    );

  const driven = async () => {
    const dispatch = await order();
    if (!dispatch) throw new Error("Expected an order");
    const { id } = dispatch;
    const quote = dispatch.quote as BudgetQuote;
    return runnerDriver({ guildId, teamId, id }, quote, runtime);
  };
  /** The container has read the game and hands over its record. */
  const handIn = (h: Harness) => {
    h.host.status = {
      ...unscreened(0, h.quote.downloads),
      cache: false,
      verificationMicros: 0,
      openaiMicros: 0,
      record: head,
      numbers: [],
    };
    for (const [path, data] of sent)
      h.host.responses.set(
        path,
        () =>
          new Response(data, {
            headers: { "Content-Length": String(data.byteLength) },
          }),
      );
  };
  const finish = async (h: Harness) => {
    for (let i = 0; i < 6 && (await row(h.ticket.id))?.state === "running"; i++)
      await h.step();
  };
  const usage = () =>
    db((sql) => videoUsage(sql, { ...actor, now }, runtime).used);
  const nothing = { footageMinutes: 0, downloadMinutes: 0, downloads: 0 };

  it("ends and settles a reading whose container is lost, and can order it again", async () => {
    const h = await driven();
    await launch(h);
    // Not a second time while it runs.
    expect(await order()).toBeUndefined();
    // The container is lost while it reads, and so is the one begun in its place.
    h.host.status = { state: "running" };
    await h.step();
    for (
      let i = 0;
      i < 8 && (await row(h.ticket.id))?.state === "running";
      i++
    ) {
      h.container.running = false;
      h.host.status = { state: "empty", protocol: 3, asks: 1, fetch: 1 };
      await h.step();
    }
    // Ended, not left open: an open one would keep its team from being deleted.
    expect(await row(h.ticket.id)).toMatchObject({
      state: "failed",
      active: 0,
    });
    expect((await billing(h)).actual).toMatchObject({ openaiMicros: 0 });
    expect(await balance()).toMatchObject({ heldMicros: 0 });

    // What failed is ordered again, and no alias is left behind by asking.
    const again = await driven();
    expect(again.ticket.id).not.toBe(h.ticket.id);
    await launch(again);
    handIn(again);
    await finish(again);
    expect(await row(again.ticket.id)).toMatchObject({ state: "complete" });
    expect(await order()).toBeUndefined();
    expect(
      await db((sql) =>
        sql.exec("SELECT * FROM hone_budget_aliases").toArray(),
      ),
    ).toEqual([]);
  });

  it("takes none of the team's recording time", async () => {
    const h = await driven();
    expect(await usage()).toEqual(nothing);
    await launch(h);
    handIn(h);
    await finish(h);
    expect(await row(h.ticket.id)).toMatchObject({ state: "complete" });
    expect(await usage()).toEqual(nothing);
  });

  it("takes a record that needs longer than a replay would", async () => {
    const h = await driven();
    await launch(h);
    handIn(h);
    const [first, data] = sent[0] as (typeof sent)[number];
    h.host.responses.set(first, () => new Response(null, { status: 503 }));
    await h.step();
    await h.step();
    vi.setSystemTime((now + 6 * 60) * 1000);
    await evictDurableObject(h.stub);
    h.host.responses.set(
      first,
      () =>
        new Response(data, {
          headers: { "Content-Length": String(data.byteLength) },
        }),
    );
    await finish(h);
    expect(await row(h.ticket.id)).toMatchObject({
      state: "complete",
      coverage: JSON.stringify({ replay: { record: true } }),
    });
  });

  it("orders no game longer than a rink's film", async () => {
    const long = (minutes: number) =>
      runInDurableObject(workshop(), (_, { storage }) =>
        orderRecord(
          storage,
          runtime,
          { guildId, teamId },
          { ...game, minutes },
          now,
        ),
      );
    expect(await long(rinkFilmMinutes + 1)).toBeUndefined();
    expect(await long(rinkFilmMinutes)).toBeDefined();
  });

  it("reads a request that is no JSON as an ordinary one", async () => {
    const listed = await db((sql) =>
      sql
        .exec<{ listed: number }>(
          `SELECT NOT (${recordOnly("j")}) AS listed FROM (SELECT 'x' AS request) j`,
        )
        .one(),
    );
    expect(listed).toEqual({ listed: 1 });
  });

  it("buys it once, without OpenAI, shows it nowhere and removes it after 30 days", async () => {
    const dispatch = await order();
    if (!dispatch) throw new Error("Expected an order");
    expect(dispatch.quote).toMatchObject({ clips: 0, openaiMicros: 0 });
    expect(await order()).toBeUndefined();
    const { id } = dispatch;
    const h = runnerDriver(
      { guildId, teamId, id },
      dispatch.quote as BudgetQuote,
      runtime,
    );
    await launch(h);
    expect(h.posts()[0]).toMatchObject({
      recordOnly: true,
      level: "medium",
      maxClips: 0,
      openaiMicros: 0,
      feeds: [],
    });
    h.host.status = {
      ...unscreened(0, dispatch.quote.downloads),
      cache: false,
      verificationMicros: 0,
      openaiMicros: 0,
      record: {
        ...head,
        parts: { ...head.parts, tally: madeUp.tally.part },
      },
      numbers: [[1, 18, 9, 3, 95, 50, 690]],
    };
    const tally = Uint8Array.from(atob(madeUp.tally.file), (c) =>
      c.charCodeAt(0),
    );
    for (const [path, data] of [...sent, ["/record/tally/0", tally] as const])
      h.host.responses.set(
        path,
        () =>
          new Response(data, {
            headers: { "Content-Length": String(data.byteLength) },
          }),
      );
    for (let i = 0; i < 4 && (await row(id))?.state === "running"; i++)
      await h.step();

    const kept = await row(id);
    expect(kept).toMatchObject({ state: "complete", active: 0 });
    expect(JSON.parse(kept?.coverage ?? "null")).toEqual({
      replay: { record: true },
    });
    const prefix = archivePrefix(guildId, teamId, id, false);
    expect((await replayKeys(prefix)).length).toBeGreaterThan(sent.length - 1);
    // What was counted is kept beside it. No advice is, though it was handed over.
    expect(await film.head(scoutFiles(prefix).tally)).not.toBeNull();
    expect(
      (await replayKeys(prefix)).filter((key) => key.includes("answers")),
    ).toEqual([]);
    expect(replayRequests(h)).toEqual([]);
    expect((await billing(h)).actual).toMatchObject({ openaiMicros: 0 });
    expect(await balance()).toMatchObject({ heldMicros: 0, spentMicros: 0 });

    // Neither its list, its film nor its record is anyone's to open.
    expect(await db((sql) => videoJobs(sql, teamId))).toEqual([]);
    expect(
      await db((sql) =>
        replayLocation(sql, actor, `game-${id}`, () => undefined),
      ),
    ).toBeUndefined();
    // What is stored of it is the order and its bill: no evidence, play,
    // number, path or message that anything could be made from.
    expect(await holding(id)).toEqual(["hone_budget_jobs", "hone_jobs"]);

    vi.setSystemTime((now + 29 * 86400) * 1000);
    await drain();
    expect(await row(id)).toBeDefined();
    for (let day = 31; day < 45; day++) {
      vi.setSystemTime((now + day * 86400) * 1000);
      await drain();
    }
    expect(await row(id)).toBeUndefined();
    expect(await replayKeys(prefix)).toEqual([]);
    // Its bill stays, so it is not bought again.
    expect(await order()).toBeUndefined();
  });
});
