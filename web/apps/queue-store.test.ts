import { afterEach, expect, it, vi } from "vitest";
import { indexedDbStore } from "./queue-store";

afterEach(() => vi.unstubAllGlobals());

/** As much of IndexedDB as one read of the queue uses. */
function database(records: object[]) {
  const db = {
    closed: false,
    onclose: null as (() => void) | null,
    transaction() {
      if (db.closed) throw new DOMException("Closed.", "InvalidStateError");
      const transaction = {
        oncomplete: null as (() => void) | null,
        objectStore: () => ({
          index: () => ({
            getAll() {
              const request = {
                result: records,
                onsuccess: null as (() => void) | null,
              };
              queueMicrotask(() => {
                request.onsuccess?.();
                transaction.oncomplete?.();
              });
              return request;
            },
          }),
        }),
      };
      return transaction;
    },
  };
  return db;
}

it("opens the queue anew after the browser has closed it", async () => {
  const op = { opId: "op-1", at: 1, payload: { kind: "rsvp" } };
  const opened: ReturnType<typeof database>[] = [];
  vi.stubGlobal("indexedDB", {
    open() {
      const request = {
        result: database([op]),
        onsuccess: null as (() => void) | null,
      };
      opened.push(request.result);
      queueMicrotask(() => request.onsuccess?.());
      return request;
    },
  });
  const store = indexedDbStore();
  expect(await store.list("queue")).toEqual([op]);

  // The site's data was cleared under the page.
  const [first] = opened;
  if (!first) throw new Error("Nothing was opened.");
  first.closed = true;
  first.onclose?.();

  expect(await store.list("queue")).toEqual([op]);
  expect(opened).toHaveLength(2);
});
