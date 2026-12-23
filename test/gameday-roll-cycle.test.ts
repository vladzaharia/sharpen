import { runInDurableObject } from "cloudflare:test";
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
import type { Actor } from "../src/settings";
import { gamedayGame } from "../src/team/gameday";
import { teamModule } from "../src/team/module";
import {
  type AttendanceRow,
  CYCLE,
  classifyGameday,
  createSettle,
  effectiveMarks,
  gamedayWiring,
  type Mark,
  type MarkPayload,
  nextMark,
  type Payload,
  SETTLE_MS,
  standsAsMade,
  submitOp,
} from "../web/apps/gameday/ops";
import { createQueue, POST_TIMEOUT } from "../web/apps/queue-controller";
import { memoryStore, type Op, type QueueStore } from "../web/apps/queue-store";
import { guildId, userId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const captainRole = "100000000000000041";
const captain: Actor = {
  id: "100000000000000201",
  name: "Cap",
  roles: [teamRole, captainRole],
  permissions: "0",
};
const HOUR = 3600;
const nowSeconds = () => Math.floor(Date.now() / 1000);

const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => run(state.storage.sql));

let games = 0;
/** A game that started an hour ago for a team with three players on it. */
async function seedGame() {
  await workshop().bootstrap(guildId);
  const id = `cycle${++games}`;
  await runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('t1', 'Blue Team')",
    );
    sql.exec(
      "INSERT OR IGNORE INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    for (const [discord, person, roles] of [
      [captain.id, "cap", captain.roles],
      [userId, "me", [teamRole]],
      ["100000000000000202", "alt", [teamRole]],
    ] as const) {
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name) VALUES (?, ?)",
        person,
        person,
      );
      sql.exec(
        "INSERT OR IGNORE INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discord,
        person,
        JSON.stringify(roles),
      );
    }
    state.storage.kv.put("guild-id", guildId);
    const stored = state.storage.kv.get<object>("settings") ?? {};
    state.storage.kv.put("settings", {
      ...stored,
      timeZone: "America/Los_Angeles",
      captainRoleId: captainRole,
    });
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    const startsAt = nowSeconds() - HOUR;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      id,
      startsAt,
      startsAt + HOUR,
    );
  });
  return id;
}

const attendance = (gameId: string) =>
  inServer((sql) =>
    sql
      .exec(
        "SELECT person_id personId, status, version FROM attendance WHERE game_id = ? ORDER BY person_id",
        gameId,
      )
      .toArray(),
  );

