import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import {
  printKey,
  samePrint,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import { glide } from "./camera-motion";
import type { CameraSample } from "./deck";
import { type Camera, camera, type Lens, type Point, type Pose } from "./lens";
import { across, down, stretchOf } from "./picture";

const center: Point = [0.5, 0.5];
const maxSeconds = 8;
const sampleSeconds = 1 / 5;
export const maxObservationSeconds = 0.3;
export const maxLinkSeconds = 2.6;

// A selection can cross between independently validated parts. A blank,
// legacy-only or ambiguous sample cannot bridge an absence.
function linkedSample(spots: ReplaySpot[]) {
  const ids = new Set<number>();
  let enhanced = false;
  for (const s of spots) {
    if (ids.has(s[0])) return false;
    ids.add(s[0]);
    if (s.length === 12) continue;
    enhanced = true;
    if (
      !Number.isInteger(s[12]) ||
      s[12] < 0 ||
      s[12] > 12 ||
      !Number.isInteger(s[13]) ||
      s[13] < 0 ||
      s[13] > 12 ||
      s[9] !== (s[12] === 1 ? 1 : 0)
    )
      return false;
  }
  return enhanced;
}

// The group camera score is unrelated to the quality of a single mark.
// Uncalibrated maps can follow a visible box only, with no implied ice position.
function measured(spot: ReplaySpot, continuing = false) {
  const [, x, y, w, h, rx, ry, quality] = spot;
  if (
    (quality !== 1 && quality !== 2) ||
    w <= 0 ||
    h <= 0 ||
    x - w / 2 <= 0 ||
    x + w / 2 >= across ||
    y - h <= 0 ||
    y >= down - 1
  )
    return false;
  if (rx === null || ry === null) return rx === null && ry === null;
  // The historical maps use a nominal 200 x 85 ft sheet with 28 ft corners.
  // Leave a two-foot margin when starting. A confirmed return can keep
  // the same skater in frame right up to the boards while still on the sheet.
  return (
    Math.hypot(
      Math.max(0, Math.abs(rx) - 720),
      Math.max(0, Math.abs(ry) - 145),
    ) < (continuing && spot.length === 15 ? 280 : 260)
  );
}

function sustained(spot: ReplaySpot) {
  return (
    spot[7] === 2 &&
    spot[9] === 1 &&
    (spot.length === 12 || spot[12] === 1) &&
    measured(spot)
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
  if (!sustained(spot) || (spot.length === 15 && !linkedSample(spots)))
    return false;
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
function nearest(
  from: ReplaySpot,
  to: ReplaySpot,
  others: ReplaySpot[],
  stretch: number,
) {
  const separation = (spot: ReplaySpot) =>
    Math.hypot(from[1] - spot[1], (from[2] - spot[2]) * stretch);
  const limit = separation(to) + from[4] * stretch * 0.15;
  return others.every((o) => o === to || separation(o) > limit);
}

// Colour and digits can veto a link, never establish one. During a declared
// absence the spot is the last real measurement and must not be drawn.
export type Track = {
  spot: ReplaySpot;
  side: number;
  jersey?: number;
  // Only a color and number observed together can anchor a history choice.
  // Never paint this remembered value over a later picture.
  print?: number;
  hidden?: true;
  missed?: number;
  missedSeconds?: number;
};

export function startTrack(spot: ReplaySpot): Track {
  const track: Track = { spot, side: spot[8] };
  if (spot[14] != null) track.jersey = spot[14];
  if (spot[7] === 2 && spot[14] != null && validColor(spot[8]))
    track.print = printKey(spot[14], spot[8]);
  return track;
}

function plausible(
  previous: ReplaySpot,
  spot: ReplaySpot,
  steps: number,
  stretch: number,
) {
  const [, x, y, w, h, rx, ry] = spot;
  const [, u, v, pw, ph, px, py] = previous;
  // A partially hidden skate makes a far-side box shrink abruptly. At a
  // shallow camera angle even a small foot error projects several feet.
  // Permit bounded extra error only on a reciprocal adjacent measurement,
  // with a stable upper body and the changing extent on the skate end.
  const height = Math.min(h, ph);
  const delta = h - ph;
  const partial =
    steps === 1 &&
    spot.length === 15 &&
    previous.length === 15 &&
    Math.abs(delta) >= height * 0.12 &&
    (y - v) * delta > 0 &&
    Math.hypot(x - u, (y - v - delta * 0.56) * stretch) <=
      height * stretch * 0.68 &&
    Math.abs(y - v - delta) < height * 0.5;
  const footError = partial ? Math.min(84, Math.abs(delta) * stretch * 2.6) : 0;
  // Displacement is bounded per measured interval. A return can change
  // apparent size, but a long absence cannot authorize arbitrary growth.
  return (
    (rx === null) === (px === null) &&
    (ry === null) === (py === null) &&
    (rx === null ||
      ry === null ||
      px === null ||
      py === null ||
      Math.hypot(rx - px, ry - py) <= 72 * steps + footError) &&
    Math.hypot(x - u, (y - v) * stretch) <= height * stretch * 1.15 * steps &&
    Math.max(h, ph) <= height * (steps > 1 ? 2 : partial ? 1.73 : 1.4) &&
    Math.max(w, pw) < Math.min(w, pw) * (steps === 1 ? 2 : 3)
  );
}

function frameInterval(spot: ReplaySpot, elapsed: number) {
  // Allow floating point noise from subtracting game clocks, never a
  // whole extra microsecond between timed observations.
  return (
    elapsed >= 0 &&
    elapsed <=
      (spot.length === 15 ? maxObservationSeconds + 1e-9 : sampleSeconds + 1e-6)
  );
}

export function continueSkater(
  track: Track,
  before: ReplaySpot[],
  spots: ReplaySpot[],
  view: Camera,
  width: number,
  elapsed: number,
): Track | null {
  const { spot: previous, side: priorSide } = track;
  if (!frameInterval(previous, elapsed)) return null;
  const spot = spots.find((s) => s[0] === previous[0]);
  if (previous.length === 15) {
    const prior = before.find((s) => s[0] === previous[0]);
    if (
      !measured(previous, true) ||
      !linkedSample(before) ||
      prior !== (track.hidden ? undefined : previous)
    )
      return null;
    if (before === spots) return track;
    if (!linkedSample(spots)) return null;
    // Each file can validate only its own half of a declared absence.
    // Count each measured interval once, including the return itself.
    const missedSeconds = (track.missedSeconds ?? 0) + elapsed;
    if (missedSeconds > maxLinkSeconds + 1e-9) return null;
    const steps = (track.missed ?? 0) + 1;
    if (!spot) {
      return steps < previous[13]
        ? { ...track, hidden: true, missed: steps, missedSeconds }
        : null;
    }
    // Both ends must name this exact sample, even in a crowd. A rival's
    // proximity, velocity or matching digits never change the selected ID.
    if (
      previous[13] !== steps ||
      spot[12] !== steps ||
      !measured(spot, true) ||
      (spot[14] != null &&
        track.jersey !== undefined &&
        spot[14] !== track.jersey) ||
      !plausible(previous, spot, steps, stretchOf(view.lens))
    )
      return null;
  } else {
    if (spot?.length !== 12 || !isolated(spot, spots, view, width)) return null;
    if (spot === previous) return track;
    if (
      !plausible(previous, spot, 1, stretchOf(view.lens)) ||
      !nearest(previous, spot, spots, stretchOf(view.lens)) ||
      !nearest(spot, previous, before, stretchOf(view.lens))
    )
      return null;
  }
  if (spot[8] && priorSide && spot[8] !== priorSide) return null;
  const next = startTrack(spot);
  next.side ||= priorSide;
  if (track.jersey !== undefined) next.jersey = track.jersey;
  if (track.print !== undefined) next.print = track.print;
  return next;
}

export type Follow = Track & { view: Camera; since: number; velocity?: Pose };

// Pano is a 2:1 texture centered inside the 16:9 player. Offsets are CSS
// pixels from the middle of that texture, never from the enclosing page.
export type PanoTarget = { x: number; y: number; follow: Follow };
export const targetSize = 48;
export const aboveSkates = 8;

// Number selection does not need a finger-sized target on the full rink.
// Still require one distinct, isolated contact in the corrected close-up.
// Never disambiguate two identical jerseys by position, team or history.
export function jerseyTargets(
  lens: Lens,
  spots: ReplaySpot[],
  seconds: number,
  only?: number,
) {
  const choices = new Map<number, Follow>();
  if (!linkedSample(spots)) return choices;
  const seed = camera(lens, [lens[0], lens[1], 46]);
  if (!seed) return choices;
  for (const spot of spots) {
    const number = spot[14];
    if (
      number == null ||
      !Number.isInteger(number) ||
      number < 0 ||
      number > 99 ||
      (only !== undefined && printKey(number, spot[8]) !== only) ||
      !sustained(spot) ||
      spots.some((s) => s !== spot && samePrint(spot, s))
    )
      continue;
    const follow = followCamera(seed, startTrack(spot), seconds, seconds);
    if (follow && isolated(spot, spots, follow.view, 720))
      choices.set(printKey(number, spot[8]), follow);
  }
  return choices;
}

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
  const scale = width / across;
  // The pano is as high as its film: rows by the same scale as columns at 2:1.
  const rise = scale * stretchOf(lens);
  const half = targetSize / 2;
  const bottom = targetSize - aboveSkates;
  const candidates = [];
  for (const spot of spots) {
    if (!sustained(spot)) continue;
    const [, u, v, , h] = spot;
    const x = (u - (across - 1) / 2) * scale;
    const y = (v - (down - 1) / 2) * rise;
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
      const dy = (other[2] - v) * rise;
      if (
        (dx < half + 2 && dy >= -aboveSkates - 4 && dy < bottom + 4) ||
        (dx < 17 + (other[3] * scale) / 2 &&
          dy >= 5 &&
          dy - other[4] * rise < bottom)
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

export function framed(view: Camera | null, spot: ReplaySpot): view is Camera {
  if (!view) return false;
  const [, x, y, , h] = spot;
  const inside = (row: number) =>
    view.project(x, row)?.every((n) => n >= 0.02 && n <= 0.98);
  // Skates can still be visible after the upper body leaves the crop.
  return !!inside(y) && (spot.length === 12 || !!inside(y - h));
}

export function aim(view: Camera, spot: ReplaySpot) {
  const [, x, y, , h] = spot;
  // After a declared gap the measurement may be behind the old view.
  // The source axis can still see the entire recording.
  const { lens } = view;
  const axis = spot.length === 15 ? camera(lens, [lens[0], lens[1], 46]) : view;
  if (!axis) return;
  const body = axis.project(x, y - h * 0.46);
  if (!body) return;
  const [yaw, pitch] = axis.reframe(body, center);
  const fov = Math.max(32, Math.min(58, h * stretchOf(lens) * 0.24));
  // Bound the destination first. Clamping three independent steps against
  // the source edge can otherwise push the selected mark out of view.
  const target = camera(lens, [yaw, pitch, fov]);
  if (framed(target, spot)) return target;
  if (spot.length === 12) return;
  if (framed(view, spot)) return view;
  // A narrow crop can reach the recording's sides. At the upper tilt
  // limit, widening can fit the full measured height instead.
  for (const field of [23, 58, 76, 94]) {
    const candidate = camera(lens, [yaw, pitch, field]);
    if (framed(candidate, spot)) return candidate;
  }
}

// The pan follows its target by about two response times (0.3 s). Aim
// ahead by that much during a rush. Taper the influence of each new
// reading and let a growing box open the shot before it reaches the glass.
// Only uninterrupted links for the selected skater may steer the camera.
function lead(
  view: Camera,
  track: Track,
  target: Pose,
  seconds: number,
  samples: CameraSample[],
): Pose {
  const [yaw, pitch] = target;
  let field = target[2],
    weight = 0.4,
    dx = 0,
    dy = 0;
  let current = track;
  for (let i = 1; i < samples.length; i++) {
    const before = samples[i - 1],
      after = samples[i];
    if (current.spot[13] !== 1 || !before?.tick[4] || !after?.tick[4]) break;
    const next = continueSkater(
      current,
      before.tick[4],
      after.tick[4],
      view,
      720,
      (after.us - before.us) / 1e6,
    );
    if (!next || next.hidden) break;
    const destination = aim(view, next.spot);
    if (!destination) break;
    const dt = after.us / 1e6 - seconds;
    const w = Math.max(0, 1 - Math.abs(dt - 0.3) / 0.4);
    dx += (destination.pose[0] - yaw) * w;
    dy += (destination.pose[1] - pitch) * w;
    weight += w;
    field = Math.max(field, destination.pose[2] - 8 * dt);
    current = next;
  }
  return [yaw + dx / weight, pitch + dy / weight, field];
}

// Move just the lens toward the middle of the measured box. A paused
// selection can reframe the existing texture without an animation loop.
export function followCamera(
  view: Camera,
  track: Track,
  since: number,
  seconds: number,
  elapsed?: number,
  velocity?: Pose,
  samples?: CameraSample[],
): Follow | undefined {
  const { spot } = track;
  if (
    !(since >= 0 && seconds >= since && Number.isFinite(seconds)) ||
    (elapsed !== undefined && !frameInterval(spot, elapsed)) ||
    (spot.length === 15 &&
      seconds === since &&
      (!sustained(spot) || track.hidden)) ||
    (spot.length === 12 && seconds - since >= maxSeconds)
  )
    return;
  if (track.hidden) return { ...track, view, since, velocity: undefined };
  const target = aim(view, spot);
  if (!target) return;
  if (elapsed === undefined) return { ...track, view: target, since };
  const [a, b, c] = view.pose;
  const [yaw, pitch, field] =
    samples && spot.length === 15
      ? lead(view, track, target.pose, seconds, samples)
      : target.pose;
  // Box height changes with a stride or a partial occlusion. Let framing
  // respond to that much more slowly than to movement across the ice.
  const panLimit = Math.min(48, 0.45 * c + 0.8 * Math.abs(yaw - a));
  const [x, dx] = glide(a, yaw, velocity?.[0], elapsed, 0.15, panLimit);
  const [y, dy] = glide(b, pitch, velocity?.[1], elapsed, 0.18, 24);
  const [z, dz] = glide(c, field, velocity?.[2], elapsed, 0.4, 16);
  const next = camera(view.lens, [x, y, z]);
  if (framed(next, spot))
    return { ...track, view: next, since, velocity: [dx, dy, dz] };
  if (spot.length === 12) return;
  // Cut directly to a returning measurement outside the held crop.
  // In continuous motion, pan only as far as needed to retain the mark.
  let corrected = target;
  if (spot[12] === 1) {
    let low = 0,
      high = 1;
    for (let i = 0; i < 6; i++) {
      const t = (low + high) / 2;
      const candidate = camera(view.lens, [
        x + t * (yaw - x),
        y + t * (pitch - y),
        z + t * (field - z),
      ]);
      if (framed(candidate, spot)) {
        high = t;
        corrected = candidate;
      } else low = t;
    }
  }
  return { ...track, view: corrected, since, velocity: undefined };
}
