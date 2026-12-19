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
import { admit } from "../src/team/coaching/admission";
import { type BudgetConfig, getBudget } from "../src/team/coaching/budget";
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import {
  jobs,
  runner,
  type Ticket,
  type Update,
} from "../src/team/coaching/jobs";
import {
  cachePath,
  clipPath,
  type Runtime,
  uploadPath,
} from "../src/team/coaching/resources";
import type { ReviewedClip, RunRequest } from "../src/team/coaching/video-api";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const teamId = "test-team";
const now = Date.UTC(2030, 0, 20, 12) / 1000;
const startsAt = now - 7200;
const actor = {
  teamId,
  guildId,
  userId,
  now,
  staff: true,
  admin: false,
  review: false,
};
const rates: BudgetConfig = {
  teamId,
  month: "2030-01",
  verified: true,
  fixedMicros: 0,
  subscriptionMicros: 0,
  perGameMicros: 10000,
  perDownloadMicros: 2000,
  perIngestMicros: 5000,
  perAttemptMicros: 75000,
  perFeedHourMicros: 400000,
  openaiMicros: 50000000,
  anthropicMicros: 50000000,
  downloads: 12,
  downloadMinutes: 360,
  footageMinutes: 480,
};
const runtime: Runtime = {
  HONE_PROCESSING: "on",
  HONE_VIDEO_POLICY: JSON.stringify([{ ...rates, guildId }]),
  HONE_LIVEBARN_TOKEN: " test-only-recording ",
  HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
  HONE_LIVEBARN_PASSWORD: "test-only-password",
  HONE_OPENAI_API_KEY: "test-only-openai",
  HONE_ANTHROPIC_API_KEY: "test-only-anthropic",
};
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
          minutes: 60,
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
const balance = () => db((sql) => getBudget(sql, teamId, now, rates));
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
      startsAt + 3600,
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

async function upload(req: RunRequest, angle: "rink" | "goalie") {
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
  req.feeds.push({ id, angle, offset: angle === "rink" ? 0 : -3, seconds: 60 });
  return path;
}

// Only the processor port is simulated. Alarms, eviction, R2, Workshop RPC,
// transaction boundaries and the budget ledger all use the Workers bindings.
async function setup(req = request()) {
  const quote = await db((sql) => {
    const cap = admit(sql, actor, runtime, req, [], false).quote.totalMicros;
    return admit(sql, actor, runtime, req, [], true, cap).quote;
  });
  const ticket = { guildId, teamId, id: req.id };
  const stub = runner(env as Env, ticket);
  const updates: Update[] = [];
  const traffic: {
    method: string;
    path: string;
    auth: string | null;
    redirect?: string;
    body: string;
  }[] = [];
  let beforePost: () => unknown;
  const host = {
    film,
    checkpoint: undefined as unknown,
    status: { state: "empty" } as Record<string, unknown>,
    loseAck: false,
    postStatus: 202,
    unavailable: false,
    runtime: { ...runtime },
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
        const auth = new Headers(init.headers).get("Authorization");
        traffic.push({ method, path, auth, redirect: init.redirect, body });
        if (path === "/authorize") return new Response(null, { status: 204 });
        if (path === "/status") return Response.json(host.status);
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
      const reply = await (env as Env).WORKSHOPS.getByName(guild).honeLifecycle(
        t,
        update,
      );
      if (host.loseAck && update.action === "complete") {
        host.loseAck = false;
        throw new Error("Lost receipt acknowledgement");
      }
      return reply;
    },
  }));
  const step = async () => {
    await runInDurableObject(stub, (instance, state) => {
      beforePost = () => state.storage.kv.get("run");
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
          HONE_COORDINATOR: (env as Env).HONE_COORDINATOR,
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
  const posts = () =>
    traffic.filter((r) => r.method === "POST").map((r) => JSON.parse(r.body));
  const job = () =>
    db((sql) => jobs(sql, teamId).find((j) => j.id === ticket.id));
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
  it("stages each angle once across eviction and starts one private review for concurrent duplicate tickets", async () => {
    const req = request();
    delete req.recording;
    await upload(req, "rink");
    await upload(req, "goalie");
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
    expect(h.updates).toEqual([{ action: "begin" }, { action: "check" }]);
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
        startsAt,
        endsAt: startsAt + 3600,
        expectedSide: "away",
        numbers: [{ number: 18, goalie: false }],
        jerseyColors: colors,
        feeds: [
          { angle: "rink", offset: 0, seconds: 60 },
          { angle: "goalie", offset: -3, seconds: 60 },
        ],
        downloads: 0,
        footageMinutes: 2,
        maxClips: h.quote.clips,
        upgrade: false,
        openaiMicros: h.quote.openaiMicros,
        anthropicMicros: h.quote.anthropicMicros,
        openaiKey: runtime.HONE_OPENAI_API_KEY,
        anthropicKey: runtime.HONE_ANTHROPIC_API_KEY,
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
    h.host.status = complete(1, 0);
    await h.step();
    expect(await h.job()).toMatchObject({ state: "complete" });
    expect(await film.head(cachePath(guildId, teamId, req.id))).toBeNull();
    await closed(h);
  });
});

function complete(count = 1, downloads = 2) {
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
    openaiMicros: 1200 * count,
    anthropicMicros: 2300 * count,
    coverage: {
      complete: false,
      mode: "clips",
      seconds: 180,
      sampledFrames: 900,
      intervals: [{ start: 0, end: 180 }],
    },
  };
}

