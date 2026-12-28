// The moments of a game that can be goals, from its record alone: play starts again at center only after a goal or for a
// new period. Every threshold was fixed before any score sheet was seen. Nothing here knows a sheet or a team.
import type { Head, Side } from "./form";

/** Ice looked at five times a second. */
export const LOOKS = 5;
/** Moments, tenths of a second, from one look to the next. */
export const EVERY = 2;
/** A period of the league in seconds, by the game clock. */
export const PERIOD = 18 * 60;

// Feet, seconds and feet a second. The line-up first, as video/vision/record/clock.py has it.
const CENTER = 4;
const REACH = 8;
const MIDDLE = 6;
const APART = 9;
const SLOW = 4;
const WAITING = 6;
const IN_VIEW = 6;
const HELD = 1;
const AGAIN = 10;
const CREASE = 10;
/** From one period's first drop to the next one's. */
const NEXT = [17.9 * 60, 24 * 60] as const;
/** Two line-ups at center closer than this are not two goals for sure. */
const SAME = 45;
/** Skaters in view. More is a handshake or the warm-up. */
const DECK = 14;
/** Play is looked for this long before a line-up. */
const LAST = 90;
/** The usual skater's pace in play. */
export const FAST = 7;
/** Seconds before 18:00 in which play may already rest for the last time, and after it: the clock stops at the end. */
const EARLY = 30;
const LATE = 150;
/** Seconds nobody plays before a period's first drop. Only film that shows them shows an opener. */
const IDLE = 60;
/** Seconds with more skaters than that in view: only a warm-up is so long. */
const WARM = 120;
/** Near a net. */
const NET = 25;

/** One path at every look from the first. No place is not a number. Goalies are left out. */
export type Way = {
  side: Side;
  first: number;
  x: Float32Array;
  y: Float32Array;
};
export type Film = {
  /** In looks. */
  looks: number;
  ways: Way[];
  /** Where it was seen, by the moment, else not a number. */
  puck: { x: Float32Array; y: Float32Array };
  rink: Pick<Head["rink"], "length" | "goals" | "dots">;
  /** The moment the game ends. */
  end: number;
};
/**
 * start: a period's first. center: any other at center. again: soon after one at center. dot: at another dot.
 * crowd, break: at center, but no play before it.
 */
export type StopKind = "start" | "center" | "again" | "dot" | "crowd" | "break";
/** Times are moments of the film. */
export type Stop = {
  kind: StopKind;
  period: number;
  /** The last moment of play. Null: none was seen shortly before. */
  whistle: number | null;
  drop: number;
  /** The end of the ice it happened at, and what says so. */
  end: "L" | "R" | null;
  by: "puck" | "people" | null;
};
export type Moments = {
  /** The first drops of the three periods. */
  starts: [number, number, number];
  /** No warm-up was seen before the first of them: it may be another period's. */
  late: boolean;
  /** The end of period 3, or of the game. */
  end: number;
  stops: Stop[];
};
type Wait = { start: number; end: number; dot: number };

const median = (values: number[]) => {
  const v = values.filter((n) => !Number.isNaN(n)).sort((a, b) => a - b);
  const half = v.length >> 1;
  if (!v.length) return Number.NaN;
  return v.length % 2
    ? (v[half] as number)
    : ((v[half - 1] as number) + (v[half] as number)) / 2;
};

/** A moving average that skips what is not known. */
function smooth(values: Float64Array, seconds: number) {
  const half = Math.round(seconds * LOOKS) >> 1;
  const sum = new Float64Array(values.length + 1);
  const known = new Float64Array(values.length + 1);
  values.forEach((v, i) => {
    const is = Number.isFinite(v);
    sum[i + 1] = (sum[i] as number) + (is ? v : 0);
    known[i + 1] = (known[i] as number) + (is ? 1 : 0);
  });
  return values.map((_, i) => {
    const [a, b] = [
      Math.max(0, i - half),
      Math.min(values.length, i + half + 1),
    ];
    const n = (known[b] as number) - (known[a] as number);
    return n ? ((sum[b] as number) - (sum[a] as number)) / n : Number.NaN;
  });
}

type Skater = { x: number; y: number; pace: number; side: Side };

/** Every skater outside the creases at a look, with the pace over the two looks before and the two after. */
function skaters({ looks, ways, rink }: Film): Skater[][] {
  const at: Skater[][] = Array.from({ length: looks }, () => []);
  for (const { side, first, x, y } of ways)
    x.forEach((px, i) => {
      const py = y[i] as number;
      if (Number.isNaN(px)) return;
      const a = i >= 2 && !Number.isNaN(x[i - 2]) ? i - 2 : i;
      const b = i + 2 < x.length && !Number.isNaN(x[i + 2]) ? i + 2 : i;
      if (rink.goals.some(([gx, gy]) => Math.hypot(px - gx, py - gy) < CREASE))
        return;
      const far = Math.hypot(
        (x[b] as number) - (x[a] as number),
        (y[b] as number) - (y[a] as number),
      );
      const pace = b > a ? (far * LOOKS) / (b - a) : Number.NaN;
      at[first + i]?.push({ x: px, y: py, pace, side });
    });
  return at;
}

