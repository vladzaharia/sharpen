import {
  env,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import openSet from "../video/open-set.json";
import manifest from "../video/weights.json";
import { expectLogs } from "./setup";

const real = env as unknown as Env;
const coordinator = () => real.HONE_COORDINATOR.getByName("installation");
const runner = () => real.HONE_RUNNERS.getByName("count");
const day = 86_400_000;
const later = (hours: number) =>
  vi.setSystemTime(Date.now() + hours * 3_600_000);

const reader = { sha256: "a".repeat(64), bytes: 7 };
const released = {
  sha256: manifest.numbers.live,
  bytes: (manifest.numbers.versions as Record<string, { bytes: number }>)[
    manifest.numbers.live
  ]?.bytes as number,
};

/** The weights bucket: only the sizes matter, and no file of 162 MB is made. */
const held = new Map<string, number>();
const object = (key: string) => {
  const size = held.get(key);
  return size === undefined
    ? null
    : { size, body: new Response("x").body as ReadableStream };
};

const host = {
  running: false,
  traffic: [] as string[],
  orders: [] as unknown[],
  auth: new Set<string | null>(),
  status: { state: "done", share: 17.71, cuts: openSet.cuts } as object,
  start: vi.fn((_: ContainerStartupOptions) => {
    host.running = true;
  }),
  destroy: vi.fn(async () => {
    host.running = false;
  }),
};
const container = {
  get running() {
    return host.running;
  },
  start: host.start,
  destroy: host.destroy,
  setInactivityTimeout: async () => {},
  getTcpPort: () => ({
    async fetch(url: string, init: RequestInit) {
      const path = new URL(url).pathname;
      host.traffic.push(`${init.method ?? "GET"} ${path}`);
      host.auth.add(new Headers(init.headers).get("Authorization"));
      if (path === "/status") return Response.json(host.status);
      const body = await new Response(init.body).text();
      if (path === "/count") host.orders.push(JSON.parse(body));
      return new Response(null, { status: path === "/count" ? 202 : 204 });
    },
  }),
};

/** Also after a restart: the object is given its made-up surroundings again. */
const dress = () =>
  runInDurableObject(runner(), (instance, state) => {
    Object.assign(instance, {
      ctx: { storage: state.storage, id: state.id, container },
      env: {
        ...real,
        HONE_WEIGHTS: {
          head: async (key: string) => object(key),
          get: async (key: string) => object(key),
        },
      },
    });
  });
type Stored = { stage: string; token: string; file: { sha256: string } };
const work = () =>
  runInDurableObject(runner(), (_, { storage }) =>
    storage.kv.get<Stored>("count"),
  );
const step = async () => {
  await dress();
  const alarm = await runInDurableObject(runner(), (_, { storage }) =>
    storage.getAlarm(),
  );
  if (alarm !== null && alarm > Date.now()) vi.setSystemTime(alarm);
  return runDurableObjectAlarm(runner());
};
const go = async (between: () => unknown = () => {}) => {
  for (let n = 0; n < 60; n++) {
    if (!(await work())) return;
    await step();
    await between();
  }
  throw new Error("It goes on for ever");
};

let asked: typeof reader | null = reader;
let beside: unknown[] | undefined;
let exceptions: unknown[] = [];
const said: unknown[] = [];
let log: ReturnType<typeof vi.spyOn>;
const store = () =>
  runInDurableObject(coordinator(), (instance) => {
    Object.assign((instance as unknown as { env: Env }).env, {
      HONE_PROCESSING: "on",
      HONE_LEARNING: {
        networks: async (word: { counted: unknown }) => {
          said.push(word.counted);
          return { v: 1, networks: [], count: asked };
        },
        now: async () => ({ night: null, exceptions, stuck: null, beside }),
      },
    });
  });
/** The hourly question. */
const ask = async () => {
  await store();
  await dress();
  await coordinator().wake();
};
const kept = (key: string) =>
  runInDurableObject(coordinator(), (_, { storage }) => storage.kv.get(key));
/** Counts the released reader before the tests that are about another. */
const releasedIsCounted = () =>
  runInDurableObject(coordinator(), (instance) =>
    instance.counted(
      released.sha256,
      `${released.sha256}:${openSet.sha256}:${real.HONE_PACKAGE}`,
      { share: 17.71, cuts: openSet.cuts },
    ),
  );
/** Another release, as the coordinator knows it. */
const release = (mark: string) =>
  runInDurableObject(coordinator(), (instance) => {
    Object.assign((instance as unknown as { env: Env }).env, {
      HONE_PACKAGE: mark,
    });
  });
const uncounted = async () =>
  (await coordinator().learned())?.exceptions.map(({ what }) => what);
/** Steps until the count is ordered and followed. */
const underWay = async () => {
  for (let n = 0; n < 10; n++) {
    if ((await work())?.stage === "follow") return;
    await step();
  }
  throw new Error("Never followed");
};
const review = () =>
  coordinator().enter("review", false, Date.now() + 3_600_000);

beforeEach(async () => {
  // A platform timeout would outlive the made-up container.
  vi.spyOn(AbortSignal, "timeout").mockImplementation(
    () => new AbortController().signal,
  );
  log = vi.spyOn(console, "log").mockImplementation(() => {});
  // 7:30 in the morning in Los Angeles: a night's tries are counted from seven to seven.
  vi.setSystemTime(new Date("2030-01-08T15:30:00Z"));
  Object.assign(host, {
    running: false,
    traffic: [],
    orders: [],
    status: { state: "done", share: 17.71, cuts: openSet.cuts },
  });
  host.auth.clear();
  host.start.mockClear();
  asked = reader;
  exceptions = [];
  said.length = 0;
  held.clear();
  held.set(reader.sha256, reader.bytes);
  held.set(released.sha256, released.bytes);
  held.set(openSet.sha256, openSet.bytes);
});
afterEach(async () => {
  for (const stub of [runner(), coordinator()])
    await runInDurableObject(stub, async (_, { storage }) => {
      await storage.deleteAlarm();
      await storage.deleteAll();
    });
  vi.restoreAllMocks();
});

describe("the count of a number reader in the app's container", () => {
  it("goes without internet, keeps the share and says it with the next question", async () => {
    await releasedIsCounted();
    await ask();
    const token = (await work())?.token;
    await go();
    expect(host.start.mock.calls).toEqual([
      [{ enableInternet: false, env: { HONE_RUN_TOKEN: token } }],
    ]);
    expect([...host.auth]).toEqual([`Bearer ${token}`]);
    expect(host.traffic).toEqual([
      `PUT /weights/${reader.sha256}`,
      `PUT /count/set/${openSet.sha256}`,
      "POST /count",
      "GET /status",
    ]);
    const { sha256, bytes, cuts } = openSet;
    expect(host.orders).toEqual([
      { network: reader, set: { sha256, bytes, cuts } },
    ]);
    expect(host.running).toBe(false);
    expect(await kept("body")).toBeUndefined();
    await ask();
    expect(said.at(-1)).toEqual({
      sha256: reader.sha256,
      set: openSet.sha256,
      share: 17.71,
      cuts: openSet.cuts,
    });
    // The same hash asked again is not counted again.
    expect(await work()).toBeUndefined();
    expect(host.start).toHaveBeenCalledOnce();
    // Another one asked for: the last share is no longer said.
    asked = { sha256: "b".repeat(64), bytes: 7 };
    await ask();
    await ask();
    expect(said.at(-1)).toBeNull();
  });

  it("counts anew what was counted on another open set", async () => {
    await releasedIsCounted();
    const set = "0".repeat(64);
    await runInDurableObject(coordinator(), (_, { storage }) => {
      storage.kv.put("count-asked", { ...reader, set, since: Date.now() });
      storage.kv.put("counted", {
        ...{ sha256: reader.sha256, set },
        ...{ share: 99, cuts: openSet.cuts },
      });
    });
    await ask();
    await go();
    expect(await kept("counted")).toMatchObject({
      set: openSet.sha256,
      share: 17.71,
    });
  });

  it("counts the released reader once after a release", async () => {
    asked = null;
    await ask();
    expect((await work())?.file.sha256).toBe(released.sha256);
    await go();
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('"event":"film_count_done"'),
    );
    expect(await kept("counted-released")).toMatchObject({ share: 17.71 });
    await ask();
    expect(await work()).toBeUndefined();
    // It was not asked for, so the store is not told.
    expect(said.at(-1)).toBeNull();
  });

  it("goes on when the runner restarts between every two steps", async () => {
    await releasedIsCounted();
    await ask();
    await go(async () => {
      await runInDurableObject(runner(), (_, state) => {
        state.abort("restart");
      }).catch(() => {});
    });
    expect(host.start).toHaveBeenCalledOnce();
    expect(await kept("counted")).toMatchObject({ share: 17.71 });
  });

  it("gives way to a review and begins again later", async () => {
    await releasedIsCounted();
    host.status = { state: "working" };
    await ask();
    for (let n = 0; n < 6; n++) await step();
    expect(host.running).toBe(true);
    expect(await review()).toBe(true);
    expect(host.running).toBe(false);
    await go();
    expect(await kept("counted")).toBeUndefined();
    // None begins while the review has its place.
    await ask();
    await go();
    expect(host.start).toHaveBeenCalledOnce();
    await coordinator().release("review", null, true);
    host.status = { state: "done", share: 17, cuts: openSet.cuts };
    await ask();
    await go();
    expect(await kept("counted")).toMatchObject({ share: 17 });
  });

  it.each([
    ["a wrong number of cuts", { state: "done", share: 17.71, cuts: 8780 }, 3],
    ["a failed count", { state: "failed", code: "invalid_set" }, 3],
    // A program that began anew failed at nothing.
    ["a program that began anew", { state: "empty" }, 0],
  ])("keeps nothing after %s, and tries again", async (_, status, wait) => {
    expectLogs("film_count_failed");
    await releasedIsCounted();
    host.status = status;
    await ask();
    await go();
    expect(await kept("counted")).toBeUndefined();
    expect(host.running).toBe(false);
    host.status = { state: "done", share: 17.71, cuts: openSet.cuts };
    if (wait) {
      later(wait - 0.1);
      await ask();
      expect(await work()).toBeUndefined();
      later(0.2);
    }
    await ask();
    await go();
    expect(await kept("counted")).toMatchObject({ share: 17.71 });
  });

  it("gives up a container that answers nothing", async () => {
    expectLogs("film_count_failed");
    await releasedIsCounted();
    await ask();
    await dress();
    vi.spyOn(container, "getTcpPort").mockReturnValue({
      fetch: async () => {
        throw new Error("broken");
      },
    });
    await go();
    expect(host.running).toBe(false);
    expect(await kept("body")).toBeUndefined();
  });

  it("gives up a count that says it works for ever, three times at most", async () => {
    expectLogs("film_count_failed");
    await releasedIsCounted();
    host.status = { state: "working" };
    const minute = () => vi.setSystemTime(Date.now() + 60_000);
    for (let tried = 1; tried <= 3; tried++) {
      await ask();
      const from = Date.now();
      await go(minute);
      expect(Date.now() - from).toBeGreaterThanOrEqual(20 * 60_000);
      expect(Date.now() - from).toBeLessThan(30 * 60_000);
      expect(host.running).toBe(false);
      expect(host.start).toHaveBeenCalledTimes(tried);
      expect(await uncounted()).toEqual(tried < 3 ? [] : ["uncounted"]);
      later(3);
    }
    await ask();
    expect(await work()).toBeUndefined();
    // The next night it has its tries again, and stays named until it is counted.
    later(24);
    expect(await uncounted()).toEqual(["uncounted"]);
    await ask();
    expect((await work())?.file.sha256).toBe(reader.sha256);
    await go(minute);
    // Another hash has its own tries.
    held.set("b".repeat(64), 7);
    asked = { sha256: "b".repeat(64), bytes: 7 };
    await ask();
    expect((await work())?.file.sha256).toBe("b".repeat(64));
  });

  it("tries a hash three times anew after a release", async () => {
    expectLogs("film_count_failed");
    const before = real.HONE_PACKAGE;
    await releasedIsCounted();
    host.status = { state: "failed", code: "failed" };
    for (let tried = 0; tried < 3; tried++) {
      await ask();
      await go();
      later(3);
    }
    await ask();
    expect(await work()).toBeUndefined();
    await release("repaired");
    host.status = { state: "done", share: 17.71, cuts: openSet.cuts };
    await ask();
    await go();
    expect(await kept("counted")).toMatchObject({ share: 17.71 });
    await release(before);
  });

  it("uses up no try when the container is stopped, but not for ever", async () => {
    expectLogs("film_count_failed");
    await releasedIsCounted();
    host.status = { state: "working" };
    for (let stopped = 1; stopped <= 6; stopped++) {
      await ask();
      await underWay();
      host.running = false;
      await go();
      expect(await uncounted()).toEqual(stopped < 6 ? [] : ["uncounted"]);
    }
    await ask();
    expect(await work()).toBeUndefined();
    expect(host.start).toHaveBeenCalledTimes(6);
  });

  it("drops a result ordered before a release", async () => {
    const before = real.HONE_PACKAGE;
    await releasedIsCounted();
    host.status = { state: "working" };
    await ask();
    await underWay();
    await release("another");
    host.status = { state: "done", share: 17.71, cuts: openSet.cuts };
    await go();
    expect(await kept("counted")).toBeUndefined();
    await release(before);
  });

  it("starts no container for a file the bucket lacks", async () => {
    expectLogs("film_count_failed");
    await releasedIsCounted();
    held.delete(openSet.sha256);
    await ask();
    await go();
    expect(host.start).not.toHaveBeenCalled();
    expect(await kept("body")).toBeUndefined();
  });

  it("waits three days anew after a release with another open set", async () => {
    await releasedIsCounted();
    await ask();
    // As it was kept before the release.
    await runInDurableObject(coordinator(), (_, { storage }) => {
      const asked = storage.kv.get<object>("count-asked");
      storage.kv.put("count-asked", { ...asked, set: "0".repeat(64) });
    });
    vi.setSystemTime(Date.now() + 3 * day);
    expect(await uncounted()).toEqual([]);
    vi.setSystemTime(Date.now() + 3 * day);
    expect(await uncounted()).toEqual(["uncounted"]);
  });

  it("is told after three days without a count", async () => {
    await releasedIsCounted();
    await ask();
    vi.setSystemTime(Date.now() + 3 * day - 1000);
    expect(await uncounted()).toEqual([]);
    vi.setSystemTime(Date.now() + 2000);
    expect(await uncounted()).toEqual(["uncounted"]);
    // The store names it too, of a yes that waits for it.
    exceptions = [{ what: "uncounted" }];
    expect(await uncounted()).toEqual(["uncounted"]);
    exceptions = [];
    // The rest of what the store said stays beside it.
    const trial = { part: "numbers", stage: "trial", done: 5, of: 5 };
    beside = [{ ...trial, passed: true }];
    expect((await coordinator().learned())?.beside).toEqual(beside);
    await go(); // The old try is past its time.
    later(3);
    await ask();
    await go();
    expect(await uncounted()).toEqual([]);
    expectLogs("film_count_failed");
  });
});
