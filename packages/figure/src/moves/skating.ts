// The ways to move over the ice. Each foot's way is told beside the hips or
// the player's middle; where its skate points follows from its way over the ice.
import { drive, keyed, type Plan, ramp, type Skate, wave } from "./form";
import { ease, walk } from "./steps";

const at = (rows: number[], n: number) => rows[n] as number;
const turnedOut = (i: number, degrees: number) => (i === 0 ? -degrees : degrees);

const stand: Plan = {
  name: "Stand",
  kind: "skater",
  seconds: 6,
  loop: true,
  at(t) {
    // The weight goes over and back unevenly; two breaths; the eyes have their own time.
    const shift = 0.75 * wave(t / 6 - 0.2) + 0.25 * wave(t / 3 - 0.55);
    const late = 0.75 * wave((t - 0.12) / 6 - 0.2) + 0.25 * wave((t - 0.12) / 3 - 0.55);
    const breath = wave(t / 3);
    const sway = 0.04 * shift;
    return {
      way: [0, 0, 0],
      hips: [-0.1 + 0.01 * wave(t / 6 - 0.05), sway, 0.835 + 0.004 * breath - 0.008 * shift],
      yaw: 2 * shift,
      roll: 1.5 * shift,
      lean: 39 - 1.4 * breath,
      side: -3 - 1.7 * late,
      twist: 22 - 2 * late,
      skates: [
        { at: [-0.02, -0.21, 0], turn: -9 },
        { at: [0.03, 0.21, 0], turn: 9 },
      ],
      stick: { at: [0.18 + 0.006 * breath, 0.2 + 0.025 * late, 0.935 + 0.006 * breath], aim: -32 + 2.5 * wave(t / 6 - 0.1) },
      other: { down: 0.41 },
      look: [6 * wave(t / 6 + 0.35) + 2 * wave(t / 2), -5 + breath],
    };
  },
};

const glide: Plan = {
  name: "Glide",
  kind: "skater",
  seconds: 4,
  loop: true,
  at(t) {
    const u = t / 4;
    const shift = wave(u - 0.25);
    return {
      way: [5.5 * t, 0, 0],
      hips: [-0.06, 0.06 * shift, 0.785 + 0.008 * wave(2 * u)],
      yaw: 3 * wave(u - 0.1),
      roll: 1.5 * shift,
      lean: 43 + 1.5 * wave(2 * u - 0.3),
      side: -3 + 2 * wave(u - 0.4),
      twist: 20 - 3 * wave(u - 0.2),
      skates: [
        { at: [0.05 + 0.07 * wave(u), -0.17 + 0.03 * shift, 0], turn: 0, edge: 1 },
        { at: [0.05 - 0.07 * wave(u), 0.17 + 0.03 * shift, 0], turn: 0, edge: 1 },
      ],
      stick: { at: [0.21, 0.22 + 0.03 * shift, 0.89 + 0.01 * wave(u - 0.1)], aim: -30 + 2 * wave(u - 0.3) },
      other: { down: 0.41 },
      look: [4 * wave(u + 0.3), -4],
    };
  },
};

// The skates stand against the ice: each comes down under the body, carries it, then
// turns out and is left behind along its own steel until the leg is long.
const STRIDE = 40 / 30;
/** The body stands over the foot that glides: left while the right leg pushes. */
const strideSway = (t: number) => 0.15 * wave(t / STRIDE - 0.79);
const strideHips = (t: number) => {
  const u = t / STRIDE;
  return [0.01 * wave(2 * u - 0.2), strideSway(t), 0.785 + 0.012 * wave(2 * u - 0.55)];
};
const strideYaw = (t: number) => 8 * wave(t / STRIDE - 0.12);
const strideWay = (t: number) => [8.5 * t, 0, 0];
const strideFoot = ([0, 1] as const).map((side) => {
  const sign = side === 0 ? -1 : 1;
  const from = side * (STRIDE / 2);
  return walk({ way: strideWay, hips: strideHips, yaw: strideYaw, side, loop: STRIDE }, [
    { from, to: from + 0.84, at: [0.14, sign * 0.03], turn: [sign * 0.5, sign * 1.5], push: { from: from + 0.4, way: sign, long: 0.8785 }, lag: 1.6 },
  ]);
}) as [(t: number) => Skate, (t: number) => Skate];

