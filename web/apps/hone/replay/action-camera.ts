import type { ReplayTick } from "../../../../src/team/coaching/replay-format";
import type { ReplayPuckPath } from "../../../../src/team/coaching/replay-puck";
import { glide } from "./camera-motion";
import type { CameraSample, Preview } from "./deck";
import {
  type Camera,
  camera,
  type Mark,
  onPano,
  type Point,
  type Pose,
} from "./lens";
import { measuredPuck } from "./puck-layer";

type Window = { u: number; v: number; zoom: number };
type Goal = Window & { wideIn?: number };
type Motion = Window & { velocity?: Pose };
export type PlayCrop = Motion & { seconds: number };
export type PlayCamera = PlayCrop & { view: Camera };
type Bounds = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  cap: number;
};
const full: Bounds = { left: 0, right: 1, top: 0, bottom: 1, cap: 1 };
const center: Point = [0.5, 0.5];
const wide = { u: 0.5, v: 0.5, zoom: 1 };
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(n, hi));
/** The widest the shot is ever opened to keep the record's puck in it. */
const WIDEST = 94;

function maxZoom(field: number) {
  return Math.tan((field * Math.PI) / 360) / Math.tan((40 * Math.PI) / 360);
}

function inside(p: Point | null, margin = 0): p is Point {
  return !!p && p.every((n) => n >= margin && n <= 1 - margin);
}

// The director has already followed the moving group. Work inside that
// view, so a lone skater returning behind the play cannot pull Auto away.
function measure(
  view: Camera,
  tick: ReplayTick,
  keep: Mark[] | undefined,
  puck?: Point,
): Bounds {
  const field = view.pose[2];
  if (field <= 40 || !tick[4]?.length) return full;
  let left = 0.38,
    right = 0.62,
    top = 0.39,
    bottom = 0.61,
    count = 0;
  for (const spot of tick[4]) {
    const [, x, y, , height, , , quality] = spot;
    if (!quality) continue;
    const skates = view.project(x, y);
    // Let an arriving skater open the shot just before crossing the edge.
    if (!inside(skates, -0.025)) continue;
    const head = view.project(x, y - height);
    if (!inside(head, -0.025)) continue;
    if (inside(skates, 0.025) && inside(head, 0.025))
      keep?.push({ x, y }, { x, y: y - height });
    // Keep room above helmets and below the stick, not just at the rings.
    left = Math.min(left, skates[0], head[0]);
    right = Math.max(right, skates[0], head[0]);
    top = Math.min(top, head[1]);
    bottom = Math.max(bottom, skates[1]);
    count++;
  }
  if (puck) {
    left = Math.min(left, puck[0]);
    right = Math.max(right, puck[0]);
    top = Math.min(top, puck[1]);
    bottom = Math.max(bottom, puck[1]);
  }
  // A moving speck may constrain a supported shot. It is never the
  // evidence for a new shot by itself.
  const support =
    clamp((tick[3] - 20) / 50, 0, 1) * clamp((count - 2) / 3, 0, 1);

  // A wide plan is often a fast crossing of centre ice. Retain its lead
  // room even if only the trailing players have reached this exposure.
  const crossing = 1 + (96 - field) / 30;
  const cap = Math.min(1 + 0.65 * support, maxZoom(field), crossing);
  return { left, right, top, bottom, cap };
}

function include(area: Bounds, other: Bounds, pad = 0) {
  area.left = Math.min(area.left, other.left + pad);
  area.right = Math.max(area.right, other.right - pad);
  area.top = Math.min(area.top, other.top + pad);
  area.bottom = Math.max(area.bottom, other.bottom - pad);
  area.cap = Math.min(area.cap, other.cap + 2.5 * pad);
}

// Project at both ends of the exposure. Between samples the lens moves
// while the observed positions stay put. Cache just the screen bounds.
const bounds = new WeakMap<
  CameraSample,
  {
    lens: Camera["lens"];
    end?: number;
    x?: number;
    y?: number;
    area: Bounds;
  }
