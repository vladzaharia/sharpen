import type { ExerciseId } from "../../../../src/training/away/catalog";
import { crease } from "./crease";
import {
  add,
  dumbbell,
  ease,
  forward,
  hinge,
  limbs,
  mix,
  type Pose,
  posture,
  rad,
  right,
  skeleton,
  unit,
} from "./rig";
import { standing } from "./standing";
import { broadJump, highPlank, quickSteps, tandem } from "./transitions";

function side(p: Pose, key: ExerciseId, t: number) {
  const plank = key === "side-plank";
  p.pelvis = [0, 13 + (plank ? 16 * t : 0), 0];
  const rise = (35 - p.pelvis[1]) / Math.hypot(51, 18);
  posture(
    p,
    plank ? (Math.asin(rise) + Math.atan2(18, 51)) / rad - 90 : -77,
    90,
  );
  const { left: a, right: b } = p;
  p.center = [0, 40, -8];
  p.height = 154;
  p.yaw = key === "inner-leg-lift" ? 68 : 81;
  p.pitch = key === "inner-leg-lift" ? 34 : 17;
  for (const l of [a, b]) {
    const top = l === b;
    const h = top ? 16 : 7;
    l.knee = [0, h, 42];
    l.ankle = [0, h, 83];
    l.foot = [-1, 0, 0];
    l.elbow = add(l.shoulder, [-21, 0, 15]);
    l.wrist = add(l.elbow, [-6, -13, 20]);
    if (key === "clamshell") {
      l.knee = [-33 + (top ? 9 * t : 0), h + (top ? 28 * t : 0), 29];
      l.ankle = [-5, h, 58];
    } else if (plank) {
      l.knee = [0, h, l.hip[2] + Math.sqrt(43 ** 2 - (l.hip[1] - h) ** 2)];
      l.ankle = [37, h, l.knee[2] + 20];
    } else if (!top && key === "outer-leg-lift") {
      l.knee = [0, 7, 42];
      l.ankle = [36, 7, 64];
    } else if (top && key === "inner-leg-lift") {
      l.knee = [-41, 27, 12];
      l.ankle = [-32, 8, 48];
    } else if (top === (key === "outer-leg-lift")) {
      const lift = t * (top ? 0.54 : 0.23);
      l.ankle = [0, h + 83 * Math.sin(lift), 83 * Math.cos(lift)];
      l.knee = mix(l.hip, l.ankle, 0.51);
    }
    if (!top) {
      l.elbow = plank ? [0, 5, l.shoulder[2]] : [0, 5, l.shoulder[2] - 30];
      l.wrist = add(l.elbow, plank ? [-26, 0, 0] : [-3, 19, 17]);
    } else {
      l.wrist = add(p.pelvis, [-7, 13, 0]);
      l.elbow = hinge(l.shoulder, l.wrist, [0, 1, 0.2], 30, 26);
    }
  }
}

