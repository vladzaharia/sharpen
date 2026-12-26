import {
  continuous,
  type LocatedPoint,
  located,
  type MotionPoint,
} from "../../../../src/team/coaching/replay-motion";
import {
  printColor,
  printKey,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import { activeControl, atEvent, type Log } from "./game-log";
import { endNames } from "./sides";
import type { Jump, Window } from "./timeline";

export function rinkPosition(p: LocatedPoint) {
  return { x: (1000 + p[2]) / 10, y: (425 - p[3]) / 10 };
}
export function beforeAt(rows: MotionPoint[], micros: number) {
  let left = 0,
    right = rows.length;
  while (left < right) {
    const i = (left + right) >>> 1;
    if ((rows[i]?.[0] ?? Infinity) <= micros) left = i + 1;
    else right = i;
  }
  return left - 1;
}
export function closestSample(
  rows: MotionPoint[],
  t: number,
  first: number,
  last: number,
) {
  const now = Math.round(t * 1e6);
  const lo = Math.round(first * 1e6);
  const hi = Math.round(last * 1e6);
  const i = beforeAt(rows, Math.min(hi - 1, Math.max(lo - 1, now)));
  const prev = rows[i];
  const next = rows[i + 1];
  const a = prev && prev[0] >= lo && prev[0] < hi ? prev : undefined;
  const b = next && next[0] >= lo && next[0] < hi ? next : undefined;
  return a && (!b || now - a[0] <= b[0] - now) ? a : b;
}
// A measurement stands until the next look, 267 ms at the slower pace.
const HOLD_US = 300000;
export function positionAt(rows: MotionPoint[], t: number) {
  const us = Math.round(t * 1e6);
  const p = rows[beforeAt(rows, us)];
  if (p && located(p) && us - p[0] < HOLD_US) return p;
}
// Review links require a direct measurement. Only use an older point
// after 100 ms when the next frame also sees the same continuous track.
export function observed(rows: MotionPoint[], t: number) {
  const us = Math.round(t * 1e6);
  const i = beforeAt(rows, us);
  const dot = rows[i],
    next = rows[i + 1];
  if (!dot || us - dot[0] >= HOLD_US) return;
  if (us - dot[0] >= 100000 && (!next || !continuous(dot, next))) return;
  return dot;
}
export function whileVisible(
  rows: MotionPoint[],
  key: number,
  j: Jump,
  scope?: Window,
) {
  if (j.shift !== undefined || !validColor(printColor(key))) return false;
  const t = atEvent(j);
  if (j.control) {
    if (j.control === "player" && j.shirt !== key) return false;
    const start = Math.max(t, scope?.start ?? t);
    const end = Math.min(j.end ?? t, scope?.end ?? Infinity);
    const p = rows[beforeAt(rows, Math.round(start * 1e6) - 1) + 1];
    return !!p && p[0] < Math.round(end * 1e6);
  }
  if (scope && (t < scope.start || t >= scope.end)) return false;
  if (j.moment?.scope === "You") {
    const p = j.moment.print;
    if (
      !p ||
      !Number.isInteger(p.number) ||
      p.number < 0 ||
      p.number > 99 ||
      !validColor(p.color) ||
      printKey(p.number, p.color) !== key
    )
      return false;
  }
  const p = observed(rows, t);
  return !!p && (!scope || p[0] >= Math.round(scope.start * 1e6));
}
// Keep the full reviewed interval and its label. A control may start
// before the sweater enters view, so seek the first measured overlap.
export function visibleEntries(
  entries: Jump[],
  rows: MotionPoint[],
  key: number,
  scope?: Window,
) {
  const matching: Jump[] = [];
  for (const e of entries) {
    if (!whileVisible(rows, key, e, scope)) continue;
    if (e.control) {
      const start = Math.max(scope?.start ?? e.at, e.at);
      const p = rows[beforeAt(rows, Math.round(start * 1e6) - 1) + 1];
      if (!p) continue;
      matching.push({ ...e, seekAt: p[0] / 1e6 });
    } else matching.push({ ...e, seekAt: atEvent(e) });
  }
  return matching;
}

export function nearest(rows: LocatedPoint[], x: number, y: number, t: number) {
  let winner: LocatedPoint | undefined;
  let gap = Infinity,
    clock = Infinity;
  for (const p of rows) {
    const pos = rinkPosition(p);
    const d = (x - pos.x) ** 2 + (y - pos.y) ** 2;
    const dt = Math.abs(p[0] - t * 1e6);
    // Projected rink coordinates are in tenths of a foot. Ignore just
    // the rounding noise of subtracting two decimal coordinates.
    if (d < gap - 1e-10 || (Math.abs(d - gap) <= 1e-10 && dt < clock)) {
      winner = p;
      gap = d;
      clock = dt;
    }
  }
  return winner;
}

function connect(a: LocatedPoint, b: LocatedPoint) {
  // Additional drawing guard against a sudden change of projected position.
  return (
    continuous(a, b) &&
    Math.hypot(b[2] - a[2], b[3] - a[3]) <= 30 + 0.0004 * (b[0] - a[0])
  );
}
export function skatePath(rows: MotionPoint[], t: number) {
  const now = Math.round(t * 1e6);
  const end = beforeAt(rows, now);
  const tail = rows[end];
  if (!tail || !located(tail) || now - tail[0] >= HOLD_US) return [];
  const out: LocatedPoint[] = [tail];
  let b = tail;
  for (let i = end - 1; i >= 0; i--) {
    const a = rows[i];
    if (!a || !located(a) || now - a[0] > 6000000 || !connect(a, b)) break;
    out.push(a);
    b = a;
  }
  return out.reverse();
}

// Each hex counts actual positions of this jersey. Use a logarithmic scale
// so a long stop in one place does not erase the rest of the shift.
export function density(rows: LocatedPoint[]) {
  const r = 2.65;
  const step = Math.sqrt(3) * r;
  const cells = new Map<number, { x: number; y: number; n: number }>();
  let peak = 1;
  for (const p of rows) {
    const { x, y } = rinkPosition(p);
    const iy = Math.round(y / (1.5 * r));
    let cx = 0,
      cy = 0,
      dist = Infinity,
      key = 0;
    for (let j = iy - 1; j <= iy + 1; j++) {
      const odd = (j & 1) / 2;
      const i = Math.round(x / step - odd);
      const a = (i + odd) * step,
        b = j * (1.5 * r);
      const d = (a - x) ** 2 + (b - y) ** 2;
      if (d < dist) {
        dist = d;
        cx = a;
        cy = b;
        key = j * 100 + i;
      }
    }
    const cell = cells.get(key) ?? { x: cx, y: cy, n: 0 };
    peak = Math.max(peak, ++cell.n);
    cells.set(key, cell);
  }
  const half = (step / 2 - 0.08).toFixed(2);
  const shape = `m0 -2.57 l${half} 1.285v2.57l-${half} 1.285 -${half} -1.285v-2.57Z`;
  const bands = Array<string>(7).fill("");
  for (const c of cells.values()) {
    const band = Math.round((6 * Math.log(c.n)) / Math.log(Math.max(2, peak)));
    bands[band] += `M${c.x.toFixed(2)} ${c.y.toFixed(2)}${shape}`;
  }
  return { bands, peak };
}

export const zoneOf = (p: LocatedPoint) =>
  p[2] < -255 ? 0 : p[2] > 255 ? 2 : 1;

/** Stays within one part of the ice; a break under three seconds is one stay. */
export function stays(rows: LocatedPoint[]) {
  const list: Window[] = [];
  for (const [us] of rows) {
    const at = us / 1e6;
    const last = list.at(-1);
    if (last && at - last.end < 3) last.end = at;
    else list.push({ start: at, end: at });
  }
  return list;
}

export type Route = ReturnType<typeof routeData>;
export function routeData(
  points: MotionPoint[],
  scope: Window | undefined,
  log: Log,
  key: number,
) {
  const rows = scope
    ? points.filter(
        (p) =>
          p[0] >= Math.round(scope.start * 1e6) &&
          p[0] < Math.round(scope.end * 1e6),
      )
    : points;
  const dots = rows.filter(located);
  const zones: [LocatedPoint[], LocatedPoint[], LocatedPoint[]] = [[], [], []];
  const runs: { start: number; end: number; num: number }[] = [];
  const held: LocatedPoint[] = [];
  const touches: LocatedPoint[] = [];
  // Count the time between *connected*, mapped samples only. Neither a
  // position on its own nor a missed sample is a duration. Control also
  // needs an independently reviewed interval on this exact number and color.
  let mappedUs = 0;
  let heldUs = 0;
  const zoneUs = [0, 0, 0];
  const heldZoneUs = [0, 0, 0];
  let priorControl: Log["controls"][number] | undefined;
  let last: MotionPoint | undefined;
  for (const p of rows) {
    const t = p[0] / 1e6;
    const run = runs.at(-1);
    if (last && run && continuous(last, p)) {
      run.end = t;
      run.num++;
    } else runs.push({ start: t, end: t, num: 1 });
    if (last && located(last) && located(p) && connect(last, p)) {
      const at = zoneOf(last);
      mappedUs += p[0] - last[0];
      zoneUs[at] = (zoneUs[at] ?? 0) + p[0] - last[0];
      if (priorControl) {
        const end = Math.round(priorControl.end * 1e6);
        const kept = Math.max(0, Math.min(end, p[0]) - last[0]);
        heldUs += kept;
        heldZoneUs[at] = (heldZoneUs[at] ?? 0) + kept;
      }
    } else priorControl = undefined;
    last = p;
    if (!located(p)) continue;
    zones[zoneOf(p)].push(p);
    const c = activeControl(log.controls, t);
    if (c?.control === "player" && c.shirt === key) {
      held.push(p);
      if (c !== priorControl) touches.push(p);
      priorControl = c;
    } else priorControl = undefined;
  }
  // Only a personal, jersey-specific cue can be placed on that shirt's line.
  // Team events stay on the game clock even if the skater was out there.
  const decisions = log.entries.flatMap((j) => {
    const p = j.moment?.print;
    if (
      !p ||
      !j.moment ||
      j.moment.scope !== "You" ||
      !Number.isInteger(p.number) ||
      p.number < 0 ||
      p.number > 99 ||
      !validColor(p.color) ||
      printKey(p.number, p.color) !== key
    )
      return [];
    const t = j.moment.decision;
    if (scope && (t < scope.start || t >= scope.end)) return [];
    const dot = observed(rows, t);
    return dot && located(dot) ? [{ dot, j }] : [];
  });
  return {
    /** What the thirds are called, for this viewer. */
    names: endNames(),
    rows,
    dots,
    zones,
    held,
    touches,
    mappedUs,
    heldUs,
    zoneUs,
    heldZoneUs,
    runs,
    decisions,
  };
}