/** The dot everybody waits at, or -1. */
function waitsAt(on: Skater[], dots: Head["rink"]["dots"]) {
  if (
    on.length < IN_VIEW ||
    !(median([...on.map((s) => s.pace), Infinity]) <= WAITING)
  )
    return -1;
  let best = MIDDLE;
  let found = -1;
  dots.forEach(([dx, dy], dot) => {
    const near = on.filter(
      (s) => s.pace <= SLOW && Math.hypot(s.x - dx, s.y - dy) < REACH,
    );
    near.forEach((a, i) => {
      for (const b of near.slice(i + 1)) {
        if (a.side && a.side === b.side) continue;
        if (Math.hypot(a.x - b.x, a.y - b.y) > APART) continue;
        const off = Math.hypot((a.x + b.x) / 2 - dx, (a.y + b.y) / 2 - dy);
        if (off < best) [best, found] = [off, dot];
      }
    });
  });
  return found;
}

/** Every line-up. One that breaks up and forms again at once is one. */
function waitsOf(at: Skater[][], dots: Head["rink"]["dots"]) {
  const where = at.map((on) => waitsAt(on, dots));
  const spans: Wait[] = [];
  dots.forEach((_, dot) => {
    let open: Wait | undefined;
    const close = () => {
      if (open && open.end - open.start >= HELD * LOOKS) spans.push(open);
    };
    where.forEach((w, look) => {
      if (w !== dot) return;
      if (open && look - open.end <= LOOKS >> 1) open.end = look + 1;
      else {
        close();
        open = { start: look, end: look + 1, dot };
      }
    });
    close();
  });
  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  const out: Wait[] = [];
  for (const wait of spans) {
    const before = out.at(-1);
    if (before && wait.start - before.end <= AGAIN * LOOKS)
      Object.assign(before, {
        end: Math.max(before.end, wait.end),
        dot: wait.dot,
      });
    else out.push(wait);
  }
  return out;
}

/**
 * A period lies between two openers: play goes on until its 18:00, and the longest pause is the one before the second.
 * After a goal's faceoff it is not so, because the break comes too early or lies between.
 */
function isPeriod(a: Wait, b: Wait, play: Float64Array) {
  let last = a.end;
  let long = 0;
  for (let k = a.end; k < b.end; k++)
    if ((play[k] as number) >= FAST) {
      long = Math.max(long, k - last);
      last = k;
    }
  const lasted = (last - a.end) / LOOKS - PERIOD;
  return lasted >= -EARLY && lasted <= LATE && b.end - last > long;
}

/**
 * The first line-ups of the three periods: three at center that lie as far apart as periods do, after still minutes.
 * Where a fourth fits, overtime's is among them: only the warm-up before the first says which.
 */
function openers(
  waits: Wait[],
  pace: Float64Array,
  play: Float64Array,
  count: Float64Array,
) {
  const slow = smooth(pace, 45);
  const idles = ({ end }: Wait) =>
    end >= IDLE * LOOKS &&
    !play.slice(end - IDLE * LOOKS, end).some((p) => p >= FAST);
  const all = waits
    .filter(
      (w) =>
        w.dot === CENTER && (count[w.start] as number) <= DECK + 3 && idles(w),
    )
    .map((wait) => {
      let still = 99;
      for (let k = Math.max(0, wait.start - LAST * LOOKS); k < wait.end; k++)
        if ((slow[k] as number) < still) still = slow[k] as number;
      const after = median([...pace.slice(wait.end + 10, wait.end + 110)]);
      const long = Math.min((wait.end - wait.start) / LOOKS, 20);
      // An opening line-up waits longest, and play follows it.
      const idle = Number.isNaN(after) ? 0 : Math.max(0, FAST - after);
      return { wait, still, cost: idle - 0.1 * long };
    });
  const next = (a: Wait, b: Wait) => {
    const gap = (b.end - a.end) / LOOKS;
    if (gap >= NEXT[0] && gap <= NEXT[1] && isPeriod(a, b, play)) return gap;
  };
  const chains: { first: [Wait, Wait, Wait]; after?: Wait; cost: number }[] =
    [];
  for (const a of all)
    for (const b of all) {
      const one = next(a.wait, b.wait);
      if (one === undefined) continue;
      for (const c of all) {
        const two = next(b.wait, c.wait);
        if (two === undefined) continue;
        const after = all.find((d) => next(c.wait, d.wait) !== undefined);
        // A film without the first opener: too little is left for a third period.
        if (pace.length - c.wait.end < PERIOD * LOOKS) continue;
        const cost =
          0.5 * a.still +
          b.still +
          c.still +
          a.cost +
          b.cost +
          c.cost +
          (0.2 * (one + two - 2 * PERIOD)) / 60;
        chains.push({
          ...{ first: [a.wait, b.wait, c.wait], cost },
          after: after?.wait,
        });
      }
    }
  return (
    chains.some((c) => c.after)
      ? chains.filter((c) => warmUp(count, c.first[0]))
      : chains
  ).reduce<(typeof chains)[number] | undefined>(
    (best, c) => (best && best.cost <= c.cost ? best : c),
    undefined,
  );
}