function supine(p: Pose, key: ExerciseId, t: number) {
  const march = key === "bridge-march";
  const one = key === "single-leg-bridge";
  const lift = march ? 1 : key === "bridge" || one ? t : 0;
  const angle = 23 * lift;
  p.pelvis = [
    0,
    10 + 51 * Math.sin(angle * rad),
    51 * Math.cos(angle * rad) - 51,
  ];
  posture(p, -90 - angle);
  p.center = [0, 30, -10];
  p.height = 143;
  p.yaw = 71;
  p.pitch = 15;
  if (key === "dead-bug") {
    p.height = 158;
    p.center = [0, 33, -12];
  }
  for (const l of [p.left, p.right]) {
    const s = l.sign;
    l.ankle = [s * 13, 8, 51];
    l.wrist = [s * 28, 5, 2];
    l.armPole = [s * 0.6, -1, -0.1];
    l.legPole = [0, 1, 0];
    if (key === "dead-bug") {
      const reach = s === 1 ? t : 0;
      l.ankle = [s * 11, 53 - 33 * reach, 41 + 42 * reach];
      const swing = s === -1 ? t : 0;
      l.wrist = add(l.shoulder, [
        0,
        55 * Math.cos(swing * 1.47),
        -55 * Math.sin(swing * 1.47),
      ]);
    }
    if (key === "floor-press") {
      l.wrist = [s * (42 - 25 * t), 32 + t * 33, -51];
      l.armPole = [s, -1, 0.4];
      dumbbell(p, l.wrist, right);
    }
    if (march && s === 1) l.ankle = [10, 8 + 21 * t, 51 - 7 * t];
    if (one && s === 1) l.ankle = add(l.hip, [0, 40, 42]);
    limbs(l);
    if (key === "floor-press") {
      l.elbow = hinge(l.shoulder, l.wrist, [s, -1, 0.23], 29, 26);
    }
    if (key === "ball-squeeze") l.knee[0] = s * (16 - 4 * t);
  }
  if (key === "ball-squeeze") {
    // Look between the knees so the near thigh doesn't hide the ball.
    p.yaw = 21;
    p.pitch = 34;
    p.center = [0, 19, 0];
    const center = mix(p.left.knee, p.right.knee, 0.5);
    p.equipment.push({ a: center, b: center, size: 19 - 5 * t, kind: "ball" });
  }
}

function prone(p: Pose, key: ExerciseId, t: number) {
  const dog = key === "bird-dog",
    forearm = key === "front-plank";
  const low = key === "push-up" ? t : 0;
  const h = forearm ? 20 + t * 7.5 : 39 - 22 * low;
  p.pelvis = [0, dog ? 49 : h, 0];
  const angle = dog
    ? 90
    : Math.acos(forearm ? (35 - h) / 51 : (h - 10) / 81) / rad;
  posture(p, angle);
  p.center = [0, 36, 0];
  p.yaw = key === "shoulder-tap" ? 24 : 69;
  p.pitch = key === "shoulder-tap" ? 3 : 14;
  p.height = 145;
  if (dog) {
    p.height = 174;
    p.center[1] = 30;
  }
  for (const l of [p.left, p.right]) {
    const s = l.sign;
    const reach = dog && s === 1 ? t : 0;
    l.ankle = [s * 15, 15, -Math.sqrt(84 ** 2 - (h - 15) ** 2)];
    l.foot = [0, -1, 0.32];
    l.wrist = [s * 21, 5, 49];
    l.armPole = [s * 0.62, -0.1, -1];
    l.legPole = [0, -1, 0];
    if (dog) {
      const thigh = reach * 1.56;
      l.knee = add(l.hip, [0, -43 * Math.cos(thigh), -43 * Math.sin(thigh)]);
      l.ankle = add(l.knee, [0, 3, 41 * -1]);
      l.foot = [0, -0.18, -1];
      if (s === -1)
        l.wrist = add(l.shoulder, [
          0,
          -45 * Math.cos(t * 1.55),
          45 * Math.sin(t * 1.55) + 9 * t,
        ]);
    }
    if (key === "shoulder-tap" && s === -1) {
      l.wrist = mix(l.wrist, add(p.right.shoulder, [-5, -9, 1]), t);
      l.armPole = [-0.6, -1, -0.4];
    }
    const knee = l.knee;
    limbs(l);
    if (dog) l.knee = knee;
    if (forearm) {
      l.knee = add(l.hip, [
        0,
        6 + 15 * t - h,
        -Math.sqrt(43 ** 2 - (6 + 15 * t - h) ** 2),
      ]);
      l.ankle = [
        s * 11,
        15,
        l.knee[2] - Math.sqrt(42 ** 2 - (15 - l.knee[1]) ** 2),
      ];
      l.elbow = [s * 17, 5, 48];
      l.wrist = [s * 13, 5, 74];
    }
  }
}