type Harness = Awaited<ReturnType<typeof setup>>;
async function launch(h: Harness) {
  await h.start();
  await h.step();
  await h.step();
  expect(h.posts()).toHaveLength(1);
}

async function closed(h: Harness) {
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

describe("Hone+ receipts and private media", () => {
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
        startsAt,
        endsAt: startsAt + 3600,
        expectedSide: "away",
        numbers: [],
        jerseyColors: colors,
        feeds: [{ angle: "rink", offset: 0, seconds: 60 }],
        recording,
        downloads: 2,
        footageMinutes: 61,
        maxClips: h.quote.clips,
        upgrade: false,
        openaiMicros: h.quote.openaiMicros,
        anthropicMicros: h.quote.anthropicMicros,
        openaiKey: runtime.HONE_OPENAI_API_KEY,
        anthropicKey: runtime.HONE_ANTHROPIC_API_KEY,
        livebarnToken: "test-only-recording",
      },
    ]);
    const result = complete(9);
    h.host.status = result;
    await h.step();
    expect((await h.snapshot()).run).toMatchObject({ received: 8 });
    expect((await balance()).heldMicros).toBe(h.quote.totalMicros);
    await evictDurableObject(h.stub);
    h.host.loseAck = true;
    await expect(h.step()).rejects.toThrow("Lost receipt acknowledgement");
    const saved = await h.snapshot();
    expect(saved.run).toMatchObject({
      receipt: { action: "complete", cache: true },
    });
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
        result.openaiMicros +
        result.anthropicMicros,
      spent: {
        downloads: 2,
        downloadMinutes: 60,
        openaiMicros: result.openaiMicros,
        anthropicMicros: result.anthropicMicros,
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
      "check",
      "meter",
      "complete",
      "complete",
    ]);
    expect(h.updates[3]).toEqual(h.updates[4]);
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

  it("uses the password fallback only on a funded recording and no recording credentials on a cached Deep run", async () => {
    const medium = await setup(request("medium"));
    medium.host.runtime.HONE_LIVEBARN_TOKEN = " ";
    await launch(medium);
    expect(medium.posts()[0]).toMatchObject({
      recording,
      livebarnEmail: runtime.HONE_LIVEBARN_EMAIL,
      livebarnPassword: runtime.HONE_LIVEBARN_PASSWORD,
    });
    expect(medium.posts()[0]).not.toHaveProperty("livebarnToken");
    medium.host.status = complete();
    await medium.step();
    await closed(medium);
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
        startsAt,
        endsAt: startsAt + 3600,
        expectedSide: "away",
        numbers: [],
        jerseyColors: colors,
        feeds: [],
        downloads: 0,
        footageMinutes: 0,
        maxClips: deep.quote.clips,
        openaiMicros: deep.quote.openaiMicros,
        anthropicMicros: deep.quote.anthropicMicros,
        upgrade: true,
        openaiKey: runtime.HONE_OPENAI_API_KEY,
        anthropicKey: runtime.HONE_ANTHROPIC_API_KEY,
      },
    ]);
    deep.host.status = complete(1, 0);
    await deep.step();
    expect(await deep.job()).toMatchObject({ state: "complete", clips: 1 });
    expect(await film.head(zip)).toBeNull();
    expect((await balance()).spent.downloads).toBe(2);
    await closed(deep);
  });
});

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

  it.each(["team disabled", "game duration revised"])(
    "stops after staging and charges only the started container (%s)",
    async (change) => {
      const req = request();
      const path = await upload(req, "goalie");
      const h = await setup(req);
      await h.start();
      await h.step();
      await h.step();
      if (change === "team disabled") await disable();
      else
        await db((sql) => {
          sql.exec(
            "UPDATE games SET ends_at=ends_at+1800 WHERE id=?",
            req.gameId ?? "",
          );
        });
      await h.step();
      expect(h.posts()).toEqual([]);
      expect(h.updates.map((u) => u.action)).toEqual([
        "begin",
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
});

describe("Hone+ interrupted submissions", () => {
  it("settles only the confirmed download blocks and model amounts on a known partial failure", async () => {
    const h = await setup();
    // Pricing can change between reservation and dispatch. The original
    // month's per-block rate still determines this receipt.
    await runInDurableObject(workshop(), (instance) => {
      const policy = JSON.stringify([
        { ...rates, guildId, perDownloadMicros: 9000 },
      ]);
      Object.assign(instance, {
        env: { ...runtime, HONE_VIDEO_POLICY: policy },
      });
    });
    await launch(h);
    expect(h.quote.downloads).toBe(2);
    h.host.status = {
      state: "failed",
      error: "no_recording",
      uncertain: false,
      downloads: 1,
      openaiMicros: 125,
      anthropicMicros: 0,
    };
    await h.step();
    expect(await h.job()).toMatchObject({ state: "failed", heldMicros: 0 });
    expect((await balance()).spent).toEqual({
      processingMicros: h.quote.processingMicros,
      attemptMicros: h.quote.attemptMicros,
      footageMinutes: h.quote.footageMinutes,
      downloads: 1,
      downloadMinutes: 30,
      recordingMicros: rates.perGameMicros + rates.perDownloadMicros,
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
    "over ceiling",
  ])(
    "keeps the full hold and never repeats POST /run after %s",
    async (reason) => {
      const h = await setup();
      if (reason === "lost response") h.host.postStatus = 0;
      if (reason === "rejected") h.host.postStatus = 503;
      await launch(h);
      expect(h.host.checkpoint).toMatchObject({ launched: true });
      await evictDurableObject(h.stub);
      await h.start();
      if (reason !== "lost response" && reason !== "rejected") {
        await h.step();
        expect((await h.snapshot()).run).toMatchObject({ launched: true });
        if (reason === "stopped") h.container.running = false;
        if (reason === "empty") h.host.status = { state: "empty" };
        if (reason === "deadline") vi.setSystemTime((now + 7 * 3600) * 1000);
        if (reason === "unknown debit")
          h.host.status = {
            state: "failed",
            uncertain: true,
            error: "no_recording",
            downloads: 1,
            openaiMicros: 0,
            anthropicMicros: 0,
          };
        if (reason === "over ceiling")
          h.host.status = {
            ...complete(),
            openaiMicros: h.quote.openaiMicros + 1,
          };
        await h.step();
      }
      expect(h.container.start).toHaveBeenCalledTimes(1);
      expect(h.posts()).toHaveLength(1);
      expect(h.updates.at(-1)).toEqual({ action: "failed", uncertain: true });
      expect(await h.job()).toMatchObject({
        state: "uncertain",
        paidMicros: null,
        heldMicros: h.quote.totalMicros,
      });
      expect(await balance()).toMatchObject({
        spentMicros: 0,
        heldMicros: h.quote.totalMicros,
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
      openaiMicros: 1200,
      anthropicMicros: 2300,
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
  const offer = {
    state: "recording",
    key: "ticket1",
    venue: "11",
    surface: "22",
    view: "pano",
    blocks: [startsAt, startsAt + 1800],
  };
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
      anthropicMicros: 0,
    };
    await h.step();
    expect((await balance()).spent.downloads).toBe(0);
    await closed(h);
  });
  it("settles confirmed costs even when a private clip write fails", async () => {
    const h = await setup();
    await launch(h);
    const result = complete();
    h.host.status = result;
    h.host.film = {
      put: async () => {
        throw new Error("clip write");
      },
      delete: film.delete.bind(film),
    } as unknown as R2Bucket;
    await h.step();
    const charged = await balance();
    expect(charged.heldMicros).toBe(0);
    expect(charged.spent).toMatchObject({
      downloads: 2,
      openaiMicros: result.openaiMicros,
      anthropicMicros: result.anthropicMicros,
    });
    expect(await h.job()).toMatchObject({ state: "failed", clips: 0 });
    expect(h.updates.map((x) => x.action)).toEqual([
      "begin",
      "check",
      "meter",
      "failed",
    ]);
    await closed(h);
  });
});