const stride: Plan = {
  name: "Stride",
  kind: "skater",
  seconds: STRIDE,
  loop: true,
  at(t) {
    const u = t / STRIDE;
    const sway = strideSway(t);
    // +1 while the left leg pushes: the left hand goes ahead, the right one back.
    const arms = wave(u - 0.13);
    const later = wave(u - 0.13 - 0.045);
    return {
      way: strideWay(t),
      hips: strideHips(t),
      yaw: strideYaw(t),
      roll: 3 * wave(u - 0.4),
      lean: 54 + 1.5 * wave(2 * u - 0.1),
      side: 5 * wave(u - 0.8),
      twist: -20 * wave(u - 0.15),
      skates: [strideFoot[0](t), strideFoot[1](t)],
      stick: {
        at: [0.5 + 0.17 * arms, 0.8 * sway + 0.17 - 0.08 * arms, 0.88 + 0.05 * arms],
        aim: -40 - 14 * later,
        heel: 0.12 + 0.04 * wave(2 * u - 0.1),
      },
      other: { at: [0.31 - 0.29 * arms, 0.8 * sway - 0.29 - 0.13 * arms, 0.89 - 0.02 * arms] },
      elbows: [
        [-0.4 - 0.15 * arms, 0.6, -0.65 + 0.2 * arms],
        [-0.8 + 0.3 * arms, 0.42, -0.6],
      ],
      look: [0, -2],
    };
  },
};

const CROSS = 36 / 30;
const RING = 4.8;
const PACE = 5.6;
// Beside the player's middle on the ring, whose center is at the left. The outside
// skate comes down over the inside one, which is pushed away under the body.
const crossWay = (t: number) => {
  const turn = (PACE / RING) * t;
  return [RING * Math.sin(turn), RING * (1 - Math.cos(turn)), (turn * 180) / Math.PI];
};
const crossHips = (t: number) => {
  const u = t / CROSS;
  return [-0.01 + 0.012 * wave(2 * u), 0.51 + 0.03 * wave(u - 0.62), 0.685 + 0.012 * wave(2 * u - 0.1)];
};
const crossYaw = (t: number) => 3 + 9 * wave(t / CROSS - 0.02);
const crossRoll = (t: number) => -13 + 3 * wave(t / CROSS - 0.4);
const crossBody = { way: crossWay, hips: crossHips, yaw: crossYaw, roll: crossRoll, loop: CROSS };
const outside = walk({ ...crossBody, side: 0 }, [{ from: 0, to: 0.68, at: [0.28, 0.22], turn: [2, 1], push: { from: 0.32, way: -1, long: 0.878 }, lag: 1.1, high: 0.14 }]);
const inside = walk({ ...crossBody, side: 1 }, [{ from: 0.53, to: 1.17, at: [0.18, 0.39], turn: [2, 1], push: { from: 0.78, way: -1, long: 0.878 }, lag: 1.1, high: 0.12 }]);
const crossover: Plan = {
  name: "Crossover",
  kind: "skater",
  seconds: CROSS,
  loop: true,
  at(t) {
    const u = t / CROSS;
    return {
      way: crossWay(t),
      hips: crossHips(t),
      yaw: crossYaw(t),
      roll: crossRoll(t),
      lean: 42 + 1.5 * wave(2 * u),
      side: 25 + 3 * wave(u - 0.55),
      twist: 26 - 7 * wave(u - 0.07),
      skates: [outside(t), inside(t)],
      stick: { at: [0.38 + 0.015 * wave(u), 0.86 + 0.03 * wave(u - 0.55), 0.785 + 0.01 * wave(2 * u)], aim: -29 + 3 * wave(u - 0.3) },
      other: { down: 0.41 },
      look: [24 + 2 * wave(u - 0.2), -4],
    };
  },
};

