import { useEffect, useEffectEvent, useState } from "react";
import type { ReplayIndex } from "../../../../src/team/coaching/replay-format";
import {
  appendMotion,
  type MotionPoint,
  motionPageSize,
  validMotionPage,
} from "../../../../src/team/coaching/replay-motion";
import {
  printColor,
  printNumber,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import type { ReadReplay } from "./access";

/** An answer that says no. Anything that never came is asked for again, with
 * the player left standing. */
export function refused(error: unknown) {
  if (navigator.onLine === false) return false;
  const status = (error as { status?: unknown } | undefined)?.status;
  if (typeof status === "number")
    return status >= 400 && status < 500 && status !== 408 && status !== 429;
  return !(
    error instanceof TypeError ||
    error instanceof SyntaxError ||
    error instanceof DOMException
  );
}

/** The pauses before a request that never came is made again by itself. */
export const pauses = [1000, 3000, 9000];

/** Makes a request again after a failure that may pass: when the signal
 * returns, or after a longer pause each time while there is one. False once it
 * has been made often enough, and somebody has to ask. */
export function askAgain(signal: AbortSignal, tries: number, ask: () => void) {
  if (navigator.onLine === false) {
    addEventListener("online", ask, { once: true, signal });
    return true;
  }
  const pause = pauses[tries];
  if (pause === undefined) return false;
  const timer = setTimeout(ask, pause);
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  return true;
}

export async function loadRoute(
  id: string,
  load: ReadReplay,
  index: ReplayIndex,
  key: number,
  signal: AbortSignal,
) {
  const rows: MotionPoint[] = [];
  if (!validColor(printColor(key)) || !index.lens) return rows;
  for (let first = 0; first < index.parts.length; first += motionPageSize) {
    signal.throwIfAborted();
    const response = await load(
      id,
      {
        motion: 1,
        part: first,
        jersey: printNumber(key),
        color: printColor(key),
      },
      signal,
    );
    if (!response.ok) throw Error();
    const page: unknown = await response.json();
    signal.throwIfAborted();
    if (!validMotionPage(page, index, first, key)) throw Error();
    appendMotion(rows, page.rows);
  }
  const last = rows.at(-1);
  if (last) last[5] = 0;
  return rows;
}

// Keep only the current selection. Refreshes of players, permissions and
// sources discard pending pages along with any previously rendered route.
export function useMotion(
  id: string,
  load: ReadReplay,
  index: ReplayIndex,
  key: number | undefined,
  unavailable: () => void,
  revision = 0,
) {
  const [saved, save] = useState<{
    id: string;
    load: ReadReplay;
    index: ReplayIndex;
    key: number;
    rows: MotionPoint[];
  }>();
  const failed = useEffectEvent(unavailable);
  const [again, setAgain] = useState(0);
  const [retry, setRetry] = useState<() => void>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `again` and `revision` ask again
  useEffect(() => {
    setRetry(undefined);
    if (key === undefined) {
      save(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let tries = 0;
    const ask = () =>
      void loadRoute(id, load, index, key, signal)
        .then((rows) => {
          if (!signal.aborted) save({ id, load, index, key, rows });
        })
        .catch((error) => {
          if (signal.aborted) return;
          if (refused(error)) return failed();
          if (!askAgain(signal, tries++, ask))
            setRetry(() => () => setAgain((n) => n + 1));
        });
    ask();
    return () => controller.abort();
  }, [id, load, index, key, again, revision]);
  const rows =
    saved &&
    saved.id === id &&
    saved.load === load &&
    saved.index === index &&
    key === saved.key
      ? saved.rows
      : undefined;
  return { rows, retry: rows ? undefined : retry };
}
