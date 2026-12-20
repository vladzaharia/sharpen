// Right, up, forward in centimetres. Project only after solving each joint,
// so the side view and front view always describe the same repetition.
export type Point = [number, number, number];
export const right: Point = [1, 0, 0];
export const up: Point = [0, 1, 0];
export const forward: Point = [0, 0, 1];
export const rad = Math.PI / 180;
export const add = ([x, y, z]: Point, [a, b, c]: Point, f = 1): Point => [
  x + a * f,
  y + b * f,
  z + c * f,
];
export const diff = (a: Point, b: Point) => add(a, b, -1);
export const mix = (a: Point, b: Point, f: number) => add(a, diff(b, a), f);
const dot = ([x, y, z]: Point, [a, b, c]: Point) => x * a + y * b + z * c;
export const length = (p: Point) => Math.hypot(...p);
export const unit = (p: Point): Point => {
  const l = length(p) || 1;
  return [p[0] / l, p[1] / l, p[2] / l];
};
export const ease = (t: number) => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};
export function hinge(
  start: Point,
  end: Point,
  pole: Point,
  top: number,
  bottom: number,
) {
  const axis = diff(end, start);
  const d = Math.max(0.01, length(axis));
  const dir = unit(axis);
  // The pole selects the bend plane. Two intersecting spheres determine
  // the joint, with a straight limb at full extension.
  const out = unit(add(pole, dir, -dot(dir, pole)));
  const along =
    d >= top + bottom
      ? (d * top) / (top + bottom)
      : (d * d + top * top - bottom * bottom) / (2 * d);
  return add(
    add(start, dir, along),
    out,
    Math.sqrt(Math.max(0, top * top - along * along)),
  );
}

export type Side = -1 | 1;
export const sides = [-1, 1] as const;
export function skeleton() {
  return {
    pelvis: [0, 92, 0] as Point,
    spine: up,
    chest: forward,
    across: right,
    yaw: 53,
    pitch: 8,
    other: undefined as { yaw: number; pitch: number } | undefined,
    center: [0, 89, 0] as Point,
    height: 199,
    left: limb(-1),
    right: limb(1),
    equipment: [] as {
      a: Point;
      b: Point;
      size: number;
      kind: "support" | "band" | "weight" | "ball";
    }[],
  };
}
export type Pose = ReturnType<typeof skeleton>;
export type Limb = ReturnType<typeof limb>;
function limb(sign: Side) {
  return {
    sign,
    hip: [10 * sign, 92, 0] as Point,
    knee: [11 * sign, 50, 6] as Point,
    ankle: [13 * sign, 8, 0] as Point,
    legPole: [sign * 0.08, 0, 1] as Point,
    foot: [sign * 0.12, 0, 1] as Point,
    shoulder: [18 * sign, 143, 0] as Point,
    elbow: [20 * sign, 113, 0] as Point,
    wrist: [22 * sign, 86, 4] as Point,
    hand: undefined as Point | undefined,
    thumb: undefined as Point | undefined,
    armPole: [sign * 0.25, -1, -0.6] as Point,
  };
}

export function view(p: Pose, other = false) {
  if (!other) return { yaw: p.yaw, pitch: p.pitch };
  if (p.other) return p.other;
  // Keep the working arm or leg nearest the viewer in both angles.
  const yaw = Math.abs(p.yaw) > 45 ? (p.height < 190 ? 39 : 22) : 68;
  return { yaw: p.yaw < 0 ? -yaw : yaw, pitch: p.pitch };
}
export function posture(p: Pose, incline: number, roll = 0) {
  const a = incline * rad,
    b = roll * rad;
  p.spine = [0, Math.cos(a), Math.sin(a)];
  const front: Point = [0, -Math.sin(a), Math.cos(a)];
  p.across = add([Math.cos(b), 0, 0], front, Math.sin(b));
  p.chest = add([-Math.sin(b), 0, 0], front, Math.cos(b));
  for (const l of [p.left, p.right]) {
    l.hip = add(p.pelvis, p.across, l.sign * 9);
    l.shoulder = add(add(p.pelvis, p.spine, 51), p.across, l.sign * 18);
  }
}
export function limbs(l: Limb) {
  l.knee = hinge(l.hip, l.ankle, l.legPole, 43, 42);
  l.elbow = hinge(l.shoulder, l.wrist, l.armPole, 30, 26);
}

// Fit the shoe to the ankle. The same points let a raised heel pivot
// about the planted toe, or a raised toe pivot about the planted heel.
export function shoe(l: Limb) {
  const f = unit(l.foot);
  const down = unit(Math.abs(l.foot[0]) === 1 ? [0, 0, 1] : [0, -f[2], f[1]]);
  const heel = add(add(l.ankle, f, -3), down, 3);
  const toe = add(add(l.ankle, f, 15), down, 4);
  return {
    heel,
    toe,
    soleBack: add(heel, down, 3.3),
    soleFront: add(toe, down, 2.5),
  };
}

export function pivot(
  l: Limb,
  fixed: "soleBack" | "soleFront",
  direction: Point,
) {
  const contact = shoe(l)[fixed];
  l.foot = direction;
  l.ankle = add(l.ankle, diff(contact, shoe(l)[fixed]));
}

export function support(p: Pose, a: Point, b: Point, size = 3) {
  p.equipment.push({ a, b, size, kind: "support" });
}
export function band(p: Pose, a: Point, b: Point, size = 2.6) {
  p.equipment.push({ a, b, size, kind: "band" });
}
export function dumbbell(p: Pose, grip: Point, dir: Point = forward) {
  p.equipment.push({
    a: add(grip, dir, -11),
    b: add(grip, dir, 11),
    size: 3,
    kind: "weight",
  });
}
export function bench(
  p: Pose,
  x: number,
  h: number,
  z: number,
  width = 45,
  depth = 30,
) {
  for (const sign of sides) {
    const a = x + (sign * width) / 2,
      b = z + (sign * depth) / 2;
    support(p, [a, h - 2, z - depth / 2], [a, h - 2, z + depth / 2], 5);
    support(p, [x - width / 2, h - 2, b], [x + width / 2, h - 2, b], 5);
    for (const back of sides)
      support(
        p,
        [a, 1.5, z + (back * depth) / 2],
        [a, h - 2, z + (back * depth) / 2],
        3,
      );
  }
  for (let j = 5; j < depth - 1; j += 4)
    support(
      p,
      [x - width / 2, h - 2, z + j - depth / 2],
      [x + width / 2, h - 2, z + j - depth / 2],
      4.5,
    );
}
