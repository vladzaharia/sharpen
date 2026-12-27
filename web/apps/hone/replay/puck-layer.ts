import {
  puckTrailAt,
  type ReplayPuckPath,
} from "../../../../src/team/coaching/replay-puck";

// A seek can request a later time than the picture the decoder presents.
// The newest dot must belong to the measured map on that very picture.
export function measuredPuck(
  paths: ReplayPuckPath[],
  seconds: number,
  observed: number | undefined,
): ReplayPuckPath {
  if (observed === undefined) return [];
  const trail = puckTrailAt(paths, seconds);
  if (trail.at(-1)?.[0] !== observed) return [];
  return trail;
}