/** The device against the real server, with a clock the test moves by hand. */
function device(
  gameId: string,
  options: { store?: QueueStore; online?: boolean; as?: Actor } = {},
) {
  const store = options.store ?? memoryStore();
  let online = options.online ?? true;
  const clock = { now: 5000, delays: [] as number[] };
  const posted: {
    opId: string;
    status: Mark;
    expectedVersion: number | null;
  }[] = [];
  const conflicted = new Set<string>();
  /** What the device has learned from answers, as the game on screen would say. */
  const versions = new Map<string, number>();
  const reviews: Op[] = [];
  const control = {
    /** Holds each post until released. */
    gate: null as Promise<void> | null,
    /** The server applies the op, but the answer never arrives. */
    loseAnswers: 0,
    /** Runs while the server's answer is being applied on the device. */
    afterAnswer: null as null | (() => Promise<void>),
  };
  let queue: ReturnType<typeof createQueue<unknown>>;
  const wiring = gamedayWiring({
    game: () => undefined,
    setGame: () => {},
    queue: () => queue,
    conflicted,
    saveConflict: async (record) => void reviews.push(record),
    now: () => clock.now,
    counts: { saved: 0, conflicted: 0 },
  });
  const settle = createSettle(() => clock.now);
  queue = createQueue<unknown>({
    store,
    name: "cycle",
    post: async (payload, opId) => {
      const body = payload as MarkPayload;
      posted.push({
        opId,
        status: body.status,
        expectedVersion: body.expectedVersion,
      });
      await control.gate;
      const answer = await workshop().submitGameday(options.as ?? captain, {
        opId,
        ...body,
      });
      if ("error" in answer) throw new Error(answer.error);
      if (control.loseAnswers > 0) {
        control.loseAnswers -= 1;
        throw new Error("Network lost");
      }
      return answer.result;
    },
    online: () => online,
    now: () => clock.now,
    setTimer: (_run, ms) => {
      clock.delays.push(ms);
      return clock.delays.length;
    },
    clearTimer: () => {},
    newId: () => crypto.randomUUID(),
    onChange: () => {},
    classify: classifyGameday,
    blocked: wiring.blocked,
    wait: settle.wait,
    async onResult(op, result) {
      await wiring.onResult(op, result);
      const version = (result as { current?: { version?: number } }).current
        ?.version;
      if (typeof version === "number")
        versions.set((op.payload as MarkPayload).personId, version);
      await control.afterAnswer?.();
    },
  });
  /** The screen's send: a cycled mark settles first (default), More and bulk marks go at once. */
  const tap = (
    personId: string,
    status: Mark,
    { settles = false, expectedVersion = null as number | null } = {},
  ) => {
    const known = expectedVersion ?? versions.get(personId) ?? null;
    return submitOp(
      {
        queue,
        blocked: wiring.blocked,
        settle,
        newId: () => crypto.randomUUID(),
        stamp: (payload, ops) => {
          const before = [...ops]
            .reverse()
            .find(
              (op) =>
                (op.payload as MarkPayload).personId === personId &&
                (op.payload as MarkPayload).action === "attendance-mark",
            );
          return {
            ...payload,
            expectedVersion: known,
            ...(before ? { after: before.opId } : {}),
          } as Payload;
        },
      },
      {
        action: "attendance-mark",
        gameId,
        personId,
        status,
        expectedVersion: known,
        deviceAt: clock.now,
      },
      settles,
    );
  };
  return {
    queue,
    store,
    posted,
    conflicted,
    reviews,
    control,
    settle,
    clock,
    tap,
    /** Time passes; whatever waited for it is tried again. */
    async advance(ms: number) {
      clock.now += ms;
      await queue.replay();
    },
    setOnline: (value: boolean) => {
      online = value;
    },
  };
}

const bodies = (ops: Op[]) => ops.map((op) => op.payload as MarkPayload);

describe("the disc's cycle", () => {
  it("goes Not marked, Here, Late, No-show, Excused, Not marked", () => {
    const seen: Mark[] = [null];
    for (let i = 0; i < 5; i++) seen.push(nextMark(seen[i] ?? null));
    expect(seen).toEqual([null, "here", "late", "no_show", "excused", null]);
    expect(CYCLE).toEqual([null, "here", "late", "no_show", "excused"]);
  });

  it("starts a running-late player at Late, then carries on", () => {
    expect(nextMark(null, true)).toBe("late");
    expect(nextMark("late", true)).toBe("no_show");
    // Running late changes nothing once the player is marked.
    expect(nextMark("here", true)).toBe("late");
    expect(nextMark("excused", true)).toBeNull();
  });
});