function allFours(
  p: Pose,
  key: "bear-hold" | "hydrant" | "donkey-kick",
  t: number,
) {
  const bear = key === "bear-hold";
  const rise = bear ? 5 * t : 0;
  // Hover a few centimetres without sliding the toes or palms.
  const shin = Math.sqrt(42 ** 2 - 13.5 ** 2);
  const shift = Math.sqrt(42 ** 2 - (13.5 - rise) ** 2) - shin;
  p.pelvis = [0, 49 + rise, shift];
  posture(p, Math.acos((60 - p.pelvis[1]) / 51) / rad);
  p.center = [0, 42, 7];
  p.height = key === "donkey-kick" ? 149 : key === "hydrant" ? 137 : 119;
  p.yaw = key === "hydrant" ? -24 : -78;
  p.pitch = key === "hydrant" ? 22 : 2;
  for (const l of [p.left, p.right]) {
    const move = l === p.right ? t : 0;
    const out = key === "hydrant" ? 46 * rad * move : 0;
    const kick = key === "donkey-kick" ? (Math.PI / 2) * move : 0;
    l.knee = add(
      l.hip,
      [Math.sin(out), -Math.cos(kick) * Math.cos(out), -Math.sin(kick)],
      43,
    );
    l.ankle = bear
      ? [9 * l.sign, 19.5, -shin]
      : add(l.knee, [0, Math.sin(kick), -Math.cos(kick)], 42);
    l.foot = bear ? [0, -1, 0.17] : [0, 0, -1];
    l.wrist = [18 * l.sign, 4.4, 50];
    l.elbow = hinge(l.shoulder, l.wrist, [l.sign * 0.4, 0, -1], 30, 26);
    l.hand = add(l.wrist, forward, 7);
  }
}

function proneY(p: Pose, t: number) {
  p.pelvis = [0, 11, 0];
  posture(p, 88);
  p.center = [0, 12, 9];
  p.height = 171;
  p.yaw = 74;
  p.pitch = 1;
  p.other = { yaw: 112, pitch: 55 };
  for (const l of [p.left, p.right]) {
    const s = l.sign;
    l.ankle = add(l.hip, unit([s * 0.05, -0.025, -1]), 85);
    l.foot = [0, 0, -1];
    l.knee = mix(l.hip, l.ankle, 43 / 85);
    const direction = unit([s * 0.54, -0.145 + 0.21 * t, 0.84]);
    l.elbow = add(l.shoulder, direction, 30);
    l.wrist = add(l.elbow, direction, 26);
    l.hand = add(l.wrist, direction, 6);
    l.thumb = add(l.hand, [0, 5.5, -1]);
  }
}

// A complete repetition. The player can stop on either end or inspect
// any point of the movement. Locomotion uses the entire time interval.
export function pose(key: ExerciseId, percent: number) {
  const u = Math.max(0, Math.min(percent, 100)) * 0.01;
  const t = ease((0.5 - Math.abs(u - 0.5)) / 0.46);
  const p = skeleton();
  if (crease(p, key, t) || standing(p, key, t, u)) return p;
  switch (key) {
    case "fast-feet":
      quickSteps(p, u);
      break;
    case "broad-jump":
      broadJump(p, u);
      break;
    case "heel-walk":
      tandem(p, u);
      break;
    case "squat-thrust":
    case "plank-reach":
    case "mountain-climber":
      highPlank(p, key, t, u);
      break;
    case "hydrant":
    case "donkey-kick":
    case "bear-hold":
      allFours(p, key, t);
      break;
    case "prone-y":
      proneY(p, t);
      break;
    case "inner-leg-lift":
    case "outer-leg-lift":
    case "side-plank":
    case "clamshell":
      side(p, key, t);
      break;
    case "push-up":
    case "shoulder-tap":
    case "bird-dog":
    case "front-plank":
      prone(p, key, t);
      break;
    default:
      supine(p, key, t);
  }
  return p;
}
