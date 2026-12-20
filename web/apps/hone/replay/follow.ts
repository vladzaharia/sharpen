import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import {
  printKey,
  samePrint,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import { type Camera, camera, type Lens, type Point } from "./lens";

const center: Point = [0.5, 0.5];
const maxSeconds = 8;
const sampleSeconds = 1 / 5;
export const maxObservationSeconds = 0.3;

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
    x + w / 2 >= 3840 ||
    y - h <= 0 ||
    y >= 1919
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
function nearest(from: ReplaySpot, to: ReplaySpot, others: ReplaySpot[]) {
  const separation = (spot: ReplaySpot) =>
    Math.hypot(from[1] - spot[1], from[2] - spot[2]);
  const limit = separation(to) + from[4] * 0.15;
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

function plausible(previous: ReplaySpot, spot: ReplaySpot, steps: number) {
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
    Math.hypot(x - u, y - v - delta * 0.56) <= height * 0.68 &&
    Math.abs(y - v - delta) < height * 0.5;
  const footError = partial ? Math.min(84, Math.abs(delta) * 2.6) : 0;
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
    Math.hypot(x - u, y - v) <= Math.min(h, ph) * 1.15 * steps &&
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
    if (missedSeconds > 2.6 + 1e-9) return null;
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
      !plausible(previous, spot, steps)
    )
      return null;
  } else {
    if (spot?.length !== 12 || !isolated(spot, spots, view, width)) return null;
    if (spot === previous) return track;
    if (
      !plausible(previous, spot, 1) ||
      !nearest(previous, spot, spots) ||
      !nearest(spot, previous, before)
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

export type Follow = Track & { view: Camera; since: number };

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

function framed(view: Camera | null, spot: ReplaySpot): view is Camera {
  if (!view) return false;
  const [, x, y, , h] = spot;
  const inside = (row: number) =>
    view.project(x, row)?.every((n) => n >= 0.02 && n <= 0.98);
  // Skates can still be visible after the upper body leaves the crop.
  return !!inside(y) && (spot.length === 12 || !!inside(y - h));
}

function aim(view: Camera, spot: ReplaySpot) {
  const [, x, y, , h] = spot;
  // After a declared gap the measurement may be behind the old view.
  // The source axis can still see the entire recording.
  const { lens } = view;
  const axis = spot.length === 15 ? camera(lens, [lens[0], lens[1], 46]) : view;
  if (!axis) return;
  const body = axis.project(x, y - h * 0.46);
  if (!body) return;
  const [yaw, pitch] = axis.reframe(body, center);
  const fov = Math.max(32, Math.min(58, h * 0.24));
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

// Move just the lens toward the middle of the measured box. A paused
// selection can reframe the existing texture without an animation loop.
export function followCamera(
  view: Camera,
  track: Track,
  since: number,
  seconds: number,
  elapsed?: number,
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
  if (track.hidden) return { ...track, view, since };
  const target = aim(view, spot);
  if (!target) return;
  if (elapsed === undefined) return { ...track, view: target, since };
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
  const at = (t: number) =>
    camera(view.lens, [a + t * pan, b + t * tilt, c + t * zoom]);
  const next = at(step);
  if (framed(next, spot)) return { ...track, view: next, since };
  if (spot.length === 12) return;
  // Cut directly to a returning measurement outside the held crop.
  // In continuous motion, pan only as far as needed to retain the mark.
  let corrected = target;
  if (spot[12] === 1) {
    let low = step,
      high = 1;
    for (let i = 0; i < 6; i++) {
      const t = (low + high) / 2;
      const candidate = at(t);
      if (framed(candidate, spot)) {
        high = t;
        corrected = candidate;
      } else low = t;
    }
  }
  return { ...track, view: corrected, since };
}