describe("rapid taps on a row", () => {
  it("are one queued op carrying the latest value", async () => {
    const g = await seedGame();
    const d = device(g, { online: false });
    await d.tap("me", "here", { settles: true });
    await d.tap("me", "late", { settles: true });
    await d.tap("me", "no_show", { settles: true });
    await d.tap("alt", "here", { settles: true });
    expect(bodies(d.queue.ops()).map((p) => [p.personId, p.status])).toEqual([
      ["me", "no_show"],
      ["alt", "here"],
    ]);
    // The stored op is the one the screen reads, and the one that restarts replay.
    expect(bodies(await d.store.list("cycle")).map((p) => p.status)).toEqual([
      "no_show",
      "here",
    ]);
    const marks = effectiveMarks([], d.queue.ops(), g, ["me", "alt"]);
    expect(marks.get("me")?.status).toBe("no_show");
    d.setOnline(true);
    d.settle.flush();
    await d.queue.replay();
    expect(d.posted.map((p) => [p.status, p.expectedVersion])).toEqual([
      ["no_show", null],
      ["here", null],
    ]);
    expect(await attendance(g)).toEqual([
      { personId: "alt", status: "here", version: 0 },
      { personId: "me", status: "no_show", version: 0 },
    ]);
  });

  it("queue a new op after a bulk mark, and not into a row waiting for review", async () => {
    const g = await seedGame();
    const d = device(g, { online: false });
    await d.tap("me", "here");
    await d.queue.enqueue({
      action: "attendance-all-showed",
      gameId: g,
      noShow: [],
    });
    await d.tap("me", "late");
    expect(bodies(d.queue.ops()).map((p) => p.action)).toEqual([
      "attendance-mark",
      "attendance-all-showed",
      "attendance-mark",
    ]);
    const e = device(g, { online: false });
    await e.tap("me", "here");
    e.conflicted.add(`${g}:me`);
    await e.tap("me", "late");
    expect(e.queue.ops()).toHaveLength(2);
  });

  it("start a new op while the first is on the wire, and the server ends on the later mark", async () => {
    const g = await seedGame();
    const d = device(g);
    let release = () => {};
    d.control.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = d.tap("me", "here");
    await vi.waitFor(() => expect(d.posted).toHaveLength(1));
    expect(d.queue.sending()).toBe(d.posted[0]?.opId);
    await d.tap("me", "late");
    // Two ops: the one on the wire kept its body, the new one is chained after it.
    expect(bodies(d.queue.ops()).map((p) => p.status)).toEqual([
      "here",
      "late",
    ]);
    expect(
      (bodies(d.queue.ops())[1] as MarkPayload & { after?: string }).after,
    ).toBe(d.posted[0]?.opId);
    d.control.gate = null;
    release();
    await first;
    await vi.waitFor(async () => {
      expect(d.queue.ops()).toEqual([]);
      expect(await attendance(g)).toEqual([
        { personId: "me", status: "late", version: 1 },
      ]);
    });
    expect(d.posted.map((p) => [p.status, p.expectedVersion])).toEqual([
      ["here", null],
      ["late", 0],
    ]);
  });

  it("start a new op when the tap lands between the answer and the removal", async () => {
    const g = await seedGame();
    const d = device(g);
    // The tap arrives while the device is still applying the first answer.
    d.control.afterAnswer = async () => {
      d.control.afterAnswer = null;
      await d.tap("me", "late");
    };
    await d.tap("me", "here");
    await vi.waitFor(async () => {
      expect(d.queue.ops()).toEqual([]);
      expect(await attendance(g)).toEqual([
        { personId: "me", status: "late", version: 1 },
      ]);
    });
    expect(d.posted.map((p) => p.status)).toEqual(["here", "late"]);
  });
});

describe("a mark that settles before it is sent", () => {
  it("never sends a No-show passed through on the way to Excused", async () => {
    const g = await seedGame();
    const d = device(g);
    for (const status of ["here", "late", "no_show", "excused"] as const) {
      await d.tap("me", status, { settles: true });
      // Each tap is well inside the window; nothing goes out.
      await d.advance(SETTLE_MS / 4);
    }
    expect(d.posted).toEqual([]);
    // It is on the device at once: closing the app here loses nothing.
    expect(bodies(await d.store.list("cycle")).map((p) => p.status)).toEqual([
      "excused",
    ]);
    // The queue waits for the window, with a timer for the rest of it.
    expect(d.clock.delays.at(-1)).toBeLessThanOrEqual(SETTLE_MS);
    await d.advance(SETTLE_MS);
    await vi.waitFor(() => expect(d.posted).toHaveLength(1));
    expect(d.posted.map((p) => p.status)).toEqual(["excused"]);
    expect(await attendance(g)).toEqual([
      { personId: "me", status: "excused", version: 0 },
    ]);
  });

  it("counts from the last change, not the first", async () => {
    const g = await seedGame();
    const d = device(g);
    await d.tap("me", "here", { settles: true });
    await d.advance(SETTLE_MS - 200);
    await d.tap("me", "late", { settles: true });
    await d.advance(SETTLE_MS - 200);
    expect(d.posted).toEqual([]);
    await d.advance(200);
    await vi.waitFor(() => expect(d.posted).toHaveLength(1));
    expect(d.posted.map((p) => p.status)).toEqual(["late"]);
  });

  it("goes at once from More, and a bulk mark sends the waiting marks first", async () => {
    const g = await seedGame();
    const d = device(g);
    await d.tap("me", "here", { settles: true });
    await d.tap("alt", "late", { settles: false });
    // More does not wait, and the cycled mark before it is flushed in order.
    await vi.waitFor(() => expect(d.posted).toHaveLength(2));
    expect(d.posted.map((p) => p.status)).toEqual(["here", "late"]);
    expect(await attendance(g)).toEqual([
      { personId: "alt", status: "late", version: 0 },
      { personId: "me", status: "here", version: 0 },
    ]);
  });

  it("is sent when the page is hidden or Confirm is pressed", async () => {
    const g = await seedGame();
    const d = device(g);
    await d.tap("me", "no_show", { settles: true });
    expect(d.posted).toEqual([]);
    d.settle.flush();
    await d.queue.replay();
    await vi.waitFor(() => expect(d.posted).toHaveLength(1));
    expect(d.posted.map((p) => p.status)).toEqual(["no_show"]);
  });
});

