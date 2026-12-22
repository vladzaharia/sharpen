export type Op = {
  opId: string;
  at: number;
  payload: object;
  /** Whose team the change belongs to, for when the person loses that team. Never sent. */
  team?: string;
  /** Set in the store before the first post, by any tab; the body is final from then on. */
  sent?: boolean;
};

/**
 * Where queued operations live between page loads. Each operation is its own
 * record, so an append and a remove never overwrite each other, in this tab or
 * another. `list` returns the enqueue order. Injected in tests.
 */
export type QueueStore = {
  append(name: string, op: Op): Promise<void>;
  list(name: string): Promise<Op[]>;
  remove(name: string, opId: string): Promise<void>;
  /**
   * Rewrites a stored operation in place, keeping its position, in one step that
   * reads it first. False, with nothing written, when it is gone or was sent.
   */
  update(name: string, op: Op): Promise<boolean>;
  /**
   * Marks the stored operation sent and returns it as stored, in one step, just
   * before it is posted; undefined when it is gone. Its body never changes after this.
   */
  markSent(name: string, op: Op): Promise<Op | undefined>;
  /** Puts every operation of `from` into `to` in one step, in the order they were made, so a page that closes never loses one between the two. */
  move(from: string, to: string): Promise<void>;
  /** Removes every queue (sign-out). */
  clearAll(): Promise<void>;
  /** False once operations only live as long as the page. */
  durable(): boolean;
};

export const MAX_AGE = 48 * 3600 * 1000;

/** Removes the records that `owns` does not claim, and with them every expired one. Otherwise nothing changes, so a queue still reports what expired in it. Resolves to the names of the queues that are left. */
export type PurgeableStore = QueueStore & {
  purge(owns: Owns, now: number): Promise<string[]>;
};
type Owns = (name: string, op: Pick<Op, "payload" | "team">) => boolean;

/**
 * A queue is `sharpen-queue:{app}:{server}:{who}[:more]`, where `who` is a Discord id;
 * sub queues made earlier name a person of their server instead, or nobody.
 */
export function ownsQueue(
  name: string,
  guild: string,
  viewer: { discordId: string; personId: string | null },
) {
  const [, app, server, ...rest] = name.split(":");
  const [who, id] = rest;
  if (who === "discord") return id === viewer.discordId;
  if (app === "gameday-subs") {
    const person = rest.join(":");
    return !person || server !== guild || person === viewer.personId;
  }
  return who === viewer.discordId;
}

/** Which changes stay when a server, or one team of it, is lost. */
export const keptWithout =
  (guild: string, team?: string): Owns =>
  (name, op) => {
    if (name.split(":")[2] !== guild) return true;
    const named = op.payload as { team?: string; teamId?: string };
    const its = op.team ?? named.team ?? named.teamId;
    return team !== undefined && its !== undefined && its !== team;
  };

/** The records `purge` removes. */
function purged<
  T extends Pick<Op, "at" | "payload" | "team"> & { name: string },
>(records: T[], owns: Owns, now: number) {
  return records.every((record) => owns(record.name, record))
    ? []
    : records.filter(
        (record) => !owns(record.name, record) || now - record.at >= MAX_AGE,
      );
}

