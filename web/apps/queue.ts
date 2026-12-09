import { useEffect, useMemo, useRef, useState } from "react";
import { useWrite } from "../use-write";
import {
  createQueue,
  defaultClassify,
  type QueueDeps,
  type QueueState,
} from "./queue-controller";
import { indexedDbStore, type Op, type QueueStore } from "./queue-store";

const key = (app: string, guild: string) => `sharpen-queue:${app}:${guild}`;
const defaultStore = indexedDbStore();

/**
 * `useWrite` with an offline queue (see `createQueue`). Online it is the same
 * call. Credentials are never stored.
 */
export function useQueuedWrite(
  app: string,
  guild: string,
  csrf: string,
  profile = false,
  store: QueueStore = defaultStore,
) {
  const write = useWrite(guild, csrf, profile);
  const { mutateAsync } = write;
  const name = key(app, guild);
  const [state, setState] = useState<QueueState>({ queued: 0, rejected: 0 });
  const queue = useMemo(
    () =>
      createQueue({
        store,
        name,
        post: (payload, requestId) => mutateAsync({ ...payload, requestId }),
        online: () => navigator.onLine,
        now: () => Date.now(),
        setTimer: (run, ms) => setTimeout(run, ms),
        clearTimer: (handle) => clearTimeout(handle as number),
        newId: () => crypto.randomUUID(),
        onChange: setState,
      }),
    [mutateAsync, name, store],
  );

  useEffect(() => {
    const replay = () => void queue.replay();
    replay();
    window.addEventListener("online", replay);
    document.addEventListener("visibilitychange", replay);
    return () => {
      queue.dispose();
      window.removeEventListener("online", replay);
      document.removeEventListener("visibilitychange", replay);
    };
  }, [queue]);

  return {
    ...write,
    ...state,
    send: queue.send,
    dismiss: queue.dismiss,
    replay: queue.replay,
  };
}

type Listeners<R> = Pick<
  QueueDeps<R>,
  "classify" | "onResult" | "onDrop" | "onHold" | "onExpired"
>;

/**
 * The offline queue for an app that sends its own requests: `post` gets the
 * operation's payload and its id (the id is the same on every attempt) and
 * returns what the server answered. Listeners always see the latest closure.
 * Credentials are never stored; `post` reads them when it sends.
 */
export function useOfflineQueue<R>(
  app: string,
  guild: string,
  post: (payload: object, opId: string) => Promise<R>,
  listeners: Listeners<R>,
  store: QueueStore = defaultStore,
) {
  const name = key(app, guild);
  const latest = useRef({ post, listeners });
  latest.current = { post, listeners };
  const [state, setState] = useState<QueueState>({ queued: 0, rejected: 0 });
  const [ops, setOps] = useState<Op[]>([]);
  const queue = useMemo(
    () =>
      createQueue<R>({
        store,
        name,
        post: (payload, opId) => latest.current.post(payload, opId),
        online: () => navigator.onLine,
        now: () => Date.now(),
        setTimer: (run, ms) => setTimeout(run, ms),
        clearTimer: (handle) => clearTimeout(handle as number),
        newId: () => crypto.randomUUID(),
        onChange: setState,
        onOps: setOps,
        classify: (error) =>
          (latest.current.listeners.classify ?? defaultClassify)(error),
        onResult: (op, result) =>
          latest.current.listeners.onResult?.(op, result),
        onDrop: (op, error) => latest.current.listeners.onDrop?.(op, error),
        onHold: (op, error) => latest.current.listeners.onHold?.(op, error),
        onExpired: (count) => latest.current.listeners.onExpired?.(count),
      }),
    [name, store],
  );

  useEffect(() => {
    const replay = () => void queue.replay();
    replay();
    window.addEventListener("online", replay);
    document.addEventListener("visibilitychange", replay);
    return () => {
      queue.dispose();
      window.removeEventListener("online", replay);
      document.removeEventListener("visibilitychange", replay);
    };
  }, [queue]);

  return { ...state, ops, queue, store, name };
}