describe("an op that may have reached the server", () => {
  it("is never rewritten after a lost answer", async () => {
    const g = await seedGame();
    const d = device(g);
    d.control.loseAnswers = 1;
    await d.tap("me", "here");
    await vi.waitFor(() => expect(d.posted).toHaveLength(1));
    await vi.waitFor(() => expect(d.queue.sending()).toBeNull());
    expect(await attendance(g)).toEqual([
      { personId: "me", status: "here", version: 0 },
    ]);
    // The first op is still queued: the answer never came.
    expect(d.queue.ops()).toHaveLength(1);
    await d.tap("me", "late");
    expect(bodies(d.queue.ops()).map((p) => p.status)).toEqual([
      "here",
      "late",
    ]);
    await vi.waitFor(() => expect(d.queue.ops()).toEqual([]));
    // The first op was sent again under its own id, and the server kept Late.
    expect(d.posted.map((p) => p.status)).toEqual(["here", "here", "late"]);
    expect(d.posted[0]?.opId).toBe(d.posted[1]?.opId);
    expect(await attendance(g)).toEqual([
      { personId: "me", status: "late", version: 1 },
    ]);
  });

  it("is never rewritten after a reload", async () => {
    const g = await seedGame();
    const store = memoryStore();
    const before = device(g, { store });
    before.control.loseAnswers = 1;
    await before.tap("me", "here");
    await vi.waitFor(() => expect(before.posted).toHaveLength(1));
    await vi.waitFor(() => expect(before.queue.sending()).toBeNull());
    before.queue.dispose();
    const after = device(g, { store, online: false });
    await after.queue.replay();
    expect(after.queue.ops()).toHaveLength(1);
    await after.tap("me", "late");
    expect(bodies(after.queue.ops()).map((p) => p.status)).toEqual([
      "here",
      "late",
    ]);
    after.setOnline(true);
    await after.queue.replay();
    expect(await attendance(g)).toEqual([
      { personId: "me", status: "late", version: 1 },
    ]);
  });

  it("is answered from the server's record when it is delivered twice", async () => {
    const g = await seedGame();
    const d = device(g);
    await d.tap("me", "here");
    await vi.waitFor(() => expect(d.queue.ops()).toEqual([]));
    const first = d.posted[0];
    await d.tap("me", "late", { expectedVersion: 0 });
    await vi.waitFor(() => expect(d.queue.ops()).toEqual([]));
    // The first op arrives again, late: the server answers what it first said and changes nothing.
    const again = await workshop().submitGameday(captain, {
      opId: first?.opId,
      action: "attendance-mark",
      gameId: g,
      personId: "me",
      status: "here",
      expectedVersion: null,
    });
    expect("error" in again).toBe(false);
    expect(await attendance(g)).toEqual([
      { personId: "me", status: "late", version: 1 },
    ]);
  });
});

describe("two tabs on one device", () => {
  it("never loses a mark when the other tab sent the op it was about to rewrite", async () => {
    const g = await seedGame();
    const store = memoryStore();
    const a = device(g, { store });
    const b = device(g, { store });
    await a.tap("me", "here", { settles: true });
    // The other tab does not know a settle window is open, and sends it.
    await b.queue.replay();
    await vi.waitFor(() => expect(b.posted).toHaveLength(1));
    await vi.waitFor(() => expect(b.queue.ops()).toEqual([]));
    await a.tap("me", "late", { settles: true });
    // The mark is a new op, not a rewrite of one that is gone.
    expect(bodies(await store.list("cycle")).map((p) => p.status)).toEqual([
      "late",
    ]);
    expect(a.queue.rewritable(a.queue.ops()[0]?.opId ?? "")).toBe(true);
  });
});