const CUT = 44 / 30;
// Backwards: the foot goes out and ahead in a half circle, then glides home.
const cut = keyed(
  [
    [0, -0.02, 0.13, 0],
    [0.12, 0.03, 0.17, 0],
    [0.26, 0.17, 0.35, 0],
    [0.36, 0.26, 0.45, 0],
    [0.48, 0.24, 0.4, 0],
    [0.62, 0.12, 0.23, 0],
    [0.76, 0.02, 0.14, 0],
    [0.88, -0.02, 0.12, 0],
  ],
  { loop: 1, soft: 0.05 },
);
const backward: Plan = {
  name: "Backward",
  kind: "skater",
  seconds: CUT,
  loop: true,
  at(t) {
    const u = t / CUT;
    // The right foot cuts around u = .3: the weight is on the left one then.
    const sway = 0.07 * wave(u - 0.36);
    const foot = (i: number) => {
      const [x, o] = cut(u + i / 2) as [number, number];
      return { at: [0.02 + x, sway * 0.5 + turnedOut(i, o), 0], turn: 0, edge: 1, back: true };
    };
    return {
      way: [-5 * t, 0, 0],
      hips: [-0.13, sway, 0.745 + 0.01 * wave(2 * u)],
      yaw: 7 * wave(u - 0.3),
      roll: 2 * wave(u - 0.4),
      lean: 34 + wave(2 * u),
      side: 2 * wave(u - 0.5),
      twist: -9 * wave(u - 0.3),
      skates: [foot(0), foot(1)],
      stick: { at: [0.36 + 0.02 * wave(2 * u), 0.15 + sway * 0.6, 0.86], aim: -16 + 4 * wave(u - 0.2) },
      other: { at: [0.27 + 0.05 * wave(u - 0.3), sway - 0.36, 0.82 + 0.02 * wave(2 * u)] },
      elbows: [
        [-0.6, 0.4, -0.7],
        [-0.35, 0.7, -0.6],
      ],
      look: [0, -3],
    };
  },
};

const TURN = 3;
const pace = keyed([[0, 6.6], [0.6, 6.3], [1.3, 4.6], [1.9, 4.5], [2.4, 5.2], [2.8, 5.8], [TURN, 5.9]], { soft: 0.08 });
const curl = keyed([[0, 0], [0.35, 0], [0.8, 120], [1.15, 140], [1.6, 125], [2.05, 0], [TURN, 0]], { soft: 0.07 });
const curled = drive((t) => at(pace(t), 0), (t) => at(curl(t), 0), TURN);
const turnRight = keyed([[0, 0.0, -0.16, 0], [0.45, -0.05, -0.18, 0], [0.9, -0.14, -0.14, 0], [1.6, -0.15, -0.13, 0], [1.9, -0.1, -0.16, 0], [TURN, -0.1, -0.16, 0]], { soft: 0.035 });
const turnLeft = keyed(
  [[0, 0.06, 0.16, 0], [0.45, 0.14, 0.14, 0], [0.9, 0.26, 0.12, 0], [1.6, 0.26, 0.12, 0], [2.0, 0.12, 0.08, 0], [2.5, 0.06, 0.08, 0], [TURN, 0.03, 0.14, 0]],
  { soft: 0.05 },
);
/** As far in as the turn asks: speed times turning against the weight. A body leads a little. */
function tightLean(t: number) {
  const into = (s: number) => (Math.atan((at(pace(s), 0) * at(curl(s), 0) * Math.PI) / 180 / 9.81) * 180) / Math.PI;
  return { fall: 0.86 * into(t + 0.05), early: into(t + 0.22) / 45 };
}
const tightDeep = (t: number) => Math.sin((tightLean(t).fall * Math.PI) / 180);
/** Out of the turn the outside leg pushes. */
const tightPush = (t: number) => ease(1.9, 2.3, t) * (1 - ease(2.3, 2.8, t));
const tightYaw = (t: number) => 6 * tightLean(t).early - 6 * tightPush(t);
const tightHips = (t: number) => {
  const [deep, push] = [tightDeep(t), tightPush(t)];
  return [-0.03 + 0.05 * push, 0.64 * deep + 0.07 * push, 0.13 + 0.665 * Math.cos((tightLean(t).fall * Math.PI) / 180) - 0.02 * push];
};
/** From then on the outside skate is told by its steps. */
const OUT = 1.86;
const tightExit = walk({ way: curled, hips: tightHips, yaw: tightYaw, side: 0 }, [
  { from: OUT, to: 2.36, at: [at(turnRight(OUT), 0), at(turnRight(OUT), 1)], turn: [-0.5, -1], push: { from: 1.98, way: -1, long: 0.878 }, lag: 1.2 },
  { from: 2.82, to: 4, at: [0.08, -0.12], turn: [0, 0] },
]);
const tight: Plan = {
  name: "Tight turn",
  kind: "skater",
  seconds: TURN,
  loop: false,
  at(t) {
    const way = curled(t);
    const { early } = tightLean(t);
    const push = tightPush(t);
    const deep = tightDeep(t);
    const hips = tightHips(t);
    return {
      way,
      hips,
      yaw: tightYaw(t),
      roll: -0.42 * tightLean(t).fall,
      lean: 43 - 3 * early,
      side: 0.55 * tightLean(t).fall + 3 * push,
      twist: 22 + 10 * early + 3 * push,
      skates: [t < OUT ? { at: turnRight(t), turn: 0, edge: 1 } : tightExit(t), { at: turnLeft(t), turn: 0, edge: 1 }],
      stick: {
        at: [0.24 + 0.08 * early, 0.23 + 0.74 * deep + 0.06 * push, 0.9 - 0.17 * deep],
        aim: -31 + 16 * early,
        heel: 0.02 * push,
      },
      other: { down: 0.41 },
      look: [34 * tightLean(t - 0.03).early, -5],
    };
  },
};

