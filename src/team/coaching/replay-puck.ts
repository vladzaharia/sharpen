import type { ReplayManifest } from "./replay-format";
import { onSheet } from "./replay-motion";

// A candidate is a short run of isolated moving spots. A path has no
// jersey, team, controller, outcome or implied continuation at either end.
export type ReplayPuckPoint = [
  us: number,
  x: number,
  y: number,
  rx: number,
  ry: number,
];
export type ReplayPuckPath = ReplayPuckPoint[];
export const puckBytes = 192 * 1024;

// From one look to the next, at five looks a second or 3.75.
const steps = [200000, 266667];

export function validPuckPaths(
  value: unknown,
  index: ReplayManifest,
): value is ReplayPuckPath[] {
  if (!Array.isArray(value) || value.length > 512 || !index.lens) return false;
  let last = -1;
  let count = 0;
  let part = 0;
  for (const path of value) {
    if (!Array.isArray(path) || path.length < 5 || path.length > 168)
      return false;
    count += path.length;
    if (count > 4096) return false;
    let previous = -1;
    for (const dot of path) {
      if (
        !Array.isArray(dot) ||
        dot.length !== 5 ||
        !dot.every(Number.isSafeInteger)
      )
        return false;
      const [us, x, y, rx, ry] = dot;
      if (
        us <= last ||
        us >= Math.round(index.seconds * 1e6) ||
        x < 0 ||
        x >= 3840 ||
        y < 0 ||
        y >= 1920 ||
        !onSheet(rx, ry) ||
        (previous !== -1 &&
          !steps.some((step) => Math.abs(us - last - step) <= 2000))
      )
        return false;
      // A path can cross part boundaries but cannot skip over even a short
      // missing or uncalibrated piece between consecutive measurements.
      let span = index.parts[part];
      while (span && us >= Math.round((span.start + span.seconds) * 1e6)) {
        const end = Math.round((span.start + span.seconds) * 1e6);
        span = index.parts[++part];
        if (
          previous !== -1 &&
          (!span || span.plain || Math.round(span.start * 1e6) !== end)
        )
          return false;
      }
      if (!span || span.plain || us < Math.round(span.start * 1e6))
        return false;
      last = previous = us;
    }
  }
  return true;
}

// Search the measured game clock, independent of the display frame rate.
// The next path never extends this one. No interpolated or forecast pixels.
export function puckTrailAt(
  paths: ReplayPuckPath[],
  seconds: number,
): ReplayPuckPath {
  if (!Number.isFinite(seconds)) return [];
  const us = Math.round(seconds * 1e6);
  let a = 0,
    b = paths.length;
  while (a < b) {
    const i = (a + b) >>> 1;
    if ((paths[i]?.[0]?.[0] ?? Infinity) <= us) a = i + 1;
    else b = i;
  }
  const path = paths[a - 1];
  if (!path) return [];
  let i = path.length - 1;
  while (i >= 0 && (path[i]?.[0] ?? Infinity) > us) i--;
  const point = path[i];
  // A spot stays until the next look: longer on a path of looks further apart.
  const hold =
    (path[1]?.[0] ?? 0) - (path[0]?.[0] ?? 0) > 230000 ? 270000 : 200000;
  if (!point || us - point[0] >= hold) return [];
  let start = i;
  while (start > 0 && (path[start - 1]?.[0] ?? -Infinity) >= us - 1200000)
    start--;
  return path.slice(start, i + 1);
}
