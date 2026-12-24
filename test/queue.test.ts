import { describe, expect, it } from "vitest";
import {
  createQueue,
  MAX_RETRY_AFTER,
  MIN_BACKOFF,
  POST_TIMEOUT,
  type QueueState,
} from "../web/apps/queue-controller";
import {
  indexedDbStore,
  keptWithout,
  loadOps,
  MAX_AGE,
  memoryStore,
  type Op,
  ownsQueue,
  type QueueStore,
} from "../web/apps/queue-store";

const op = (opId: string, at: number): Op => ({ opId, at, payload: { opId } });
const ids = (ops: Op[]) => ops.map((o) => o.opId);

describe("offline queue store", () => {
  it("keeps operations in enqueue order, per queue name", async () => {
    const store = memoryStore();
    await store.append("a", op("1", 1000));
    await store.append("a", op("2", 2000));
    await store.append("b", op("3", 3000));
    expect(ids(await store.list("a"))).toEqual(["1", "2"]);
    expect(ids(await store.list("b"))).toEqual(["3"]);
  });

  it("removes only the sent operation", async () => {
    const store = memoryStore();
    await store.append("a", op("1", 1000));
    await store.append("a", op("2", 1001));
    await store.remove("a", "1");
    expect(ids(await store.list("a"))).toEqual(["2"]);
  });

  it("drops operations older than 48 hours, counts them and removes them", async () => {
    const store = memoryStore();
    await store.append("a", op("old", 0));
    await store.append("a", op("new", MAX_AGE));
    const loaded = await loadOps(store, "a", MAX_AGE + 1);
    expect(loaded.expired).toBe(1);
    expect(ids(loaded.ops)).toEqual(["new"]);
    expect(ids(await store.list("a"))).toEqual(["new"]);
  });

  it("falls back to memory when IndexedDB is unavailable, with the same behaviour", async () => {
    // The Workers runtime has no IndexedDB, so this is the fallback path for real.
    expect(typeof indexedDB).toBe("undefined");
    const store = indexedDbStore();
    await store.append("a", op("1", 1000));
    await store.append("a", op("2", 1001));
    await store.remove("a", "1");
    expect(ids(await store.list("a"))).toEqual(["2"]);
    // The page is told its queue does not survive closing it.
    expect(store.durable()).toBe(false);
  });

  it("rewrites an operation in place, keeping its position", async () => {
    for (const store of [memoryStore(), indexedDbStore()]) {
      await store.append("a", op("1", 1000));
      await store.append("a", op("2", 1001));
      await store.append("a", op("3", 1002));
      await store.update("a", { opId: "2", at: 1001, payload: { v: 9 } });
      const listed = await store.list("a");
      expect(ids(listed)).toEqual(["1", "2", "3"]);
      expect(listed[1]?.payload).toEqual({ v: 9 });
    }
  });

  it("keeps each person's queue apart and clears every queue on sign-out", async () => {
    const store = memoryStore();
    await store.append("sharpen-queue:gameday:g1:alice", op("1", 1000));
    await store.append("sharpen-queue:gameday:g1:bob", op("2", 1000));
    expect(ids(await store.list("sharpen-queue:gameday:g1:bob"))).toEqual([
      "2",
    ]);
    await store.clearAll();
    expect(await store.list("sharpen-queue:gameday:g1:alice")).toEqual([]);
    expect(await store.list("sharpen-queue:gameday:g1:bob")).toEqual([]);
  });
});

class Failure extends Error {
  constructor(
    readonly status?: number,
    readonly retryAfter?: number,
  ) {
    super("failure");
  }
}

type Call = { payload: object; requestId: string };

