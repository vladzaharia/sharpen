import type { ReplayTick } from "../../../../src/team/coaching/replay-format";
import { glide } from "./camera-motion";
import type { CameraSample, Preview } from "./deck";
import {
  aim,
  continueSkater,
  followCamera,
  framed,
  maxLinkSeconds,
  maxObservationSeconds,
  type Track,
} from "./follow";
import { lookForJersey, type Selection } from "./jersey-search";
import { camera, type Pose } from "./lens";

// Only lens coordinates can travel back from the preview. The display's
// own observations still have to earn the marker and each new trail.
export type Pan = {
  start: number;
  end: number;
  from: Pose;
  to: Pose;
  entry: Pose;
  exit: Pose;
};
const stopped: Pose = [0, 0, 0];

function endpoint(selected: Selection, samples: CameraSample[]) {
  let track: Track = selected;
  let search = selected.search ? selected : undefined;
  for (let i = 1; i < samples.length; i++) {
    const last = samples[i - 1],
      row = samples[i];
    if (!last?.tick[4] || !row?.tick[4]?.length) return;
    const t = row.us / 1e6;
    if (search) {
      // Run the ordinary three-read, same-sweater rule in isolation.
      // Never return its prospective selection or trail.
      search = lookForJersey(search, row.tick[4], row.us, t, false);
      if (search.search) continue;
      track = search;
    } else {
      // Validate *this* skater's reciprocal link through every missing
      // reading. A connected crowd or a matching number is insufficient.
      const next = continueSkater(
        track,
        last.tick[4],
        row.tick[4],
        selected.view,
        720,
        (row.us - last.us) / 1e6,
      );
      if (!next) return;
      if (next.hidden) {
        track = next;
        continue;
      }
      track = next;
    }
    const to = aim(selected.view, track.spot)?.pose;
    if (!to) return;
    const after = samples[i + 1];
    const dt = after ? (after.us - row.us) / 1e6 : 0;
    const following =
      after?.tick[4] &&
      continueSkater(track, row.tick[4], after.tick[4], selected.view, 720, dt);
    const forward =
      following &&
      !following.hidden &&
      aim(selected.view, following.spot)?.pose;
    const exit: Pose =
      forward && dt > 0
        ? [(forward[0] - to[0]) / dt, (forward[1] - to[1]) / dt, 0]
        : stopped;
    return { to, at: t, exit };
  }
}

function plan(
  active: Selection,
  selected: Selection,
  start: number,
  samples: CameraSample[],
  wide: boolean,
): Pan | undefined {
  const dest = endpoint(selected, samples);
  if (!dest || !(dest.at > start)) return;
  const { at } = dest;
  const to: Pose = [...dest.to],
    exit: Pose = [...dest.exit];
  const from = active.view.pose;
  // Use a short loss to guide the whole move. On a long absence, ease
  // back to a medium shot first. Let the live selection close in.
  if (wide) {
    const field = to[2];
    to[2] = Math.min(from[2], Math.max(52, field));
    exit[2] = Math.max(-12, (field - to[2]) / 1.3);
  }
  const duration = Math.max(
    0.65,
    Math.abs(to[0] - from[0]) / 15,
    Math.abs(to[1] - from[1]) / 10,
    Math.abs(to[2] - from[2]) / 10,
  );
  if (
    wide ? at - start > duration : at - (active.lost ?? start) > maxLinkSeconds
  )
    return;
  return {
    start,
    end: Math.max(at, start + duration),
    from,
    to,
    exit,
    entry: active.velocity ?? stopped,
  };
}

// Monotone cubic Hermite. Preserve the approach and departure directions
// without swinging past either endpoint on a turn or a noisy reading.
function position(pan: Pan, seconds: number) {
  const duration = pan.end - pan.start;
  const t = Math.max(0, Math.min(1, (seconds - pan.start) / duration));
  const pose: Pose = [...pan.from],
    velocity: Pose = [...stopped];
  for (const i of [0, 1, 2] as const) {
    const delta = pan.to[i] - pan.from[i];
    if (!delta) continue;
    const tangent = (speed: number) =>
      Math.max(0, Math.min(2, (speed * duration) / delta));
    const a = tangent(pan.entry[i]),
      b = tangent(pan.exit[i]);
    const c = 3 - 2 * a - b,
      d = a + b - 2;
    pose[i] += delta * t * (a + t * (c + t * d));
    velocity[i] = (delta / duration) * (a + t * (2 * c + 3 * t * d));
  }
  return { pose, velocity };
}