>();
function envelope(
  view: Camera,
  sample: CameraSample,
  next?: CameraSample,
  paths?: ReplayPuckPath[],
) {
  const { tick, us } = sample;
  if (!tick[4]?.length) return full;
  const dot =
    paths?.length && tick[4].some((s) => s.length === 15)
      ? measuredPuck(paths, us / 1e6, us).at(-1)
      : undefined;
  const x = dot?.[1],
    y = dot?.[2];
  const cached = bounds.get(sample);
  if (
    cached &&
    cached.lens === view.lens &&
    cached.end === next?.us &&
    cached.x === x &&
    cached.y === y
  )
    return cached.area;
  function at(row: ReplayTick): Bounds {
    const base = camera(view.lens, [row[0], row[1], row[2]]);
    if (!base) return full;
    const q = dot ? base.project(dot[1], dot[2]) : null;
    // A puck just outside the wall can enter as the lens turns.
    if (inside(q, -0.04) && !inside(q, 0.06)) return full;
    return measure(base, tick, undefined, inside(q) ? q : undefined);
  }
  const area = { ...at(tick) };
  if (next) include(area, at(next.tick));
  bounds.set(sample, { lens: view.lens, end: next?.us, x, y, area });
  return area;
}

function actionWindow(
  view: Camera,
  tick: ReplayTick,
  seconds: number,
  keep: Mark[],
  puck?: Point,
  preview?: Preview,
  paths?: ReplayPuckPath[],
): Goal {
  const area = measure(view, tick, keep, puck);
  if (area.cap <= 1) return wide;
  const samples = preview?.(tick, 2.6);
  let wideIn: number | undefined;
  if (samples?.length) {
    // Reserve the entire lane for the next second. Ease in farther edges
    // quadratically so a single new sample can't jerk the zoom open.
    for (const [i, sample] of samples.entries()) {
      const ahead = sample.us / 1e6 - seconds;
      const lead = Math.max(0, ahead - 1.1);
      const box = envelope(view, sample, samples[i + 1], paths);
      include(area, box, 0.2 * lead * lead);
      if (
        box.cap <= 1 ||
        box.right - box.left >= 0.9 ||
        box.bottom - box.top >= 0.83
      )
        wideIn ??= ahead;
    }
  }
  const { left, right, top, bottom, cap } = area;
  // The envelope already includes motion. A single frame needs more room.
  const zoom = Math.min(
    cap,
    (samples?.length ? 0.9 : 0.85) / (right - left),
    (samples?.length ? 0.83 : 0.78) / (bottom - top),
  );
  if (zoom <= 1) return { ...wide, wideIn };
  const offset = Math.min(0.13, (1 - 1 / zoom) / 2);
  const aim = (lo: number, hi: number) =>
    clamp((lo + hi) / 2, 0.5 - offset, 0.5 + offset);
  return { u: aim(left, right), v: aim(top, bottom), zoom };
}

/** The shot opened, and then turned, until a place outside the director's
 * view is in it. `q` is that place in the director's view. */
function reach(view: Camera, [a, b]: Point): Goal {
  const span = (n: number) => Math.max(0.9, n) - Math.min(0.1, n);
  const zoom = clamp(0.8 / Math.max(span(a), span(b)), opened(view), 1);
  const aim = (n: number) => {
    const middle = (Math.min(0.1, n) + Math.max(0.9, n)) / 2;
    return clamp(middle, n - 0.4 / zoom, n + 0.4 / zoom);
  };
  // Gone after at once: a pass does not wait for the camera.
  return { u: aim(a), v: aim(b), zoom, wideIn: 0.2 };
}

/** The zoom that opens the director's shot as far as it goes. */
const opened = (view: Camera) =>
  Math.min(
    1,
    Math.tan((view.pose[2] * Math.PI) / 360) /
      Math.tan((WIDEST * Math.PI) / 360),
  );

/** The turn toward a place too far round to be measured in this view. */
function swing(view: Camera, puck: Mark): Goal {
  const zoom = opened(view);
  for (const u of [1.2, -0.2, 1.8, -0.8, 2.6, -1.6, 4, -3, 7, -6]) {
    const turned = camera(view.lens, view.reframe([u, 0.5], center, zoom));
    if (turned && inside(turned.project(puck.x, puck.y), 0.05))
      return { u, v: 0.5, zoom, wideIn: 0.2 };
  }
  return wide;
}