const HALT = 2.4;
const slowing = (t: number) => [7.2 - 0.3 * ease(0, 0.6, t) - 6.9 * ease(0.42, 1.68, t)];
const straight = drive((t) => at(slowing(t), 0), () => 0, HALT);
const square = (t: number) => [90 * ease(0.32, 0.7, t)];
const stop: Plan = {
  name: "Hockey stop",
  kind: "skater",
  seconds: HALT,
  loop: false,
  at(t) {
    const [x = 0, y = 0] = straight(t);
    // The skates lead the turn, the hips follow, the shoulders stay with the way.
    const skates = at(square(t + 0.03), 0);
    const hips = at(square(t), 0) * 0.92;
    const s = skates / 90;
    const slow = (at(slowing(t - 0.02), 0) - at(slowing(t + 0.02), 0)) / 0.04;
    const back = (Math.atan(slow / 9.81) * 180) / Math.PI;
    const fall = Math.sin((back * Math.PI) / 180);
    // Light on the ice for the turn, then deep into it.
    const [rise, sink] = [ramp(0.2, 0.42, t) * (1 - ramp(0.45, 0.72, t)), ramp(0.6, 0.95, t) * (1 - ramp(1.35, 1.9, t))];
    const low = 0.785 + 0.055 * rise - 0.045 * sink + 0.04 * ramp(1.4, 2.1, t);
    const height = 0.12 + (low - 0.12) * Math.cos((back * Math.PI) / 180);
    // Told along the way: the hips stay behind the skates, which bite ahead of them.
    const foot = (i: number, ahead: number, left: number) => {
      const wide = 0.17 + 0.05 * sink;
      const [c, d] = [Math.cos((skates * Math.PI) / 180), Math.sin((skates * Math.PI) / 180)];
      const out = i === 0 ? -wide : wide;
      return { at: [ahead * c - out * d, ahead * d + out * c + left, light], turn: skates };
    };
    // No weight on the steel while it turns.
    const light = 0.082 * ease(0.29, 0.43, t) * (1 - ease(0.6, 0.76, t));
    const lead = 0.62 * fall;
    return {
      way: [x + lead * 0.5, y, 0],
      hips: [-lead - 0.05 * (1 - s), -0.09 * s, height],
      yaw: hips,
      roll: 0.35 * back * s,
      lean: 40 - 4 * sink - 3 * ramp(1.4, 2.1, t),
      side: 0.35 * back * s,
      twist: 18 - 30 * s + 34 * ramp(1.2, 1.7, t),
      skates: [foot(0, 0.06, 0), foot(1, -0.03, 0)],
      stick: stopStick(t, lead, s, height),
      other: { down: 0.41 },
      look: [28 * s * ramp(1.2, 2, t), -5],
    };
  },
};
function stopStick(t: number, lead: number, s: number, height: number) {
  // The blade stays on the ice, ahead of the body and a little to its right.
  const hips = (at(square(t), 0) * 0.92 * Math.PI) / 180;
  const [c, d] = [Math.cos(hips), Math.sin(hips)];
  const [ahead, left] = [0.25 + 0.07 * s, 0.22 - 0.06 * s * (1 - ramp(1.2, 1.7, t))];
  return {
    at: [ahead * c - left * d - lead - 0.05 * (1 - s), ahead * d + left * c - 0.09 * s, height + 0.12 - 0.02 * s],
    aim: at(square(t - 0.04), 0) * 0.66 - 30 + 18 * ramp(1.2, 1.8, t),
  };
}

