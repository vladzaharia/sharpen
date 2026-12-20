import type { ReplayTick } from "../../../../src/team/coaching/replay-format";
import { type Camera, camera, type Mark, onPano, type Point } from "./lens";

type Window = { u: number; v: number; zoom: number };
export type PlayCamera = Window & { seconds: number; view: Camera };
const center: Point = [0.5, 0.5];
const wide = { u: 0.5, v: 0.5, zoom: 1 };
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(n, hi));

function maxZoom(field: number) {
  return Math.tan((field * Math.PI) / 360) / Math.tan((40 * Math.PI) / 360);
}

function inside(p: Point | null, margin = 0): p is Point {
  return !!p && p.every((n) => n >= margin && n <= 1 - margin);
}

// The director has already followed the moving group. Work inside that
// view, so a lone skater returning behind the play cannot pull Auto away.
function actionWindow(
  view: Camera,
  tick: ReplayTick,
  keep: Mark[],
  puck?: Point,
): Window {
  const field = view.pose[2];
  if (field <= 40 || !tick[4]?.length) return wide;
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
      keep.push({ x, y }, { x, y: y - height });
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
  const zoom = Math.min(
    1 + 0.65 * support,
    maxZoom(field),
    crossing,
    0.85 / (right - left),
    0.78 / (bottom - top),
  );
  if (zoom <= 1) return wide;
  const offset = Math.min(0.13, (1 - 1 / zoom) / 2);
  const aim = (lo: number, hi: number) =>
    clamp((lo + hi) / 2, 0.5 - offset, 0.5 + offset);
  return { u: aim(left, right), v: aim(top, bottom), zoom };
}

// Smooth just the extra crop. The broadcast pan must not fall behind a
// breakout. Relax the zoom faster than it tightens when the play spreads.
function settle(
  goal: Window,
  previous: PlayCamera | undefined,
  seconds: number,
): Window {
  if (!previous) return goal;
  const dt = seconds - previous.seconds;
  if (dt < 0 || dt > 0.3) return goal;
  const ease = (a: number, b: number, t: number) =>
    a + (b - a) * (1 - Math.exp(-dt / t));
  return {
    u: ease(previous.u, goal.u, 0.36),
    v: ease(previous.v, goal.v, 0.36),
    zoom: ease(
      previous.zoom,
      goal.zoom,
      goal.zoom < previous.zoom ? 0.17 : 0.52,
    ),
  };
}

export function playCamera(
  view: Camera,
  tick: ReplayTick,
  seconds: number,
  puck?: Mark,
  previous?: PlayCamera,
): PlayCamera {
  if (!tick[4]?.length || view.pose[2] <= 40) return { ...wide, view, seconds };
  const point = puck && onPano(puck) ? view.project(puck.x, puck.y) : null;
  const visible = inside(point);
  const keep: Mark[] = [];
  const target = actionWindow(view, tick, keep, visible ? point : undefined);
  const window = { ...settle(target, previous, seconds) };
  // The original lens can tighten faster than the extra crop relaxes.
  window.zoom = Math.min(window.zoom, maxZoom(view.pose[2]));
  // Turning toward a corner changes the perspective. Check the actual
  // projection before drawing and relax once if a helmet or skate would
  // be cut off. Leave a clear border around the measured puck.
  for (let pass = 0; pass < 2 && window.zoom > 1.001; pass++) {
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
    window.zoom *= scale * 0.98;
  }
  return { ...wide, view, seconds };
}
