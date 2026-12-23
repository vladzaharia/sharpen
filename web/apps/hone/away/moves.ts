import type { ExerciseId } from "../../../../src/training/away/catalog";
import { pose } from "./floor";
import {
  add,
  diff,
  mix,
  type Point,
  type Pose,
  rad,
  shoe,
  sides,
  unit,
  view,
} from "./rig";

// The drawn body: a pose from the rig, seen by a camera, as flat shapes from
// far to near in centimetres with the floor at 0.
const r1 = (n: number) => Math.round(n * 10) / 10;
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const times = ([x, y, z]: Point, n: number): Point => [x * n, y * n, z * n];
const away = (p: Point) => times(p, -1);
type Paints = Record<
  | "kit"
  | "edge"
  | "shorts"
  | "shortsFar"
  | "skin"
  | "skinFar"
  | "leg"
  | "legFar"
  | "sock"
  | "sockFar"
  | "shoe"
  | "shoeFar"
  | "hair"
  | "sole"
  | "lens"
  | "bar"
  | "band"
  | "stand",
  string
>;
export type Part = {
  depth: number;
  d: string;
  fill: string;
  name: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
};
export type Camera = { yaw: number; pitch: number };
const real: Paints = {
  kit: "var(--sweater)",
  edge: "color-mix(in srgb, var(--sweater) 72%, #000)",
  shorts: "#39454d",
  shortsFar: "#262f35",
  skin: "#e2b697",
  skinFar: "#a27c63",
  leg: "#d2a585",
  legFar: "#8f6c55",
  sock: "#f3f7f8",
  sockFar: "#9aa7af",
  shoe: "#77858e",
  shoeFar: "#4c5960",
  hair: "#4b3227",
  sole: "var(--sweater)",
  lens: "#b9c4ca",
  bar: "#e8eef1",
  band: "var(--amber)",
  stand: "#56646c",
};
// With the muscles lit the body steps back into greys.
const grey: Paints = {
  ...real,
  kit: "#4a575f",
  edge: "#3b474e",
  shorts: "#4a575f",
  shortsFar: "#2b353b",
  skin: "#5d6b73",
  skinFar: "#343f45",
  leg: "#56646c",
  legFar: "#303a40",
  sock: "#6c7a82",
  sockFar: "#3d484e",
  shoe: "#6c7a82",
  shoeFar: "#3d484e",
  hair: "#2f383d",
  sole: "#8a979e",
  lens: "#7c8a92",
  bar: "#8a979e",
  band: "#8a979e",
};
// Which parts of the body a word stands for.
const where: Record<string, string[]> = {
  quads: ["quad"],
  glutes: ["glute"],
  hamstrings: ["ham"],
  calves: ["calf"],
  shins: ["shin"],
  feet: ["foot"],
  "inner thighs": ["inner"],
  "outer hips": ["hip"],
  "hip flexors": ["flexor"],
  abs: ["abs"],
  core: ["abs", "side"],
  obliques: ["side"],
  chest: ["chest"],
  back: ["back", "lat"],
  "upper back": ["back"],
  lats: ["lat"],
  shoulders: ["cap"],
  "rear shoulders": ["rear"],
  "rotator cuff": ["rear"],
  biceps: ["bi"],
  triceps: ["tri"],
  forearms: ["fore"],
};
export const partsOf = (words: string) =>
  new Set(
    words
      .toLowerCase()
      .split(/,\s*/)
      .flatMap((w) => where[w] ?? []),
  );

function capsule([x, y]: Point, [u, v]: Point, r: number, s: number) {
  const a = Math.atan2(v - y, u - x),
    dx = Math.sin(a),
    dy = -Math.cos(a);
  return `M${r1(x + dx * r)} ${r1(y + dy * r)}L${r1(u + dx * s)} ${r1(v + dy * s)}a${s} ${s} 0 0 1 ${r1(-2 * dx * s)} ${r1(-2 * dy * s)}L${r1(x - dx * r)} ${r1(y - dy * r)}a${r} ${r} 0 0 1 ${r1(2 * dx * r)} ${r1(2 * dy * r)}Z`;
}

