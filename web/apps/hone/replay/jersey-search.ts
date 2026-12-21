import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import {
  continueSkater,
  type Follow,
  jerseyTargets,
  maxObservationSeconds,
} from "./follow";
import type { Pan } from "./gap-camera";
import { extendTrail, type SkateTrail } from "./trail";

type Candidate = {
  at: number;
  since: number;
  row: ReplaySpot[];
  follow: Follow;
  trail: SkateTrail;
};
export type JerseySearch = { key: number | null; candidate?: Candidate };
export type Selection = Follow & {
  trail?: SkateTrail;
  // Only a deliberate, unambiguous number and color selection can restart.
  pinned?: number;
  search?: JerseySearch;
  lost?: number;
  pan?: Pan;
  approaching?: boolean;
};

// The old track is over. Never draw the old marker during a camera move.
// Start a separate line only after multiple fresh readings of the selected
// sweater on one isolated, directly linked track. Never fill the gap.
export function lookForJersey(
  active: Selection,
  spots: ReplaySpot[],
  at: number,
  seconds: number,
  skipped: boolean,
): Selection {
  const key = active.pinned ?? null;
  const hold = (candidate?: Candidate): Selection => ({
    ...active,
    hidden: true,
    trail: undefined,
    search: { key, candidate },
  });
  if (key === null) return hold();
  const previous = skipped ? undefined : active.search?.candidate;
  if (previous?.row === spots) return active;
  const target = jerseyTargets(active.view.lens, spots, seconds, key).get(key);
  if (!target) return hold();
  const step = previous && (at - previous.at) / 1e6;
  const direct =
    previous &&
    step !== undefined &&
    step >= 0.1 &&
    step <= maxObservationSeconds &&
    continueSkater(
      previous.follow,
      previous.row,
      spots,
      previous.follow.view,
      720,
      step,
    )?.spot === target.spot;
  const since = direct ? previous.since : at;
  const trail = extendTrail(
    direct ? previous.trail : [],
    target.spot,
    at,
    seconds,
  );
  if (at - since < 400_000 || trail.length < 3)
    return hold({ at, since, row: spots, follow: target, trail });
  return { ...target, pinned: key, trail };
}