export function memoryStore(): PurgeableStore {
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
    update: async (name, { sent: _sent, ...op }) => {
      const ops = data.get(name) ?? [];
      const found = ops.find((item) => item.opId === op.opId);
      if (!found || found.sent) return false;
      data.set(
        name,
        ops.map((item) =>
          item === found ? structuredClone({ ...found, ...op }) : item,
        ),
      );
      return true;
    },
    markSent: async (name, op) => {
      const found = data.get(name)?.find((item) => item.opId === op.opId);
      if (!found) return undefined;
      found.sent = true;
      return structuredClone(found);
    },
    move: async (from, to) => {
      const ops = data.get(from);
      if (!ops || from === to) return;
      data.set(to, [...(data.get(to) ?? []), ...ops]);
      data.delete(from);
    },
    clearAll: async () => data.clear(),
    durable: () => false,
    purge: async (owns, now) => {
      const records = [...data].flatMap(([name, ops]) =>
        ops.map((op) => ({ name, ...op })),
      );
      for (const gone of purged(records, owns, now))
        data.set(
          gone.name,
          (data.get(gone.name) ?? []).filter((op) => op.opId !== gone.opId),
        );
      return [...data].flatMap(([name, ops]) => (ops.length ? name : []));
    },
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
      // The browser or the phone app cleared the site's data: the next change opens it anew.
      db.onclose = () => {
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
 * IndexedDB, one record per operation. After its first failure (or when it is
 * missing) every later write of the page goes to memory, so one session never
 * spreads a queue over two stores: the operations stored before the failure
 * come first, then the in-memory ones, which keeps enqueue order.
 */
export function indexedDbStore(): PurgeableStore {
  const fallback = memoryStore();
  let failed = typeof indexedDB === "undefined";
  const attempt = async <T>(run: () => Promise<T>) => {
    if (failed) throw new Error("Queue database is unavailable.");
    try {
      return await run();
    } catch (error) {
      failed = true;
      throw error;
    }
  };
  /** Reads and removals still reach what IndexedDB held before it failed. */
  const reach = async <T>(run: () => Promise<T>) =>
    typeof indexedDB === "undefined" ? undefined : run().catch(() => undefined);
  const keyOf = (
    store: IDBObjectStore,
    opId: string,
    found: (key: IDBValidKey) => void,
  ) => {
    const request = store.index("opId").getKey(opId);
    request.onsuccess = () => {
      if (request.result !== undefined) found(request.result);
    };
  };
  /** The stored record and its key, read inside the caller's transaction. */
  const recordOf = (
    store: IDBObjectStore,
    opId: string,
    found: (record: Record, key: IDBValidKey) => void,
  ) =>
    keyOf(store, opId, (key) => {
      const request = store.get(key);
      request.onsuccess = () => {
        if (request.result) found(request.result as Record, key);
      };
    });
  return {
    async append(name, op) {
      try {
        await attempt(() =>
          transact<void>("readwrite", (store) => {
            store.add({ name, ...op });
          }),
        );
      } catch {
        await fallback.append(name, op);
      }
    },
    async list(name) {
      const stored =
        (await reach(() =>
          transact<Op[]>("readonly", (store, done) => {
            const request = store.index("name").getAll(name);
            request.onsuccess = () =>
              done(
                (request.result as Record[]).map(
                  ({ opId, at, payload, team, sent }) => ({
                    opId,
                    at,
                    payload,
                    ...(team ? { team } : {}),
                    ...(sent ? { sent } : {}),
                  }),
                ),
              );
          }),
        )) ?? [];
      return [...stored, ...(await fallback.list(name))];
    },
    async remove(name, opId) {
      await fallback.remove(name, opId);
      // On failure the operation is sent again with the same id and applied once.
      await reach(() =>
        transact<void>("readwrite", (store) =>
          keyOf(store, opId, (key) => store.delete(key)),
        ),
      );
    },
    async update(name, { sent: _sent, ...op }) {
      if (await fallback.update(name, op)) return true;
      // A failed write refuses too: the change then goes in as a new operation.
      const kept = await reach(() =>
        transact<boolean>("readwrite", (store, done) => {
          done(false);
          recordOf(store, op.opId, (record, key) => {
            if (record.sent) return;
            store.put({ ...record, ...op }, key);
            done(true);
          });
        }),
      );
      return kept ?? false;
    },
    async markSent(name, op) {
      const local = await fallback.markSent(name, op);
      if (local || typeof indexedDB === "undefined") return local;
      try {
        return await transact<Op | undefined>("readwrite", (store, done) => {
          done(undefined);
          recordOf(store, op.opId, ({ name: _name, ...stored }, key) => {
            const sent = { ...stored, sent: true };
            store.put({ name, ...sent }, key);
            done(sent);
          });
        });
      } catch {
        // A database that can no longer be written still sends what it holds.
        return op;
      }
    },
    async move(from, to) {
      await fallback.move(from, to);
      await reach(() =>
        transact<void>("readwrite", (store) => {
          const request = store.index("name").openCursor(from);
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return;
            // The key stays, and with it the place in the order.
            cursor.update({ ...(cursor.value as Record), name: to });
            cursor.continue();
          };
        }),
      );
    },
    async clearAll() {
      await fallback.clearAll();
      await reach(() =>
        transact<void>("readwrite", (store) => {
          store.clear();
        }),
      );
    },
    durable: () => !failed,
    async purge(owns, now) {
      const local = await fallback.purge(owns, now);
      const stored = await reach(() =>
        transact<string[]>("readwrite", (store, done) => {
          const records = store.getAll();
          const keys = store.getAllKeys();
          // Requests answer in order, so the records are in by now.
          keys.onsuccess = () => {
            const all = (records.result as Record[]).map((record, index) => ({
              ...record,
              key: keys.result[index] as IDBValidKey,
            }));
            const gone = new Set(purged(all, owns, now));
            for (const { key } of gone) store.delete(key);
            done(
              all.flatMap((record) => (gone.has(record) ? [] : record.name)),
            );
          };
        }),
      );
      return [...local, ...(stored ?? [])];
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
