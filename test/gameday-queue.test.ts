import { describe, expect, it } from "vitest";
import { conflictWords } from "../web/apps/gameday/lineup-model";
import {
  applyPoll,
  applySaved,
  type Conflict,
  classifyGameday,
  classifyTeamWrite,
  conflictOf,
  conflictRows,
  createSettle,
  effectiveMarks,
  type Game,
  gamedayWiring,
  latestFor,
  type MarkPayload,
  type Payload,
  replacement,
  resolveConflict,
  savedWords,
  sendFresh,
  shownConflict,
  stampMark,
  submitOp,
} from "../web/apps/gameday/ops";
import { classify } from "../web/apps/player/answers";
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
import { ApiError } from "../web/client";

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
  const queue: ReturnType<typeof createQueue<unknown>> = createQueue<unknown>({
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
    onResult: (op, result) => {
      log.results.push([op.opId, result]);
    },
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
    [404, undefined, "hold"],
    [404, "not-known-here", "hold"],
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
    const checkedSuspensions = [{ personId: "a", game: 1, of: 2 }];
    const conflict = conflictOf(
      {
        opId,
        at: 5000,
        payload: { ...mark("a", "here", 2), checkedSuspensions },
      },
      result,
    );
    expect(
      (conflict?.current as { version?: number } | undefined)?.version,
    ).toBe(3);
    expect(conflict?.by).toBe("Sam");
    // Keep drops the conflict and sends nothing; Replace sends a new op on the version shown.
    expect(t.calls.length).toBe(1);
    if (!conflict) throw new Error("no conflict");
    const next = replacement(conflict);
    expect(next).toMatchObject({
      personId: "a",
      status: "here",
      expectedVersion: 3,
      checkedSuspensions,
    });
    expect(next).not.toHaveProperty("base");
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
  it("lets the game that another was merged into take its place, whatever its revision", () => {
    const absorbed = { id: "g1", revision: 9, savedRevision: 9 } as Game;
    const stands = { id: "g2", revision: 2 } as Game;
    expect(applyPoll(absorbed, stands)).toEqual(stands);
  });
  it("says how a batch went in words", () => {
    expect(savedWords({ saved: 2, conflicted: 0, held: 0 })).toBe(
      "2 changes saved.",
    );
    expect(savedWords({ saved: 1, conflicted: 1, held: 2 })).toBe(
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
  const answers = new Map<
    string,
    { status: string; version: number; reconfirm?: boolean }
  >();
  let mvp: { personId: string | null; version: number } | null = null;
  let revision = 0;
  let open = 0;
  const server = {
    rows,
    answers,
    roster: { state: "draft", revision: 0, staged: 0 },
    mvp: () => mvp,
    token: "t1",
    most: 0,
    bodies: [] as Payload[],
    /** Another Captain's mark, straight on the server. */
    other(personId: string, status: MarkPayload["status"]) {
      const row = rows.get(personId);
      rows.set(personId, { status, version: row ? row.version + 1 : 0 });
      revision += 1;
    },
    /** Who the other Captain is, as a conflict names them. */
    by: "Sam",
    /** Another Captain's answer for a player, the MVP or a lineup change. */
    otherAnswer(personId: string, status: string) {
      const row = answers.get(personId);
      answers.set(personId, { status, version: row ? row.version + 1 : 0 });
      server.otherLineup();
    },
    /** A game time change: every answer must be confirmed again. */
    reconfirm(personId: string) {
      const row = answers.get(personId);
      if (row) answers.set(personId, { ...row, reconfirm: true });
    },
    otherMvp(personId: string) {
      mvp = { personId, version: mvp ? mvp.version + 1 : 0 };
    },
    otherLineup() {
      server.roster = {
        ...server.roster,
        revision: server.roster.revision + 1,
      };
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
            changed.push({
              personId: id,
              ...(rows.get(id) as {
                status: MarkPayload["status"];
                version: number;
              }),
            });
          }
        revision += 1;
        result = {
          saved: true,
          changed: true,
          current: { rows: changed, confirmed: { by: "Kim", at: 1 } },
          revision,
        };
      } else if (op.action === "availability-for") {
        // The server's rule: no row (or one to confirm again, which the device never sees) inserts,
        // the stored value again is a no-op, and a changed answer moves the lineup's revision.
        const row = answers.get(op.personId);
        const from = server.roster.revision;
        const current = () => ({
          personId: op.personId,
          ...answers.get(op.personId),
          rosterFrom: from,
          rosterRevision: server.roster.revision,
        });
        if (row && row.status === op.status && !row.reconfirm)
          result = {
            saved: true,
            changed: false,
            current: current(),
            revision,
          };
        else if (
          row &&
          (row.reconfirm
            ? op.expectedVersion !== null
            : row.version !== op.expectedVersion)
        )
          result = {
            conflict: { current: current(), by: server.by, at: 1 },
            revision,
          };
        else {
          answers.set(op.personId, {
            status: op.status,
            version: row ? row.version + 1 : 0,
          });
          server.roster = {
            ...server.roster,
            revision: server.roster.revision + 1,
          };
          result = { saved: true, changed: true, current: current(), revision };
        }
      } else if (op.action === "mvp-set") {
        if ((mvp?.version ?? null) !== op.expectedVersion)
          result = {
            conflict: { current: mvp, by: server.by, at: 1 },
            revision,
          };
        else {
          mvp = { personId: op.personId, version: mvp ? mvp.version + 1 : 0 };
          result = { saved: true, changed: true, current: mvp, revision };
        }
      } else if (
        op.action === "roster-move" ||
        op.action === "roster-publish" ||
        op.action === "roster-update" ||
        op.action === "roster-rebuild"
      ) {
        if (op.expectedRevision !== server.roster.revision)
          result = {
            conflict: { current: { ...server.roster }, by: server.by, at: 1 },
            revision,
          };
        else {
          server.roster = {
            state:
              op.action === "roster-publish"
                ? "published"
                : server.roster.state,
            revision: server.roster.revision + 1,
            staged: op.action === "roster-move" ? server.roster.staged + 1 : 0,
          };
          result = {
            saved: true,
            changed: true,
            current: { ...server.roster },
            revision,
          };
        }
      } else result = { saved: true, changed: false, current: null, revision };
      answered.set(opId, result);
      return result;
    },
  };
  return server;
}

type GamedayQueue = ReturnType<typeof createQueue<unknown>>;

/** The Game Day screen's queue, without React: the same wiring, store and cache rules. */
function gameday(
  options: {
    lineup?: string[];
    seed?: [string, MarkPayload["status"]][];
    /** Another tab on the same device: the same records, server and queue name. */
    tab?: { store: QueueStore; server: ReturnType<typeof fakeServer> };
    /** Wraps each post to the server, to hold it or to lose its answer. */
    wire?: (send: () => Promise<unknown>, opId: string) => Promise<unknown>;
    prefix?: string;
  } = {},
) {
  const lineup = options.lineup ?? ["a", "b"];
  const server = options.tab?.server ?? fakeServer(lineup);
  for (const [personId, status] of options.seed ?? [])
    server.other(personId, status);
  let game = {
    id: "g1",
    revision: 0,
    csrf: server.token,
    people: lineup.map((id) => ({ id, name: id, number: "", discordId: null })),
    answers: [],
    mvp: null,
    roster: {
      state: "draft",
      revision: 0,
      staged: 0,
      published: null,
      slots: lineup.map((id, at) => ({
        slot: `L1W${at + 1}`,
        personId: id,
        position: "W",
        line: 1,
        locked: false,
      })),
    },
    attendance: [...server.rows].map(([personId, row]) => ({
      personId,
      ...row,
    })),
  } as unknown as Game;
  // Like IndexedDB, an op id is unique across every queue name.
  const inner = options.tab?.store ?? memoryStore();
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
  const reviewName = "sharpen-queue:gameday:guild:alice:review";
  let online = true;
  let id = 0;
  const holds: string[] = [];
  const timers: { run: () => void; live: boolean }[] = [];
  const settling = createSettle(() => 5000);
  const queue: GamedayQueue = createQueue<unknown>({
    store,
    name: "sharpen-queue:gameday:guild:alice",
    post: (payload, opId) =>
      sendFresh(
        "alice",
        { csrf: game.csrf, viewer: { discordId: "alice" } },
        async () => {
          game = { ...game, csrf: server.token };
          return { csrf: game.csrf, viewer: { discordId: "alice" } };
        },
        (csrf) => {
          const send = () => server.post(payload, opId, csrf);
          return options.wire ? options.wire(send, opId) : send();
        },
      ),
    online: () => online,
    now: () => 5000,
    setTimer: (run) => {
      const timer = { run, live: true };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => {
      if (handle) (handle as { live: boolean }).live = false;
    },
    newId: () => `${options.prefix ?? "op"}${++id}`,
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
        await store.append(reviewName, record);
        review.push(record);
      },
      now: () => 5000,
      counts: { saved: 0, conflicted: 0 },
    }),
  });
  /** Reads the review store again, as the screen does after Keep or Replace. */
  const reload = async () => {
    const records = await store.list(reviewName);
    review.splice(0, review.length, ...records);
    conflicted.clear();
    for (const key of conflictRows(records.map((r) => r.payload as Conflict)))
      conflicted.add(key);
  };
  const resolve = async (conflict: Conflict, replace: boolean) => {
    await resolveConflict(
      { queue, store, reviewName, reload },
      conflict,
      replace,
    );
    await settle();
  };
  const find = (personId: string) =>
    review.find((r) => (r.payload as Conflict).personId === personId)
      ?.payload as Conflict;
  return {
    server,
    queue,
    review,
    conflicted,
    holds,
    timers: () => timers.filter((timer) => timer.live),
    /** A tap as the screen submits it: it rewrites a queued op or joins in turn. */
    submit: (personId: string, status: MarkPayload["status"]) =>
      submitOp(
        {
          queue,
          blocked: () => false,
          settle: settling,
          stamp: (payload, ops) => stampMark(payload, game, ops),
          newId: () => `${options.prefix ?? "op"}${++id}`,
        },
        mark(personId, status),
        false,
      ),
    game: () => game,
    setOnline: (value: boolean) => {
      online = value;
    },
    tap: (personId: string, status: MarkPayload["status"]) =>
      queue.enqueue(stampMark(mark(personId, status), game, queue.ops())),
    allShowed: (noShow: string[] = []) =>
      queue.enqueue({ action: "attendance-all-showed", gameId: "g1", noShow }),
    /** Another device's answer as the poll brings it in. */
    poll: (update: (game: Game) => Game) => {
      game = update(game);
    },
    send: (payload: Payload) =>
      queue.enqueue(stampMark(payload, game, queue.ops())),
    /** Rebuild, Publish and Update: in turn behind every queued change, answered when it is sent. */
    sendInOrder: (payload: Payload) =>
      queue.send(stampMark(payload, game, queue.ops())),
    store,
    reviewName,
    resolve,
    find,
    /** The conflict as the review shows it, from the cached game. */
    shown: (conflict: Conflict) => shownConflict(conflict, game),
    keep: (personId: string) =>
      resolve(shownConflict(find(personId), game), false),
    replace: (personId: string) =>
      resolve(shownConflict(find(personId), game), true),
  };
}

