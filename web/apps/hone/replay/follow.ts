import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import { type Camera, camera, type Lens, type Point } from "./lens";

const center: Point = [0.5, 0.5];
const maxSeconds = 8;
const sampleSeconds = 1 / 5;

// The group camera score is unrelated to the quality of a single mark.
// Uncalibrated maps can follow a visible box only, with no implied ice position.
function sustained(spot: ReplaySpot) {
  const [, x, y, w, h, rx, ry, quality, , link] = spot;
  if (
    quality !== 2 ||
    link !== 1 ||
    w <= 0 ||
    h <= 0 ||
    x - w / 2 <= 0 ||
    x + w / 2 >= 3840 ||
    y - h <= 0 ||
    y >= 1919
  )
    return false;
  if (rx === null || ry === null) return rx === null && ry === null;
  // The historical maps use a nominal 200 x 85 ft sheet with 28 ft corners.
  // Leave a two-foot margin for uncertain contacts by the boards.
  return (
    Math.hypot(
      Math.max(0, Math.abs(rx) - 720),
      Math.max(0, Math.abs(ry) - 145),
    ) < 260
  );
}

function distance(a: Point, b: Point, width: number) {
  return Math.hypot(a[0] - b[0], ((a[1] - b[1]) * 9) / 16) * width;
}

function isolated(
  spot: ReplaySpot,
  spots: ReplaySpot[],
  view: Camera,
  width: number,
) {
  if (!sustained(spot)) return false;
  const [id, x, y, w, h] = spot;
  const p = view.project(x, y);
  if (!p?.every((n) => n >= 0.02 && n <= 0.98)) return false;
  // Even a contact too brief to draw can make a visible track ambiguous.
  for (const other of spots) {
    if (other === spot) continue;
    const [key, u, v, ow, oh] = other;
    if (
      id === key ||
      (Math.abs(x - u) < (w + ow) / 2 && y > v - oh && v > y - h)
    )
      return false;
    const q = view.project(u, v);
    // Keep the outer selection ring clear of even a neighboring outline.
    if (q && distance(p, q, width) < Math.max(28, Math.min(45, width / 25)))
      return false;
  }
  return true;
}

// Undefined leaves a blank tap available for panning. A refused mark is
// deliberately inert, so a close pair cannot move the camera by accident.
export function pickSkater(
  view: Camera,
  spots: ReplaySpot[],
  width: number,
  point?: Point,
): ReplaySpot | null | undefined {
  if (!(width > 0)) return;
  const radius = point ? Math.max(16, Math.min(26, width / 50)) : width * 0.11;
  let first: ReplaySpot | undefined;
  let best = Infinity,
    second = Infinity;
  for (const spot of spots) {
    if (!spot[7] || !spot[3] || !spot[4]) continue;
    const p = view.project(spot[1], spot[2]);
    if (!p?.every((n) => n >= 0 && n <= 1)) continue;
    const d = distance(point ?? center, p, width);
    if (d < best) {
      second = best;
      first = spot;
      best = d;
    } else second = Math.min(second, d);
  }
  if (!first || best > radius) return;
  return second - best >= Math.max(8, best * 0.5) &&
    isolated(first, spots, view, width)
    ? first
    : null;
}

// Reject a possible exchange between samples in either direction. Never
// substitute a nearer contact when this particular local track disappears.
function nearest(from: ReplaySpot, to: ReplaySpot, others: ReplaySpot[]) {
  const separation = (spot: ReplaySpot) =>
    Math.hypot(from[1] - spot[1], from[2] - spot[2]);
  const limit = separation(to) + from[4] * 0.15;
  return others.every((o) => o === to || separation(o) > limit);
}

// The selection remembers a side even when the next measurement is neutral.
// Keep the original spot for drawing, hit testing and nearest-neighbor checks.
export type Track = { spot: ReplaySpot; side: number };

export function startTrack(spot: ReplaySpot): Track {
  return { spot, side: spot[8] };
}

export function continueSkater(
  track: Track,
  before: ReplaySpot[],
  spots: ReplaySpot[],
  view: Camera,
  width: number,
  elapsed: number,
): Track | null {
  if (!(elapsed >= 0 && elapsed <= sampleSeconds + 1e-6)) return null;
  const { spot: previous, side: priorSide } = track;
  const spot = spots.find((s) => s[0] === previous[0]);
  if (!spot || !isolated(spot, spots, view, width)) return null;
  if (spot === previous) return track;
  const [, x, y, w, h, rx, ry, , side] = spot;
  const [, u, v, pw, ph, px, py] = previous;
  if (
    (rx === null) !== (px === null) ||
    (ry === null) !== (py === null) ||
    (side && priorSide && side !== priorSide) ||
    (rx !== null &&
      ry !== null &&
      px !== null &&
      py !== null &&
      Math.hypot(rx - px, ry - py) > 72) ||
    Math.hypot(x - u, y - v) > Math.min(h, ph) * 1.15 ||
    Math.max(h, ph) > Math.min(h, ph) * 1.4 ||
    Math.max(w, pw) >= Math.min(w, pw) * 2 ||
    !nearest(previous, spot, spots) ||
    !nearest(spot, previous, before)
  )
    return null;
  return { spot, side: side || priorSide };
}

