import { loadOps, type Op, type QueueStore } from "./queue-store";

export const MIN_BACKOFF = 2000;
export const MAX_BACKOFF = 60000;
export const MAX_RETRY_AFTER = 300000;
/** A refusal that holds an operation is tried this many times in a row, then waits for the person. */
export const MAX_HOLD_TRIES = 5;
/** A post that has not answered by then is abandoned and treated as a lost answer; the same as the client's own request timeout. */
export const POST_TIMEOUT = 20_000;

export type QueueState = {
  queued: number;
  rejected: number;
  /** The operation on the wire, if any. */
  sending: string | null;
  /** The operation that waits for the person or a fresh page; nothing behind it is sent. */
  held: string | null;
};

/**
 * What a failed send means for the operation: `retry` keeps it and tries again
 * after the backoff; `hold` keeps it too but needs the person (or a reload)
 * first, so nothing behind it is sent; `drop` removes it for good.
 */
export type Outcome = "retry" | "hold" | "drop";

/** How a stored operation left the queue; undefined while it is still there. */
export type Ended<R> = { result: R } | { error: unknown } | undefined;

export type QueueDeps<R> = {
  store: QueueStore;
  name: string;
  /**
   * Sends one operation; `requestId` is the operation's own id on every attempt.
   * `signal` aborts when the post times out, which counts as a lost answer.
   */
  post(payload: object, requestId: string, signal: AbortSignal): Promise<R>;
  online(): boolean;
  now(): number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  newId(): string;
  /** Whose team a change belongs to, where its payload does not say. */
  team?(payload: object): string | undefined;
  onChange(state: QueueState): void;
  /** Nothing is sent while this is false (credentials or the person not known yet). */
  ready?(): boolean;
  /** Rehydrate blocked rows inside the sender lock, including conflicts saved by the previous tab. */
  beforeReplay?(store: QueueStore): Promise<void>;
  /** An operation that waits, kept in place, while later ones go out (a row in conflict). */
  blocked?(op: Op): boolean;
  /**
   * Milliseconds an operation still waits before it may be sent (0 or less: now).
   * It is stored at once; later operations that are ready go out in the meantime.
   */
  wait?(op: Op): number;
  /** The body sent for an operation, read just before each attempt. */
  prepare?(op: Op): object;
  /** How a failure is treated; the default retries a transport, 5xx, 408 and 429 failure and drops any other. */
  classify?(error: unknown): Outcome;
  /**
   * An operation the server answered (a saved or a conflict result). The next
   * operation is sent only once this settles, so it can rewrite what follows.
   */
  onResult?(op: Op, result: R, awaiting: boolean): void | Promise<void>;
  /** An operation the server refused for good, removed from the queue. */
  onDrop?(op: Op, error: unknown): void;
  /** The operation at the head is kept and waits for the person or a reload. */
  onHold?(op: Op, error: unknown): void;
  /** Operations removed for being older than 48 hours. */
  onExpired?(count: number): void;
  /** The operations still queued, in order, after every change. */
  onOps?(ops: Op[]): void;
};

const statusOf = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
};

/**
 * A transport failure, a server error, a timeout or a rate limit may succeed later; any other 4xx
 * never will. An app that has to be updated first keeps the change for the version that follows.
 */
export const defaultClassify = (error: unknown): Outcome => {
  const status = statusOf(error);
  const code = (error as { code?: unknown } | null)?.code;
  if (status === 426 || code === "update-app") return "hold";
  return status === undefined ||
    status >= 500 ||
    status === 408 ||
    status === 429
    ? "retry"
    : "drop";
};

/**
 * The offline queue without React. Every operation is stored first, one record
 * each, and one sender sends them one at a time in enqueue order, online or
 * not, skipping only a `blocked` one. A retried operation keeps its id, with a
 * 2 to 60 second backoff (or the server's Retry-After). A rejected or expired
 * operation is dropped and counted in `rejected`.
 */
