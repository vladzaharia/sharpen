import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { offlineOf } from "./attached";
import type { Ahead } from "./read";

/** At most this often, in ms. */
export const FILL_EVERY = 10 * 60_000;
/** How many requests run at once. */
const AT_ONCE = 2;

/**
 * Fetches a read ahead and answers with its data. `next`: the next game needs
 * it, so it is fetched on a metered connection too. Undefined when it was left
 * out or refused.
 */
export type Get = <Data, Fields, Key extends QueryKey>(
  read: { ahead: Ahead<Data, Fields, Key> },
  options?: { next?: boolean },
) => Promise<Data | undefined>;
/** What an app fetches ahead, the most wanted first. */
export type Plan = (get: Get) => Promise<unknown>;

type Line = { saveData?: boolean; type?: string };
/** Whether the person pays for this connection or asked to save data. Safari does not say. */
export const isMetered = ({ connection }: { connection?: Line }) =>
  connection?.saveData === true || connection?.type === "cellular";

const running = new WeakMap<QueryClient, Promise<void>>();

/** Reads the plan into the store, unless that was done in the last ten minutes. */
export function fill(
  client: QueryClient,
  plan: Plan,
  { metered, now }: { metered: boolean; now: number },
): Promise<void> {
  const offline = offlineOf(client);
  if (!offline) return Promise.resolve();
  const active = running.get(client);
  if (active) return active;
  const filledAt = offline.held()?.filledAt;
  if (
    !offline.held() ||
    (filledAt !== undefined && now >= filledAt && now - filledAt < FILL_EVERY)
  )
    return Promise.resolve();
  // Noted at once, so a second tab does not ask for the same.
  offline.person.filled(now);
  const abort = new AbortController();
  let free = AT_ONCE;
  const line: (() => void)[] = [];
  const turn = () =>
    free-- > 0
      ? Promise.resolve()
      : new Promise<void>((resolve) => void line.push(resolve));
  const done = () => {
    free++;
    line.shift()?.();
  };
  const get: Get = async ({ ahead }, { next = false } = {}) => {
    const { keep, queryKey, queryFn } = ahead;
    if (keep === "never" || (metered && !next)) return undefined;
    await turn();
    const asked = offline.marker();
    try {
      abort.signal.throwIfAborted();
      // The page on the screen has just read it.
      const copy = await offline.lookup({ keep, queryKey });
      if (copy && now - copy.at < FILL_EVERY) return copy.data;
      const context = {
        client,
        queryKey,
        signal: abort.signal,
        meta: undefined,
      };
      return await offline.fresh({
        keep,
        queryKey,
        ask: () => queryFn(context),
      });
    } catch (error) {
      if (!offline.isLost(error)) {
        // Without an answer the rest waits for a better moment.
        abort.abort(error);
        throw error;
      }
      await offline.denied({ queryKey }, error, { asked });
      return undefined;
    } finally {
      done();
    }
  };
  const work = plan(get)
    .then(
      () => undefined,
      () => offline.person.filled(undefined),
    )
    .finally(() => running.delete(client));
  running.set(client, work);
  return work;
}

/** Fills the store when the app starts and whenever the person returns to it. */
export function useFill(plan: Plan) {
  const client = useQueryClient();
  const latest = useRef(plan);
  latest.current = plan;
  useEffect(() => {
    const run = () => {
      if (document.visibilityState === "visible")
        void fill(client, latest.current, {
          metered: isMetered(navigator as Navigator & { connection?: Line }),
          now: Date.now(),
        });
    };
    run();
    document.addEventListener("visibilitychange", run);
    return () => document.removeEventListener("visibilitychange", run);
  }, [client]);
}
