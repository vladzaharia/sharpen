import { describe, expect, it, vi } from "vitest";
import { gameScreen, VOLATILE, volatileWarning } from "../web/apps/gameday/ops";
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
  const request = <T>(value: () => T) => {
    const req: { result?: T; onsuccess?: () => void } = {};
    queueMicrotask(() => {
      req.result = value();
      req.onsuccess?.();
    });
    return req;
  };
  const db = {
    objectStoreNames: { contains: () => true },
    onversionchange: null,
    close() {},
    transaction() {
      const tx: {
        oncomplete?: () => void;
        objectStore(): unknown;
      } = {
        objectStore: () => ({
          add(record: { name: string; opId: string }) {
            rows.set(next++, structuredClone(record));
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
      // Completes after every request made in this turn has answered.
      void Promise.resolve()
        .then(() => undefined)
        .then(() => undefined)
        .then(() => tx.oncomplete?.());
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

describe("Game Day on the device", () => {
  it("sign-out empties the queue on disk, not only the one in memory", async () => {
    const idb = fakeIndexedDb();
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

  it("leaves the game for the refusal when the poll says not a Captain or Teams off", () => {
    const game = { id: "g1" };
    const refused = (code: string) => new ApiError("No", 403, code);
    expect(gameScreen(game, null)).toBe("game");
    expect(gameScreen(game, refused("not-captain"))).toBe("denied");
    expect(gameScreen(game, refused("teams-off"))).toBe("denied");
    expect(gameScreen(game, new ApiError("Gone", 404))).toBe("game");
    expect(gameScreen(undefined, null)).toBe("waiting");
  });
});
