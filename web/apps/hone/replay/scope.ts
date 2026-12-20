import type { MotionPoint } from "../../../../src/team/coaching/replay-motion";
import {
  printColor,
  printLabel,
  printNumber,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import type { ReplayPuckPath } from "../../../../src/team/coaching/replay-puck";
import {
  duringShifts,
  type Log,
  shiftSpans,
  shiftWindow,
  within,
} from "./game-log";
import { beforeAt, observed, visibleEntries } from "./route-data";
import type { Jump, Window } from "./timeline";

// A manual pick or bookmark is never evidence for the report's color.
export function reportLabel(
  number: number,
  grounded?: number,
  comparing?: number,
) {
  const known =
    grounded !== undefined &&
    printNumber(grounded) === number &&
    validColor(printColor(grounded))
      ? grounded
      : undefined;
  if (comparing !== undefined && comparing !== known) return;
  return known === undefined ? `#${number}` : printLabel(known);
}

// The game clock and a study's lead-in stay independent of the list filter.
export function canUseShifts(log: Log, scope?: Window, studying = false) {
  return (
    !scope && !studying && log.shifts.some((j) => shiftWindow(j, Infinity))
  );
}

// The puck belongs to the scene. Cut the tracks at the same clock edges as
// the jersey without suggesting that the selected skater was in control.
export function pathsInView(
  paths: ReplayPuckPath[] | undefined,
  scope?: Window,
  shifts?: Jump[],
  visible?: MotionPoint[],
) {
  if (!paths?.length || (!scope && !shifts && !visible)) return paths;
  const spans = shifts
    ? shiftSpans(shifts)
    : scope
      ? [scope]
      : [{ start: 0, end: Infinity }];
  let i = 0;
  const pieces: ReplayPuckPath[] = [];
  for (const path of paths) {
    let piece: ReplayPuckPath | undefined;
    for (const point of path) {
      let span = spans[i];
      while (span && point[0] >= Math.round(span.end * 1e6)) {
        span = spans[++i];
        piece = undefined;
      }
      if (!span) return pieces;
      if (
        point[0] < Math.round(span.start * 1e6) ||
        (scope &&
          (point[0] < Math.round(scope.start * 1e6) ||
            point[0] >= Math.round(scope.end * 1e6)))
      )
        continue;
      if (visible) {
        const seen = observed(visible, point[0] / 1e6);
        if (!seen || seen[0] < Math.round(span.start * 1e6)) {
          piece = undefined;
          continue;
        }
      }
      if (!piece) {
        piece = [];
        pieces.push(piece);
      }
      piece.push(point);
    }
  }
  return pieces;
}

function shiftPoints(points: MotionPoint[], shifts: Jump[]) {
  const spans = shiftSpans(shifts);
  const rows: MotionPoint[] = [];
  for (const { start, end } of spans) {
    const first = beforeAt(points, Math.round(start * 1e6) - 1) + 1;
    const last = beforeAt(points, Math.round(end * 1e6) - 1);
    for (let i = first; i <= last; i++) {
      const p = points[i];
      if (!p) continue;
      if (i !== first && i !== last) rows.push(p);
      else {
        const edge: MotionPoint = [...p];
        if (i === first) edge[4] = 0;
        if (i === last) edge[5] = 0;
        rows.push(edge);
      }
    }
  }
  return rows;
}

// Derive the chart and its live control key from the same resolved events.
// Never rebuild possession from a subset of clips. That would lose partial
// intervals or restore control that another clip explicitly contradicted.
export function mapReview(
  log: Log,
  points: MotionPoint[] | undefined,
  shirt: number,
  during: boolean,
  visible = false,
  scope?: Window,
) {
  const number = printNumber(shirt);
  const color = printColor(shirt);
  const valid = Number.isInteger(shirt) && validColor(color);
  const candidates =
    visible && points
      ? visibleEntries(within(log, scope), points, shirt, scope)
      : during
        ? duringShifts(log)
        : log.entries;
  const entries = candidates.filter((j) => {
    if (j.control === "player") return valid && j.shirt === shirt;
    if (j.moment?.scope !== "You") return true;
    const p = j.moment.print;
    return valid && p?.number === number && p.color === color;
  });
  const controls: Log["controls"] = [];
  for (const { at, end, control, shirt: key } of entries) {
    if (control && end !== undefined)
      controls.push({ start: at, end, control, shirt: key });
  }
  return {
    points: during && points ? shiftPoints(points, log.shifts) : points,
    log: { ...log, entries, controls, goals: entries.filter((j) => j.goal) },
  };
}