function setup(
  options: {
    store?: QueueStore;
    post?: (call: Call, calls: Call[]) => Promise<unknown>;
    ready?: () => boolean;
    blocked?: (op: Op) => boolean;
    prepare?: (op: Op) => object;
    classify?: () => "retry" | "hold" | "drop";
  } = {},
) {
  const store = options.store ?? memoryStore();
  const calls: Call[] = [];
  const signals: AbortSignal[] = [];
  const timers: { run: () => void; ms: number; live: boolean }[] = [];
  const state: { current: QueueState } = {
    current: { queued: 0, rejected: 0, sending: null, held: null },
  };
  let online = true;
  let id = 0;
  const queue = createQueue({
    store,
    name: "q",
    post: async (payload, requestId, signal) => {
      const call = { payload, requestId };
      calls.push(call);
      signals.push(signal);
      return options.post ? options.post(call, calls) : "saved";
    },
    online: () => online,
    now: () => 5000,
    setTimer: (run, ms) => {
      const timer = { run, ms, live: true };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => {
      if (handle) (handle as { live: boolean }).live = false;
    },
    newId: () => `op${++id}`,
    onChange: (next) => {
      state.current = next;
    },
    ready: options.ready,
    blocked: options.blocked,
    prepare: options.prepare,
    classify: options.classify,
  });
  const pendingTimers = () => timers.filter((timer) => timer.live);
  return {
    queue,
    store,
    calls,
    signals,
    state,
    pendingTimers,
    setOnline: (value: boolean) => {
      online = value;
    },
  };
}

/** Lets every pending microtask run; the injected store and fetch never wait on real time. */
const settle = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

describe("offline queue controller", () => {
  // The queue's own rule, for an answer that only an update of the app can send.
  for (const [status, code] of [
    [426, undefined],
    [426, "update-app"],
    [503, "update-app"],
  ] as const)
    it(`keeps a waiting change on ${status} ${code ?? "without a code"} and sends it after the update`, async () => {
      let old = true;
      const t = setup({
        post: async () => {
          if (old)
            throw Object.assign(new Error("Update Stride"), { status, code });
          return "saved";
        },
      });
      t.setOnline(false);
      await t.queue.send({ n: 1 });
      t.setOnline(true);
      await t.queue.replay();
      expect(await t.store.list("q")).toHaveLength(1);
      expect(t.state.current).toMatchObject({ queued: 1, rejected: 0 });
      expect(t.state.current.held).toBe("op1");
      old = false;
      await t.queue.replay();
      expect(await t.store.list("q")).toEqual([]);
    });
  it("sends online with an empty queue as a plain write under a fresh id", async () => {
    const t = setup();
    expect(await t.queue.send({ a: 1 })).toBe("saved");
    expect(t.calls).toEqual([{ payload: { a: 1 }, requestId: "op1" }]);
    expect(await t.store.list("q")).toEqual([]);
  });

  it("stores offline writes and replays them in enqueue order when back online", async () => {
    const t = setup();
    t.setOnline(false);
    await t.queue.send({ n: 1 });
    await t.queue.send({ n: 2 });
    await t.queue.send({ n: 3 });
    expect(t.calls).toEqual([]);
    expect(t.state.current.queued).toBe(3);
    t.setOnline(true);
    await t.queue.replay();
    expect(t.calls.map((c) => [c.payload, c.requestId])).toEqual([
      [{ n: 1 }, "op1"],
      [{ n: 2 }, "op2"],
      [{ n: 3 }, "op3"],
    ]);
    expect(t.state.current).toMatchObject({ queued: 0, rejected: 0 });
  });

  it("tells how a stored operation ended, or that it still waits", async () => {
    const t = setup({
      post: async (call) => {
        if ((call.payload as { n: number }).n === 2)
          throw Object.assign(new Error("No."), { status: 400 });
        return "saved";
      },
    });
    const saved = await t.queue.enqueue({ n: 1 });
    expect(await t.queue.outcome(saved.opId)).toEqual({ result: "saved" });
    const refused = await t.queue.enqueue({ n: 2 });
    expect(await t.queue.outcome(refused.opId)).toHaveProperty("error");
    t.setOnline(false);
    const waiting = await t.queue.enqueue({ n: 3 });
    expect(await t.queue.outcome(waiting.opId)).toBeUndefined();
  });

  it("queues behind existing operations so order is kept", async () => {
    const t = setup();
    t.setOnline(false);
    await t.queue.send({ n: 1 });
    t.setOnline(true);
    await t.queue.send({ n: 2 });
    await settle();
    expect(t.calls.map((c) => c.payload)).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it("retries a failed operation under the same id with doubling backoff", async () => {
    let fail = 2;
    const t = setup({
      post: async () => {
        if (fail-- > 0) throw new Failure(503);
        return "saved";
      },
    });
    t.setOnline(false);
    await t.queue.send({ n: 1 });
    t.setOnline(true);
    await t.queue.replay();
    expect(t.pendingTimers().map((x) => x.ms)).toEqual([MIN_BACKOFF]);
    t.pendingTimers()[0]?.run();
    await settle();
    expect(t.pendingTimers().map((x) => x.ms)).toEqual([MIN_BACKOFF * 2]);
    t.pendingTimers()[0]?.run();
    await settle();
    expect(t.calls.map((c) => c.requestId)).toEqual(["op1", "op1", "op1"]);
    expect(t.state.current.queued).toBe(0);
    expect(t.pendingTimers()).toEqual([]);
  });

  it("retries a failed live write under the same id instead of losing it", async () => {
    let fail = true;
    const t = setup({
      post: async () => {
        if (fail) throw new TypeError("offline");
        return "saved";
      },
    });
    await t.queue.send({ n: 1 });
    expect(t.state.current.queued).toBe(1);
    fail = false;
    t.pendingTimers()[0]?.run();
    await settle();
    expect(t.calls.map((c) => c.requestId)).toEqual(["op1", "op1"]);
    expect(t.state.current.queued).toBe(0);
  });

  it.each([[500], [503], [408], [429]])(
    "retries a %i instead of dropping the operation",
    async (status) => {
      const t = setup({
        post: async () => {
          throw new Failure(status);
        },
      });
      await t.queue.send({ n: 1 });
      expect(t.state.current).toMatchObject({ queued: 1, rejected: 0 });
      expect(t.pendingTimers()).toHaveLength(1);
    },
  );

  it("waits for Retry-After when the server sends it, up to five minutes", async () => {
    let wait = 7000;
    const t = setup({
      post: async () => {
        throw new Failure(429, wait);
      },
    });
    await t.queue.send({ n: 1 });
    expect(t.pendingTimers().map((x) => x.ms)).toEqual([7000]);
    wait = 3_600_000;
    t.pendingTimers()[0]?.run();
    await settle();
    expect(t.pendingTimers().map((x) => x.ms)).toEqual([MAX_RETRY_AFTER]);
  });

  it("rejects other 4xx: a live write throws and a queued one is dropped and counted", async () => {
    const t = setup({
      post: async () => {
        throw new Failure(422);
      },
    });
    await expect(t.queue.send({ n: 1 })).rejects.toMatchObject({ status: 422 });
    expect(await t.store.list("q")).toEqual([]);
    t.setOnline(false);
    await t.queue.send({ n: 2 });
    t.setOnline(true);
    await t.queue.replay();
    expect(t.state.current).toMatchObject({ queued: 0, rejected: 1 });
    expect(t.pendingTimers()).toEqual([]);
    t.queue.dismiss();
    expect(t.state.current.rejected).toBe(0);
  });

  it("loses nothing when an operation is appended while a replay is sending", async () => {
    let release: () => void = () => {};
    const t = setup({
      post: (_call, calls) =>
        calls.length === 1
          ? new Promise((resolve) => {
              release = () => resolve("saved");
            })
          : Promise.resolve("saved"),
    });
    t.setOnline(false);
    await t.queue.send({ n: 1 });
    t.setOnline(true);
    const replaying = t.queue.replay();
    await settle();
    expect(t.calls).toHaveLength(1);
    await t.queue.send({ n: 2 });
    release();
    await replaying;
    await settle();
    expect(t.calls.map((c) => c.payload)).toEqual([{ n: 1 }, { n: 2 }]);
    expect(await t.store.list("q")).toEqual([]);
  });

  it("keeps the operation and retries later when the store fails", async () => {
    const inner = memoryStore();
    let broken = true;
    const store: QueueStore = {
      ...inner,
      list: (name) =>
        broken ? Promise.reject(new Error("quota")) : inner.list(name),
    };
    const t = setup({ store });
    await inner.append("q", op("kept", 5000));
    await t.queue.replay();
    expect(t.calls).toEqual([]);
    expect(t.pendingTimers()).toHaveLength(1);
    broken = false;
    t.pendingTimers()[0]?.run();
    await settle();
    expect(t.calls.map((c) => c.requestId)).toEqual(["kept"]);
  });

  it("stops scheduling retries once disposed", async () => {
    const t = setup({
      post: async () => {
        throw new Failure(503);
      },
    });
    await t.queue.send({ n: 1 });
    t.queue.dispose();
    expect(t.pendingTimers()).toEqual([]);
  });

  it("sends one operation at a time, in enqueue order, when taps come faster than answers", async () => {
    const answers: (() => void)[] = [];
    let open = 0;
    let most = 0;
    const t = setup({
      post: () =>
        new Promise((resolve) => {
          open += 1;
          most = Math.max(most, open);
          answers.push(() => {
            open -= 1;
            resolve("saved");
          });
        }),
    });
    const sends = [
      t.queue.send({ n: 1 }),
      t.queue.send({ n: 2 }),
      t.queue.send({ n: 3 }),
    ];
    for (let i = 0; i < 3; i++) {
      await settle();
      answers.shift()?.();
    }
    await Promise.all(sends);
    await settle();
    expect(t.calls.map((c) => c.payload)).toEqual([
      { n: 1 },
      { n: 2 },
      { n: 3 },
    ]);
    expect(most).toBe(1);
    expect(await t.store.list("q")).toEqual([]);
  });

  it("shows an operation as queued before the store has it", async () => {
    const t = setup();
    t.setOnline(false);
    const sending = t.queue.enqueue({ n: 1 });
    expect(ids(t.queue.ops())).toEqual(["op1"]);
    await sending;
    expect(t.state.current.queued).toBe(1);
  });

  it("sends nothing until ready, then replays in order", async () => {
    let ready = false;
    const t = setup({ ready: () => ready });
    await t.queue.send({ n: 1 });
    await t.queue.send({ n: 2 });
    await settle();
    expect(t.calls).toEqual([]);
    ready = true;
    await t.queue.replay();
    expect(t.calls.map((c) => c.payload)).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it("keeps a blocked operation in place while later ones go out", async () => {
    const blocked = new Set(["op1"]);
    const t = setup({ blocked: (item) => blocked.has(item.opId) });
    t.setOnline(false);
    await t.queue.send({ n: 1 });
    await t.queue.send({ n: 2 });
    t.setOnline(true);
    await t.queue.replay();
    expect(t.calls.map((c) => c.requestId)).toEqual(["op2"]);
    expect(ids(await t.store.list("q"))).toEqual(["op1"]);
    blocked.clear();
    await t.queue.replay();
    expect(t.calls.map((c) => c.requestId)).toEqual(["op2", "op1"]);
  });

  it("sends the body prepared when the operation goes out", async () => {
    let version = 1;
    const t = setup({
      prepare: (item) => ({ ...item.payload, version }),
    });
    t.setOnline(false);
    await t.queue.send({ n: 1 });
    version = 4;
    t.setOnline(true);
    await t.queue.replay();
    expect(t.calls[0]?.payload).toEqual({ n: 1, version: 4 });
  });

  it("names the held operation, and removing it lets the rest go", async () => {
    const t = setup({
      post: async (call) => {
        if (call.requestId === "op1") throw new Failure(403);
        return "saved";
      },
      classify: () => "hold",
    });
    await t.queue.send({ n: 1 });
    await t.queue.send({ n: 2 });
    await settle();
    expect(t.state.current.held).toBe("op1");
    expect(t.calls.map((c) => c.requestId)).toEqual(["op1"]);
    await t.queue.remove(["op1"]);
    await settle();
    expect(t.state.current.held).toBe(null);
    expect(t.calls.map((c) => c.requestId)).toEqual(["op1", "op2"]);
    expect(await t.store.list("q")).toEqual([]);
  });

  it("sends without the lock when requesting it fails, and keeps sending afterwards", async () => {
    const nav = globalThis.navigator as unknown as { locks?: unknown };
    const before = Object.getOwnPropertyDescriptor(nav, "locks");
    Object.defineProperty(nav, "locks", {
      configurable: true,
      value: { request: () => Promise.reject(new Error("SecurityError")) },
    });
    try {
      const t = setup();
      t.setOnline(false);
      await t.queue.enqueue({ n: 1 });
      t.setOnline(true);
      await t.queue.replay();
      await settle();
      expect(t.calls.map((call) => call.requestId)).toEqual(["op1"]);
      expect(await t.store.list("q")).toEqual([]);
      // The sender is not stuck: a later operation goes out too.
      await t.queue.enqueue({ n: 2 });
      await settle();
      expect(t.calls.map((call) => call.requestId)).toEqual(["op1", "op2"]);
    } finally {
      if (before) Object.defineProperty(nav, "locks", before);
      else Reflect.deleteProperty(nav, "locks");
    }
  });

  it("treats a post that never answers as a lost answer: aborted, still marked sent, sent again under its id", async () => {
    let hang = true;
    const t = setup({
      post: (_call, calls) =>
        hang && calls.length === 1
          ? new Promise(() => {})
          : Promise.resolve("saved"),
    });
    await t.queue.enqueue({ n: 1 });
    await settle();
    expect(t.calls.length).toBe(1);
    const limit = t.pendingTimers().find((timer) => timer.ms === POST_TIMEOUT);
    expect(limit).toBeDefined();
    limit?.run();
    await settle();
    expect(t.signals[0]?.aborted).toBe(true);
    // Still stored, marked sent, with its body untouched; the retry waits for its timer.
    const [kept] = await t.store.list("q");
    expect(kept).toMatchObject({ opId: "op1", sent: true, payload: { n: 1 } });
    const retry = t.pendingTimers().find((timer) => timer.ms === MIN_BACKOFF);
    expect(retry).toBeDefined();
    hang = false;
    retry?.run();
    await settle();
    expect(t.calls).toEqual([
      { payload: { n: 1 }, requestId: "op1" },
      { payload: { n: 1 }, requestId: "op1" },
    ]);
    expect(t.signals[1]?.aborted).toBe(false);
    expect(await t.store.list("q")).toEqual([]);
  });
});

it("removes what waits for one server, or for one team of it, and leaves the rest", async () => {
  const store = memoryStore();
  const ours = "sharpen-queue:gameday:one:me";
  const other = "sharpen-queue:gameday:two:me";
  const at = Date.now();
  await store.append(ours, { opId: "a", at, payload: { team: "blue" } });
  await store.append(ours, { opId: "b", at, payload: { team: "red" } });
  await store.append(other, { opId: "c", at, payload: { team: "blue" } });
  const ids = async (name: string) =>
    (await store.list(name)).map(({ opId }) => opId);
  await store.append(ours, { opId: "d", at, payload: { teamId: "red" } });
  await store.append(ours, { opId: "e", at, payload: {}, team: "red" });
  await store.append(ours, { opId: "f", at, payload: {}, team: "blue" });
  // Stored before changes named their team.
  await store.append(ours, { opId: "g", at, payload: {} });
  await store.purge(keptWithout("one", "blue"), at);
  expect([await ids(ours), await ids(other)]).toEqual([["b", "d", "e"], ["c"]]);
  expect(await store.purge(keptWithout("one"), at)).toEqual([other]);
  expect([await ids(ours), await ids(other)]).toEqual([[], ["c"]]);
});

describe("whose queued changes a device keeps", () => {
  const viewer = { discordId: "d1", personId: "p1" };
  const mine = [
    "sharpen-queue:gameday:g:d1",
    "sharpen-queue:gameday:g:d1:review",
    "sharpen-queue:gameday:other:d1:sync:t",
    "sharpen-queue:gameday-events:g:d1",
    "sharpen-queue:gameday-announcements:g:d1:p1",
    "sharpen-queue:gameday-subs:g:discord:d1",
    "sharpen-queue:gameday-subs:g:p1",
    // Nobody's name on it, or a person id that only its own server can place.
    "sharpen-queue:gameday-subs:g:",
    "sharpen-queue:gameday-subs:other:p9",
  ];
  const theirs = [
    "sharpen-queue:gameday:g:d2",
    "sharpen-queue:gameday:g:d2:remove:p1",
    "sharpen-queue:gameday:other:d2:waitlist",
    "sharpen-queue:gameday-announcements:g:d2:p1",
    "sharpen-queue:gameday-subs:g:discord:d2",
    "sharpen-queue:gameday-subs:g:p2",
  ];
  const owns = (name: string) => ownsQueue(name, "g", viewer);

  it("tells the viewer’s queues from another person’s", () => {
    expect(mine.filter((name) => !owns(name))).toEqual([]);
    expect(theirs.filter(owns)).toEqual([]);
  });

  it.each([
    ["in memory", memoryStore],
    ["without a database", indexedDbStore],
  ])(
    "removes another person’s records and expired ones %s",
    async (_, make) => {
      const store = make();
      const now = MAX_AGE * 2;
      for (const name of [...mine, ...theirs])
        await store.append(name, op(name, now));
      await store.append("sharpen-queue:gameday:g:d1", op("old", 0));
      await store.purge(owns, now);
      for (const name of mine)
        expect(ids(await store.list(name))).toEqual([name]);
      for (const name of theirs) expect(await store.list(name)).toEqual([]);
    },
  );

  it("leaves an expired record to its own queue when nobody else is there", async () => {
    const store = memoryStore();
    await store.append("sharpen-queue:gameday:g:d1", op("old", 0));
    await store.purge(owns, MAX_AGE * 2);
    expect(ids(await store.list("sharpen-queue:gameday:g:d1"))).toEqual([
      "old",
    ]);
  });

  it("moves a queue to another name in order", async () => {
    const store = memoryStore();
    await store.append("to", op("1", 1000));
    await store.append("from", op("2", 2000));
    await store.append("from", { ...op("3", 3000), sent: true });
    await store.move("from", "to");
    expect(await store.list("from")).toEqual([]);
    expect(ids(await store.list("to"))).toEqual(["1", "2", "3"]);
    expect((await store.list("to"))[2]?.sent).toBe(true);
  });
});