export type Follow = Track & { view: Camera; since: number };

// Pano is a 2:1 texture centered inside the 16:9 player. Offsets are CSS
// pixels from the middle of that texture, never from the enclosing page.
export type PanoTarget = { x: number; y: number; follow: Follow };
export const targetSize = 48;
export const aboveSkates = 8;

export function panoTargets(
  lens: Lens,
  spots: ReplaySpot[],
  width: number,
  seconds: number,
): PanoTarget[] {
  const targets: PanoTarget[] = [];
  if (!Number.isFinite(width) || width <= 0) return targets;
  // Start from the lens axis. The selected player can be entirely behind
  // the current Auto camera, even when well inside the recording.
  const seed = camera(lens, [lens[0], lens[1], 46]);
  if (!seed) return targets;
  const scale = width / 3840;
  const half = targetSize / 2;
  const bottom = targetSize - aboveSkates;
  const candidates = [];
  for (const spot of spots) {
    if (!sustained(spot)) continue;
    const [, u, v, , h] = spot;
    const x = (u - 1919.5) * scale;
    const y = (v - 959.5) * scale;
    const top = y + (width * 9) / 32 - aboveSkates;
    if (
      Math.abs(x) + half + 2 > width / 2 ||
      top < 2 ||
      top + targetSize + 2 > (width * 9) / 16 ||
      (top < 60 && x + width / 2 - half < 60)
    )
      continue;
    const follow = followCamera(seed, startTrack(spot), seconds, seconds);
    if (
      !follow ||
      !isolated(spot, spots, follow.view, width) ||
      !follow.view.project(u, v - h)?.every((n) => n >= 0.02 && n <= 0.98)
    )
      continue;
    // The hit area includes the measured contact and the zoom control
    // just below it. Keep other contacts and bodies out of the way.
    let clearance = Infinity;
    for (const other of spots) {
      if (other === spot) continue;
      const dx = Math.abs(other[1] - u) * scale;
      const dy = (other[2] - v) * scale;
      if (
        (dx < half + 2 && dy >= -aboveSkates - 4 && dy < bottom + 4) ||
        (dx < 17 + (other[3] * scale) / 2 &&
          dy >= 5 &&
          dy - other[4] * scale < bottom)
      ) {
        clearance = 0;
        break;
      }
      clearance = Math.min(clearance, Math.hypot(dx, dy));
    }
    if (clearance >= 20) candidates.push({ x, y, follow, clearance });
  }
  // Give the clearest marks priority when two hit areas would overlap.
  candidates.sort(
    (a, b) => b.clearance - a.clearance || a.x - b.x || a.y - b.y,
  );
  for (const target of candidates) {
    if (
      !targets.some(
        ({ x, y }) =>
          Math.abs(x - target.x) < targetSize + 2 &&
          Math.abs(y - target.y) < targetSize + 2,
      )
    )
      targets.push(target);
  }
  return targets.sort((a, b) => a.x - b.x || a.y - b.y);
}

// Move just the lens toward the middle of the measured box. A paused
// selection can reframe the existing texture without an animation loop.
export function followCamera(
  view: Camera,
  { spot, side }: Track,
  since: number,
  seconds: number,
  elapsed?: number,
): Follow | undefined {
  if (seconds - since >= maxSeconds) return;
  const [, x, y, , h] = spot;
  const body = view.project(x, y - h * 0.46);
  if (!body) return;
  const [yaw, pitch] = view.reframe(body, center);
  const fov = Math.max(32, Math.min(58, h * 0.24));
  // Bound the destination first. Clamping three independent steps against
  // the source edge can otherwise push the selected mark out of view.
  const target = camera(view.lens, [yaw, pitch, fov]);
  if (!target?.project(x, y)?.every((n) => n >= 0.02 && n <= 0.98)) return;
  if (elapsed === undefined) return { spot, side, view: target, since };
  const [a, b, c] = view.pose;
  const pan = target.pose[0] - a;
  const tilt = target.pose[1] - b;
  const zoom = target.pose[2] - c;
  const duration = Math.max(
    Math.abs(pan) / 48,
    Math.abs(tilt) / 24,
    Math.abs(zoom) / 36,
  );
  const step = Math.min(
    1 - Math.exp(-elapsed * 6),
    duration ? elapsed / duration : 1,
  );
  const next = camera(view.lens, [
    a + step * pan,
    b + step * tilt,
    c + step * zoom,
  ]);
  if (!next?.project(x, y)?.every((n) => n >= 0.02 && n <= 0.98)) return;
  return { spot, side, view: next, since };
}