// A distant subject needs a wider view and a slower pan per degree when
// zoomed in. Follow the latest measured target throughout the approach.
function sweep(active: Selection, dt: number, target: Pose) {
  const [a, b, c] = active.view.pose;
  const [x, dx] = glide(
    a,
    target[0],
    active.velocity?.[0],
    dt,
    0.36,
    Math.min(24, c * 0.4),
  );
  const [y, dy] = glide(
    b,
    target[1],
    active.velocity?.[1],
    dt,
    0.36,
    Math.min(16, c * 0.32),
  );
  const [z, dz] = glide(c, target[2], active.velocity?.[2], dt, 0.6, 15);
  const view = camera(active.view.lens, [x, y, z]);
  if (view) return { view, velocity: [dx, dy, dz] as Pose };
}

export function gapCamera(
  active: Selection,
  next: Selection,
  start: number,
  seconds: number,
  tick: ReplayTick,
  preview: Preview,
  skipped: boolean,
): Selection {
  const dt = Math.min(maxObservationSeconds, seconds - start);
  if (!next.hidden) {
    // A late map can put a confirmed return beyond the old picture.
    // Catch up without cutting to it, even across subsequent readings.
    const target = aim(active.view, next.spot);
    if (target) {
      const [x, y, z] = target.pose;
      const distance = Math.abs(x - active.view.pose[0]);
      const far = distance > 6 || Math.abs(y - active.view.pose[1]) > 4;
      if ((active.approaching && far) || !framed(active.view, next.spot)) {
        const move = sweep(active, dt, [
          x,
          y,
          Math.max(z, Math.min(60, distance * 1.6)),
        ]);
        if (move) return { ...next, ...move, approaching: true };
      }
    }
    if (!active.search)
      return active.approaching ? { ...next, approaching: undefined } : next;
    // New print, new line. Continue from the displayed lens.
    const step = followCamera(
      active.view,
      next,
      next.since,
      seconds,
      dt,
      active.velocity,
    );
    return step ? { ...next, view: step.view, velocity: step.velocity } : next;
  }
  const lost = active.lost ?? start;
  const hold = {
    ...next,
    lost,
    pan: undefined,
    velocity: undefined,
    approaching: undefined,
  };
  if (
    seconds <= start ||
    skipped ||
    next.search?.key === null ||
    next.spot.length !== 15
  )
    return hold;
  const wide = !!next.search && seconds - lost > maxLinkSeconds;
  const ongoing = !!active.search === !!next.search ? active.pan : undefined;
  const pan =
    ongoing ??
    plan(
      active,
      next,
      start,
      preview(tick, wide ? 7 : maxLinkSeconds + maxObservationSeconds),
      wide,
    );
  // Once the last known heading is stale, follow the director's play.
  // The chosen sweater stays pinned. No position is inferred for it.
  if (!pan && wide) {
    return { ...hold, ...sweep(active, dt, [tick[0], tick[1], tick[2]]) };
  }
  // Brake the existing pan briefly rather than extrapolating the skater
  // indefinitely while waiting for another trustworthy endpoint.
  if (!pan && next.search && active.velocity && seconds - lost <= 0.55) {
    const dt = seconds - start,
      decay = Math.exp(-dt / 0.14);
    const from = active.view.pose;
    const velocity: Pose = [
      active.velocity[0] * decay,
      active.velocity[1] * decay,
      0,
    ];
    const view = camera(active.view.lens, [
      from[0] + active.velocity[0] * 0.14 * (1 - decay),
      from[1] + active.velocity[1] * 0.14 * (1 - decay),
      from[2],
    ]);
    if (view) return { ...hold, velocity, view };
  }
  if (!pan || seconds >= pan.end) return hold;
  const { pose, velocity } = position(pan, seconds);
  const view = camera(next.view.lens, pose);
  return view ? { ...hold, pan, view, velocity } : hold;
}
