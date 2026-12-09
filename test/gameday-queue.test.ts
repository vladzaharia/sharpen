import { describe, expect, it } from "vitest";
import {
  applyPoll,
  applySaved,
  type Conflict,
  classifyGameday,
  conflictOf,
  effectiveMarks,
  type Game,
  gamedayWiring,
  type MarkPayload,
  type Payload,
  replacement,
  resultWords,
  sendFresh,
  stampMark,
  tapBounced,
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
    state: { queued: 0, rejected: 0, sending: null, held: null } as QueueState,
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
      base: "current",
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
  it("overlays queued ops on the saved rows and keeps the answered version", () => {
    const marks = effectiveMarks(
      rows,
      [
        { opId: "x", payload: mark("a", null, 1) },
        { opId: "y", payload: mark("b", "late") },
      ],
      "g1",
      ["a", "b"],
      { sending: "y" },
    );
    expect(marks.get("a")).toEqual({
      status: null,
      version: 1,
      queued: true,
      state: "queued",
      lastOp: "x",
    });
    expect(marks.get("b")).toMatchObject({
      status: "late",
      version: null,
      state: "sending",
    });
  });
  it("names held and conflict rows", () => {
    const marks = effectiveMarks(
      rows,
      [{ opId: "x", payload: mark("b", "late") }],
      "g1",
      ["a", "b"],
      { held: "x", conflicts: ["a"] },
    );
    expect(marks.get("a")?.state).toBe("conflict");
    expect(marks.get("b")?.state).toBe("held");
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
    expect(next.savedRevision).toBe(7);
  });
  it("never lets a poll older than a save overwrite it, but takes its token", () => {
    const saved = {
      revision: 3,
      savedRevision: 7,
      csrf: "old",
      attendance: [{ personId: "a", status: "late", version: 1 }],
    } as unknown as Game;
    const stale = {
      revision: 5,
      csrf: "new",
      attendance: [{ personId: "a", status: "here", version: 0 }],
    } as unknown as Game;
    const kept = applyPoll(saved, stale);
    expect(kept.attendance).toEqual(saved.attendance);
    expect(kept.csrf).toBe("new");
    const fresh = { ...stale, revision: 8 } as Game;
    expect(applyPoll(saved, fresh).attendance).toEqual(stale.attendance);
    expect(applyPoll(saved, fresh).savedRevision).toBe(7);
  });
  it("says how a batch went in words", () => {
    expect(resultWords({ saved: 2, conflicted: 0, held: 0 })).toBe(
      "2 changes saved.",
    );
    expect(resultWords({ saved: 1, conflicted: 1, held: 2 })).toBe(
      "1 change saved, 1 to review, 2 not sent.",
    );
  });
});

/**
 * A server with the contract's version rule and CSRF check: the first write
 * inserts at version 0, a change adds 1, a stored value is a no-op, and a
 * different stored value on another version is a conflict.
 */
function fakeServer(lineup: string[]) {
  const rows = new Map<
    string,
    { status: MarkPayload["status"]; version: number }
  >();
  const answered = new Map<string, unknown>();
  let revision = 0;
  let open = 0;
  const server = {
    rows,
    token: "t1",
    most: 0,
    bodies: [] as Payload[],
    /** Another Captain's mark, straight on the server. */
    other(personId: string, status: MarkPayload["status"]) {
      const row = rows.get(personId);
      rows.set(personId, { status, version: row ? row.version + 1 : 0 });
      revision += 1;
    },
    async post(body: object, opId: string, token: string) {
      open += 1;
      server.most = Math.max(server.most, open);
      await Promise.resolve();
      open -= 1;
      if (token !== server.token) throw new Refusal(403, "stale-page");
      if (answered.has(opId)) return answered.get(opId);
      const op = body as Payload;
      server.bodies.push(op);
      let result: unknown;
      if (op.action === "attendance-mark") {
        const row = rows.get(op.personId);
        const current = () => ({
          personId: op.personId,
          ...rows.get(op.personId),
        });
        if (row && row.status === op.status)
          result = {
            saved: true,
            changed: false,
            current: current(),
            revision,
          };
        else if (row && row.version !== op.expectedVersion)
          result = {
            conflict: { current: current(), by: "Sam", at: 1 },
            revision,
          };
        else {
          rows.set(op.personId, {
            status: op.status,
            version: row ? row.version + 1 : 0,
          });
          revision += 1;
          result = { saved: true, changed: true, current: current(), revision };
        }
      } else if (op.action === "attendance-all-showed") {
        const changed: {
          personId: string;
          status: MarkPayload["status"];
          version: number;
        }[] = [];
        for (const id of lineup)
          if (!rows.get(id)?.status) {
            const row = rows.get(id);
            rows.set(id, {
              status: op.noShow.includes(id) ? "no_show" : "here",
              version: row ? row.version + 1 : 0,
            });
            changed.push({ personId: id, ...(rows.get(id) as never) });
          }
        revision += 1;
        result = {
          saved: true,
          changed: true,
          current: { rows: changed, confirmed: { by: "Kim", at: 1 } },
          revision,
        };
      } else result = { saved: true, changed: false, current: null, revision };
      answered.set(opId, result);
      return result;
    },
  };
  return server;
}

