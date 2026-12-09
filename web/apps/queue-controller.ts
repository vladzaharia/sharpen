import { loadOps, type Op, type QueueStore } from "./queue-store";

export const MIN_BACKOFF = 2000;
export const MAX_BACKOFF = 60000;
export const MAX_RETRY_AFTER = 300000;

export type QueueState = { queued: number; rejected: number };

/**
 * What a failed send means for the operation: `retry` keeps it and tries again
 * after the backoff; `hold` keeps it too but needs the person (or a reload)
 * first, so nothing behind it is sent; `drop` removes it for good.
 */
export type Outcome = "retry" | "hold" | "drop";

export type QueueDeps<R> = {
  store: QueueStore;
  name: string;
  /** Sends one operation; `requestId` is the operation's own id on every attempt. */
  post(payload: object, requestId: string): Promise<R>;
  online(): boolean;
  now(): number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  newId(): string;
  onChange(state: QueueState): void;
  /** How a failure is treated; the default retries a transport, 5xx, 408 and 429 failure and drops any other. */
  classify?(error: unknown): Outcome;
  /** An operation the server answered (a saved or a conflict result), sent live or replayed. */
  onResult?(op: Op, result: R): void;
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

/** A transport failure, a server error, a timeout or a rate limit may succeed later; any other 4xx never will. */
export const defaultClassify = (error: unknown): Outcome => {
  const status = statusOf(error);
  return status === undefined ||
    status >= 500 ||
    status === 408 ||
    status === 429
    ? "retry"
    : "drop";
};

/**
 * The offline queue without React: operations are stored one record each,
 * replayed in enqueue order, and retried under their own id with a 2 to 60
 * second backoff (or the server's Retry-After). A rejected or expired
 * operation is dropped and counted in `rejected`.
 */
export function createQueue<R>(deps: QueueDeps<R>) {
  const { store, name } = deps;
  let queued = 0;
  let rejected = 0;
  let running = false;
  let again = false;
  let disposed = false;
  let timer: unknown;
  let backoff = MIN_BACKOFF;

  const classify = deps.classify ?? defaultClassify;
  /** A listener that throws must not turn an answered operation into a failed one. */
  const answered = (op: Op, result: R) => {
    try {
      deps.onResult?.(op, result);
    } catch {
      /* The answer is already applied on the server. */
    }
  };
  const emit = () => deps.onChange({ queued, rejected });

  async function pending() {
    const { ops, expired } = await loadOps(store, name, deps.now());
    rejected += expired;
    queued = ops.length;
    emit();
    deps.onOps?.(ops);
    if (expired) deps.onExpired?.(expired);
    return ops;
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

  async function replay(): Promise<void> {
    if (running) {
      again = true;
      return;
    }
    running = true;
    deps.clearTimer(timer);
    try {
      do {
        again = false;
        for (
          let ops = await pending();
          ops[0] && deps.online() && !disposed;
          ops = await pending()
        ) {
          const op = ops[0];
          try {
            answered(op, await deps.post(op.payload, op.opId));
          } catch (error) {
            const outcome = classify(error);
            if (outcome === "hold") deps.onHold?.(op, error);
            if (outcome !== "drop") return retryLater(error);
            rejected += 1;
            deps.onDrop?.(op, error);
          }
          backoff = MIN_BACKOFF;
          await store.remove(name, op.opId);
        }
      } while (again);
    } catch {
      retryLater();
    } finally {
      running = false;
    }
  }

  /** Online with an empty queue it is a plain write; otherwise the operation is stored and replayed. */
  async function send(payload: object): Promise<R | undefined> {
    const opId = deps.newId();
    let failure: unknown;
    if (deps.online() && queued === 0) {
      try {
        const result = await deps.post(payload, opId);
        answered({ opId, at: deps.now(), payload }, result);
        return result;
      } catch (error) {
        if (classify(error) === "drop") throw error;
        failure = error;
      }
    }
    const stored = { opId, at: deps.now(), payload };
    await store.append(name, stored);
    await pending();
    if (failure !== undefined) {
      if (classify(failure) === "hold") deps.onHold?.(stored, failure);
      retryLater(failure);
    } else if (deps.online()) void replay();
  }

  return {
    send,
    replay,
    dismiss() {
      rejected = 0;
      emit();
    },
    /** Removes every queued operation (Discard); the one being sent is answered under its own id. */
    async clear() {
      for (const op of await store.list(name))
        await store.remove(name, op.opId);
      await pending();
    },
    dispose() {
      disposed = true;
      deps.clearTimer(timer);
    },
  };
}
