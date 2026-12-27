import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import { maxObservationSeconds } from "./follow";

const windowUs = 6_000_000;
type Sample = { at: number; spot: ReplaySpot };
export type SkateTrail = readonly Sample[];

// The caller has already checked the entire follow path, including any
// skipped pictures. The line is stricter than the camera. A declared return,
// weak mark or change of visible print cannot connect two stretches.
export function extendTrail(
  trail: SkateTrail,
  spot: ReplaySpot | undefined,
  at: number | undefined,
  seconds?: number,
): SkateTrail {
  if (
    spot?.length !== 15 ||
    spot[7] !== 2 ||
    spot[9] !== 1 ||
    spot[12] !== 1 ||
    at === undefined ||
    !Number.isSafeInteger(at) ||
    at < 0
  )
    return [];
  if (seconds !== undefined) {
    const age = Math.round(seconds * 1e6) - at;
    if (!(age >= 0 && age <= maxObservationSeconds * 1e6)) return [];
  }
  const last = trail.at(-1);
  const sample = { spot, at };
  if (!last) return [sample];
  // The same measured array can back several decoded pictures and redraws.
  if (last.spot === spot) return last.at === at ? trail : [];
  if (at - last.at < 100_000 || at - last.at > maxObservationSeconds * 1e6)
    return [];
  if (
    last.spot[13] !== 1 ||
    last.spot[0] !== spot[0] ||
    last.spot[8] !== spot[8] ||
    last.spot[14] !== spot[14]
  )
    return [sample];
  return [...trail.filter((p) => at - p.at <= windowUs), sample];
}
