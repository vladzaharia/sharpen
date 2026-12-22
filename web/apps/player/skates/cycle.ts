import type { PlayerSharpening } from "../api";
import type { SkateEntry, SkateLog } from "../skate-log";

type Cuts = Pick<PlayerSharpening, "history" | "current" | "saved">;

/** A pair since its last cut, the first skate first. */
export function cycleOf(log: SkateLog, pairId: string) {
  let cut: SkateEntry | undefined;
  for (const row of log.entries)
    if (row.pairId === pairId && row.kind === "cut" && row.at > (cut?.at ?? 0))
      cut = row;
  const skates = log.entries
    .filter(
      (row) =>
        row.pairId === pairId && row.kind !== "cut" && row.at > (cut?.at ?? 0),
    )
    .sort((a, b) => a.at - b.at);
  return { cut, skates };
}

const refOf = (cut?: SkateEntry) => (cut?.kind === "cut" ? cut.ref : null);

/** What is known of the steel under one pair. Only a linked sharpening speaks for a pair when there
    are several; with one pair, or none, the last one at the shop does. */
export function steelOf(
  log: SkateLog | null | undefined,
  pairId: string | undefined,
  data: Cuts,
): { hollow: string | null; cutAt: number | null; never: boolean } {
  const cut = log && pairId ? cycleOf(log, pairId).cut : undefined;
  const last = data.history.find((row) => row.outcome === "sharpened");
  if (cut) {
    const row = data.history.find(({ sessionId }) => sessionId === refOf(cut));
    return {
      hollow: row?.hollow ?? null,
      cutAt: cut.at,
      never: false,
    };
  }
  if ((log?.pairs.length ?? 0) > 1)
    return { hollow: null, cutAt: null, never: !last };
  return {
    hollow: data.current?.label ?? null,
    cutAt: last?.at ?? null,
    never: !last,
  };
}

/** The skates that wear the steel: with one pair, a sharpening at the shop starts them afresh
    before it is linked. */
export function usedOf(
  log: SkateLog,
  pairId: string,
  data: Cuts,
): SkateEntry[] {
  const { cutAt } = steelOf(log, pairId, data);
  return cycleOf(log, pairId).skates.filter(({ at }) => at > (cutAt ?? 0));
}

/** How long the cut lasts still. */
export function dueWords(used: number, every: number): string {
  const left = every - used;
  if (left <= 0) return "Due now";
  return `Due in ${left} ${left === 1 ? "skate" : "skates"}`;
}

export type Lap =
  | { kind: "used"; entry: SkateEntry; fresh?: false }
  | { kind: "coming"; id: string; at: number; fresh: boolean }
  | { kind: "empty"; id: string };

/** One slat a skate: those behind, the one that comes, and what the cut has left. A skate after the
    booked sharpening stands on new steel. */
export function laps(
  used: SkateEntry[],
  every: number,
  coming: { id: string; at: number }[],
  bookedAt: number | null,
): Lap[] {
  const count = Math.max(every, used.length);
  const room = count - used.length;
  const next = coming.slice(0, room);
  const fresh = next.findIndex(({ at }) => bookedAt !== null && at > bookedAt);
  return [
    ...used.map((entry): Lap => ({ kind: "used", entry })),
    ...next.map(
      ({ id, at }, index): Lap => ({
        kind: "coming",
        id,
        at,
        fresh: index === fresh,
      }),
    ),
    ...Array.from(
      { length: room - next.length },
      (_, index): Lap => ({ kind: "empty", id: `empty-${index}` }),
    ),
  ];
}

/** Slats too thin for every word keep the first, the last one skated and the last with a day. */
export function keyLap(all: Lap[], index: number): boolean {
  const last = all.findLastIndex((lap) => lap.kind === "used");
  const dated = all.findLastIndex((lap) => lap.kind !== "empty");
  return index === 0 || index === last || index === dated;
}