// Short steps on turned out skates at first, each longer and straighter than the one before.
const START = 2;
const gain = keyed([[0, 0], [0.14, 0], [0.42, 1.7], [0.76, 3.2], [1.1, 4.4], [1.5, 5.4], [START, 6.1], [2.6, 6.4]], { soft: 0.05 });
const off = drive((t) => at(gain(t), 0), () => 0, START);
// Hips ahead, left, up; +1 while the left leg pushes; how far into the run.
const startBody = keyed(
  [
    [0, -0.08, 0, 0.8, 0], [0.16, 0, 0.0, 0.765, -0.3], [0.38, 0.05, 0.05, 0.775, -1], [0.72, 0.04, -0.06, 0.78, 1],
    [1.08, 0.03, 0.08, 0.785, -1], [1.5, 0.02, -0.1, 0.795, 1], [1.95, 0.01, 0.11, 0.8, -1], [2.35, 0.01, -0.12, 0.8, 1],
  ],
  { soft: 0.05 },
);
const startHips = (t: number) => startBody(t).slice(0, 3);
const startYaw = (t: number) => 7 * at(startBody(t), 3);
const startRight = walk({ way: off, hips: startHips, yaw: startYaw, side: 0 }, [
  { from: -0.5, to: 0.42, at: [-0.02, -0.17], turn: [-14, -22], push: { from: 0.12, way: -1, most: 40 }, lag: 0.5, high: 0.105 },
  { from: 0.74, to: 1.1, at: [0.18, -0.08], turn: [-26, -22], push: { from: 0.82, way: -1, most: 40, long: 0.872 }, lag: 1.3, high: 0.12 },
  { from: 1.48, to: 1.99, at: [0.17, -0.04], turn: [-6, -4], push: { from: 1.64, way: -1, most: 40, long: 0.878 }, lag: 1.3 },
  { from: 2.4, to: 3, at: [0.14, -0.04], turn: [0, 0] },
]);
const startLeft = walk({ way: off, hips: startHips, yaw: startYaw, side: 1 }, [
  { from: -0.5, to: 0.12, at: [0.03, 0.17], turn: [14, 16], high: 0.1 },
  { from: 0.39, to: 0.76, at: [0.19, 0.11], turn: [30, 30], push: { from: 0.46, way: 1, most: 40, long: 0.862 }, lag: 1, high: 0.115 },
  { from: 1.1, to: 1.54, at: [0.18, 0.05], turn: [13, 9], push: { from: 1.22, way: 1, most: 40, long: 0.873 }, lag: 1.3, high: 0.13 },
  { from: 1.93, to: 3, at: [0.15, 0.04], turn: [0, 1] },
]);
const start: Plan = {
  name: "Start",
  kind: "skater",
  seconds: START,
  loop: false,
  at(t) {
    const go = ramp(0.02, 0.4, t);
    const [, sway, z, s] = startBody(t) as [number, number, number, number];
    const later = at(startBody(t - 0.06), 3);
    return {
      way: off(t),
      hips: startHips(t),
      yaw: startYaw(t),
      roll: -1.5 * s,
      lean: 40 + 17 * go - 4 * ramp(0.8, 1.8, t),
      side: -2 * s - 3 * (1 - go),
      twist: 21 * (1 - go) + go * (9 - 13 * s),
      skates: [startRight(t), startLeft(t)],
      stick: {
        at: [0.2 + 0.1 * go + 0.04 * later * go, 0.21 - 0.02 * go + 0.8 * sway - 0.04 * later * go, z + 0.12 - 0.03 * go + 0.02 * later * go],
        aim: -32 - 12 * later * go,
        heel: 0.07 * go,
      },
      other: { down: 0.4 },
      look: [0, -3],
    };
  },
};

export const SKATING: Plan[] = [stand, glide, stride, crossover, backward, tight, stop, start];

