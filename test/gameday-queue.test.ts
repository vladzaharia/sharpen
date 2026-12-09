import { describe, expect, it } from "vitest";
import {
  applySaved,
  classifyGameday,
  conflictOf,
  effectiveMarks,
  type Game,
  type MarkPayload,
  replacement,
} from "../web/apps/gameday/ops";
import {
  createQueue,
  type Outcome,
  type QueueState,
} from "../web/apps/queue-controller";
import {
  loadOps,
  MAX_AGE,
  memoryStore,
  type Op,
  type QueueStore,
} from "../web/apps/queue-store";

class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super("refused");
  }
}

const mark = (
  personId: string,
  status: MarkPayload["status"],
  expectedVersion: number | null = null,
): MarkPayload => ({
  action: "attendance-mark",
  gameId: "g1",
  personId,
  status,
  expectedVersion,
  deviceAt: 1,
});

function setup(
  options: {
    store?: QueueStore;
    now?: () => number;
    post?: (payload: object, opId: string) => Promise<unknown>;
  } = {},
) {
  const store = options.store ?? memoryStore();
  const calls: { payload: object; opId: string }[] = [];
  const log = {
    results: [] as [string, unknown][],
    drops: [] as [string, unknown][],
    holds: [] as string[],
    expired: 0,
    state: { queued: 0, rejected: 0 } as QueueState,
  };
  let online = true;
  let id = 0;
  const timers: { run: () => void; live: boolean }[] = [];
  const queue = createQueue<unknown>({
    store,
    name: "gameday",
    post: async (payload, opId) => {
      calls.push({ payload, opId });
      return options.post ? options.post(payload, opId) : { saved: true };
    },
    online: () => online,
    now: options.now ?? (() => 5000),
    setTimer: (run) => {
      const timer = { run, live: true };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => {
      if (handle) (handle as { live: boolean }).live = false;
    },
    newId: () => `op${++id}`,
    onChange: (state) => {
      log.state = state;
    },
    classify: classifyGameday,
    onResult: (op, result) => log.results.push([op.opId, result]),
    onDrop: (op, error) => log.drops.push([op.opId, error]),
    onHold: (op) => log.holds.push(op.opId),
    onExpired: (count) => {
      log.expired += count;
    },
  });
  return {
    queue,
    store,
    calls,
    log,
    timers: () => timers.filter((timer) => timer.live),
    setOnline: (value: boolean) => {
      online = value;
    },
  };
}

/** Lets every pending microtask run; the injected store and post never wait on real time. */
const settle = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

const ids = (ops: Op[]) => ops.map((op) => op.opId);

describe("game day classification (the contract table)", () => {
  const cases: [number, string | undefined, Outcome][] = [
    [403, "not-captain", "hold"],
    [403, "teams-off", "hold"],
    [403, "stale-page", "hold"],
    [400, "unknown-action", "hold"],
    [404, "unknown-game", "drop"],
    [409, "game-closed", "drop"],
    [400, "bad-input", "drop"],
    [409, "not-on-roster", "drop"],
    [401, undefined, "hold"],
    [403, undefined, "hold"],
    [405, undefined, "drop"],
    [503, undefined, "retry"],
  ];
  for (const [status, code, outcome] of cases)
    it(`${status} ${code ?? "without a code"} is ${outcome}`, () => {
      expect(classifyGameday(new Refusal(status, code))).toBe(outcome);
    });
  it("retries a transport failure", () => {
    expect(classifyGameday(new TypeError("Failed to fetch"))).toBe("retry");
  });
});

describe("game day queue", () => {
  it("replays offline marks in the order they were made", async () => {
    const t = setup();
    t.setOnline(false);
    await t.queue.send(mark("a", "here"));
    await t.queue.send(mark("b", "late"));
    await t.queue.send(mark("a", null, 0));
    t.setOnline(true);
    await t.queue.replay();
    expect(
      t.calls.map((c) => [c.opId, (c.payload as MarkPayload).personId]),
    ).toEqual([
      ["op1", "a"],
      ["op2", "b"],
      ["op3", "a"],
    ]);
    expect(t.log.state.queued).toBe(0);
  });

  it("keeps the opId when a transport failure is retried", async () => {
    let fail = 2;
    const t = setup({
      post: async () => {
        if (fail-- > 0) throw new TypeError("Failed to fetch");
        return { saved: true };
      },
    });
    await t.queue.send(mark("a", "here"));
    for (let i = 0; i < 3 && t.timers().length; i++) {
      t.timers()[0]?.run();
      await settle();
    }
    expect(new Set(t.calls.map((c) => c.opId))).toEqual(new Set(["op1"]));
    expect(t.calls.length).toBe(3);
    expect(t.log.results.map(([id]) => id)).toEqual(["op1"]);
  });

  it("drops operations older than 48 hours and counts them", async () => {
    const store = memoryStore();
    await store.append("gameday", {
      opId: "old",
      at: 0,
      payload: mark("a", "here"),
    });
    await store.append("gameday", {
      opId: "new",
      at: MAX_AGE,
      payload: mark("b", "here"),
    });
    const t = setup({ store, now: () => MAX_AGE + 1 });
    await t.queue.replay();
    expect(t.log.expired).toBe(1);
    expect(t.calls.map((c) => c.opId)).toEqual(["new"]);
  });

  for (const [status, code] of [
    [404, "unknown-game"],
    [409, "game-closed"],
    [400, "bad-input"],
    [409, "not-on-roster"],
  ] as const)
    it(`drops a queued op the server refuses with ${code} and goes on`, async () => {
      const t = setup({
        post: async (_payload, opId) => {
          if (opId === "op1") throw new Refusal(status, code);
          return { saved: true };
        },
      });
      t.setOnline(false);
      await t.queue.send(mark("a", "here"));
      await t.queue.send(mark("b", "here"));
      t.setOnline(true);
      await t.queue.replay();
      expect(t.log.drops.map(([id]) => id)).toEqual(["op1"]);
      expect(t.log.results.map(([id]) => id)).toEqual(["op2"]);
      expect(t.log.state.queued).toBe(0);
    });

  for (const [status, code] of [
    [403, "not-captain"],
    [403, "teams-off"],
    [403, "stale-page"],
    [400, "unknown-action"],
    [401, undefined],
  ] as const)
    it(`keeps the queue and its order on ${code ?? status}`, async () => {
      let refuse = true;
      const t = setup({
        post: async () => {
          if (refuse) throw new Refusal(status, code);
          return { saved: true };
        },
      });
      t.setOnline(false);
      await t.queue.send(mark("a", "here"));
      await t.queue.send(mark("b", "here"));
      t.setOnline(true);
      await t.queue.replay();
      expect(t.log.holds).toEqual(["op1"]);
      expect(t.calls.map((c) => c.opId)).toEqual(["op1"]);
      expect(t.log.state.queued).toBe(2);
      refuse = false;
      t.timers()[0]?.run();
      await settle();
      expect(t.calls.map((c) => c.opId)).toEqual(["op1", "op1", "op2"]);
      expect(t.log.state.queued).toBe(0);
    });

  it("throws a refused live send instead of queueing it", async () => {
    const t = setup({
      post: async () => {
        throw new Refusal(409, "game-closed");
      },
    });
    await expect(t.queue.send(mark("a", "here"))).rejects.toThrow();
    expect(t.log.state.queued).toBe(0);
  });

  it("holds a live send that is refused for now, and keeps it", async () => {
    const t = setup({
      post: async () => {
        throw new Refusal(403, "not-captain");
      },
    });
    await t.queue.send(mark("a", "here"));
    expect(t.log.holds).toEqual(["op1"]);
    expect(t.log.state.queued).toBe(1);
  });

  it("clear removes the held operations", async () => {
    const t = setup({
      post: async () => {
        throw new Refusal(403, "not-captain");
      },
    });
    await t.queue.send(mark("a", "here"));
    await t.queue.clear();
    expect(ids(await t.store.list("gameday"))).toEqual([]);
    expect(t.log.state.queued).toBe(0);
  });

  it("reports a conflict as an answer and removes the operation", async () => {
    const current = { personId: "a", status: "late", version: 3 };
    const t = setup({
      post: async () => ({
        conflict: { current, by: "Sam", at: 9 },
        revision: 4,
      }),
    });
    t.setOnline(false);
    await t.queue.send(mark("a", "here", 2));
    t.setOnline(true);
    await t.queue.replay();
    expect(t.log.state.queued).toBe(0);
    const [[opId, result]] = t.log.results as [[string, never]];
    const conflict = conflictOf(
      { opId, at: 5000, payload: mark("a", "here", 2) },
      result,
    );
    expect(conflict?.current.version).toBe(3);
    expect(conflict?.by).toBe("Sam");
    // Keep drops the conflict and sends nothing; Replace sends a new op on the server's version.
    expect(t.calls.length).toBe(1);
    if (!conflict) throw new Error("no conflict");
    const next = replacement(conflict);
    expect(next).toMatchObject({
      personId: "a",
      status: "here",
      expectedVersion: 3,
    });
    await t.queue.send(next);
    expect(t.calls.length).toBe(2);
    expect(t.calls[1]?.opId).not.toBe(t.calls[0]?.opId);
  });

  it("applies an op once when two tabs replay the same store", async () => {
    const store = memoryStore();
    const seen = new Set<string>();
    const server = async (_payload: object, opId: string) => {
      const first = !seen.has(opId);
      seen.add(opId);
      return { saved: true, changed: first };
    };
    const a = setup({ store, post: server });
    const b = setup({ store, post: server });
    a.setOnline(false);
    await a.queue.send(mark("a", "here"));
    a.setOnline(true);
    await Promise.all([a.queue.replay(), b.queue.replay()]);
    expect(seen.size).toBe(1);
    expect(ids(await store.list("gameday"))).toEqual([]);
  });

  it("survives a reload: ops written by one controller load for the next", async () => {
    const store = memoryStore();
    const first = setup({ store });
    first.setOnline(false);
    await first.queue.send(mark("a", "here"));
    await first.queue.send(mark("b", "late"));
    const loaded = await loadOps(store, "gameday", 6000);
    expect(ids(loaded.ops)).toEqual(["op1", "op2"]);
    const second = setup({ store });
    await second.queue.replay();
    expect(second.calls.map((c) => c.opId)).toEqual(["op1", "op2"]);
  });
});

describe("game day marks on the device", () => {
  const rows = [{ personId: "a", status: "here" as const, version: 1 }];
  it("overlays queued ops on the saved rows with the next version", () => {
    const marks = effectiveMarks(
      rows,
      [{ payload: mark("a", null, 1) }, { payload: mark("b", "late") }],
      "g1",
      ["a", "b"],
    );
    expect(marks.get("a")).toEqual({ status: null, version: 2, queued: true });
    expect(marks.get("b")).toEqual({
      status: "late",
      version: 0,
      queued: true,
    });
  });
  it("applies a queued all-showed to unmarked players only", () => {
    const marks = effectiveMarks(
      rows,
      [
        {
          payload: {
            action: "attendance-all-showed",
            gameId: "g1",
            noShow: ["c"],
          },
        },
      ],
      "g1",
      ["a", "b", "c"],
    );
    expect(marks.get("a")?.status).toBe("here");
    expect(marks.get("b")?.status).toBe("here");
    expect(marks.get("c")?.status).toBe("no_show");
  });
  it("patches a saved mark into the cached game", () => {
    const game = {
      attendance: [{ personId: "a", status: "here", version: 0 }],
    } as unknown as Game;
    const next = applySaved(game, mark("a", "late", 0), {
      saved: true,
      changed: true,
      current: { personId: "a", status: "late", version: 1 },
      revision: 7,
    });
    expect(next.attendance).toEqual([
      { personId: "a", status: "late", version: 1 },
    ]);
  });
});
