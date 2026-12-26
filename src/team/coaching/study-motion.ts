import {
  type ReplayIndex,
  type ReplayPart,
  type ReplaySpot,
  type ReplayTick,
  replayPartLimit,
  validReplayManifest,
  validReplayMap,
} from "./replay-format";
import { continuous, type LocatedPoint, onSheet } from "./replay-motion";
import { printColor, printKey, printNumber, validColor } from "./replay-print";

import type { PairCoverage } from "./study-shifts";
import {
  observeRoute,
  type Passage,
  type Reads,
  type SkatingRead,
  type WindowFor,
} from "./study-skating";

export type StudyMotion = {
  /** Only in a game against another team, whose rows are our own alone: every color worn, for the choice of ours. */
  colors?: number[];
  routes?: SkatingRead[];
  jerseys: { number: number; color: number; seconds: number; at: number }[];
  pairs: { a: number; b: number; color: number; seconds: number; at: number }[];
};

export const MIN_CONNECTED_SECONDS = 20;
const second = 1_000_000;
const jerseyLimit = 160;
const pairLimit = 1500;
type Run = {
  key: number;
  start: number;
  last: LocatedPoint;
  passage?: Passage;
};
type Total = [covered: number, longest: number, midpoint: number];
type Totals = { size: number; rows: Record<number, Total> };

// One authorized full replay per checkpoint. Only the most recent exposure
// can extend a run. Local tracks and selection keys stay out of the result.
export type MotionAccumulator = {
  next: number;
  end: number;
  live: Run[];
  /** Every color worn so far, once the other team's rows are gone. */
  colors?: number[];
  reads?: Reads;
  jerseys: Totals;
  pairs: Totals;
};

export function newMotion(): MotionAccumulator {
  return {
    next: 0,
    end: 0,
    live: [],
    jerseys: { size: 0, rows: {} },
    pairs: { size: 0, rows: {} },
  };
}

function reserve(totals: Totals, key: number, limit: number) {
  const existing = totals.rows[key];
  if (existing) return existing;
  if (totals.size >= limit) return;
  totals.size++;
  const total: Total = [0, 0, 0];
  totals.rows[key] = total;
  return total;
}

function count(total: Total, start: number, end: number) {
  const duration = end - start;
  total[0] += duration;
  if (duration > total[1]) {
    total[1] = duration;
    total[2] = start + Math.floor(duration / 2);
  }
}

// Both keys have the same color. Append the larger of the two numbers
// as two decimal places to the smaller one's selection key.
function pairKey(a: number, b: number) {
  return Math.min(a, b) * 100 + printNumber(Math.max(a, b));
}

// Reserve slots at the one-second threshold so a long run can't be
// crowded out by later, shorter runs. Live insertion order is start order.
// Earlier entries have already advanced to this exposure or been removed,
// so their overlap with this run has just reached the same threshold.
function qualify(state: MotionAccumulator, run: Run, live: Map<number, Run>) {
  if (!reserve(state.jerseys, run.key, jerseyLimit)) return;
  for (const other of live.values()) {
    if (other === run) break;
    if (
      printColor(run.key) === printColor(other.key) &&
      state.jerseys.rows[other.key]
    ) {
      reserve(state.pairs, pairKey(run.key, other.key), pairLimit);
    }
  }
}

// Close a pair once, when its first member stops. Every remaining run
// covered the same exposure, so their overlap starts at the later start.
function close(
  state: MotionAccumulator,
  run: Run,
  others: Map<number, Run>,
  coverage?: PairCoverage,
) {
  const end = run.last[0];
  const jersey = state.jerseys.rows[run.key];
  if (!jersey || end - run.start < second) return;
  count(jersey, run.start, end);
  for (const other of others.values()) {
    if (printColor(run.key) !== printColor(other.key)) continue;
    const start = Math.max(run.start, other.start);
    const pair = state.pairs.rows[pairKey(run.key, other.key)];
    if (!pair || end - start < second) continue;
    if (coverage)
      coverage(run.key, other.key, start, end, (a, b) => count(pair, a, b));
    else count(pair, start, end);
  }
}

function points(spots: ReplaySpot[] | null, at: number) {
  // Resolve ambiguity before filtering weak or unlocated competitors. An
  // unknown color occupies the bare number key and vetoes every such shirt.
  const single = new Map<number, ReplaySpot | null>();
  for (const s of spots ?? []) {
    if (s.length !== 15 || s[14] === null) continue;
    const key = printKey(s[14], s[8]);
    single.set(key, single.has(key) ? null : s);
  }
  const found = new Map<number, LocatedPoint>();
  for (const [key, s] of single) {
    if (s?.[7] !== 2 || single.has(printNumber(key))) continue;
    const x = s[5],
      y = s[6];
    if (x === null || y === null || !onSheet(x, y)) continue;
    found.set(key, [at, s[0], x, y, s[12] === 1 ? 1 : 0, s[13] === 1 ? 1 : 0]);
  }
  return found;
}

function connects(a: LocatedPoint, b: LocatedPoint) {
  // Same displacement ceiling as the viewer's skate line (tenths of a foot).
  return (
    continuous(a, b) &&
    Math.hypot(b[2] - a[2], b[3] - a[3]) <= 30 + 0.0004 * (b[0] - a[0])
  );
}