/** Whether everybody was on the ice for minutes, no longer before a line-up than a period is. */
function warmUp(count: Float64Array, { start }: Wait) {
  let long = 0;
  for (let k = Math.max(0, start - NEXT[0] * LOOKS); k < start; k++) {
    long = (count[k] as number) > DECK ? long + 1 : 0;
    if (long >= WARM * LOOKS) return true;
  }
  return false;
}

/** Where play was in the last seconds before a moment: the puck near a net, else the usual skater. */
function endOf(
  { puck, rink }: Film,
  at: Skater[][],
  whistle: number,
): Pick<Stop, "end" | "by"> {
  let near = NET;
  let net = -1;
  for (let t = Math.max(0, whistle - 100); t <= whistle; t++)
    rink.goals.forEach(([x, y], n) => {
      const far = Math.hypot(
        (puck.x[t] as number) - x,
        (puck.y[t] as number) - y,
      );
      if (far <= near) [near, net] = [far, n];
    });
  if (net >= 0) return { end: net ? "R" : "L", by: "puck" };
  const look = whistle / EVERY;
  const x = median(
    at
      .slice(Math.max(0, look - 15), look + 1)
      .flatMap((on) => on.map((s) => s.x)),
  );
  const off = x - rink.length / 2;
  return Math.abs(off) > 25
    ? { end: off < 0 ? "L" : "R", by: "people" }
    : { end: null, by: null };
}

/** Everybody at every look, and the usual skater's pace: as it is, and as play goes. */
export function playOf(film: Film) {
  const at = skaters(film);
  const pace = Float64Array.from(at, (on) =>
    on.length > 3 ? median(on.map((s) => s.pace)) : Number.NaN,
  );
  return { at, pace, play: smooth(pace, 2) };
}

/** Undefined: no three openers were found, so nothing can be said of any stop. */
export function momentsOf(
  film: Film,
  { at, pace, play } = playOf(film),
): Moments | undefined {
  const count = smooth(
    Float64Array.from(at, (on) => on.length),
    10,
  );
  const waits = waitsOf(at, film.rink.dots);
  const found = openers(waits, pace, play, count);
  if (!found) return;
  const { first, after } = found;
  const late = !warmUp(count, first[0]);
  // The period before it has room in the film, and may be the first.
  if (late && first[0].end >= NEXT[0] * LOOKS) return;
  const starts = first.map((w) => w.end * EVERY) as Moments["starts"];
  // Period 3 ends with the last play before overtime's line-up.
  let over = after?.start ?? 0;
  while (over && !((play[over] as number) >= FAST)) over--;
  const end = over ? Math.min(film.end, over * EVERY) : film.end;
  const stops: Stop[] = [];
  let last: Stop | undefined;
  for (const wait of waits) {
    if (wait.start < first[0].start) continue;
    if (after && wait.start >= after.start) break;
    const drop = wait.end * EVERY;
    const period = starts.filter((s) => drop >= s - 10).length;
    let whistle: number | null = null;
    for (
      let k = wait.start - 1;
      k > Math.max(0, wait.start - LAST * LOOKS);
      k--
    )
      if ((play[k] as number) >= FAST) {
        whistle = k * EVERY;
        break;
      }
    let kind: StopKind = first.includes(wait)
      ? "start"
      : wait.dot === CENTER
        ? "center"
        : "dot";
    if (kind === "center") {
      const ends = starts[period];
      if ((count[wait.start] as number) > DECK) kind = "crowd";
      else if (
        period > 0 &&
        ends !== undefined &&
        // Between the end of a running period and the next one nobody plays.
        (drop - (starts[period - 1] as number) > (PERIOD + LATE) * 10 ||
          drop > ends - 600)
      )
        kind = "break";
      else if (last && drop - last.drop < SAME * 10) kind = "again";
    }
    const stop: Stop = {
      ...{ kind, period, whistle, drop },
      ...(whistle === null || kind === "dot"
        ? { end: null, by: null }
        : endOf(film, at, whistle)),
    };
    stops.push(stop);
    if (kind === "center" || kind === "start") last = stop;
  }
  return { starts, late, end, stops };
}