/** One sender at a time per lock name, as the browser's Web Locks give it. */
function fakeLocks() {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    request<T>(_name: string, run: () => Promise<T>) {
      const next = tail.then(run);
      tail = next.catch(() => undefined);
      return next;
    },
  };
}

describe.each([
  ["with one sender across tabs", fakeLocks],
  ["without Web Locks", () => undefined],
])("two tabs on one device, %s", (_name, locks) => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { locks: locks() });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("never rewrites an op the other tab has on the wire", async () => {
    const g = await seedGame();
    const store = memoryStore();
    const a = device(g, { store });
    const b = device(g, { store });
    await a.tap("me", "here", { settles: true });
    let release = () => {};
    b.control.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // The other tab does not know a settle window is open, and sends it.
    const sending = b.queue.replay();
    await vi.waitFor(() => expect(b.posted).toHaveLength(1));
    await a.tap("me", "late", { settles: true });
    // The op on the wire keeps its body; the tap is a new op chained after it.
    const stored = bodies(await store.list("cycle"));
    expect(stored.map((p) => p.status)).toEqual(["here", "late"]);
    expect((stored[1] as MarkPayload & { after?: string }).after).toBe(
      b.posted[0]?.opId,
    );
    b.control.gate = null;
    release();
    await sending;
    await a.advance(SETTLE_MS);
    await vi.waitFor(async () => {
      expect(await store.list("cycle")).toEqual([]);
      expect(await attendance(g)).toEqual([
        { personId: "me", status: "late", version: 1 },
      ]);
    });
    const posted = [...a.posted, ...b.posted];
    expect(posted.find((p) => p.status === "late")?.opId).not.toBe(
      b.posted[0]?.opId,
    );
  });

  it("never rewrites an op the other tab sent whose answer was lost", async () => {
    const g = await seedGame();
    const store = memoryStore();
    const a = device(g, { store });
    const b = device(g, { store });
    await a.tap("me", "here", { settles: true });
    b.control.loseAnswers = 1;
    await b.queue.replay();
    await vi.waitFor(() => expect(b.posted).toHaveLength(1));
    await vi.waitFor(() => expect(b.queue.sending()).toBeNull());
    b.queue.dispose();
    expect(await attendance(g)).toEqual([
      { personId: "me", status: "here", version: 0 },
    ]);
    await a.tap("me", "late", { settles: true });
    expect(bodies(await store.list("cycle")).map((p) => p.status)).toEqual([
      "here",
      "late",
    ]);
    await a.advance(SETTLE_MS);
    await vi.waitFor(() => expect(a.queue.ops()).toEqual([]));
    // The sent op goes again under its own id and body, then the new mark.
    expect(a.posted.map((p) => [p.opId, p.status])).toEqual([
      [b.posted[0]?.opId, "here"],
      [expect.any(String), "late"],
    ]);
    expect(await attendance(g)).toEqual([
      { personId: "me", status: "late", version: 1 },
    ]);
  });
});

describe("a crash after an op is marked sent and before it is posted", () => {
  it("resends it unchanged on restart, and a later tap is a new op", async () => {
    const g = await seedGame();
    const inner = memoryStore();
    let crash = true;
    const store: QueueStore = {
      ...inner,
      async markSent(name, op) {
        const sent = await inner.markSent(name, op);
        if (crash) {
          crash = false;
          throw new Error("The page died");
        }
        return sent;
      },
    };
    const before = device(g, { store });
    await before.tap("me", "here");
    await vi.waitFor(async () =>
      expect((await store.list("cycle"))[0]).toMatchObject({
        sent: true,
        payload: { status: "here" },
      }),
    );
    await vi.waitFor(() => expect(before.queue.sending()).toBeNull());
    expect(before.posted).toEqual([]);
    const [marked] = await store.list("cycle");
    before.queue.dispose();
    const after = device(g, { store, online: false });
    await after.queue.replay();
    expect(after.queue.ops()).toHaveLength(1);
    await after.tap("me", "late");
    const stored = await store.list("cycle");
    expect(stored[0]).toEqual(marked);
    expect(bodies(stored).map((p) => p.status)).toEqual(["here", "late"]);
    after.setOnline(true);
    await after.queue.replay();
    await vi.waitFor(() => expect(after.queue.ops()).toEqual([]));
    expect(after.posted.map((p) => [p.opId, p.status])).toEqual([
      [marked?.opId, "here"],
      [expect.any(String), "late"],
    ]);
    expect(await attendance(g)).toEqual([
      { personId: "me", status: "late", version: 1 },
    ]);
  });
});