function advance(
  state: MotionAccumulator,
  live: Map<number, Run>,
  found: Map<number, LocatedPoint>,
  coverage?: PairCoverage,
  window?: WindowFor,
) {
  if (window) state.reads ??= {};
  for (const [key, run] of live) {
    const point = found.get(key);
    if (point && connects(run.last, point)) {
      if (window && state.reads) observeRoute(state.reads, run, point, window);
      const threshold = run.start + second;
      if (run.last[0] < threshold && point[0] >= threshold)
        qualify(state, run, live);
      run.last = point;
      found.delete(key);
    } else {
      live.delete(key);
      close(state, run, live, coverage);
    }
  }
  // Admit simultaneous starts in a stable order regardless of box order.
  for (const [key, last] of [...found].sort(([a], [b]) => a - b)) {
    const run = { key, start: last[0], last };
    if (window && state.reads) observeRoute(state.reads, run, last, window);
    live.set(key, run);
  }
}

function fullIndex(index: ReplayIndex) {
  const { parts, version, seconds, lens } = index;
  if (!lens || !Array.isArray(parts) || parts.length > replayPartLimit)
    return false;
  if (!parts.every((part, i) => part?.index === i)) return false;
  return validReplayManifest({
    version,
    seconds,
    lens,
    parts: parts.map(({ index: _, ...span }) => span),
  });
}

export function addMotion(
  state: MotionAccumulator,
  index: ReplayIndex,
  part: ReplayPart,
  ticks: ReplayTick[],
  coverage?: PairCoverage,
  window?: WindowFor,
): void {
  if (part.index < state.next) return;
  if (!state.next && !fullIndex(index)) return;
  const listed = index.parts[part.index];
  if (
    !listed ||
    listed.index !== part.index ||
    listed.start !== part.start ||
    listed.seconds !== part.seconds ||
    listed.plain !== part.plain
  )
    return;
  const live = new Map(state.live.map((run) => [run.key, run]));
  const start = Math.round(part.start * second);
  if (part.index !== state.next || state.end !== start)
    advance(state, live, new Map(), coverage);
  state.next = part.index + 1;
  state.end = start + Math.round(part.seconds * second);
  const following = index.parts[state.next];
  if (!index.lens || part.plain || !validReplayMap(ticks, part)) {
    advance(state, live, new Map(), coverage);
  } else {
    // The incoming part wins a tolerated microsecond overlap.
    const limit = Math.round((following?.start ?? index.seconds) * second);
    for (const [i, tick] of ticks.entries()) {
      const at = start + (tick[5] ?? i * 200_000);
      if (at >= limit || at >= state.end) break;
      advance(state, live, points(tick[4], at), coverage, window);
    }
    if (!following || following.plain || state.end !== limit)
      advance(state, live, new Map(), coverage);
  }
  state.live = [...live.values()];
}

function results(totals: Totals) {
  return Object.entries(totals.rows)
    .filter(([, [covered]]) => covered > 0)
    .map(([key, [covered, , midpoint]]) => ({
      key: Number(key),
      seconds: covered / second,
      at: midpoint / second,
    }))
    .sort((a, b) => a.key - b.key);
}

export function finishMotion(
  state: MotionAccumulator,
  coverage?: PairCoverage,
  game?: { own: number | undefined },
): StudyMotion {
  // A snapshot between parts must not terminate a resumable run.
  if (state.live.length) {
    state = structuredClone(state);
    advance(
      state,
      new Map(state.live.map((run) => [run.key, run])),
      new Map(),
      coverage,
    );
  }
  const routes = Object.values(state.reads ?? {});
  const jerseys = results(state.jerseys).map(({ key, ...time }) => ({
    number: printNumber(key),
    color: printColor(key),
    ...time,
  }));
  const pairs = results(state.pairs).map(({ key, ...time }) => {
    const first = Math.floor(key / 100);
    return {
      a: printNumber(first),
      b: printNumber(key),
      color: printColor(first),
      ...time,
    };
  });
  if (!game) return { ...(routes.length && { routes }), jerseys, pairs };
  // Nothing is kept about one opponent, nor about anybody while our color is not known.
  const ours = ({ color }: { color: number }) => color === game.own;
  return {
    colors: [
      ...new Set([...(state.colors ?? []), ...jerseys.map((j) => j.color)]),
    ]
      .filter(validColor)
      .sort((a, b) => a - b),
    jerseys: jerseys.filter(ours),
    pairs: pairs.filter(ours),
  };
}

/** Leaves only these sweaters in a read under way. */
export function keepSweaters(
  state: MotionAccumulator,
  stays: (sweater: { number: number; color: number }) => boolean,
) {
  const keyStays = (key: number) =>
    stays({ number: printNumber(key), color: printColor(key) });
  const keep = (totals: Totals, still: (key: number) => boolean) => {
    totals.rows = Object.fromEntries(
      Object.entries(totals.rows).filter(([key]) => still(Number(key))),
    );
    totals.size = Object.keys(totals.rows).length;
  };
  state.live = state.live.filter((run) => keyStays(run.key));
  if (state.reads)
    state.reads = Object.fromEntries(
      Object.entries(state.reads).filter(([, read]) => stays(read)),
    );
  keep(state.jerseys, keyStays);
  // A pair is the first sweater's key and the other's number, in one color.
  keep(state.pairs, (key) => {
    const first = Math.floor(key / 100);
    return (
      keyStays(first) &&
      stays({ number: printNumber(key), color: printColor(first) })
    );
  });
}

/** Leaves only our own rows in a game's read under way, and the colors both teams wore. */
export function keepOwn(state: MotionAccumulator, own: number) {
  state.colors = finishMotion(state, undefined, { own }).colors;
  keepSweaters(state, ({ color }) => color === own);
}
