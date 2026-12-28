import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { offlineOf } from "../offline/attached";
import {
  createQueue,
  defaultClassify,
  type QueueDeps,
  type QueueState,
} from "./queue-controller";
import {
  indexedDbStore,
  keptWithout,
  type Op,
  ownsQueue,
  type QueueStore,
} from "./queue-store";

const key = (app: string, guild: string) => `sharpen-queue:${app}:${guild}`;
const defaultStore = indexedDbStore();
const IDLE: QueueState = { queued: 0, rejected: 0, sending: null, held: null };

/** Sign-out: no queued change is ever sent under the next person's session. */
export const clearQueues = () => defaultStore.clearAll();

/** A server answer named who is signed in: nobody else's queued work stays on the device. Whether any of their own does. */
export async function purgeQueues(
  guild: string,
  viewer: { discordId: string; personId: string | null },
) {
  const left = await defaultStore.purge(
    (name) => ownsQueue(name, guild, viewer),
    Date.now(),
  );
  return left.some((name) => name.split(":").includes(viewer.discordId));
}

/** Removes what waits for a server the person lost, or for one team of it. A change that names no team goes with any. */
export const dropQueues = async (guild: string, team?: string) =>
  void (await defaultStore.purge(keptWithout(guild, team), Date.now()));

/** The state of one queue, counted among everything that waits for a signal. */
function useQueueState(name: string) {
  const [state, setState] = useState<QueueState>(IDLE);
  const signal = offlineOf(useQueryClient())?.signal;
  const onChange = useCallback(
    (next: QueueState) => {
      setState(next);
      signal?.waiting(name, next.queued);
    },
    [name, signal],
  );
  return [state, onChange] as const;
}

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
  | "team"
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
  const [state, onChange] = useQueueState(name);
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
        onChange,
        onOps: setOps,
        ready: () => latest.current.ready,
        beforeReplay: async (store) =>
          latest.current.listeners.beforeReplay?.(store),
        blocked: (op) => latest.current.listeners.blocked?.(op) ?? false,
        wait: (op) => latest.current.listeners.wait?.(op) ?? 0,
        prepare: (op) => latest.current.listeners.prepare?.(op) ?? op.payload,
        team: (payload) => latest.current.listeners.team?.(payload),
        classify: (error) =>
          (latest.current.listeners.classify ?? defaultClassify)(error),
        onResult: (op, result, awaiting) =>
          latest.current.listeners.onResult?.(op, result, awaiting),
        onDrop: (op, error) => latest.current.listeners.onDrop?.(op, error),
        onHold: (op, error) => latest.current.listeners.onHold?.(op, error),
        onExpired: (count) => latest.current.listeners.onExpired?.(count),
      }),
    [name, store, onChange],
  );

  useEffect(() => {
    const replay = () => void queue.replay();
    // Somebody who signed in in a window beside this one comes back without it having been hidden.
    const focused = () => {
      if (queue.ops().length) replay();
    };
    window.addEventListener("online", replay);
    window.addEventListener("focus", focused);
    document.addEventListener("visibilitychange", replay);
    return () => {
      queue.dispose();
      window.removeEventListener("online", replay);
      window.removeEventListener("focus", focused);
      document.removeEventListener("visibilitychange", replay);
    };
  }, [queue]);
  // Reads what waits, so it shows after a reload without a signal, and sends it
  // once the credentials and the person are known.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `ready` turning true sends what was read.
  useEffect(() => {
    void queue.replay();
  }, [queue, ready]);

  return { ...state, ops, queue, store, name };
}
