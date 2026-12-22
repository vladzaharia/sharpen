import type { SavedRecord, Shelf } from "./saved";

const PREFIX = "sharpen-saved-";
const STORE = "answers";

const connections = new Map<string, Promise<IDBDatabase>>();

function open(name: string) {
  const existing = connections.get(name);
  if (existing) return existing;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore(STORE, { keyPath: "key" });
    request.onsuccess = () => {
      const db = request.result;
      // Another tab deletes the database: let go of it.
      db.onversionchange = () => {
        db.close();
        connections.delete(name);
      };
      db.onclose = () => connections.delete(name);
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Saved answers are blocked."));
  });
  connections.set(name, opening);
  opening.catch(() => connections.delete(name));
  return opening;
}

/** Runs one transaction and settles only when it has committed. */
async function transact<T>(
  name: string,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore, done: (value: T) => void) => void,
) {
  const db = await open(name);
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    let value: T;
    transaction.oncomplete = () => resolve(value);
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("Saving was stopped."));
    action(transaction.objectStore(STORE), (result) => {
      value = result;
    });
  });
}

/** Walks every record; the walk may delete the one it stands on. */
function each(
  store: IDBObjectStore,
  visit: (record: SavedRecord, remove: () => void) => void,
) {
  const request = store.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    visit(cursor.value as SavedRecord, () => cursor.delete());
    cursor.continue();
  };
}

/** One person's database. */
export function openShelf(person: string): Shelf {
  const name = PREFIX + person;
  return {
    get: (key) =>
      transact(name, "readonly", (store, done) => {
        const request = store.get(key);
        request.onsuccess = () =>
          done(request.result as SavedRecord | undefined);
      }),
    put: (record) =>
      transact(name, "readwrite", (store) => void store.put(record)),
    drop: (gone) =>
      transact(name, "readwrite", (store) =>
        each(store, (record, remove) => {
          if (gone(record)) remove();
        }),
      ),
    servers: () =>
      transact(name, "readonly", (store, done) => {
        const servers = new Set<string>();
        each(store, ({ server }) => {
          if (server) servers.add(server);
          done([...servers]);
        });
        done([]);
      }),
  };
}

function remove(name: string) {
  return new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    // Another tab still lets go of it; the deletion follows by itself.
    request.onblocked = () => resolve();
  });
}

/** Deletes every person's database but that of the one `keep` names when it comes to it. `known` is one to delete where the browser cannot list them. */
export async function removeShelves(
  keep: () => string | undefined,
  known?: string,
) {
  if (typeof indexedDB === "undefined") return;
  const removeOthers = (names: string[]) =>
    Promise.all(
      names
        .filter((name) => name.startsWith(PREFIX) && name !== PREFIX + keep())
        .map(async (name) => {
          const open = connections.get(name);
          connections.delete(name);
          (await open?.catch(() => undefined))?.close();
          await remove(name);
        }),
    );
  try {
    // The one that is known goes first: a browser may fail to list the rest.
    if (known) await removeOthers([PREFIX + known]);
    const listed = (await indexedDB.databases?.()) ?? [];
    await removeOthers(listed.flatMap(({ name }) => name ?? []));
  } catch {
    // A browser that keeps nothing has nothing to delete.
  }
}