/** The Game Day screen's queue, without React: the same wiring, store and cache rules. */
function gameday(
  options: { lineup?: string[]; seed?: [string, MarkPayload["status"]][] } = {},
) {
  const lineup = options.lineup ?? ["a", "b"];
  const server = fakeServer(lineup);
  for (const [personId, status] of options.seed ?? [])
    server.other(personId, status);
  let game = {
    id: "g1",
    revision: 0,
    csrf: server.token,
    people: lineup.map((id) => ({ id, name: id, number: "", discordId: null })),
    answers: lineup.map((id) => ({
      personId: id,
      status: "in",
      runningLateAt: null,
    })),
    roster: null,
    attendance: [...server.rows].map(([personId, row]) => ({
      personId,
      ...row,
    })),
  } as unknown as Game;
  // Like IndexedDB, an op id is unique across every queue name.
  const inner = memoryStore();
  const used = new Set<string>();
  const store: QueueStore = {
    ...inner,
    append: async (name, op) => {
      if (used.has(op.opId)) throw new Error("duplicate key");
      used.add(op.opId);
      return inner.append(name, op);
    },
  };
  const review: Op[] = [];
  const conflicted = new Set<string>();
  let online = true;
  let id = 0;
  const holds: string[] = [];
  const timers: (() => void)[] = [];
  const queue = createQueue<unknown>({
    store,
    name: "sharpen-queue:gameday:guild:alice",
    post: (payload, opId) =>
      sendFresh(
        () => server.post(payload, opId, game.csrf),
        async () => {
          game = { ...game, csrf: server.token };
        },
      ),
    online: () => online,
    now: () => 5000,
    setTimer: (run) => {
      timers.push(run);
      return run;
    },
    clearTimer: () => {},
    newId: () => `op${++id}`,
    onChange: () => {},
    classify: classifyGameday,
    onHold: (op) => holds.push(op.opId),
    ...gamedayWiring({
      game: () => game,
      setGame: (_id, update) => {
        game = update(game);
      },
      queue: () => queue,
      conflicted,
      saveConflict: async (record) => {
        await store.append("sharpen-queue:gameday:guild:alice:review", record);
        review.push(record);
      },
      now: () => 5000,
      counts: { saved: 0, conflicted: 0 },
    }),
  });
  return {
    server,
    queue,
    review,
    conflicted,
    holds,
    game: () => game,
    setOnline: (value: boolean) => {
      online = value;
    },
    tap: (personId: string, status: MarkPayload["status"]) =>
      queue.enqueue(stampMark(mark(personId, status), game, queue.ops())),
    allShowed: (noShow: string[] = []) =>
      queue.enqueue({ action: "attendance-all-showed", gameId: "g1", noShow }),
    keep: async (personId: string) => {
      const rowOps = queue
        .ops()
        .filter((op) => (op.payload as MarkPayload).personId === personId);
      await queue.remove(rowOps.map((op) => op.opId));
      conflicted.delete(`g1:${personId}`);
      await queue.replay();
    },
    replace: async (personId: string) => {
      const record = review.find(
        (r) => (r.payload as Conflict).personId === personId,
      );
      const conflict = record?.payload as Conflict;
      const rowOps = queue
        .ops()
        .filter((op) => (op.payload as MarkPayload).personId === personId);
      const mine =
        (rowOps.at(-1)?.payload as MarkPayload | undefined)?.status ??
        conflict.mine;
      await queue.remove(rowOps.map((op) => op.opId));
      conflicted.delete(`g1:${personId}`);
      await queue.enqueue(replacement(conflict, mine));
      await settle();
    },
  };
}

