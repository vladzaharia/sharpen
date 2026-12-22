import { useEffect, useMemo, useRef, useState } from "react";
import {
  createQueue,
  defaultClassify,
  type QueueDeps,
  type QueueState,
} from "./queue-controller";
import {
  indexedDbStore,
  type Op,
  ownsQueue,
  type QueueStore,
} from "./queue-store";

const key = (app: string, guild: string) => `sharpen-queue:${app}:${guild}`;
const defaultStore = indexedDbStore();
const IDLE: QueueState = { queued: 0, rejected: 0, sending: null, held: null };

/** Sign-out: no queued change is ever sent under the next person's session. */
export const clearQueues = () => defaultStore.clearAll();

/** A server answer named who is signed in: nobody else's queued work stays on the device. */
export const purgeQueues = (
  guild: string,
  viewer: { discordId: string; personId: string | null },
) => defaultStore.purge((name) => ownsQueue(name, guild, viewer), Date.now());

type Listeners<R> = Pick<
  QueueDeps<R>,
  | "classify"
  | "onResult"
  | "onDrop"
  | "onHold"
  | "onExpired"
  | "beforeReplay"
  | "blocked"
  | "wait"
  | "prepare"
>;

/**
 * The offline queue for an app that sends its own requests: `post` gets the
 * operation's payload and its id (the id is the same on every attempt) and
 * returns what the server answered. Listeners always see the latest closure.
 * Credentials are never stored; `post` reads them when it sends, and nothing
 * is sent until `ready`. `scope` names whose queue it is (server and person).
 */
export function useOfflineQueue<R>(
  app: string,
  scope: string,
  post: (payload: object, opId: string, signal: AbortSignal) => Promise<R>,
  listeners: Listeners<R>,
  ready: boolean,
  store: QueueStore = defaultStore,
) {
  const name = key(app, scope);
  const latest = useRef({ post, listeners, ready });
  latest.current = { post, listeners, ready };
  const [state, setState] = useState<QueueState>(IDLE);
  const [ops, setOps] = useState<Op[]>([]);
  const queue = useMemo(
    () =>
      createQueue<R>({
        store,
        name,
        post: (payload, opId, signal) =>
          latest.current.post(payload, opId, signal),
        online: () => navigator.onLine,
        now: () => Date.now(),
        setTimer: (run, ms) => setTimeout(run, ms),
        clearTimer: (handle) => clearTimeout(handle as number),
        newId: () => crypto.randomUUID(),
        onChange: setState,
        onOps: setOps,
        ready: () => latest.current.ready,
        beforeReplay: async (store) =>
          latest.current.listeners.beforeReplay?.(store),
        blocked: (op) => latest.current.listeners.blocked?.(op) ?? false,
        wait: (op) => latest.current.listeners.wait?.(op) ?? 0,
        prepare: (op) => latest.current.listeners.prepare?.(op) ?? op.payload,
        classify: (error) =>
          (latest.current.listeners.classify ?? defaultClassify)(error),
        onResult: (op, result, awaiting) =>
          latest.current.listeners.onResult?.(op, result, awaiting),
        onDrop: (op, error) => latest.current.listeners.onDrop?.(op, error),
        onHold: (op, error) => latest.current.listeners.onHold?.(op, error),
        onExpired: (count) => latest.current.listeners.onExpired?.(count),
      }),
    [name, store],
  );

  useEffect(() => {
    const replay = () => void queue.replay();
    window.addEventListener("online", replay);
    document.addEventListener("visibilitychange", replay);
    return () => {
      queue.dispose();
      window.removeEventListener("online", replay);
      document.removeEventListener("visibilitychange", replay);
    };
  }, [queue]);
  // Replays once the credentials and the person are known, and after every reload.
  useEffect(() => {
    if (ready) void queue.replay();
  }, [queue, ready]);

  return { ...state, ops, queue, store, name };
}