describe("a write that is not a mark", () => {
  it("goes behind a waiting mark once that is flushed", async () => {
    const g = await seedGame();
    const d = device(g);
    await d.tap("me", "here", { settles: true });
    // sendInOrder flushes first, then queues the write.
    d.settle.flush();
    await d.queue.enqueue({
      action: "attendance-mark",
      gameId: g,
      personId: "alt",
      status: "late",
      expectedVersion: null,
      deviceAt: d.clock.now,
    });
    await vi.waitFor(() => expect(d.posted).toHaveLength(2));
    expect(d.posted.map((p) => p.status)).toEqual(["here", "late"]);
  });
});

describe("a conflict mid-cycle", () => {
  it("holds the latest value for review and blocks the row", async () => {
    const g = await seedGame();
    const d = device(g, { online: false });
    await d.tap("me", "here", { settles: true });
    await d.tap("me", "late", { settles: true });
    // Another Captain marks the player Excused before this device is back.
    const other = await workshop().submitGameday(captain, {
      opId: crypto.randomUUID(),
      action: "attendance-mark",
      gameId: g,
      personId: "me",
      status: "excused",
      expectedVersion: null,
    });
    expect("error" in other).toBe(false);
    d.setOnline(true);
    d.settle.flush();
    await d.queue.replay();
    // The server's mark stands; the device keeps what was asked for, for the Captain to decide.
    expect(await attendance(g)).toEqual([
      { personId: "me", status: "excused", version: 0 },
    ]);
    expect(d.reviews).toHaveLength(1);
    expect(d.reviews[0]?.payload).toMatchObject({
      kind: "mark",
      personId: "me",
      mine: "late",
      current: { status: "excused" },
    });
    expect(d.queue.ops()).toEqual([]);
    expect(d.conflicted.has(`${g}:me`)).toBe(true);
    // A later tap on the row queues apart and is not sent while the row waits.
    await d.tap("me", "no_show");
    expect(d.queue.ops()).toHaveLength(1);
    expect(d.posted).toHaveLength(1);
    expect(await attendance(g)).toEqual([
      { personId: "me", status: "excused", version: 0 },
    ]);
  });
});

describe("an edit made while the queue reads the store", () => {
  it("still sends the edited body", async () => {
    const g = await seedGame();
    const inner = memoryStore();
    const read = { release: () => {} };
    let reached = () => {};
    const arrived = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let armed = false;
    const store: QueueStore = {
      ...inner,
      list: async (name) => {
        const snapshot = await inner.list(name);
        if (armed) {
          armed = false;
          reached();
          await new Promise<void>((resolve) => {
            read.release = resolve;
          });
        }
        return snapshot;
      },
    };
    const d = device(g, { store, online: false });
    await d.tap("me", "here", { settles: true });
    d.settle.flush();
    d.setOnline(true);
    armed = true;
    const run = d.queue.replay();
    await arrived;
    // The read began before the rewrite and finishes after it.
    await d.tap("me", "late", { settles: true });
    d.settle.flush();
    read.release();
    await run;
    await d.queue.replay();
    expect(d.posted.map((p) => p.status)).toEqual(["late"]);
  });
});

describe("a restart", () => {
  it("replays the one coalesced op from the store", async () => {
    const g = await seedGame();
    const store = memoryStore();
    const before = device(g, { store, online: false });
    await before.tap("me", "here", { settles: true });
    await before.tap("me", "late", { settles: true });
    before.queue.dispose();
    const after = device(g, { store });
    await after.queue.replay();
    expect(after.posted.map((p) => p.status)).toEqual(["late"]);
    expect(await attendance(g)).toEqual([
      { personId: "me", status: "late", version: 0 },
    ]);
    expect(after.queue.ops()).toEqual([]);
  });
});

