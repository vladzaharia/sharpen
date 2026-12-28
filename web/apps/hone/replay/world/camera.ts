import type {
  SentHead,
  XY,
} from "../../../../../src/team/coaching/record/form";
import type { ReplayView } from "../../../../../src/team/coaching/replay-format";
import type { Camera as Lens } from "../lens";
import { spanOf } from "../picture";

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
const ray = ([U, V]: [number, number], [wide, high]: ReplayView): V3 => {
  const lon = (U - 0.5) * wide * RAD;
  const lat = (V - 0.5) * high * RAD;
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
  const span = spanOf(film.lens);
  const f = ray(film.uv(0.5, 0.5), span);
  const edge = (u: number, v: number) => {
    const d = ray(film.uv(u, v), span);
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

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Radius of the rink's corners, in feet. */
export const CORNER = 28;
/** The boards' height: what stands above them is the hall's black. */
const BOARDS = 4;

/** Whether the picture shows ice or boards along this way from this place. */
export function onSheet(pos: V3, way: V3, rink: Sheet): boolean {
  const half = [rink.length / 2, rink.width / 2] as const;
  const straight = [half[0] - CORNER, half[1] - CORNER] as const;
  if (way[1] < 0) {
    const t = -pos[1] / way[1];
    const x = Math.abs(pos[0] + way[0] * t);
    const z = Math.abs(pos[2] + way[2] * t);
    if (
      x <= half[0] &&
      z <= half[1] &&
      (x <= straight[0] ||
        z <= straight[1] ||
        Math.hypot(x - straight[0], z - straight[1]) <= CORNER)
    )
      return true;
  }
  // The boards are seen from inside only: where the way leaves the rink.
  let out = Number.POSITIVE_INFINITY;
  for (const [axis, side] of [
    [0, half[0]],
    [2, half[1]],
  ] as const)
    if (way[axis])
      out = Math.min(
        out,
        (Math.sign(way[axis]) * side - pos[axis]) / way[axis],
      );
  if (!Number.isFinite(out)) return false;
  const [x, z] = [pos[0] + way[0] * out, pos[2] + way[2] * out];
  if (Math.abs(x) > straight[0] && Math.abs(z) > straight[1]) {
    const u = pos[0] - Math.sign(x) * straight[0];
    const v = pos[2] - Math.sign(z) * straight[1];
    const a = way[0] ** 2 + way[2] ** 2;
    const b = u * way[0] + v * way[2];
    const root = b * b - a * (u * u + v * v - CORNER ** 2);
    if (root < 0) return false;
    out = (-b + Math.sqrt(root)) / a;
  }
  const y = pos[1] + way[1] * out;
  return out > 0 && y >= 0 && y <= BOARDS;
}

const GRID = 16;
/** How much of the picture is ice or boards, and how much of each half is not. */
export function filled(view: View, aspect: number, rink: Sheet) {
  const half = Math.tan((view.fov / 2) * RAD);
  let [top, bottom] = [0, 0];
  for (let row = 0; row < GRID; row++)
    for (let column = 0; column < GRID; column++) {
      const u = (((column + 0.5) / GRID) * 2 - 1) * half * aspect;
      const v = (1 - ((row + 0.5) / GRID) * 2) * half;
      const way = add(
        times(view.back, -1),
        add(times(view.right, u), times(view.up, v)),
      );
      if (!onSheet(view.pos, way, rink)) continue;
      if (row < GRID / 2) top++;
      else bottom++;
    }
  const each = (GRID * GRID) / 2;
  return {
    share: (top + bottom) / (2 * each),
    emptyTop: 1 - top / each,
    emptyBottom: 1 - bottom / each,
  };
}

/** The share of the picture that is ice or boards, when nearly all of it. */
const FULL = 0.92;
/** The widest the picture opens: the tangent of half its height. */
const WIDEST = 1.6;
const STEEP = 65 * RAD;
const OVER = 88 * RAD;
/** As low and as far off as the view goes, behind the end. */
const FLAT = 12 * RAD;
const LONG = 500;

/**
 * The players near enough that they fill the picture, seen from as near the
 * film camera's place as the picture's shape allows. Where much of the picture
 * would be black, the view climbs. If that is not enough it goes on to nearly
 * overhead (a wide picture), or round behind the end of the rink and far back
 * with a long lens (a squarish or tall one).
 */
export function framed(
  camera: V3,
  players: V3[],
  rink: Sheet,
  aspect: number,
): View {
  const middle = (i: 0 | 2) => {
    const all = players.map((p) => p[i]);
    return (Math.min(...all) + Math.max(...all)) / 2;
  };
  const target: V3 = [middle(0), 2, middle(2)];
  const from = sub(camera, target);
  const far = Math.hypot(...from);
  const rise = Math.asin(from[1] / far);
  const round = Math.atan2(from[0], from[2]);
  // One end for the whole game, so the view never swaps ends.
  const end = (camera[0] < 0 ? -1 : 1) * (Math.PI / 2);
  const points = players.flatMap((p) => [p, [p[0], 4.5, p[2]] as V3]);

  /** `s` from 0, the camera's own place, along one of the two ways. */
  function seenFrom(s: number, overhead: boolean) {
    const high = Math.max(rise, STEEP);
    const on = clamp(s * 2 - 1, 0, 1);
    const back = overhead ? on : Math.max(0, s - 1);
    const e =
      rise +
      (high - rise) * Math.min(1, s * 2) +
      (overhead ? (OVER - high) * on : (FLAT - high) * back);
    const a = overhead ? round : round + wrap(end - round) * on;
    const off = far * Math.max(1, LONG / far) ** back;
    const pos = add(target, [
      off * Math.cos(e) * Math.sin(a),
      off * Math.sin(e),
      off * Math.cos(e) * Math.cos(a),
    ]);
    let view = aimed(pos, target, 40);
    const spread = () => {
      const at = points.map((p) => {
        const d = sub(p, pos);
        const depth = Math.max(1, -dot(d, view.back));
        return [dot(d, view.right) / depth, dot(d, view.up) / depth] as const;
      });
      const range = (i: 0 | 1) => {
        const all = at.map((one) => one[i]);
        return [Math.min(...all), Math.max(...all)] as const;
      };
      return [range(0), range(1)] as const;
    };
    const tipped = (u: number, v: number) =>
      aimed(
        pos,
        add(
          pos,
          add(
            times(view.back, -1),
            add(times(view.right, u), times(view.up, v)),
          ),
        ),
        view.fov,
      );
    for (let i = 0; i < 2; i++) {
      const [u, v] = spread();
      view = tipped((u[0] + u[1]) / 2, (v[0] + v[1]) / 2);
    }
    const [u, v] = spread();
    // Room round them for a sweater, and for what overlaps the edges.
    const tall = Math.max(-v[0], v[1]) * 1.3;
    // Never so near that one player alone fills it: 36 ft across at least.
    const need = Math.max(
      (Math.max(-u[0], u[1]) * 1.24) / aspect,
      tall,
      18 / off / aspect,
    );
    const half = Math.min(Math.max(need, 0.05), WIDEST);
    view.fov = (2 * Math.atan(half)) / RAD;
    // What height is to spare goes to the side that has something to show.
    const before = filled(view, aspect, rink);
    const spare = Math.max(0, half - tall);
    const tip = (before.emptyBottom - before.emptyTop) * half;
    view = tipped(0, Math.min(Math.max(tip, -spare), spare));
    const { share } = filled(view, aspect, rink);
    return { view, share, good: share >= FULL && need <= WIDEST };
  }

  let best = seenFrom(0, true);
  for (const [overhead, steps] of [
    [true, 8],
    [false, 16],
  ] as const) {
    for (let i = 0; i <= steps && !best.good; i++) {
      let found = seenFrom(i / 8, overhead);
      if (found.good && i) {
        let [low, high] = [(i - 1) / 8, i / 8];
        for (let step = 0; step < 5; step++) {
          const s = (low + high) / 2;
          const next = seenFrom(s, overhead);
          if (next.good) [high, found] = [s, next];
          else low = s;
        }
      }
      if (found.good || found.share > best.share) best = found;
    }
    // A tall picture goes round rather than overhead.
    if (best.good) break;
  }
  return best.view;
}

/** The same view with what it shows drawn together by `k` and moved by
 * `dx`, `dy` of its width and height. */
export function shifted(
  view: View,
  aspect: number,
  { k, dx, dy }: { k: number; dx: number; dy: number },
): View {
  const half = Math.tan((view.fov / 2) * RAD) / k;
  const way = add(
    times(view.back, -1),
    add(
      times(view.right, -dx * 2 * half * aspect),
      times(view.up, dy * 2 * half),
    ),
  );
  return aimed(view.pos, add(view.pos, way), (2 * Math.atan(half)) / RAD);
}

/** Move the point we are watching across the ice and zoom about that point.
 * A distant long lens and a close wide lens can frame the same stretch of
 * ice. Interpolating position and FOV separately loses that framing. */
export function toward(from: View, to: View, part: number): View {
  const mix = (a: V3, b: V3) => add(times(a, 1 - part), times(b, part));
  if (
    from.back[1] > 0.01 &&
    to.back[1] > 0.01 &&
    from.pos[1] > 0 &&
    to.pos[1] > 0
  ) {
    const lens = ({ pos, back, fov }: View) => {
      const distance = pos[1] / back[1];
      return {
        at: sub(pos, times(back, distance)),
        distance,
        half: distance * Math.tan((fov * RAD) / 2),
        tilt: Math.asin(clamp(back[1], -1, 1)),
        yaw: Math.atan2(back[0], back[2]),
      };
    };
    const a = lens(from);
    const b = lens(to);
    const target = mix(a.at, b.at);
    const tilt = a.tilt + part * (b.tilt - a.tilt);
    const yaw = a.yaw + part * wrap(b.yaw - a.yaw);
    const distance = a.distance * (b.distance / a.distance) ** part;
    const half = a.half * (b.half / a.half) ** part;
    const across = distance * Math.cos(tilt);
    return aimed(
      add(target, [
        across * Math.sin(yaw),
        distance * Math.sin(tilt),
        across * Math.cos(yaw),
      ]),
      target,
      (2 * Math.atan(half / distance)) / RAD,
    );
  }
  const pos = mix(from.pos, to.pos);
  const back = unit(mix(from.back, to.back));
  return aimed(pos, sub(pos, back), from.fov + (to.fov - from.fov) * part);
}

/** A trailing camera, steered only by sustained travel across the ice.
 * The target is the recorded anchor even during a paused comparison. */
export function behind(
  rink: Sheet,
  at: XY,
  bearing: number,
  aspect: number,
): View {
  const [x, , z] = ofRink(at, rink);
  const distance = Math.max(15.6, 12 / Math.max(0.3, aspect));
  const dx = Math.cos(bearing),
    dz = Math.sin(bearing);
  // A little to the side to reveal the blade without suggesting handedness.
  return aimed(
    [x - distance * dx - 3 * dz, 8.4, z - distance * dz + 3 * dx],
    [x + 1.4 * dx, 2.22, z + 1.4 * dz],
    34,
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
