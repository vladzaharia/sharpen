import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../client";
import { useWrite } from "../use-write";

type Op = { opId: string; at: number; payload: object };

const MAX_AGE = 48 * 3600 * 1000;
const key = (app: string, guild: string) => `sharpen-queue:${app}:${guild}`;

function load(name: string, expired?: (count: number) => void): Op[] {
  try {
    const ops = JSON.parse(localStorage.getItem(name) || "[]") as Op[];
    const live = ops.filter((op) => Date.now() - op.at < MAX_AGE);
    if (live.length < ops.length) expired?.(ops.length - live.length);
    return live;
  } catch {
    return [];
  }
}
function save(name: string, ops: Op[]) {
  try {
    localStorage.setItem(name, JSON.stringify(ops));
  } catch {
    /* The queue then lives only while the page is open. */
  }
}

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
) {
  const write = useWrite(guild, csrf, profile);
  const name = key(app, guild);
  const [queue, setQueue] = useState<Op[]>(() => load(name));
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
      const expired = (count: number) => {
        setRejected((total) => total + count);
        save(name, load(name));
      };
      load(name, expired);
      for (let op = load(name)[0]; op && navigator.onLine; op = load(name)[0]) {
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
        const rest = load(name).filter((item) => item.opId !== op.opId);
        save(name, rest);
        setQueue(rest);
      }
    } finally {
      running.current = false;
    }
  }, [mutateAsync, name]);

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
    const ops = [...load(name), { opId, at: Date.now(), payload }];
    save(name, ops);
    setQueue(ops);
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
