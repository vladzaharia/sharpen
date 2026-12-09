export type Op = { opId: string; at: number; payload: object };

/** Where queued operations live between page loads. Injected in tests. */
export type QueueStore = {
  read(name: string): Promise<Op[]>;
  write(name: string, ops: Op[]): Promise<void>;
};

export const MAX_AGE = 48 * 3600 * 1000;

export function memoryStore(): QueueStore {
  const data = new Map<string, Op[]>();
  return {
    read: async (name) => structuredClone(data.get(name) ?? []),
    write: async (name, ops) => void data.set(name, structuredClone(ops)),
  };
}

const DB = "sharpen-queue";
const STORE = "ops";

function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
) {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const request = action(db.transaction(STORE, mode).objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }),
  );
}

/** IndexedDB, one record per (app, server) queue. Without it the queue lives while the page is open. */
export function indexedDbStore(): QueueStore {
  const fallback = memoryStore();
  return {
    async read(name) {
      try {
        return ((await run("readonly", (s) => s.get(name))) as Op[]) ?? [];
      } catch {
        return fallback.read(name);
      }
    },
    async write(name, ops) {
      try {
        await run("readwrite", (s) => s.put(ops, name));
      } catch {
        await fallback.write(name, ops);
      }
    },
  };
}

/** The operations still valid at `now`, saving the pruned list when any expired. */
export async function loadOps(
  store: QueueStore,
  name: string,
  now = Date.now(),
) {
  const ops = await store.read(name);
  const live = ops.filter((op) => now - op.at < MAX_AGE);
  const expired = ops.length - live.length;
  if (expired) await store.write(name, live);
  return { ops: live, expired };
}

export async function appendOp(store: QueueStore, name: string, op: Op) {
  const { ops } = await loadOps(store, name, op.at);
  const next = [...ops, op];
  await store.write(name, next);
  return next;
}

export async function removeOp(store: QueueStore, name: string, opId: string) {
  const next = (await store.read(name)).filter((op) => op.opId !== opId);
  await store.write(name, next);
  return next;
}
