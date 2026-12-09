import { useEffect, useMemo, useState } from "react";
import { useWrite } from "../use-write";
import { createQueue, type QueueState } from "./queue-controller";
import { indexedDbStore, type QueueStore } from "./queue-store";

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