// Stabilize only the extra crop. Keep the director's breakout pan intact.
function settle(
  goal: Goal,
  previous: PlayCrop | undefined,
  seconds: number,
): Motion {
  if (!previous) return goal;
  const us = Math.round(seconds * 1e6) - Math.round(previous.seconds * 1e6);
  if (us < 0 || us > 300_000) return goal;
  const dt = us / 1e6;
  // Finish opening before the edge arrives. A fixed response alone leaves
  // a residual zoom for the safety check to remove in a single picture.
  const response =
    goal.wideIn === undefined ? 0.35 : clamp(goal.wideIn / 2, 0.08, 0.35);
  const [u, du] = glide(
    previous.u,
    goal.u,
    previous.velocity?.[0],
    dt,
    response,
  );
  const [v, dv] = glide(
    previous.v,
    goal.v,
    previous.velocity?.[1],
    dt,
    response,
  );
  const [zoom, dz] = glide(
    previous.zoom,
    goal.zoom,
    previous.velocity?.[2],
    dt,
    response,
  );
  return { u, v, zoom, velocity: [du, dv, dz] };
}

export function playCamera(
  view: Camera,
  tick: ReplayTick,
  seconds: number,
  puck?: Mark,
  previous?: PlayCrop,
  preview?: Preview,
  paths?: ReplayPuckPath[],
  /** The puck as the game's record has it: it is never left out of the shot. */
  own?: Mark,
): PlayCamera {
  const shown = own && onPano(own) ? own : undefined;
  const there = shown ? view.project(shown.x, shown.y) : null;
  // Behind the lens there is nothing to measure: the shot swings round.
  const lost = !!shown && !inside(there, 0.1);
  // With the record's puck, a turned shot comes back calmly all the same.
  const back = own && previous;
  if (!lost && !back && (!tick[4]?.length || view.pose[2] <= 40))
    return { ...wide, view, seconds };
  puck ??= own;
  const point = puck && onPano(puck) ? view.project(puck.x, puck.y) : null;
  const visible = inside(point);
  const keep: Mark[] = [];
  const target = lost
    ? there
      ? reach(view, there)
      : swing(view, shown)
    : actionWindow(
        view,
        tick,
        seconds,
        keep,
        visible ? point : undefined,
        preview,
        paths,
      );
  const window = { ...settle(target, previous, seconds) };
  // The original lens can tighten faster than the extra crop relaxes.
  window.zoom = Math.min(window.zoom, maxZoom(view.pose[2]));
  // At high frame rates the first step in from wide can be tiny. Keep
  // the velocity so the following pictures can finish the move.
  if (window.zoom <= 1.000001) {
    const off = Math.max(
      Math.abs(window.u - 0.5),
      Math.abs(window.v - 0.5),
      1 - window.zoom,
    );
    // Opened or turned for the puck, and on the way there or back.
    const out =
      off > 0.0005
        ? camera(
            view.lens,
            view.reframe([window.u, window.v], center, window.zoom),
          )
        : null;
    return { ...window, view: out ?? view, seconds };
  }
  // Turning toward a corner changes the perspective. Check the actual
  // projection before drawing and relax once if a helmet or skate would
  // be cut off. Leave a clear border around the measured puck.
  for (let pass = 0; pass < 2 && window.zoom > 1; pass++) {
    const closer = camera(
      view.lens,
      view.reframe([window.u, window.v], center, window.zoom),
    );
    if (!closer) break;
    let scale = 1;
    const include = ({ x, y }: Mark, half: number) => {
      const p = closer.project(x, y);
      if (!p) {
        scale = 0;
        return;
      }
      const edge = Math.max(Math.abs(p[0] - 0.5), Math.abs(p[1] - 0.5));
      if (edge > half) scale = Math.min(scale, half / edge);
    };
    if (puck && visible) include(puck, 0.46);
    for (const mark of keep) include(mark, 0.49);
    if (scale === 1) return { ...window, view: closer, seconds };
    // The point already has a margin. Leave only rounding headroom
    // here to avoid a second, visible zoom step at the boundary.
    window.zoom *= scale * 0.999;
    if (window.velocity) window.velocity[2] = Math.min(0, window.velocity[2]);
  }
  return { ...wide, view, seconds };
}