type Look = { lit?: Set<string>; map?: boolean; load?: number };
export function parts(
  p: Pose,
  cam: Camera,
  { lit, map = false, load = 0 }: Look = {},
) {
  const yaw = cam.yaw * rad,
    pitch = cam.pitch * rad,
    C = lit || map ? grey : real;
  const look: Point = [
    -Math.sin(yaw) * Math.cos(pitch),
    Math.sin(pitch),
    Math.cos(yaw) * Math.cos(pitch),
  ];
  const c = p.center;
  const eye = (v: Point): Point => {
    const [x, y, z] = diff(v, c),
      d = z * Math.cos(yaw) - x * Math.sin(yaw);
    return [
      x * Math.cos(yaw) + z * Math.sin(yaw),
      -y * Math.cos(pitch) + d * Math.sin(pitch),
      d * Math.cos(pitch) + y * Math.sin(pitch),
    ];
  };
  const floor = eye([c[0], 0, c[2]])[1];
  const out: Part[] = [];
  const part = (
    a: Point,
    b: Point,
    r: number,
    s: number,
    fill: string,
    order = 0,
    name = "",
  ) => {
    const u = eye(a),
      v = eye(b);
    u[1] -= floor;
    v[1] -= floor;
    out.push({
      depth: (u[2] + v[2]) / 2 + order,
      d: capsule(u, v, r, s),
      fill,
      name,
      left: Math.min(u[0] - r, v[0] - s),
      right: Math.max(u[0] + r, v[0] + s),
      top: Math.min(u[1] - r, v[1] - s),
      bottom: Math.max(u[1] + r, v[1] + s),
    });
  };
  /* A muscle lies on one side of a limb: seen only when that side is turned to you. */
  const on = (
    name: string,
    a: Point,
    b: Point,
    way: Point,
    off: number,
    r: number,
    s: number,
    order: number,
  ) => {
    if (!map && !lit?.has(name)) return;
    const facing = dot(way, look);
    if (facing < -0.35) return;
    part(
      add(a, way, off),
      add(b, way, off),
      r,
      s,
      "var(--lit)",
      order + 1 + facing * 3,
      name,
    );
  };
  const muscles = lit || map;
  const { pelvis, spine, across, chest } = p;
  const base = add(pelvis, spine, 7),
    waistAt = add(pelvis, spine, 24),
    shoulders = add(pelvis, spine, 51),
    nape = add(shoulders, spine, 8),
    top = add(nape, spine, 12),
    face = add(top, chest, 2.2);
  const middle = eye(waistAt),
    l = eye(add(shoulders, across, -17)),
    r = eye(add(shoulders, across, 17));
  const wide = 10 + Math.min(1, Math.hypot(l[0] - r[0], l[1] - r[1]) / 34) * 7,
    waist = r1(wide * 0.82),
    neck = r1(wide * 0.95);
  part(add(pelvis, across, -8), add(pelvis, across, 8), 10, 10, C.shorts);
  part(base, waistAt, waist, r1(waist * 0.91), C.edge);
  part(waistAt, add(shoulders, spine, -6), r1(waist * 0.95), neck, C.kit);
  part(
    add(shoulders, across, -14),
    add(shoulders, across, 14),
    8.4,
    8.4,
    C.kit,
  );
  part(add(base, spine, -3), add(base, spine, 4), waist, waist, C.kit, 1);
  part(shoulders, nape, 6, 5, C.leg, 2);
  part(add(top, spine, -6), face, 7, 9, C.skin, 2);
  part(
    add(top, spine, 1),
    add(add(top, spine, 4), chest, 1),
    9.6,
    9,
    C.hair,
    3.5,
  );
  part(
    add(top, chest, 8),
    add(add(top, chest, 10), spine, -2),
    1.6,
    1.4,
    C.skin,
    3,
  );
  if (muscles) {
    const back = away(chest);
    for (const s of sides) {
      const out2 = times(across, s);
      on(
        "abs",
        add(add(pelvis, spine, 9), across, s * 3.6),
        add(add(pelvis, spine, 31), across, s * 3.8),
        chest,
        waist * 0.45,
        3.3,
        3.8,
        9,
      );
      on(
        "chest",
        add(add(pelvis, spine, 41), across, s * 4),
        add(add(pelvis, spine, 43), across, s * 10),
        chest,
        neck * 0.42,
        5.6,
        4.6,
        9,
      );
      on(
        "side",
        add(add(pelvis, spine, 11), across, s * waist * 0.62),
        add(add(pelvis, spine, 29), across, s * waist * 0.66),
        out2,
        1.5,
        3,
        3.4,
        8,
      );
      on(
        "back",
        add(add(pelvis, spine, 40), across, s * 4),
        add(add(pelvis, spine, 47), across, s * 10),
        back,
        neck * 0.4,
        5.4,
        4.6,
        9,
      );
      on(
        "lat",
        add(add(pelvis, spine, 20), across, s * 5),
        add(add(pelvis, spine, 35), across, s * 9),
        back,
        waist * 0.4,
        3.4,
        5,
        8.5,
      );
      on(
        "glute",
        add(pelvis, across, s * 6.4),
        add(add(pelvis, spine, -3), across, s * 7),
        back,
        5.6,
        7.2,
        6.8,
        11,
      );
    }
  }
  for (const s of [p.left, p.right]) {
    const { hip, knee, ankle, shoulder, elbow, wrist } = s,
      near = eye(shoulder)[2] > middle[2],
      o = near ? 4 : -5;
    const skin = near ? C.skin : C.skinFar,
      leg = near ? C.leg : C.legFar,
      shorts = near ? C.shorts : C.shortsFar;
    part(mix(hip, knee, 0.47), knee, 7.8, 6, skin, o);
    const hem = mix(hip, knee, 0.6);
    part(hip, hem, 10, 8.2, shorts, o + 2);
    part(mix(hip, knee, 0.47), hem, 8.6, 8.3, shorts, o + 3);
    part(knee, mix(knee, ankle, 0.37), 5.9, 6.4, leg, o);
    part(mix(knee, ankle, 0.37), ankle, 6.4, 3.6, leg, o + 0.2);
    part(
      mix(knee, ankle, 0.72),
      ankle,
      4.5,
      4.3,
      near ? C.sock : C.sockFar,
      o + 1,
    );
    const { heel, toe, soleBack, soleFront } = shoe(s);
    part(heel, toe, 5.3, 4.3, near ? C.shoe : C.shoeFar, o + 2);
    part(soleBack, soleFront, 1.6, 1.6, near ? C.sole : C.shoeFar, o + 5);
    part(mix(shoulder, elbow, 0.32), elbow, 6.5, 4.8, skin, o);
    part(
      shoulder,
      mix(shoulder, elbow, 0.35),
      7.8,
      7.2,
      near ? C.edge : C.kit,
      o + 1,
    );
    part(elbow, wrist, 5.2, 3.4, leg, o + 1);
    part(
      wrist,
      s.hand ??
        (wrist[1] <= 6
          ? add(wrist, spine, 6)
          : add(wrist, unit(diff(wrist, elbow)), 5)),
      3.5,
      3.4,
      skin,
      o + 2,
    );
    if (load > 0) {
      // a dumbbell in each hand, its heads as large as the load
      const grip = s.hand ?? add(wrist, unit(diff(wrist, elbow)), 5),
        big = Math.min(9, 5 + load / 16);
      for (const d of [-1, 1])
        part(
          add(grip, chest, d * 7),
          add(grip, chest, d * 12),
          big,
          big * 0.92,
          near ? C.lens : "#6b767d",
          o + 3,
        );
      part(
        add(grip, chest, -8),
        add(grip, chest, 8),
        1.9,
        1.9,
        near ? C.bar : "#8d989f",
        o + 2.5,
      );
    }
    if (s.thumb && s.hand) part(s.hand, s.thumb, 1.9, 1.5, skin, o + 3);
    if (muscles) {
      const thigh = unit(diff(knee, hip)),
        shin = unit(diff(ankle, knee)),
        arm = unit(diff(elbow, shoulder)),
        fore = unit(diff(wrist, elbow));
      const square = (v: Point, axis: Point): Point =>
        unit(add(v, axis, -dot(v, axis)));
      const bend = add(knee, mix(hip, ankle, 0.5), -1);
      const front =
        Math.hypot(...bend) > 4 ? square(bend, thigh) : square(chest, thigh);
      const rear = away(front),
        side = square(times(across, s.sign), thigh),
        inside = away(side);
      const toes = square(unit(s.foot), shin),
        heelSide = away(toes);
      on(
        "quad",
        mix(hip, knee, 0.24),
        mix(hip, knee, 0.82),
        front,
        4.4,
        5.6,
        4.6,
        o + 5,
      );
      on(
        "flexor",
        mix(hip, knee, 0.02),
        mix(hip, knee, 0.2),
        front,
        5,
        4.4,
        4.4,
        o + 6,
      );
      on(
        "ham",
        mix(hip, knee, 0.3),
        mix(hip, knee, 0.86),
        rear,
        4.2,
        5.2,
        4,
        o + 5,
      );
      on(
        "inner",
        mix(hip, knee, 0.2),
        mix(hip, knee, 0.6),
        inside,
        4.6,
        4.4,
        3.6,
        o + 5,
      );
      on(
        "hip",
        add(hip, thigh, -3),
        mix(hip, knee, 0.16),
        side,
        5,
        5,
        4.6,
        o + 6,
      );
      on(
        "calf",
        mix(knee, ankle, 0.14),
        mix(knee, ankle, 0.5),
        heelSide,
        2.8,
        5,
        3.8,
        o + 4,
      );
      on(
        "shin",
        mix(knee, ankle, 0.12),
        mix(knee, ankle, 0.62),
        toes,
        2.8,
        3.6,
        2.8,
        o + 4,
      );
      if (!map && lit?.has("foot"))
        part(heel, toe, 5, 4.2, "var(--lit)", o + 6, "foot");
      on(
        "cap",
        add(shoulder, arm, 0.5),
        add(shoulder, arm, 6),
        square(times(across, s.sign), arm),
        2,
        7,
        6.4,
        o + 5,
      );
      on(
        "rear",
        add(shoulder, arm, 1),
        add(shoulder, arm, 6),
        away(chest),
        3.4,
        5.4,
        5,
        o + 5,
      );
      const inner = square(unit(add(fore, arm, -dot(fore, arm))), arm),
        flex = Math.abs(dot(fore, arm)) > 0.995 ? square(chest, arm) : inner;
      on(
        "bi",
        mix(shoulder, elbow, 0.4),
        mix(shoulder, elbow, 0.86),
        flex,
        2.4,
        4.4,
        3.8,
        o + 4,
      );
      on(
        "tri",
        mix(shoulder, elbow, 0.36),
        mix(shoulder, elbow, 0.86),
        away(flex),
        2.4,
        4.6,
        3.8,
        o + 4,
      );
      if (map || lit?.has("fore"))
        part(
          mix(elbow, wrist, 0.08),
          mix(elbow, wrist, 0.7),
          4.6,
          3.4,
          "var(--lit)",
          o + 4,
          "fore",
        );
    }
  }
  for (const { a, b, size, kind } of p.equipment) {
    if (kind === "ball")
      part(a, add(a, [0.1, 0, 0]), size / 2, size / 2, C.band, 9);
    else if (kind === "weight") {
      part(a, b, 1.7, 1.7, C.bar, 4);
      for (const [x, y] of [
        [a, b],
        [b, a],
      ] as const) {
        part(x, mix(x, y, 0.18), 7.3, 7.3, C.lens, 10);
        part(x, add(x, [0.1, 0, 0]), 2.6, 2.6, "#4c5960", 11);
      }
    } else if (kind === "band") {
      part(a, b, size / 2 + 1.2, size / 2 + 1.2, "#000", 13);
      part(a, b, size / 2 + 0.2, size / 2 + 0.2, C.band, 14);
    } else part(a, b, size / 2, size / 2, C.stand, -12);
  }
  return {
    list: out.sort((a, b) => a.depth - b.depth),
    eye: (v: Point): Point => {
      const e = eye(v);
      return [e[0], e[1] - floor, e[2]];
    },
  };
}