const sent = (t: ReturnType<typeof gameday>) =>
  t.server.bodies.map((body) =>
    body.action === "attendance-mark" || body.action === "availability-for"
      ? `${body.personId}:${body.status}@${body.expectedVersion}`
      : body.action === "mvp-set"
        ? `mvp:${body.personId}@${body.expectedVersion}`
        : body.action === "roster-move"
          ? `move:${body.from}>${body.to}@${body.expectedRevision}`
          : "expectedRevision" in body
            ? `${body.action}@${body.expectedRevision}`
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

describe("game day answers, MVP and lineup changes", () => {
  const answer = (personId: string, status: "in" | "maybe" | "out") =>
    ({
      action: "availability-for",
      gameId: "g1",
      personId,
      status,
      expectedVersion: null,
    }) as Payload;
  const mvp = (personId: string | null) =>
    ({
      action: "mvp-set",
      gameId: "g1",
      personId,
      expectedVersion: null,
    }) as Payload;
  const move = (from: string, to: string) =>
    ({
      action: "roster-move",
      gameId: "g1",
      from,
      to,
      expectedRevision: null,
    }) as Payload;

  it("a second answer made before the first is answered goes out on the version that answer gave", async () => {
    const t = gameday();
    t.server.otherAnswer("a", "maybe");
    t.poll((game) => ({
      ...game,
      answers: [{ personId: "a", status: "maybe", version: 0 }] as never,
    }));
    t.setOnline(false);
    await t.send(answer("a", "in"));
    await t.send(answer("a", "out"));
    t.setOnline(true);
    await t.queue.replay();
    expect(sent(t)).toEqual(["a:in@0", "a:out@1"]);
    expect(t.server.answers.get("a")).toEqual({ status: "out", version: 2 });
    expect(t.review).toEqual([]);
  });

  it("a second MVP choice waits for the first answer and takes its version", async () => {
    const t = gameday();
    t.setOnline(false);
    await t.send(mvp("a"));
    await t.send(mvp("b"));
    t.setOnline(true);
    await t.queue.replay();
    expect(sent(t)).toEqual(["mvp:a@null", "mvp:b@0"]);
    expect(t.server.mvp()).toEqual({ personId: "b", version: 1 });
  });

  it("moves go out one at a time, each on the revision the move before it was saved at", async () => {
    const t = gameday();
    t.setOnline(false);
    await t.send(move("L1W1", "L1W2"));
    await t.send(move("L1W2", "L1W1"));
    t.setOnline(true);
    await t.queue.replay();
    expect(sent(t)).toEqual(["move:L1W1>L1W2@0", "move:L1W2>L1W1@1"]);
    expect(t.game().roster?.revision).toBe(2);
    expect(t.review).toEqual([]);
  });

  it("Publish waits behind the moves queued before it and goes out on their revision", async () => {
    const t = gameday();
    t.setOnline(false);
    await t.send(move("L1W1", "L1W2"));
    t.setOnline(true);
    const published = t.sendInOrder({
      action: "roster-publish",
      gameId: "g1",
      expectedRevision: null,
    } as Payload);
    await t.queue.replay();
    await published;
    await settle();
    expect(sent(t)).toEqual(["move:L1W1>L1W2@0", "roster-publish@1"]);
    expect(t.server.roster.state).toBe("published");
  });

  it("a move and Publish queued after an answer go out on the revision that answer left", async () => {
    const t = gameday();
    t.setOnline(false);
    await t.send(answer("a", "out"));
    await t.send(answer("b", "maybe"));
    await t.send(move("L1W1", "L1W2"));
    t.setOnline(true);
    const published = t.sendInOrder({
      action: "roster-publish",
      gameId: "g1",
      expectedRevision: null,
    } as Payload);
    await t.queue.replay();
    await published;
    await settle();
    expect(sent(t)).toEqual([
      "a:out@null",
      "b:maybe@null",
      "move:L1W1>L1W2@2",
      "roster-publish@3",
    ]);
    expect(t.review).toEqual([]);
    expect(t.server.roster).toMatchObject({ state: "published", revision: 4 });
  });

  it("a lineup another Captain changed while an answer was queued is still a conflict in their name", async () => {
    const t = gameday();
    t.setOnline(false);
    await t.send(answer("a", "out"));
    await t.send(move("L1W1", "L1W2"));
    t.server.by = "Lee";
    t.server.otherLineup();
    t.setOnline(true);
    await t.queue.replay();
    expect(sent(t)).toEqual(["a:out@null", "move:L1W1>L1W2@0"]);
    const conflict = t.review[0]?.payload as Conflict;
    expect(conflict).toMatchObject({ kind: "roster", by: "Lee" });
    expect(conflictWords(conflict, t.game()).theirs).toBe(
      "Lee changed the lineup",
    );
  });

  it("an answer for a player whose answer must be confirmed again saves with no version", async () => {
    const t = gameday();
    t.server.otherAnswer("a", "in");
    t.server.reconfirm("a");
    await t.send(answer("a", "in"));
    await settle();
    expect(sent(t)).toEqual(["a:in@null"]);
    expect(t.review).toEqual([]);
    expect(t.server.answers.get("a")).toEqual({ status: "in", version: 1 });
  });

  it("Replace on an answer changed again since the review was shown shows the newer change instead of overwriting it", async () => {
    const t = gameday();
    t.setOnline(false);
    await t.send(answer("a", "in"));
    t.server.otherAnswer("a", "maybe");
    t.setOnline(true);
    await t.queue.replay();
    const shown = t.shown(t.find("a"));
    expect(conflictWords(shown, t.game()).theirs).toBe("Sam answered maybe");
    // Sam changes it again; no poll has brought it in yet.
    t.server.otherAnswer("a", "out");
    await t.resolve(shown, true);
    expect(sent(t)).toEqual(["a:in@null", "a:in@0"]);
    expect(t.server.answers.get("a")).toMatchObject({ status: "out" });
    expect(conflictWords(t.shown(t.find("a")), t.game()).theirs).toBe(
      "Sam answered out",
    );
    // A poll brings a newer answer in before the tap: the card shows it.
    t.server.otherAnswer("a", "maybe");
    t.poll((game) => ({
      ...game,
      answers: [
        { personId: "a", status: "maybe", version: 2, by: "Sam" },
      ] as never,
    }));
    expect(conflictWords(t.shown(t.find("a")), t.game()).theirs).toBe(
      "Sam answered maybe",
    );
    await t.resolve(t.shown(t.find("a")), true);
    expect(t.server.answers.get("a")).toEqual({ status: "in", version: 3 });
  });

  it("a lineup conflict says who moved which player where", async () => {
    const t = gameday();
    t.setOnline(false);
    await t.send(move("L1W1", "L1W2"));
    t.server.otherLineup();
    t.setOnline(true);
    await t.queue.replay();
    // The poll brings Sam's change in: a went to the spare place.
    t.poll((game) => {
      const roster = game.roster as NonNullable<Game["roster"]>;
      return {
        ...game,
        roster: {
          ...roster,
          revision: 1,
          slots: [
            ...roster.slots.map((slot) =>
              slot.personId === "a" ? { ...slot, personId: null } : slot,
            ),
            {
              ...(roster.slots[0] as (typeof roster.slots)[number]),
              slot: "S1",
              personId: "a",
            },
          ],
        },
      };
    });
    const shown = t.shown(t.review[0]?.payload as Conflict);
    expect(conflictWords(shown, t.game()).theirs).toBe("Sam moved a to Spare");
    await t.resolve(shown, true);
    expect(sent(t)).toEqual(["move:L1W1>L1W2@0", "move:L1W1>L1W2@1"]);
  });

  it("an answer someone else changed first is kept for review; Replace sends the latest intent", async () => {
    const t = gameday();
    t.setOnline(false);
    await t.send(answer("a", "in"));
    t.server.otherAnswer("a", "out");
    t.setOnline(true);
    await t.queue.replay();
    expect(t.review.map((r) => (r.payload as Conflict).kind)).toEqual([
      "answer",
    ]);
    expect(t.conflicted.has("g1:answer:a")).toBe(true);
    // A later tap while the review is open waits and merges into the intent.
    await t.send(answer("a", "maybe"));
    await settle();
    expect(sent(t)).toEqual(["a:in@null"]);
    expect(latestFor(t.find("a"), t.queue.ops()).mine).toBe("maybe");
    t.poll((game) => ({
      ...game,
      answers: [{ personId: "a", status: "out", version: 0 }] as never,
    }));
    await t.replace("a");
    expect(sent(t)).toEqual(["a:in@null", "a:maybe@0"]);
    expect(t.server.answers.get("a")).toEqual({ status: "maybe", version: 1 });
    expect(t.queue.ops()).toEqual([]);
    expect(t.review).toEqual([]);
  });

  it("Keep on an answer conflict leaves the other Captain's answer and drops every held tap", async () => {
    const t = gameday();
    t.setOnline(false);
    await t.send(answer("a", "in"));
    t.server.otherAnswer("a", "out");
    t.setOnline(true);
    await t.queue.replay();
    await t.send(answer("a", "maybe"));
    await t.keep("a");
    expect(sent(t)).toEqual(["a:in@null"]);
    expect(t.server.answers.get("a")).toEqual({ status: "out", version: 0 });
    expect(t.queue.ops()).toEqual([]);
  });

  it("an MVP someone else chose first is kept for review and Replace takes it over", async () => {
    const t = gameday();
    t.setOnline(false);
    await t.send(mvp("a"));
    t.server.otherMvp("b");
    t.setOnline(true);
    await t.queue.replay();
    const conflict = t.review[0]?.payload as Conflict;
    expect(conflict.kind).toBe("mvp");
    t.poll((game) => ({ ...game, mvp: t.server.mvp() as never }));
    await t.resolve(conflict, true);
    expect(sent(t)).toEqual(["mvp:a@null", "mvp:a@0"]);
    expect(t.server.mvp()).toEqual({ personId: "a", version: 1 });
  });

  it("a move on a lineup someone else changed holds the moves after it; Try again sends them again in order", async () => {
    const t = gameday();
    t.setOnline(false);
    await t.send(move("L1W1", "L1W2"));
    await t.send(move("L1W2", "L1W1"));
    await t.send(mark("b", "here"));
    t.server.otherLineup();
    t.setOnline(true);
    await t.queue.replay();
    // The second move waits for review; the mark is not held by it.
    expect(sent(t)).toEqual(["move:L1W1>L1W2@0", "b:here@null"]);
    const conflict = t.review[0]?.payload as Conflict;
    expect(conflict.kind).toBe("roster");
    expect(t.queue.ops().map((op) => (op.payload as Payload).action)).toEqual([
      "roster-move",
    ]);
    t.poll((game) => ({
      ...game,
      roster: { ...(game.roster as NonNullable<Game["roster"]>), revision: 1 },
    }));
    await t.resolve(conflict, true);
    expect(sent(t).slice(2)).toEqual(["move:L1W1>L1W2@1", "move:L1W2>L1W1@2"]);
    expect(t.queue.ops()).toEqual([]);
  });

  it("Discard on a lineup conflict drops the conflicted move and the moves held behind it", async () => {
    const t = gameday();
    t.setOnline(false);
    await t.send(move("L1W1", "L1W2"));
    await t.send(move("L1W2", "L1W1"));
    t.server.otherLineup();
    t.setOnline(true);
    await t.queue.replay();
    await t.resolve(t.review[0]?.payload as Conflict, false);
    expect(sent(t)).toEqual(["move:L1W1>L1W2@0"]);
    expect(t.queue.ops()).toEqual([]);
    expect(t.server.roster.revision).toBe(1);
  });

  it("a later mark on a row in conflict merges into the latest intent, and Replace sends it", async () => {
    const t = gameday({ seed: [["a", "here"]] });
    t.setOnline(false);
    await t.tap("a", "late");
    t.server.other("a", "no_show");
    t.setOnline(true);
    await t.queue.replay();
    await t.tap("a", "excused");
    await settle();
    expect(sent(t)).toEqual(["a:late@0"]);
    expect(latestFor(t.find("a"), t.queue.ops()).mine).toBe("excused");
    await t.replace("a");
    expect(sent(t).at(-1)).toBe("a:excused@1");
  });

  it("a conflict record is kept under its own key and blocks its row after a reload", async () => {
    const t = gameday({ seed: [["a", "here"]] });
    t.setOnline(false);
    await t.tap("a", "late");
    await t.tap("a", "excused");
    t.server.other("a", "no_show");
    t.setOnline(true);
    await t.queue.replay();
    const records = await t.store.list(t.reviewName);
    expect(records.map((r) => r.opId)).toEqual(["review:op1"]);
    // The next page load reads the queue and the review records from the same store.
    const loaded = await loadOps(
      t.store,
      "sharpen-queue:gameday:guild:alice",
      5000,
    );
    expect(ids(loaded.ops)).toEqual(["op2"]);
    const held = conflictRows(records.map((r) => r.payload as Conflict));
    expect([...held]).toEqual(["g1:a"]);
    const calls: string[] = [];
    const next = createQueue<unknown>({
      store: t.store,
      name: "sharpen-queue:gameday:guild:alice",
      post: async (_payload, opId) => {
        calls.push(opId);
        return { saved: true };
      },
      online: () => true,
      now: () => 5000,
      setTimer: () => ({}),
      clearTimer: () => {},
      newId: () => "fresh",
      onChange: () => {},
      classify: classifyGameday,
      blocked: (op) => held.has(`g1:${(op.payload as MarkPayload).personId}`),
      onResult: () => {},
      onDrop: () => {},
      onHold: () => {},
      onExpired: () => {},
    });
    await next.replay();
    expect(calls).toEqual([]);
  });
});

describe("game day with two tabs on one device", () => {
  /** Tab B taps while it is offline; tab A, the sender, takes the op, and `wire` decides how its post goes. */
  async function twoTabs(
    wire: (send: () => Promise<unknown>) => Promise<unknown>,
  ) {
    const first = gameday({ prefix: "b" });
    const a = gameday({
      prefix: "a",
      tab: { store: first.store, server: first.server },
      wire: (send) => wire(send),
    });
    first.setOnline(false);
    await first.submit("a", "here");
    return { a, b: first };
  }

  it("a tap while the other tab has the op in flight is a new chained op, and the server ends on the last mark", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { a, b } = await twoTabs(async (send) => {
      await held;
      return send();
    });
    void a.queue.replay();
    await settle();
    expect(a.queue.sending()).toBe("b1");
    // The op is marked sent, so this tab cannot rewrite it.
    await b.submit("a", "late");
    await settle();
    expect(b.queue.ops().map((op) => op.opId)).toEqual(["b1", "b2"]);
    const chained = b.queue.ops()[1]?.payload as { after?: string } | undefined;
    expect(chained?.after).toBe("b1");
    release();
    await settle();
    await settle();
    expect(sent(a)).toEqual(["a:here@null", "a:late@0"]);
    expect(a.server.rows.get("a")).toEqual({ status: "late", version: 1 });
    expect(
      ids(await a.store.list("sharpen-queue:gameday:guild:alice")),
    ).toEqual([]);
  });

  it("a tap while the other tab's answer was lost is a new chained op; the first op is sent again unchanged", async () => {
    const posted: string[] = [];
    let lose = true;
    const { a, b } = await twoTabs(async (send) => {
      const result = await send();
      posted.push("sent");
      if (lose) {
        lose = false;
        throw new Refusal(503);
      }
      return result;
    });
    void a.queue.replay();
    await settle();
    expect(a.timers().length).toBe(1);
    await b.submit("a", "late");
    await settle();
    expect(b.queue.ops().map((op) => op.opId)).toEqual(["b1", "b2"]);
    // The retry timer fires: the same op goes out again, then the new one.
    a.timers()[0]?.run();
    await settle();
    await settle();
    expect(sent(a)).toEqual(["a:here@null", "a:late@0"]);
    expect(posted.length).toBe(3);
    expect(a.server.rows.get("a")).toEqual({ status: "late", version: 1 });
  });
});

