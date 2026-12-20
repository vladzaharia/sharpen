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
      .catch(() => {
        if (!signal.aborted) failed();
      });
    return () => controller.abort();
  }, [id, load, index, key]);
  if (
    saved &&
    saved.id === id &&
    saved.load === load &&
    saved.index === index &&
    key === saved.key
  )
    return saved.rows;
}
