export type Op = { opId: string; at: number; payload: object };

/**
 * Where queued operations live between page loads. Each operation is its own
 * record, so an append and a remove never overwrite each other, in this tab or
 * another. `list` returns the enqueue order. Injected in tests.
 */
export type QueueStore = {
  append(name: string, op: Op): Promise<void>;
  list(name: string): Promise<Op[]>;
  remove(name: string, opId: string): Promise<void>;
};

export const MAX_AGE = 48 * 3600 * 1000;

export function memoryStore(): QueueStore {
  const data = new Map<string, Op[]>();
  return {
    append: async (name, op) =>
      void data.set(name, [...(data.get(name) ?? []), structuredClone(op)]),
    list: async (name) => structuredClone(data.get(name) ?? []),
    remove: async (name, opId) =>
      void data.set(
        name,
        (data.get(name) ?? []).filter((op) => op.opId !== opId),
      ),
  };
}

const DB = "sharpen-queue";
const STORE = "ops";

type Record = Op & { name: string };

/** One connection per page, dropped when another tab upgrades or deletes the database. */
let connection: Promise<IDBDatabase> | undefined;
function open() {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (db.objectStoreNames.contains(STORE)) db.deleteObjectStore(STORE);
      // The generated key only grows, so key order is enqueue order across tabs.
      const store = db.createObjectStore(STORE, { autoIncrement: true });
      store.createIndex("name", "name");
      store.createIndex("opId", "opId", { unique: true });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        connection = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Queue database is blocked."));
  }).catch((error) => {
    connection = undefined;
    throw error;
  });
  return connection;
}

/** Runs one transaction and settles only when it has committed. */
async function transact<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore, done: (value: T) => void) => void,
) {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    let value: T;
    transaction.oncomplete = () => resolve(value);
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("Queue transaction aborted."));
    transaction.onerror = () => reject(transaction.error);
    action(transaction.objectStore(STORE), (result) => {
      value = result;
    });
  });
}

/**
 * IndexedDB, one record per operation. When it is unavailable or fails, the
 * operation is kept in memory for as long as the page is open.
 */
export function indexedDbStore(): QueueStore {
  const fallback = memoryStore();
  return {
    async append(name, op) {
      try {
        await transact<void>("readwrite", (store) => {
          store.add({ name, ...op });
        });
      } catch {
        await fallback.append(name, op);
      }
    },
    async list(name) {
      let stored: Op[] = [];
      try {
        stored = await transact<Op[]>("readonly", (store, done) => {
          const request = store.index("name").getAll(name);
          request.onsuccess = () =>
            done(
              (request.result as Record[]).map(({ opId, at, payload }) => ({
                opId,
                at,
                payload,
              })),
            );
        });
      } catch {
        /* Only the in-memory operations are left to send. */
      }
      return [...stored, ...(await fallback.list(name))];
    },
    async remove(name, opId) {
      await fallback.remove(name, opId);
      try {
        await transact<void>("readwrite", (store) => {
          const request = store.index("opId").getKey(opId);
          request.onsuccess = () => {
            if (request.result !== undefined) store.delete(request.result);
          };
        });
      } catch {
        /* The operation is sent again with the same id and applied once. */
      }
    },
  };
}

/** The operations still valid at `now`, removing the expired ones from the store. */
export async function loadOps(
  store: QueueStore,
  name: string,
  now = Date.now(),
) {
  const all = await store.list(name);
  const live = all.filter((op) => now - op.at < MAX_AGE);
  for (const op of all)
    if (now - op.at >= MAX_AGE) await store.remove(name, op.opId);
  return { ops: live, expired: all.length - live.length };
}
