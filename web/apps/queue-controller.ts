import { loadOps, type QueueStore } from "./queue-store";

export const MIN_BACKOFF = 2000;
export const MAX_BACKOFF = 60000;
export const MAX_RETRY_AFTER = 300000;

export type QueueState = { queued: number; rejected: number };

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
};

const statusOf = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
};

/** A transport failure, a server error, a timeout or a rate limit may succeed later; any other 4xx never will. */
const retryable = (error: unknown) => {
  const status = statusOf(error);
  return (
    status === undefined || status >= 500 || status === 408 || status === 429
  );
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

  const emit = () => deps.onChange({ queued, rejected });

  async function pending() {
    const { ops, expired } = await loadOps(store, name, deps.now());
    rejected += expired;
    queued = ops.length;
    emit();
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
            await deps.post(op.payload, op.opId);
          } catch (error) {
            if (retryable(error)) return retryLater(error);
            rejected += 1;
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
        return await deps.post(payload, opId);
      } catch (error) {
        if (!retryable(error)) throw error;
        failure = error;
      }
    }
    await store.append(name, { opId, at: deps.now(), payload });
    await pending();
    if (failure !== undefined) retryLater(failure);
    else if (deps.online()) void replay();
  }

  return {
    send,
    replay,
    dismiss() {
      rejected = 0;
      emit();
    },
    dispose() {
      disposed = true;
      deps.clearTimer(timer);
    },
  };
}