const sent = (t: ReturnType<typeof gameday>) =>
  t.server.bodies.map((body) =>
    body.action === "attendance-mark"
      ? `${body.personId}:${body.status}@${body.expectedVersion}`
      : body.action,
  );

describe("game day sending", () => {
  it("a double tap and Undo go out in order, one at a time, ending on the last tap", async () => {
    const t = gameday();
    // All three taps land before the first answer.
    void t.tap("a", "here");
    void t.tap("a", "late");
    void t.tap("a", null);
    await settle();
    await settle();
    expect(sent(t)).toEqual(["a:here@null", "a:late@0", "a:null@1"]);
    expect(t.server.most).toBe(1);
    expect(t.server.rows.get("a")).toEqual({ status: null, version: 2 });
    expect(t.review).toEqual([]);
    expect(t.queue.ops()).toEqual([]);
  });

  it("a bulk mark then a tap on the same player chains on the bulk answer", async () => {
    const t = gameday();
    t.setOnline(false);
    await t.allShowed();
    await t.tap("a", "late");
    t.setOnline(true);
    await t.queue.replay();
    expect(sent(t)).toEqual(["attendance-all-showed", "a:late@0"]);
    expect(t.server.rows.get("a")).toEqual({ status: "late", version: 1 });
  });

  it("a conflict in the middle of chained marks blocks only that row, and Keep leaves the other mark", async () => {
    const t = gameday({ seed: [["a", "here"]] });
    t.setOnline(false);
    await t.tap("a", "late");
    await t.tap("a", "excused");
    await t.tap("b", "here");
    t.server.other("a", "no_show");
    t.setOnline(true);
    await t.queue.replay();
    expect(sent(t)).toEqual(["a:late@0", "b:here@null"]);
    expect(t.server.rows.get("a")).toEqual({ status: "no_show", version: 1 });
    expect(t.review.map((r) => r.opId)).toEqual(["review:op1"]);
    expect(t.queue.ops().map((op) => op.opId)).toEqual(["op2"]);
    await t.keep("a");
    expect(t.queue.ops()).toEqual([]);
    expect(t.server.rows.get("a")).toEqual({ status: "no_show", version: 1 });
  });

  it("Replace sends the latest intent on the version the device holds when it goes out", async () => {
    const t = gameday({ seed: [["a", "here"]] });
    t.setOnline(false);
    await t.tap("a", "late");
    await t.tap("a", "excused");
    t.server.other("a", "no_show");
    t.setOnline(true);
    await t.queue.replay();
    // Another change lands before the Replace goes out; the cache follows the poll.
    t.server.other("a", "here");
    const polled = t
      .game()
      .attendance.map((row) =>
        row.personId === "a"
          ? { ...row, status: "here" as const, version: 2 }
          : row,
      );
    Object.assign(t.game(), { attendance: polled });
    await t.replace("a");
    expect(sent(t).at(-1)).toBe("a:excused@2");
    expect(t.server.rows.get("a")).toEqual({ status: "excused", version: 3 });
  });

  it("refreshes a stale token once and sends again before anyone is told", async () => {
    const t = gameday();
    t.server.token = "t2";
    await t.tap("a", "here");
    await settle();
    expect(t.holds).toEqual([]);
    expect(t.server.rows.get("a")).toEqual({ status: "here", version: 0 });
  });

  it("holds the queue when the fresh token is refused too", async () => {
    const t = gameday();
    const post = t.server.post;
    t.server.post = async () => {
      throw new Refusal(403, "stale-page");
    };
    await t.tap("a", "here");
    await settle();
    expect(t.holds).toEqual(["op1"]);
    t.server.post = post;
  });
});

describe("tap bounce guard", () => {
  it("ignores a second tap on a row inside the window, by the timestamps given", () => {
    expect(tapBounced(undefined, 10_000)).toBe(false);
    expect(tapBounced(10_000, 10_599)).toBe(true);
    expect(tapBounced(10_000, 10_600)).toBe(false);
  });
});
