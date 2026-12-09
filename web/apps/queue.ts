import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../client";
import { useWrite } from "../use-write";

type Op = { opId: string; at: number; payload: object };

const MAX_AGE = 48 * 3600 * 1000;
const key = (app: string, guild: string) => `sharpen-queue:${app}:${guild}`;

function load(name: string): Op[] {
  try {
    const ops = JSON.parse(localStorage.getItem(name) || "[]") as Op[];
    return ops.filter((op) => Date.now() - op.at < MAX_AGE);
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

/**
 * `useWrite` with an offline queue. Online it is the same call. A transport
 * failure keeps the operation, with its own id, and replays it in order when the
 * connection returns; a rejection removes it. Credentials are never stored.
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
  const { mutateAsync } = write;

  const replay = useCallback(async () => {
    let ops = load(name);
    for (let op = ops[0]; op && navigator.onLine; op = ops[0]) {
      try {
        await mutateAsync({ ...op.payload, opId: op.opId });
      } catch (error) {
        if (!(error instanceof ApiError) || error.status >= 500) break;
      }
      ops = ops.slice(1);
      save(name, ops);
      setQueue(ops);
    }
  }, [mutateAsync, name]);

  useEffect(() => {
    void replay();
    window.addEventListener("online", replay);
    document.addEventListener("visibilitychange", replay);
    return () => {
      window.removeEventListener("online", replay);
      document.removeEventListener("visibilitychange", replay);
    };
  }, [replay]);

  async function send(payload: object) {
    if (navigator.onLine && !queue.length) {
      try {
        return await mutateAsync(payload);
      } catch (error) {
        if (error instanceof ApiError) throw error;
      }
    }
    const ops = [
      ...load(name),
      { opId: crypto.randomUUID(), at: Date.now(), payload },
    ];
    save(name, ops);
    setQueue(ops);
  }
  return { ...write, send, queued: queue.length, replay };
}