describe("a No-show reached by cycling", () => {
  it("is saved as No-show, leaves To mark, and is no MVP choice", async () => {
    const g = await seedGame();
    const d = device(g, { online: false });
    // Here, Late, No-show, each answered before the next tap.
    let version: number | null = null;
    for (const status of ["here", "late", "no_show"] as const) {
      await d.tap("me", status, { expectedVersion: version });
      d.setOnline(true);
      await d.queue.replay();
      d.setOnline(false);
      version = version === null ? 0 : version + 1;
    }
    expect(d.posted.map((p) => [p.status, p.expectedVersion])).toEqual([
      ["here", null],
      ["late", 0],
      ["no_show", 1],
    ]);
    const saved = await attendance(g);
    expect(saved).toEqual([{ personId: "me", status: "no_show", version: 2 }]);
    // Counted: not "to mark", marked as a no-show, never offered for MVP.
    const marks = effectiveMarks(saved as AttendanceRow[], [], g, [
      "me",
      "alt",
    ]);
    const missing = ["me", "alt"].filter((id) => !marks.get(id)?.status);
    expect(missing).toEqual(["alt"]);
    expect(
      ["me", "alt"].filter((id) => marks.get(id)?.status === "no_show"),
    ).toEqual(["me"]);
    const candidates = await inServer(
      (sql) =>
        (
          gamedayGame(
            sql,
            { discordId: captain.id, rank: () => "captain" } as never,
            g,
            null,
            "America/Los_Angeles",
            nowSeconds(),
          ) as { mvpCandidates: string[] }
        ).mvpCandidates,
    );
    expect(candidates).not.toContain("me");
  });
});

describe("a held mark", () => {
  it("stops being retried by itself after a few refusals, and each op has its own count", async () => {
    const g = await seedGame();
    const store = memoryStore();
    let tries = 0;
    let timers = 0;
    let online = false;
    const ids = ["h1", "h2"];
    const queue = createQueue<unknown>({
      store,
      name: "held",
      post: async () => {
        tries += 1;
        throw Object.assign(new Error("Captains and Alternates only."), {
          status: 403,
        });
      },
      online: () => online,
      now: () => 5000,
      // Only retry timers count, not the one that bounds each post.
      setTimer: (_run, ms) => {
        if (ms !== POST_TIMEOUT) timers += 1;
        return timers;
      },
      clearTimer: () => {},
      newId: () => ids.shift() ?? "h3",
      onChange: () => {},
      classify: classifyGameday,
    });
    const mark = {
      action: "attendance-mark",
      gameId: g,
      personId: "me",
      status: "here",
      expectedVersion: null,
      deviceAt: 1,
    } satisfies Payload;
    await queue.enqueue(mark);
    online = true;
    for (let i = 0; i < 10; i++) await queue.replay();
    expect(tries).toBe(10);
    expect(timers).toBe(4);
    expect(queue.ops()).toHaveLength(1);
    // Discarding it starts the next op with a fresh count.
    await queue.remove(["h1"]);
    online = false;
    await queue.enqueue({ ...mark, personId: "alt" });
    online = true;
    for (let i = 0; i < 10; i++) await queue.replay();
    expect(tries).toBe(20);
    expect(timers).toBe(8);
  });
});

describe("undoing Mark all", () => {
  const made = { personId: "p1", status: "here" as const, deviceAt: 7 };
  const saved = { status: "here" as const, queued: false };
  const row = { personId: "p1", byId: "me", deviceAt: 7 };

  it("takes back a mark that still stands as this device made it", () => {
    expect(standsAsMade(made, saved, [row], "me")).toBe(true);
    expect(standsAsMade(made, { ...saved, queued: true }, [], "me")).toBe(true);
  });

  it("leaves a mark somebody else made or changed", () => {
    expect(standsAsMade(made, saved, [{ ...row, byId: "sam" }], "me")).toBe(
      false,
    );
    expect(standsAsMade(made, { ...saved, status: "late" }, [row], "me")).toBe(
      false,
    );
  });
});
