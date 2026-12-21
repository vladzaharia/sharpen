import type { LocatedPoint } from "./replay-motion";
import { printColor, printNumber, validColor } from "./replay-print";
import type { ScrimmageSkater } from "./scrimmage-types";

// A crossing is a filmed example of a route. It says nothing about who
// had the puck, which end a team defended or whether the choice was right.
export type RouteKind = "inside" | "wide" | "through";
export type SkatingRead = {
  number: number;
  color: number;
  shift: number;
  move: RouteKind;
  at: number;
  end: number;
  // Consecutive measured skate positions, in tenths of a foot from centre.
  line: [number, number][];
};

type Chart = Pick<ScrimmageSkater, "number"> &
  Partial<Pick<ScrimmageSkater, "shiftStarts" | "shiftSeconds">>;
const micros = (n: number) => Math.round(n * 1e6);
export function shiftWindow(chart: Chart[]) {
  const windows = new Map<number, [number, number][]>();
  for (const { number, shiftStarts: starts, shiftSeconds: lengths } of chart) {
    if (
      windows.has(number) ||
      !Array.isArray(starts) ||
      !Array.isArray(lengths) ||
      starts.length !== lengths.length
    ) {
      windows.set(number, []);
      continue;
    }
    const shifts: [number, number][] = [];
    for (const [i, start] of starts.entries()) {
      const length = lengths[i];
      if (
        !Number.isFinite(start) ||
        !length ||
        !Number.isFinite(length) ||
        length <= 0 ||
        micros(start) < (shifts.at(-1)?.[1] ?? 0)
      ) {
        shifts.length = 0;
        break;
      }
      shifts.push([micros(start), micros(start + length)]);
    }
    windows.set(number, shifts);
  }
  return (number: number, at: number, end: number) => {
    const i = windows.get(number)?.findIndex(([a, b]) => at >= a && end < b);
    return i !== undefined && i >= 0 ? i + 1 : undefined;
  };
}

export type WindowFor = ReturnType<typeof shiftWindow>;
type Anchor = { side: number; since: number; last: number };
type Axis = { current?: Anchor; prior?: Anchor };
export type Passage = {
  width: Axis;
  length: Axis;
  recent: [number, number, number][];
};
export type Reads = Record<string, SkatingRead>;

// Require sustained positions at both ends, on one uninterrupted, reciprocal
// track. Coordinates are tenths of a foot. A turn or jitter at a boundary
// cannot count as an entire crossing. The gray area between lanes is deliberate.
function across(axis: Axis, side: number, at: number) {
  const anchor = axis.current;
  if (!side) {
    axis.current = undefined;
    return;
  }
  if (anchor?.side !== side) {
    axis.current = { side, since: at, last: at };
    return;
  }
  const prior = axis.prior;
  anchor.last = at;
  if (at - anchor.since < 400_000) return;
  axis.prior = anchor;
  if (!prior || prior.side === side) return;
  const duration = anchor.since - prior.last;
  if (duration < 800_000 || duration > 8_000_000) return;
  return { after: prior.since, by: prior.last - 400_000 };
}

export function observeRoute(
  reads: Reads,
  run: { key: number; passage?: Passage },
  point: LocatedPoint,
  window: WindowFor,
) {
  const color = printColor(run.key);
  if (!validColor(color)) return;
  const number = printNumber(run.key);
  const [end, , x, y] = point;
  run.passage ??= { width: {}, length: {}, recent: [] };
  const path = run.passage;
  path.recent.push([end, x, y]);
  while (path.recent[0] && end - path.recent[0][0] > 10_000_000)
    path.recent.shift();
  const width = Math.abs(y) <= 115 ? 1 : Math.abs(y) >= 285 ? -1 : 0;
  const length = Math.abs(x) >= 295 ? Math.sign(x) : 0;
  function keep(span: ReturnType<typeof across>, move: RouteKind) {
    if (!span) return;
    const i = path.recent.findLastIndex(
      ([t]) => t >= span.after && t <= span.by,
    );
    const start = path.recent[i]?.[0];
    if (start === undefined) return;
    const shift = window(number, start, end);
    if (shift === undefined) return;
    const key = [run.key, shift, move].join("/");
    // One example of each move per shift, with a bounded checkpoint.
    if (!reads[key] && Object.keys(reads).length < 512)
      reads[key] = {
        number,
        color,
        shift,
        move,
        at: start / 1e6,
        end: end / 1e6,
        line: path.recent.slice(i).map(([, x, y]) => [x, y]),
      };
  }
  keep(across(path.width, width, end), width === 1 ? "inside" : "wide");
  keep(across(path.length, length, end), "through");
}
