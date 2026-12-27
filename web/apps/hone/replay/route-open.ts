import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import {
  printKey,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import type { SkatingRead } from "../../../../src/team/coaching/study-skating";
import type { ReplayReturn } from "../data";
import { jerseyTargets, maxObservationSeconds } from "./follow";
import type { Lens } from "./picture";
import type { Window } from "./timeline";

export type OpeningPath = Pick<
  SkatingRead,
  "at" | "end" | "number" | "color" | "line"
>;

// The bookmark carries intent, never permission or coordinates. Resolve the
// example again from the current viewer's dated, confirmed skating reads.
export function reviewedRoute(
  session: Pick<Scrimmage, "date" | "routes" | "positions"> | undefined,
  number: string | undefined,
  bookmark: ReplayReturn | undefined,
  at: number,
  shift: number | undefined,
  scope: Window | undefined,
) {
  const chart = bookmark?.chart;
  if (
    !session ||
    !bookmark ||
    !chart?.followRoute ||
    bookmark.paused ||
    bookmark.game !== session.date ||
    bookmark.at !== at ||
    shift === undefined ||
    bookmark.shift !== shift ||
    !scope ||
    at < scope.start
  )
    return;
  return [...(session.routes ?? []), ...(session.positions ?? [])].find(
    (r) =>
      String(r.number) === number &&
      validColor(r.color) &&
      printKey(r.number, r.color) === chart.selection &&
      r.shift === shift + 1 &&
      r.at === at &&
      r.end > at &&
      r.end < scope.end,
  );
}

// The first picture may be crowded. Allow the first second of measured
// skating for a clear reading. A position can veto a pick, never resolve
// duplicate sweaters or substitute for a missing number or color.
export function routeTarget(
  route: OpeningPath,
  lens: Lens,
  spots: ReplaySpot[],
  measured: number | undefined,
  seconds: number,
) {
  if (measured === undefined) return;
  const age = Math.round(seconds * 1e6) - measured;
  const elapsed = measured - Math.round(route.at * 1e6);
  if (
    age < 0 ||
    age > maxObservationSeconds * 1e6 ||
    elapsed < 0 ||
    elapsed > 1e6
  )
    return;
  const key = printKey(route.number, route.color);
  const target = jerseyTargets(lens, spots, seconds, key).get(key);
  if (!target) return;
  // Map samples are 100–300 ms apart. Check only positions reachable at
  // this instant, including the exact first point on the opening frame.
  const spot = target.spot;
  for (
    let i = Math.ceil(elapsed / 300_000);
    i <= Math.floor(elapsed / 100_000);
    i++
  ) {
    const point = route.line[i];
    if (point && point[0] === spot[5] && point[1] === spot[6]) return target;
  }
}
