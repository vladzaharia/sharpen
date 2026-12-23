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

/** An answer that says no. Anything that never came is asked for again when
 * the signal returns, with the player left standing. */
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: `again` asks again
  useEffect(() => {
    if (key === undefined) {
      save(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    void loadRoute(id, load, index, key, signal)
      .then((rows) => {
        if (!signal.aborted) save({ id, load, index, key, rows });
      })
      .catch((error) => {
        if (signal.aborted) return;
        if (refused(error)) return failed();
        addEventListener("online", () => setAgain((n) => n + 1), {
          once: true,
          signal,
        });
      });
    return () => controller.abort();
  }, [id, load, index, key, again]);
  if (
    saved &&
    saved.id === id &&
    saved.load === load &&
    saved.index === index &&
    key === saved.key
  )
    return saved.rows;
}