export function createQueue<R>(deps: QueueDeps<R>) {
  const { store, name } = deps;
  let stored: Op[] = [];
  /** Appended operations not yet read back from the store, shown at once. */
  let adding: Op[] = [];
  /** Store writes from this page run in call order. */
  let tail: Promise<unknown> = Promise.resolve();
  let reads = 0;
  let shown = 0;
  let rejected = 0;
  let sending: string | null = null;
  let held: string | null = null;
  let missed: unknown;
  let running = false;
  let again = false;
  let disposed = false;
  let timer: unknown;
  let backoff = MIN_BACKOFF;
  let holdTries = 0;
  let holdFor: string | null = null;
  /** Operations this page stored; one loaded from the store was not made here and may have been sent. */
  const mine = new Set<string>();
  /** Operations sent at least once, until they are removed; the server may have applied them. */
  const attempted = new Set<string>();
  const forget = (opId: string) => {
    mine.delete(opId);
    attempted.delete(opId);
    edited.delete(opId);
    if (holdFor === opId) {
      holdFor = null;
      holdTries = 0;
    }
  };
  /** Operations rewritten in place, so a read begun before the rewrite cannot bring the old body back. */
  const edited = new Map<string, Op>();
  const withEdits = (ops: Op[]) => ops.map((op) => edited.get(op.opId) ?? op);
  /** Callers of `send` that wait for their operation's answer. */
  const waiters = new Map<
    string,
    { resolve(value: R | undefined): void; reject(error: unknown): void }
  >();

  /** How operations of this page left the queue, until somebody asks. */
  const ended = new Map<string, Ended<R>>();
  const watchers = new Map<string, (end: Ended<R>) => void>();
  const end = (opId: string, how: Ended<R>) => {
    ended.set(opId, how);
    watchers.get(opId)?.(how);
    watchers.delete(opId);
  };

  const classify = deps.classify ?? defaultClassify;
  const all = () => {
    const known = new Set(stored.map((op) => op.opId));
    return [...stored, ...adding.filter((op) => !known.has(op.opId))];
  };
  const emit = () => {
    const ops = all();
    deps.onChange({ queued: ops.length, rejected, sending, held });
    deps.onOps?.(ops);
  };
  const write = <T>(run: () => Promise<T>) => {
    const next = tail.then(run);
    tail = next.catch(() => undefined);
    return next;
  };
  /** A listener that throws must not turn an answered operation into a failed one. */
  const answered = async (op: Op, result: R) => {
    try {
      await deps.onResult?.(op, result, !disposed && waiters.has(op.opId));
    } catch {
      /* The answer is already applied on the server. */
    }
  };

  /** Reads the store; a read that finishes after a newer one is ignored. */
  async function pending() {
    const read = ++reads;
    const { ops, expired } = await loadOps(store, name, deps.now());
    rejected += expired;
    if (read > shown) {
      shown = read;
      stored = withEdits(ops);
    }
    emit();
    if (expired) deps.onExpired?.(expired);
    return withEdits(ops);
  }

  function retryLater(error?: unknown) {
    if (disposed) return;
    const after = (error as { retryAfter?: unknown } | null)?.retryAfter;
    const delay =
      typeof after === "number" && after >= 0
        ? Math.min(after, MAX_RETRY_AFTER)
        : backoff;
    backoff = Math.min(backoff * 2, MAX_BACKOFF);
    deps.clearTimer(timer);
    timer = deps.setTimer(() => void replay(), delay);
  }

  const canSend = () => !disposed && deps.online() && (deps.ready?.() ?? true);

  /** One sender per queue name across tabs, where the browser has locks. */
  const exclusive = <T>(run: () => Promise<T>): Promise<T> => {
    const locks = (
      globalThis as {
        navigator?: {
          locks?: {
            request<T>(name: string, run: () => Promise<T>): Promise<T>;
          };
        };
      }
    ).navigator?.locks;
    return locks ? locks.request(`queue:${name}`, run) : run();
  };

  async function replay(): Promise<void> {
    if (running) {
      again = true;
      return;
    }
    running = true;
    let entered = false;
    try {
      await exclusive(() => {
        entered = true;
        return drain();
      });
    } catch {
      // The lock could not be requested: send without it; `drain` resets `running`.
      if (!entered) await drain();
    }
  }

  async function drain(): Promise<void> {
    deps.clearTimer(timer);
    try {
      if (!disposed && (deps.ready?.() ?? true))
        await deps.beforeReplay?.(store);
      do {
        again = false;
        await tail;
        for (let ops = await pending(); canSend(); ops = await pending()) {
          let op: Op | undefined;
          let soonest = Number.POSITIVE_INFINITY;
          for (const item of ops) {
            if (deps.blocked?.(item)) continue;
            const left = deps.wait?.(item) ?? 0;
            if (left > 0) soonest = Math.min(soonest, left);
            else {
              op = item;
              break;
            }
          }
          if (!op) {
            if (soonest < Number.POSITIVE_INFINITY) {
              deps.clearTimer(timer);
              timer = deps.setTimer(() => void replay(), soonest);
            }
            break;
          }
          const picked = op;
          sending = op.opId;
          attempted.add(op.opId);
          held = null;
          emit();
          // Marked sent in the store before the post, so no tab rewrites the body the server may apply.
          const sent = await write(() => store.markSent(name, picked));
          if (!sent) {
            // Another tab sent it and removed it.
            forget(op.opId);
            sending = null;
            continue;
          }
          op = sent;
          let result: R;
          const guard = new AbortController();
          let limit: unknown;
          try {
            // A hung post must not hold the cross-tab lock: after the timeout the op stays marked sent and is sent again as is.
            const expired = new Promise<never>((_, reject) => {
              limit = deps.setTimer(() => {
                guard.abort();
                reject(
                  Object.assign(new Error("The server took too long."), {
                    status: 408,
                  }),
                );
              }, POST_TIMEOUT);
            });
            result = await Promise.race([
              deps.post(
                deps.prepare?.(op) ?? op.payload,
                op.opId,
                guard.signal,
              ),
              expired,
            ]);
          } catch (error) {
            sending = null;
            const outcome = classify(error);
            if (outcome !== "drop") {
              missed = error;
              if (outcome === "hold") {
                held = op.opId;
                if (holdFor !== op.opId) {
                  holdFor = op.opId;
                  holdTries = 0;
                }
                holdTries += 1;
                deps.onHold?.(op, error);
              }
              emit();
              // A held operation that keeps being refused waits for the person, not for ever.
              if (outcome === "hold" && holdTries >= MAX_HOLD_TRIES) return;
              return retryLater(error);
            }
            const waiter = waiters.get(op.opId);
            if (waiter) waiter.reject(error);
            else {
              rejected += 1;
              deps.onDrop?.(op, error);
            }
            backoff = MIN_BACKOFF;
            await store.remove(name, op.opId);
            forget(op.opId);
            end(op.opId, { error });
            continue;
          } finally {
            deps.clearTimer(limit);
          }
          backoff = MIN_BACKOFF;
          if (holdFor === op.opId) {
            holdFor = null;
            holdTries = 0;
          }
          // The operation stays "on the wire" until it is out of the store, so a rewrite cannot land in between.
          // Read again first: another tab may have chained a change to it while it was on the wire.
          await pending().catch(() => undefined);
          missed = undefined;
          await answered(op, result);
          waiters.get(op.opId)?.resolve(result);
          await store.remove(name, op.opId);
          forget(op.opId);
          sending = null;
          end(op.opId, { result });
        }
      } while (again && !disposed);
    } catch {
      retryLater();
    } finally {
      running = false;
      sending = null;
      // A caller whose operation is still queued gets no answer now.
      for (const waiter of waiters.values()) waiter.resolve(undefined);
      waiters.clear();
      for (const watcher of watchers.values()) watcher(undefined);
      watchers.clear();
      emit();
    }
  }

  /** Stores the operation; it is shown at once and sent in turn. */
  async function enqueue(payload: object, opId = deps.newId()): Promise<Op> {
    const team = deps.team?.(payload);
    const op = { opId, at: deps.now(), payload, ...(team ? { team } : {}) };
    mine.add(opId);
    adding = [...adding, op];
    emit();
    try {
      await write(() => store.append(name, op));
      // A failed read is retried by the sender; the operation is stored.
      await pending().catch(() => undefined);
    } finally {
      adding = adding.filter((item) => item.opId !== op.opId);
    }
    emit();
    // A held queue waits for its timer, the network, or the person.
    if (deps.online() && !held) void replay();
    return op;
  }

  /**
   * Online with an idle, empty queue it waits for the answer, and throws a
   * refusal that will never pass; otherwise it resolves once stored.
   */
  async function send(payload: object): Promise<R | undefined> {
    if (!canSend() || running || all().length > 0) {
      await enqueue(payload);
      return undefined;
    }
    const opId = deps.newId();
    const answer = new Promise<R | undefined>((resolve, reject) =>
      waiters.set(opId, { resolve, reject }),
    );
    await enqueue(payload, opId);
    return answer;
  }

  /** How this stored operation ends: at once when nothing is being sent. */
  function outcome(opId: string): Promise<Ended<R>> {
    if (ended.has(opId) || !running) return Promise.resolve(ended.get(opId));
    return new Promise((resolve) => watchers.set(opId, resolve));
  }

  return {
    send,
    enqueue,
    outcome,
    replay,
    /** The queued operations, in order, including ones still being stored. */
    ops: all,
    /** What last kept a send from being answered, until one is. */
    missed: () => missed,
    /** The operation on the wire now, if any. */
    sending: () => sending,
    /** True while a rewrite of this operation cannot be lost: made here and never sent. */
    rewritable: (opId: string) => mine.has(opId) && !attempted.has(opId),
    /**
     * Rewrites a queued operation in place (its id and position stay). False when
     * the store refuses: it is gone or was sent, by any tab, and nothing was rewritten.
     */
    async update(op: Op): Promise<boolean> {
      edited.set(op.opId, op);
      stored = stored.map((item) => (item.opId === op.opId ? op : item));
      adding = adding.map((item) => (item.opId === op.opId ? op : item));
      emit();
      const kept = await write(() => store.update(name, op));
      if (!kept) {
        edited.delete(op.opId);
        mine.delete(op.opId);
        await pending().catch(() => undefined);
      }
      return kept;
    },
    /** Removes these operations; one already on the wire is still answered under its own id. */
    async remove(opIds: string[]) {
      await write(async () => {
        for (const opId of opIds) {
          await store.remove(name, opId);
          forget(opId);
        }
      });
      await pending();
      if (held && opIds.includes(held)) {
        held = null;
        emit();
        if (deps.online()) void replay();
      }
    },
    dismiss() {
      rejected = 0;
      emit();
    },
    /** Removes every queued operation (Discard all). */
    async clear() {
      await write(async () => {
        for (const op of await store.list(name))
          await store.remove(name, op.opId);
      });
      held = null;
      holdTries = 0;
      holdFor = null;
      edited.clear();
      mine.clear();
      attempted.clear();
      await pending();
    },
    dispose() {
      disposed = true;
      deps.clearTimer(timer);
    },
  };
}
