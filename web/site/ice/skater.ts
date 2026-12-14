// Ice coordinates are shared by the moving picture and its printed last frame.
// Player positions are the contact point under the skates. Time is in seconds.
export type Paint = (
  name: string,
  transform: string,
  opacity: number,
  exposed?: number,
) => void;
export type Point = [number, number];
export type Brush = (
  name: string,
  x?: number,
  y?: number,
  angle?: number,
  sx?: number,
  sy?: number,
  opacity?: number,
) => void;

export const mix = (a: number, b: number, f: number) => a + (b - a) * f;
export const unit = (v: number) => Math.max(0, Math.min(1, v));
export function ease(t: number, a: number, b: number) {
  const x = unit((t - a) / (b - a));
  return x * x * (3 - 2 * x);
}
export const rad = Math.PI / 180;
export const fixed = (n: number) => Math.round(n * 1000) / 1000;

// Match velocities at waypoints without overshooting a stop or reversal.
export function track(t: number, ...keys: Point[]) {
  const slope = (i: number) => {
    const a = keys[i],
      b = keys[i + 1];
    return a && b ? (b[1] - a[1]) / (b[0] - a[0]) : 0;
  };
  const velocity = (i: number) => {
    const a = slope(i - 1),
      b = slope(i);
    return a * b > 0 ? (2 * a * b) / (a + b) : 0;
  };
  let prev = keys[0];
  if (!prev) return 0;
  for (const [i, next] of keys.entries()) {
    if (!i) continue;
    if (t <= next[0]) {
      const h = next[0] - prev[0],
        u = unit((t - prev[0]) / h);
      return (
        mix(prev[1], next[1], u * u * (3 - 2 * u)) +
        h * u * (1 - u) * ((1 - u) * velocity(i - 1) - u * velocity(i))
      );
    }
    prev = next;
  }
  return prev[1];
}

export function brush(paint: Paint, x = 0, y = 0, scale = 1, side = 1): Brush {
  return (name, dx = 0, dy = 0, a = 0, sx = 1, sy = sx, opacity = 1) => {
    const pos = `translate(${fixed(x + side * scale * dx)} ${fixed(y + scale * dy)})`;
    const turn = a ? `rotate(${fixed(side * a)})` : "";
    const size =
      side * sx * scale === 1 && sy * scale === 1
        ? ""
        : `scale(${fixed(side * sx * scale)} ${fixed(sy * scale)})`;
    paint(name, pos + turn + size, opacity);
  };
}

// Solve the knee/elbow from both ends. Keep blade soles planted through
// extension and both gloves on the moving shaft through the release.
export function joint(
  draw: Brush,
  a: Point,
  b: Point,
  bend: number,
  upper: string,
  lower: string,
  length: number,
) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const k =
    bend *
    Math.sqrt(
      Math.max(0, (length * length) / Math.max(1, dx * dx + dy * dy) - 0.25),
    );
  const pivot: Point = [a[0] + dx / 2 + dy * k, a[1] + dy / 2 - dx * k];
  const link = (name: string, start: Point, end: Point) => {
    const x = end[0] - start[0],
      y = end[1] - start[1];
    draw(
      name,
      ...start,
      Math.atan2(-x, y) / rad,
      1,
      Math.hypot(x, y) / (upper === "thigh" ? 24 : 18),
    );
  };
  link(upper, a, pivot);
  link(lower, pivot, b);
}

type Exercise = {
  stride?: number;
  drive?: number;
  low?: number;
  // Flex behind the puck, then reach out over the leading edge.
  load?: number;
  reach?: number;
  finish?: number;
  brake?: number;
  glance?: number;
};
export function blend(a: Point, b: Point, f: number): Point {
  return [mix(a[0], b[0], f), mix(a[1], b[1], f)];
}
export function skate(
  paint: Paint,
  number: number,
  x: number,
  y: number,
  scale: number,
  side: number,
  {
    stride = 0,
    drive = 0,
    low = 0,
    load = 0,
    reach = 0,
    finish = 0,
    brake = 0,
    glance = 0,
  }: Exercise = {},
): Point {
  const kit = number === 8 ? "light" : "dark";
  const part = brush(paint, x, y, scale, side);
  const pulse = Math.PI * 2 * stride;
  const rock = Math.sin(pulse);
  const hip =
    -51 +
    drive * (2 * Math.cos(2 * pulse) + 2) +
    5 * low +
    6 * load +
    4 * brake -
    4 * finish;
  const lean = 18 + 10 * drive + 6 * low + 8 * load + 6 * reach - 14 * finish;
  const a = lean * rad;
  const root: Point = [Math.sin(a) * 31, hip - Math.cos(a) * 31];
  const leg = (near: number) => {
    const t = pulse + (near > 0 ? 0 : Math.PI);
    const recovery = drive * Math.max(0, -Math.sin(t));
    const toe = mix(
      -near * (15 + 9 * brake),
      -11 + 23 * Math.cos(t) - 7 * near,
      drive,
    );
    const edge = near > 0 ? 0 : -6;
    const ankle: Point = [toe, edge - 11 - 10 * recovery];
    const turn = 35 * recovery + near * 4 * brake;
    joint(part, [-near * 6, hip], ankle, 1, "thigh", `${kit}sock`, 26);
    part(
      "boot",
      toe - 11 * Math.sin(turn * rad),
      ankle[1] + 11 * Math.cos(turn * rad),
      turn,
    );
  };
  const hand: Point = [
    13 + 4 * drive * rock + 8 * reach - 19 * load,
    hip + 1 - 16 * finish,
  ];
  const end: Point = [
    51 + 7 * drive * rock + 19 * reach - 35 * load + 21 * finish,
    -1 - 34 * finish,
  ];
  const elbow = blend(hand, end, 0.42 + 0.05 * load);
  const dx = end[0] - hand[0],
    dy = end[1] - hand[1];
  const stick = -Math.atan2(dx, dy) / rad;
  const angle = -18 * finish;
  const hands = (near: number, target: Point) => {
    joint(
      part,
      [root[0] - 17 * near, root[1] - 4 * near],
      target,
      -near,
      `${kit}arm`,
      `${kit}sleeve`,
      22,
    );
  };
  part("cutIce", -14, -1, 0, brake, brake, brake > 0 ? 1 : 0);
  leg(-1);
  leg(1);
  hands(-1, elbow);
  part(`${kit}shirt`, 0, hip, lean);
  part(
    `n${number}`,
    root[0] * 0.63 + 6.5,
    hip - Math.cos(a) * 18,
    lean,
    0.85 * side,
    1,
  );
  if (number === 88)
    part("braid", root[0] + 7, root[1] - 14, 9 * rock + drive * 38);
  part(
    `${kit}head`,
    root[0] + 7,
    root[1] - 14,
    6 + low * 8 - finish * 11 + glance,
  );
  part("shaft", ...hand, stick, 1, Math.hypot(dx, dy) / 70);
  part("blade", ...end, angle);
  hands(1, hand);
  part("glove", ...hand, stick + 47);
  part("glove", ...elbow, stick + 74, 0.94);
  return [x + side * scale * (end[0] + 13), y + scale * (end[1] - 1)];
}