export const faces = (p: Pose) => ({
  side: view(p, false),
  front: view(p, true),
});
export type Room = { left: number; right: number; top: number; bottom: number };
const rooms = new Map<string, Room>();
// The room a whole repetition needs, so nothing jumps while it moves.
export function room(id: ExerciseId, both = false) {
  const key = `${id}${both ? "+" : ""}`;
  const had = rooms.get(key);
  if (had) return had;
  const box = { left: 1e9, right: -1e9, top: 1e9, bottom: -1e9 };
  for (const t of [0, 25, 35, 50, 75]) {
    const p = pose(id, t);
    for (const cam of both ? Object.values(faces(p)) : [view(p, false)])
      for (const x of parts(p, cam).list) {
        box.left = Math.min(box.left, x.left);
        box.right = Math.max(box.right, x.right);
        box.top = Math.min(box.top, x.top);
        box.bottom = Math.max(box.bottom, x.bottom);
      }
  }
  rooms.set(key, box);
  return box;
}

const paces: Partial<Record<ExerciseId, number>> = {
  "squat-thrust": 6000,
  "side-plank": 6000,
  "front-plank": 6000,
  "bear-hold": 6000,
  "single-leg-balance": 5000,
  "wall-sit": 6000,
  "skater-bound": 2100,
  "squat-jump": 2200,
  "lateral-hop": 1900,
  "fast-feet": 4200,
  shuffle: 2400,
  "mountain-climber": 2600,
};
export const pace = (id: ExerciseId) => paces[id] ?? 3600;