describe("a publish held for an answer in conflict", () => {
  const name = "sharpen-queue:gameday:guild:alice";
  const reviewName = `${name}:review`;
  const answer = (status: "in" | "out") =>
    ({
      action: "availability-for",
      gameId: "g1",
      personId: "p1",
      status,
      expectedVersion: 0,
    }) as const;
  const publish = {
    action: "roster-publish",
    gameId: "g1",
    expectedRevision: 1,
  } as const;
  const conflict = {
    opId: "c1",
    kind: "answer",
    gameId: "g1",
    personId: "p1",
    mine: "in",
    current: null,
    by: "Sam",
    at: 1,
  } as unknown as Conflict;
  /** A queue as the screen builds it: blocked reads the held keys, which `loadHeld` fills from the review store. */
  function build(store: QueueStore, calls: string[]) {
    const conflicted = new Set<string>();
    let n = 0;
    const queue: ReturnType<typeof createQueue<unknown>> = createQueue<unknown>(
      {
        store,
        name,
        post: async (payload) => {
          calls.push((payload as Payload).action);
          return { saved: true };
        },
        online: () => true,
        now: () => 5000,
        setTimer: () => ({}),
        clearTimer: () => {},
        newId: () => `o${++n}`,
        onChange: () => {},
        classify: classifyGameday,
        ...gamedayWiring({
          game: () => undefined,
          setGame: () => {},
          queue: () => queue,
          conflicted,
          saveConflict: async () => {},
          now: () => 5000,
          counts: { saved: 0, conflicted: 0 },
        }),
        onResult: () => {},
        onDrop: () => {},
        onHold: () => {},
        onExpired: () => {},
      },
    );
    const loadHeld = async () => {
      conflicted.clear();
      for (const key of conflictRows(
        (await store.list(reviewName)).map((r) => r.payload as Conflict),
      ))
        conflicted.add(key);
    };
    return { queue, loadHeld };
  }

  it("goes out once when the conflict is kept off, after a reload too", async () => {
    const store = memoryStore();
    await store.append(reviewName, {
      opId: "review:c1",
      at: 1,
      payload: conflict,
    } as never);
    const calls: string[] = [];
    const first = build(store, calls);
    await first.loadHeld();
    await first.queue.enqueue(answer("in"));
    await first.queue.enqueue(publish);
    await first.queue.replay();
    expect(calls).toEqual([]);
    // A reload: a new queue on the same store, the held keys read again.
    const second = build(store, calls);
    await second.loadHeld();
    await second.queue.replay();
    expect(calls).toEqual([]);
    await resolveConflict(
      {
        queue: second.queue,
        store,
        reviewName,
        reload: second.loadHeld,
      },
      conflict,
      false,
    );
    await settle();
    expect(calls).toEqual(["roster-publish"]);
    await second.queue.replay();
    expect(calls).toEqual(["roster-publish"]);
  });

  it("goes out after the answer that replaces the one in conflict", async () => {
    const store = memoryStore();
    await store.append(reviewName, {
      opId: "review:c1",
      at: 1,
      payload: conflict,
    } as never);
    const calls: string[] = [];
    const t = build(store, calls);
    await t.loadHeld();
    await t.queue.enqueue(answer("in"));
    await t.queue.enqueue(publish);
    await resolveConflict(
      { queue: t.queue, store, reviewName, reload: t.loadHeld },
      conflict,
      true,
    );
    await settle();
    expect(calls).toEqual(["availability-for", "roster-publish"]);
  });
  it("is never removed, so a reload between the steps still sends it once", async () => {
    const store = memoryStore();
    await store.append(reviewName, {
      opId: "review:c1",
      at: 1,
      payload: conflict,
    } as never);
    const calls: string[] = [];
    const t = build(store, calls);
    await t.loadHeld();
    await t.queue.enqueue(answer("in"));
    await t.queue.enqueue(publish);
    // The first steps of Replace, then a reload before the replacement is stored.
    const [stale] = t.queue.ops().filter((op) => op.payload !== publish);
    await t.queue.remove([stale?.opId ?? ""]);
    await store.remove(reviewName, "review:c1");
    const second = build(store, calls);
    await second.loadHeld();
    await second.queue.enqueue(answer("out"));
    await settle();
    expect(calls).toEqual(["availability-for", "roster-publish"]);
    await second.queue.replay();
    expect(calls).toEqual(["availability-for", "roster-publish"]);
  });
});

