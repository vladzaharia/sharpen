import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../client";
import { useWrite } from "../use-write";
import {
  appendOp,
  indexedDbStore,
  loadOps,
  type Op,
  type QueueStore,
  removeOp,
} from "./queue-store";

const key = (app: string, guild: string) => `sharpen-queue:${app}:${guild}`;
const defaultStore = indexedDbStore();

const MIN_BACKOFF = 2000;
const MAX_BACKOFF = 60000;

/**
 * `useWrite` with an offline queue. Online it is the same call. A transport or
 * server failure keeps the operation under its own id, sent as the request id on
 * every attempt so the server applies it once, and replays it in order with a
 * 2 to 60 second backoff. A rejection or an expired operation is dropped and
 * counted in `rejected` until `dismiss`. Credentials are never stored.
 */
export function useQueuedWrite(
  app: string,
  guild: string,
  csrf: string,
  profile = false,
  store: QueueStore = defaultStore,
) {
  const write = useWrite(guild, csrf, profile);
  const name = key(app, guild);
  const [queue, setQueue] = useState<Op[]>([]);
  const [rejected, setRejected] = useState(0);
  const { mutateAsync } = write;
  const running = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const delay = useRef(MIN_BACKOFF);

  const replay = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    clearTimeout(timer.current);
    try {
      const first = await loadOps(store, name);
      if (first.expired) setRejected((total) => total + first.expired);
      setQueue(first.ops);
      for (
        let op = first.ops[0];
        op && navigator.onLine;
        op = (await loadOps(store, name)).ops[0]
      ) {
        try {
          await mutateAsync({ ...op.payload, requestId: op.opId });
        } catch (error) {
          if (!(error instanceof ApiError) || error.status >= 500) {
            timer.current = setTimeout(() => void replay(), delay.current);
            delay.current = Math.min(delay.current * 2, MAX_BACKOFF);
            return;
          }
          setRejected((count) => count + 1);
        }
        delay.current = MIN_BACKOFF;
        setQueue(await removeOp(store, name, op.opId));
      }
    } finally {
      running.current = false;
    }
  }, [mutateAsync, name, store]);

  useEffect(() => {
    void replay();
    window.addEventListener("online", replay);
    document.addEventListener("visibilitychange", replay);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener("online", replay);
      document.removeEventListener("visibilitychange", replay);
    };
  }, [replay]);

  async function send(payload: object) {
    const opId = crypto.randomUUID();
    if (navigator.onLine && !queue.length) {
      try {
        return await mutateAsync({ ...payload, requestId: opId });
      } catch (error) {
        if (error instanceof ApiError && error.status < 500) throw error;
      }
    }
    setQueue(await appendOp(store, name, { opId, at: Date.now(), payload }));
    if (navigator.onLine) void replay();
  }
  return {
    ...write,
    send,
    queued: queue.length,
    rejected,
    dismiss: () => setRejected(0),
    replay,
  };
}
