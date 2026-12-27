import { MathUtils, Vector3 } from "three";

const { PI, cos, sin } = Math;
const { lerp, smoothstep } = MathUtils;
const speed = 17.25; // Feet per second on the moving circuit.
export const strideSeconds = 1.12;
export const turnSeconds = 1.22;
const lap = 2 * (6 * strideSeconds + 4 * turnSeconds);
export const circuitSeconds = lap;

type Step = readonly [phase: number, lateral: number, advance: number];
// In metres, relative to the path on the ice. The pushing foot extends to
// the side and behind the skater. Its recovery passes under the hip.
const straight: Step[] = [
  [0, 0.109, 0.186],
  [0.11, 0.123, 0.12],
  [0.27, 0.157, 0.045],
  [0.42, 0.267, -0.099],
  [0.53, 0.409, -0.239],
  [0.61, 0.492, -0.344],
  [0.685, 0.476, -0.385],
  [0.785, 0.309, -0.244],
  [0.902, 0.155, 0.066],
  [0.965, 0.113, 0.169],
];
// In a left-hand turn the inside skate drives out under the body. The
// outside one comes across in FRONT of it, clearing the other shin.
const inside: Step[] = [
  [0, 0.238, 0.188],
  [0.12, 0.212, 0.147],
  [0.23, 0.159, 0.08],
  [0.395, 0.043, -0.04],
  [0.51, -0.102, -0.174],
  [0.6, -0.201, -0.29],
  [0.69, -0.223, -0.361],
  [0.76, -0.112, -0.337],
  [0.856, 0.126, -0.132],
  [0.936, 0.212, 0.091],
];
const outside: Step[] = [
  [0, 0.157, 0.301],
  [0.11, 0.117, 0.203],
  [0.23, -0.005, 0.116],
  [0.365, -0.17, 0.021],
  [0.52, -0.331, -0.119],
  [0.608, -0.405, -0.196],
  [0.69, -0.357, -0.14],
  [0.778, -0.226, 0.044],
  [0.883, 0.028, 0.261],
  [0.942, 0.128, 0.32],
];
const wrap = (x: number) => x - Math.floor(x);
const step = (a: Step[], i: number) => a[(i + a.length) % a.length] as Step;
function trace(rows: Step[], u: number) {
  const q = wrap(u);
  const end = rows.findIndex((row) => row[0] > q);
  const i = (end > 0 ? end : rows.length) - 1;
  const a = step(rows, i - 1),
    b = step(rows, i),
    c = step(rows, i + 1),
    d = step(rows, i + 2);
  const span = wrap(c[0] - b[0]),
    t = (q - b[0]) / span;
  function component(k: 1 | 2) {
    const m1 = ((c[k] - a[k]) * span) / wrap(c[0] - a[0]);
    const m2 = ((d[k] - b[k]) * span) / wrap(d[0] - b[0]);
    return (
      lerp(b[k], c[k], t * t * (3 - 2 * t)) +
      t * (1 - t) * ((1 - t) * m1 - t * m2)
    );
  }
  return { x: component(1), z: component(2) };
}

export function skateStep(s: number, cycle: number, turn: number, change = 0) {
  const q = wrap(cycle + (s < 0 ? 0.5 : 0));
  const seconds = lerp(strideSeconds, turnSeconds, turn);
  // Match the ground-relative velocity through each support phase, including
  // the rotation of the frame on the semicircles and the transition into them.
  function at(d: number) {
    const p = trace(straight, q + d),
      arc = trace(s > 0 ? inside : outside, q + d);
    return {
      x: lerp(p.x * s, arc.x, turn + d * change),
      z: lerp(p.z, arc.z, turn + d * change),
    };
  }
  const { x, z } = at(0);
  const push = smoothstep(q, 0.32, 0.608);
  const air = smoothstep(q, 0.576, 0.75) - smoothstep(q, 0.75, 0.991);
  const toe = smoothstep(q, 0.545, 0.683) - smoothstep(q, 0.69, 0.936);
  const pitch =
    -0.245 * toe +
    0.045 * (smoothstep(q, 0.865, 0.941) - smoothstep(q, 0.941, 0.992));
  const gap = (s < 0 ? 0.127 + turn * 0.059 : 0.127) * air;
  const y =
    0.12 * cos(pitch) + Math.max(0.105 * sin(pitch), -0.213 * sin(pitch)) + gap;
  const pre = at(-0.001),
    post = at(0.001);
  const dx = (post.x - pre.x) * 500 + Math.PI * 0.25 * turn * z;
  const dz =
    (post.z - pre.z) * 500 +
    speed * 0.3048 * seconds -
    Math.PI * 0.25 * turn * x;
  const yaw = lerp(Math.atan2(dx, dz), s * 0.12, air * 0.55);
  return {
    target: new Vector3(x, y, z),
    yaw,
    pitch,
    load: push * (1 - smoothstep(q, 0.59, 0.825)),
  };
}

export type PathPoint = {
  x: number;
  y: number;
  yaw: number;
  cycle: number;
  turn: number;
  change: number;
};

// Integrate the turn through a whole stride at each end of the straight.
// There are no corners in the camera path or changes to travel speed.
const cycles = 20,
  segments = 80;
function bend(u: number) {
  const t = (u + 10.5) % 10;
  return 1 - smoothstep(t, 0, 1) + smoothstep(t, 6, 7);
}
function path() {
  let x = 0,
    y = 0,
    yaw = PI / 2 - (PI * 0.09375) / 4,
    t = 0;
  const points = [{ x, y, yaw, t }];
  for (let i = 0; i < cycles * segments; i++) {
    const k = bend((i + 0.5) / segments);
    const d = lerp(strideSeconds, turnSeconds, k) / segments;
    const angle = (k * PI) / (4 * segments);
    x += speed * d * sin(yaw + angle * 0.5);
    y -= speed * d * cos(yaw + angle * 0.5);
    t += d;
    yaw += angle;
    points.push({ x, y, yaw, t });
  }
  const opposite = points[(cycles * segments) / 2] as (typeof points)[number];
  const cx = 100 - opposite.x / 2,
    cy = 42.5 - opposite.y / 2;
  for (const p of points) {
    p.x += cx;
    p.y += cy;
  }
  return points;
}
const route = path();
export function circuit(phase: number): PathPoint {
  const time = wrap(phase) * lap;
  let lo = 0,
    hi = route.length - 1;
  while (hi - lo > 1) {
    const middle = (hi + lo) >> 1;
    if ((route[middle]?.t ?? 0) > time) hi = middle;
    else lo = middle;
  }
  const from = route[lo] as (typeof route)[number],
    to = route[hi] as (typeof route)[number];
  const k = (time - from.t) / (to.t - from.t);
  const u = (lo + k) / segments;
  return {
    x: lerp(from.x, to.x, k),
    y: lerp(from.y, to.y, k),
    yaw: lerp(from.yaw, to.yaw, k),
    cycle: wrap(u + 0.39),
    turn: bend(u),
    change: (bend(u + 0.001) - bend(u - 0.001)) * 500,
  };
}