describe("sending under one person’s session", () => {
  const read = (discordId: string, csrf = "token") => ({
    csrf,
    viewer: { discordId },
  });
  const stale = Object.assign(new Error("Refresh and try again."), {
    code: "stale-page",
  });
  const sender = () => {
    const tokens: string[] = [];
    return {
      tokens,
      attempt: async (csrf: string) => void tokens.push(csrf),
    };
  };

  it("sends with the token of the read that names the owner", async () => {
    const { tokens, attempt } = sender();
    await sendFresh("alice", read("alice"), async () => undefined, attempt);
    expect(tokens).toEqual(["token"]);
  });

  it.each([
    ["names somebody else", "alice", read("bob")],
    ["names nobody", "alice", { csrf: "token" }],
    ["has no token", "alice", read("alice", "")],
    ["is missing", "alice", undefined],
    ["has no owner to match", "", read("")],
  ])("sends nothing when the read %s", async (_case, owner, current) => {
    const { tokens, attempt } = sender();
    await expect(
      sendFresh(owner, current, async () => current, attempt),
    ).rejects.toMatchObject({ status: 401 });
    expect(tokens).toEqual([]);
  });

  it("compares again before the retry", async () => {
    const tokens: string[] = [];
    await expect(
      sendFresh(
        "alice",
        read("alice"),
        async () => read("bob", "theirs"),
        async (csrf) => {
          tokens.push(csrf);
          throw stale;
        },
      ),
    ).rejects.toMatchObject({ status: 401 });
    expect(tokens).toEqual(["token"]);
  });
});

describe("an app too old to be served", () => {
  it("has its queued writes kept by every queue", () => {
    const refusal = new ApiError(
      "Update Rally",
      503,
      undefined,
      undefined,
      "update-app",
    );
    for (const sort of [classify, classifyGameday, classifyTeamWrite])
      expect(sort(refusal), sort.name).not.toBe("drop");
  });
});
