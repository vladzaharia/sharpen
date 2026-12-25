import type {
  SentHead,
  XY,
} from "../../../../../src/team/coaching/record/form";
import type { Camera as Lens } from "../lens";

// Where the 3D view looks from. World axes are feet: x along the rink from
// centre ice, y up, z toward the boards on the camera's side.
export type V3 = [number, number, number];
export type View = {
  pos: V3;
  right: V3;
  up: V3;
  back: V3;
  /** Vertical, degrees. */
  fov: number;
};
export type Orbit = { yaw: number; tilt: number; zoom: number };
export type Sheet = { length: number; width: number };

export const HOME: Orbit = { yaw: 0, tilt: 0, zoom: 1 };
const RAD = Math.PI / 180;
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const times = (a: V3, n: number): V3 => [a[0] * n, a[1] * n, a[2] * n];
const unit = (a: V3) => times(a, 1 / Math.hypot(...a));
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export const ofRink = ([x, y]: XY, rink: Sheet, up = 0): V3 => [
  x - rink.length / 2,
  up,
  rink.width / 2 - y,
];
export const toRink = (p: V3, rink: Sheet): XY => [
  p[0] + rink.length / 2,
  rink.width / 2 - p[2],
];

// The record's camera turns as yaw, then pitch, then roll, in axes of x along
// the rink, down and depth. A negative pitch looks down.
function turned([x, y, z]: V3, cam: SentHead["cam"]): V3 {
  const [r, p, a] = [cam.roll, cam.pitch, cam.yaw];
  const rx = Math.cos(r) * x - Math.sin(r) * y;
  const ry = Math.sin(r) * x + Math.cos(r) * y;
  const py = Math.cos(p) * ry - Math.sin(p) * z;
  const pz = Math.sin(p) * ry + Math.cos(p) * z;
  const out: V3 = [
    Math.cos(a) * rx + Math.sin(a) * pz,
    py,
    -Math.sin(a) * rx + Math.cos(a) * pz,
  ];
  return [out[0], -out[1], -out[2]];
}

export function camPlace(head: SentHead): V3 {
  const [x, y, height] = head.cam.at;
  return ofRink([x, y], head.rink, height);
}

/** A ray of the film's panorama, in the camera's own axes. */
const ray = ([U, V]: [number, number]): V3 => {
  const lon = (U - 0.5) * Math.PI;
  const lat = ((V - 0.5) * Math.PI) / 2;
  return [
    Math.sin(lon) * Math.cos(lat),
    Math.sin(lat),
    Math.cos(lon) * Math.cos(lat),
  ];
};

/**
 * Exactly the film's picture, so the drawing lies on it. The width of the film
 * is kept, whatever the shape of the box.
 */
export function filmView(head: SentHead, film: Lens, aspect: number): View {
  const f = ray(film.uv(0.5, 0.5));
  const edge = (u: number, v: number) => {
    const d = ray(film.uv(u, v));
    return sub(times(d, 1 / dot(d, f)), f);
  };
  const across = edge(1, 0.5);
  const half = Math.hypot(...across);
  const right = unit(turned(across, head.cam));
  const back = unit(times(turned(f, head.cam), -1));
  return {
    pos: camPlace(head),
    right,
    up: cross(back, right),
    back,
    fov: (2 * Math.atan(half / aspect)) / RAD,
  };
}

/** From the camera's place toward a point, level. */
export function aimed(pos: V3, at: V3, fov: number): View {
  const back = unit(sub(pos, at));
  const right = unit(cross([0, 1, 0], back));
  return { pos, right, up: cross(back, right), back, fov };
}

/** Without the film's own picture: from the camera's place toward the play. */
export function homeView(head: SentHead, at: XY, aspect: number): View {
  const wide = (aspect > 1 ? 62 : 44) * RAD;
  return aimed(
    camPlace(head),
    ofRink(at, head.rink, 2),
    (2 * Math.atan(Math.tan(wide / 2) / aspect)) / RAD,
  );
}

/** The whole rink from straight above, the camera's side at the bottom. */
export function topView(rink: Sheet, aspect: number): View {
  const fov = 30;
  const half = Math.tan((fov / 2) * RAD);
  const height = Math.max(
    (rink.width / 2 + 4) / half,
    (rink.length / 2 + 4) / (half * aspect),
  );
  return {
    pos: [0, height, 0],
    right: [1, 0, 0],
    up: [0, 0, -1],
    back: [0, 1, 0],
    fov,
  };
}

/** Where the middle of the picture meets the ice. */
export function onIce(view: View, rink: Sheet): XY {
  const t = view.back[1] > 0.01 ? view.pos[1] / view.back[1] : 60;
  const [x, y] = toRink(sub(view.pos, times(view.back, t)), rink);
  return [clamp(x, 0, rink.length), clamp(y, 0, rink.width)];
}

function about(v: V3, axis: V3, angle: number): V3 {
  const c = Math.cos(angle);
  return add(
    add(times(v, c), times(cross(axis, v), Math.sin(angle))),
    times(axis, dot(axis, v) * (1 - c)),
  );
}

const LOW = 6 * RAD;
const HIGH = 84 * RAD;

/** Turned about a point of the ice, tilted and brought nearer. */
export function orbit(base: View, pivot: V3, o: Orbit): View {
  if (!o.yaw && !o.tilt && o.zoom === 1) return base;
  const from = sub(base.pos, pivot);
  const now = Math.asin(from[1] / Math.hypot(...from));
  const tilt = o.tilt
    ? clamp(now + o.tilt, Math.min(LOW, now), Math.max(HIGH, now)) - now
    : 0;
  const move = (v: V3) => about(about(v, base.right, -tilt), [0, 1, 0], o.yaw);
  return {
    pos: add(pivot, times(move(from), 1 / o.zoom)),
    right: move(base.right),
    up: move(base.up),
    back: move(base.back),
    fov: base.fov,
  };
}

/** Where a place in the world falls in the picture, 0 to 1 from the top left. */
export function project(
  view: View,
  aspect: number,
  place: V3,
): [number, number] | null {
  const d = sub(place, view.pos);
  const depth = -dot(d, view.back);
  if (depth <= 0.1) return null;
  const b = Math.tan((view.fov / 2) * RAD);
  return [
    0.5 + dot(d, view.right) / (2 * b * aspect * depth),
    0.5 - dot(d, view.up) / (2 * b * depth),
  ];
}
