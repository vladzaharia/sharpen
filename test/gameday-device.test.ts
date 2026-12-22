import { describe, expect, it, vi } from "vitest";
import {
  classifyTeamWrite,
  gameScreen,
  privateGameUnavailable,
  VOLATILE,
  volatileWarning,
} from "../web/apps/gameday/ops";
import { indexedDbStore, memoryStore } from "../web/apps/queue-store";

/** An API refusal as the client raises it: a status and the endpoint's code. */
class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

/**
 * The smallest IndexedDB the queue store uses: one object store, its two
 * indexes, and transactions that complete after their requests. Records what
 * `clear()` removed so a test can see the disk was emptied, not only memory.
 */
function fakeIndexedDb() {
  const rows = new Map<number, { name: string; opId: string }>();
  let next = 1;
  const cleared: number[] = [];
  const db = {
    objectStoreNames: { contains: () => true },
    onversionchange: null,
    close() {},
    transaction() {
      let open = 0;
      const tx: {
        oncomplete?: () => void;
        objectStore(): unknown;
      } = {
        objectStore: () => ({
          add(record: { name: string; opId: string }) {
            rows.set(next++, structuredClone(record));
          },
          put(record: { name: string; opId: string }, key: number) {
            rows.set(key, structuredClone(record));
          },
          get: (key: number) => request(() => structuredClone(rows.get(key))),
          delete(key: number) {
            rows.delete(key);
          },
          clear() {
            cleared.push(rows.size);
            rows.clear();
          },
          index: (field: "name" | "opId") => ({
            getAll: (name: string) =>
              request(() =>
                [...rows.values()].filter((row) => row[field] === name),
              ),
            getKey: (opId: string) =>
              request(
                () => [...rows].find(([, row]) => row[field] === opId)?.[0],
              ),
          }),
        }),
      };
      // Commits once no request is left, including ones made in a request's handler.
      const settle = () =>
        queueMicrotask(() => {
          if (open === 0) tx.oncomplete?.();
        });
      function request<T>(value: () => T) {
        open += 1;
        const req: { result?: T; onsuccess?: () => void } = {};
        queueMicrotask(() => {
          req.result = value();
          req.onsuccess?.();
          open -= 1;
          settle();
        });
        return req;
      }
      settle();
      return tx;
    },
  };
  return {
    rows,
    cleared,
    open() {
      const req: { result?: unknown; onsuccess?: () => void } = {};
      queueMicrotask(() => {
        req.result = db;
        req.onsuccess?.();
      });
      return req;
    },
  };
}

/** One database per file: the store keeps its first connection for the page. */
const idb = fakeIndexedDb();

describe("Game Day on the device", () => {
  it("sign-out empties the queue on disk, not only the one in memory", async () => {
    vi.stubGlobal("indexedDB", idb);
    const store = indexedDbStore();
    await store.append("sharpen-queue:gameday:g:alice", {
      opId: "op1",
      at: 1,
      payload: {},
    });
    expect(store.durable()).toBe(true);
    expect(idb.rows.size).toBe(1);
    await store.clearAll();
    expect(idb.cleared).toEqual([1]);
    expect(await store.list("sharpen-queue:gameday:g:alice")).toEqual([]);
  });

  it("never rewrites an op once any tab has marked it sent", async () => {
    vi.stubGlobal("indexedDB", idb);
    for (const store of [indexedDbStore(), memoryStore()]) {
      const name = "sharpen-queue:gameday:g:bob";
      const op = { opId: "op2", at: 1, payload: { status: "here" } };
      await store.append(name, op);
      const late = { ...op, payload: { status: "late" } };
      expect(await store.update(name, late)).toBe(true);
      // The body sent is the one stored at that moment, and it is final.
      const sent = await store.markSent(name, op);
      expect(sent).toEqual({ ...late, sent: true });
      expect(
        await store.update(name, { ...op, payload: { status: "excused" } }),
      ).toBe(false);
      expect(await store.list(name)).toEqual([{ ...late, sent: true }]);
      // A second sender gets the same body; a removed op is neither marked nor rewritten.
      expect(await store.markSent(name, op)).toEqual(sent);
      await store.remove(name, op.opId);
      expect(await store.markSent(name, op)).toBeUndefined();
      expect(await store.update(name, late)).toBe(false);
      expect(await store.list(name)).toEqual([]);
    }
    vi.unstubAllGlobals();
  });

  it("says once, not on every mark, that changes live only as long as the page", () => {
    const told: string[] = [];
    const warn = volatileWarning((message) => told.push(message));
    const store = memoryStore();
    warn(store);
    warn(store);
    warn(store);
    expect(told).toEqual([VOLATILE]);
  });

  it("never warns while the queue is on disk", () => {
    const told: string[] = [];
    const warn = volatileWarning((message) => told.push(message));
    warn({ durable: () => true });
    expect(told).toEqual([]);
  });

  it("retires refused team posts and event changes while allowing a session refresh", () => {
    for (const code of ["not-captain", "not-member"])
      expect(classifyTeamWrite(new ApiError("Access lost", 403, code))).toBe(
        "drop",
      );
    // A refusal that may pass, or one this page cannot tell, holds the post.
    for (const code of ["teams-off", "not-known-here", undefined])
      expect(classifyTeamWrite(new ApiError("Not now", 403, code))).toBe(
        "hold",
      );
    expect(classifyTeamWrite(new ApiError("Reload", 403, "stale-page"))).toBe(
      "hold",
    );
    expect(classifyTeamWrite(new ApiError("Sign in", 401))).toBe("hold");
    expect(classifyTeamWrite(new ApiError("Changed", 400, "bad-input"))).toBe(
      "drop",
    );
  });

  it("leaves the game for the refusal when the poll says not a Captain or Teams off", () => {
    const game = { id: "g1" };
    const refused = (code: string) => new ApiError("No", 403, code);
    expect(gameScreen(game, null)).toBe("game");
    expect(gameScreen(game, refused("not-captain"))).toBe("denied");
    expect(gameScreen(game, refused("teams-off"))).toBe("denied");
    expect(gameScreen(game, new ApiError("Gone", 404))).toBe("game");
    expect(gameScreen(undefined, null)).toBe("waiting");
    for (const status of [401, 409]) {
      const stale = new ApiError("Session changed", status);
      expect(gameScreen(game, stale)).toBe("waiting");
    }
    for (const status of [401, 403, 404, 409]) {
      expect(privateGameUnavailable(new ApiError("Stale", status))).toBe(true);
    }
    expect(privateGameUnavailable(new Error("Offline"))).toBe(false);
  });
});