const stills = new Map<string, Part[]>();
export function still(id: ExerciseId, time = 50) {
  const key = `${id}@${time}`;
  const had = stills.get(key);
  if (had) return had;
  const p = pose(id, time);
  const { list } = parts(p, view(p, false));
  stills.set(key, list);
  return list;
}

// Several bodies side by side at one scale.
export function layout(ids: ExerciseId[], gap = 10) {
  let x = 0;
  const at = ids.map((id) => {
    const b = room(id),
      w = b.right - b.left,
      left = x;
    x += w + gap;
    return { id, w, left, x: left - b.left };
  });
  return {
    at,
    w: Math.max(1, x - gap),
    h: Math.max(1, ...ids.map((id) => room(id).bottom - room(id).top)),
  };
}

// On a narrow page four stand on a floor, on a wider one six.
export const floors = (count: number, width: number) =>
  Math.max(1, Math.ceil(count / (width < 560 ? 4 : 6)));

// The body with arms and legs apart, from the front and from behind.
export function standing(yaw: number) {
  const p = pose("squat", 0);
  for (const s of [p.left, p.right]) {
    s.wrist = add(s.wrist, [s.sign * 9, 6, 3]);
    s.elbow = add(s.elbow, [s.sign * 5, 1, -1]);
    s.ankle = add(s.ankle, [s.sign * 5, 0, 0]);
    s.knee = add(s.knee, [s.sign * 3, 0, 0]);
  }
  return parts(p, { yaw, pitch: 0 }, { map: true }).list;
}

export const phase = (t: number) =>
  t < 25 || t > 97 ? "Start" : t < 75 ? "Move" : "Finish";
