import type { ExerciseId } from "../../../../src/training/away/catalog";
import {
  add,
  band,
  bench,
  diff,
  dumbbell,
  ease,
  forward,
  hinge,
  limbs,
  mix,
  type Point,
  type Pose,
  pivot,
  posture,
  rad,
  right,
  support,
  unit,
  up,
} from "./rig";

type Arms =
  | "reach"
  | "hips"
  | "guard"
  | "carry"
  | "goblet"
  | "pull"
  | "curl"
  | "row"
  | "press"
  | "turn"
  | "open"
  | "wall"
  | "overhead"
  | "balance"
  | "walk"
  | "push";

function seated(
  p: Pose,
  key: "chair-rise" | "wrist-curl" | "knee-extension",
  t: number,
) {
  const stand = key === "chair-rise";
  const curl = key === "wrist-curl";
  const forwardShift = stand ? ease(t / 0.4) : 0;
  const rise = stand ? ease((t - 0.25) / 0.75) : 0;
  p.pelvis = [-10 * forwardShift, 53 + 39 * rise, 6 * forwardShift + 34 * rise];
  posture(p, curl ? 54 : 40 * (forwardShift - rise));
  bench(p, 0, 44, -9, 47, 36);
  p.yaw = curl ? -77 : -72;
  if (curl) p.other = { yaw: -32, pitch: 24 };
  if (stand) {
    p.pitch = 3;
    support(p, [0, 1.5, -30], [0, 172, -30], 3);
  }
  p.center = [0, stand ? 89 : curl ? 59 : 68, 23];
  p.height = stand ? 208 : curl ? 148 : 165;
  for (const l of [p.left, p.right]) {
    const s = l.sign;
    l.ankle = [s * 12, 8, stand ? 40 : 43];
    l.wrist = stand ? add(l.shoulder, forward, 55) : [s * 22, 49, 6];
    if (stand && s === 1) {
      l.ankle = [l.hip[0] + 4, 14 + 2 * rise, 63 + 12 * rise];
      l.foot = [0, 0.32, 1];
    }
    limbs(l);
    if (stand && s === -1) {
      // As the pelvis shifts over the left foot, keep the working
      // knee tracking over its toes in that same vertical plane.
      const lateral = l.hip[0] - l.ankle[0];
      l.knee = hinge(
        [l.ankle[0], l.hip[1], l.hip[2]],
        l.ankle,
        forward,
        Math.sqrt(43 ** 2 - lateral ** 2),
        42,
      );
    }
    if (key === "knee-extension" && s === 1) {
      const angle = (Math.PI / 2) * t;
      // The thigh remains on the seat. Only the lower leg swings.
      l.knee = [12, 50, Math.sqrt(43 ** 2 - 3 ** 2 - 3 ** 2)];
      l.ankle = add(l.knee, [0, -Math.cos(angle), Math.sin(angle)], 42);
      l.foot = [0, Math.sin(angle), Math.cos(angle)];
    }
    if (curl && s === 1) {
      // Keep the elbow and forearm on the thigh. The hand rotates the
      // weight about a wrist just beyond the kneecap.
      const y = 63;
      const reach = Math.sqrt(30 ** 2 - (l.shoulder[1] - y) ** 2 - 2 ** 2);
      l.elbow = [16, y, l.shoulder[2] - reach];
      l.wrist = add(l.elbow, forward, 26);
      const angle = (-28 + 71 * t) * rad;
      l.hand = add(l.wrist, [0, Math.sin(angle), Math.cos(angle)], 10);
      dumbbell(p, l.hand, right);
    }
  }
}

function chop(p: Pose, t: number) {
  p.yaw = -13;
  p.other = { yaw: 35, pitch: 14 };
  p.height = 222;
  p.center = [-20, 87, 9];
  p.pelvis = [0, 88, -4];
  // Turn the rib cage and hips together. The left heel can come up
  // while the ball of the foot remains in place.
  posture(p, 0, 37 - 82 * t);
  const turn = (-16 + 43 * t) * rad;
  const heel = ease((t - 0.35) / 0.65);
  const hands = add(add(p.pelvis, up, 46), p.chest, 51);
  for (const l of [p.left, p.right]) {
    const s = l.sign;
    l.hip = add(p.pelvis, [Math.cos(turn), 0, -Math.sin(turn)], 9 * s);
    l.ankle = [s * 18, 8, 0];
    l.foot = forward;
    if (l === p.left) {
      pivot(l, "soleFront", [0.58 * heel, -0.41 * heel, 1]);
      l.legPole = [0.7 * heel, 0, 1];
    }
    l.wrist = add(hands, p.across, s * 3.5);
    l.hand = add(hands, p.chest, 4);
    limbs(l);
  }
  const anchor: Point = [-110, 134, 30];
  support(p, [-110, 1.5, 30], [-110, 173, 30]);
  band(p, anchor, add(hands, p.chest, 4), 3);
}

function raises(
  p: Pose,
  key: "reverse-fly" | "lateral-raise" | "overhead-press",
  t: number,
) {
  const fly = key === "reverse-fly";
  const press = key === "overhead-press";
  if (fly) p.pelvis = [0, 80, -24];
  posture(p, fly ? 65 : 0);
  p.yaw = fly ? 24 : 14;
  p.center[1] = press ? 106 : fly ? 67 : 89;
  p.height = press ? 238 : fly ? 165 : 199;
  for (const l of [p.left, p.right]) {
    const s = l.sign;
    l.knee = hinge(l.hip, l.ankle, forward, 43, 42);
    if (press) {
      const angle = (55 + 122 * t) * rad;
      const out = Math.sin(angle);
      l.elbow = add(
        l.shoulder,
        [s * out * Math.cos(0.24), -Math.cos(angle), out * Math.sin(0.24)],
        30,
      );
      l.wrist = add(l.elbow, up, 26);
    } else {
      const start = fly ? 0.06 : 0.18;
      const angle = start + (1.49 - start) * t;
      l.wrist = add(l.shoulder, [
        s * 54 * Math.sin(angle),
        -54 * Math.cos(angle),
        6,
      ]);
      l.elbow = hinge(l.shoulder, l.wrist, [s * 0.2, 0.1, -1], 30, 26);
    }
    l.hand = add(l.wrist, unit(diff(l.wrist, l.elbow)), 5);
    dumbbell(p, l.hand, press ? right : forward);
  }
}

export function standing(p: Pose, key: ExerciseId, t: number, u: number) {
  const { left: a, right: b } = p;
  let incline = 0,
    arms: Arms = "guard",
    armTime = t;
  const lower = (drop: number, back: number, tilt: number) => {
    p.pelvis = [0, 92 - drop * t, -back * t];
    incline = tilt * t;
  };
  const wide = (w: number) => {
    for (const l of [a, b]) {
      l.ankle = [w * l.sign, 8, 0];
      l.foot = [0.33 * l.sign, 0, 1];
      l.legPole = [0.4 * l.sign, 0, 1];
    }
  };
  switch (key) {
    case "chair-rise":
    case "wrist-curl":
    case "knee-extension":
      seated(p, key, t);
      return true;
    case "band-chop":
      chop(p, t);
      return true;
    case "overhead-press":
    case "reverse-fly":
    case "lateral-raise":
      raises(p, key, t);
      return true;
    case "toe-raise":
      p.pelvis = [0, 88, -24];
      for (const l of [a, b]) {
        l.foot = forward;
        pivot(l, "soleBack", [0, Math.sin(0.45 * t), Math.cos(0.45 * t)]);
      }
      support(p, [0, 2, -36], [0, 181, -36], 4);
      arms = "guard";
      p.yaw = 76;
      p.center[2] = -12;
      break;
    case "band-squat":
      wide(19);
      lower(20, 16, 21);
      p.yaw = 19;
      break;
    case "staggered-hinge":
      p.pelvis = [-6, 91 - 10 * t, -2 - 23 * t];
      incline = 54 * t;
      b.ankle = [12, 8, -26];
      pivot(b, "soleFront", [0, -0.62, 1]);
      arms = "carry";
      p.yaw = -68;
      break;
    case "squat":
    case "goblet-squat":
    case "offset-squat":
    case "wide-squat": {
      const broad = key === "wide-squat";
      wide(broad ? 32 : 18);
      lower(33, 22, 31);
      p.pelvis[1] -= broad ? 4 : 0;
      arms =
        key === "squat"
          ? "reach"
          : key === "offset-squat"
            ? "carry"
            : key === "goblet-squat"
              ? "goblet"
              : "guard";
      p.yaw = broad ? 18 : 62;
      break;
    }
    case "split-squat":
    case "rear-foot-squat":
    case "reverse-lunge": {
      const step = key === "reverse-lunge" ? ease(t * 1.6) : 1;
      const rear = key === "rear-foot-squat";
      p.pelvis = [0, 92 - 10 * step - 33 * t, -21 * step - 6 * t];
      incline = 12 * t;
      b.ankle = [
        13,
        8 +
          (rear ? 28 : 8) * step +
          (key === "reverse-lunge" ? Math.sin(step * Math.PI) * 8 : 0),
        -76 * step,
      ];
      b.foot = unit([0, -(rear ? 1.6 : 1) * step, rear ? -0.75 : 1]);
      if (rear) bench(p, 12, 22, -82);
      arms = "hips";
      p.yaw = 72;
      p.center[2] = -15;
      break;
    }
    case "step-up":
    case "lateral-step-up":
    case "heel-tap": {
      const lateral = key !== "step-up";
      const down = !lateral
        ? 1 - ease(u / 0.46) + ease((u - 0.53) / 0.28)
        : key === "heel-tap"
          ? t
          : 1 - t;
      const off = lateral ? 0 : ease((u - 0.81) / 0.19);
      const h = key === "heel-tap" ? 14 : 21;
      const legLift = ease((1 - down) * 1.7);
      const onTop = key === "heel-tap" ? 0 : ease((0.56 - down) * 2);
      a.ankle = [
        -10,
        8 + h * (1 - ease(2 * off - 1)) + 6 * Math.sin(off * Math.PI),
        -42 * ease(1.66 * off),
      ];
      b.ankle = [
        lateral ? 36 - (key === "heel-tap" ? 0 : 3 * onTop) : 11,
        8 +
          (h + (key === "heel-tap" ? 3 : 0)) * legLift +
          Math.sin(onTop * Math.PI) * 5,
        lateral ? 0 : -42 + 42 * onTop,
      ];
      if (key === "heel-tap") b.foot = [0, 0.26 * down, 1];
      p.pelvis = [
        lateral ? -7 + 22 * down : 0,
        91 + h - (h + 8) * down + off * 8,
        -(lateral ? 15 : 30) * down - 12 * off,
      ];
      incline = (down - off) * 18;
      p.center = [0, 98, 0];
      p.height = 220;
      p.yaw = lateral ? 22 : 72;
      bench(p, 0, h, 5, 48, 32);
      arms = "hips";
      break;
    }
    case "side-lunge":
    case "weighted-lunge": {
      const weighted = key === "weighted-lunge";
      const out = weighted ? 1 : ease(1.55 * t);
      if (weighted) wide(49);
      else a.ankle = [-14 - 62 * out, 8 + Math.sin(out * Math.PI) * 8, 0];
      p.pelvis = [
        weighted ? -31 * t : -45 * t,
        92 - (weighted ? 10 : 0) - 22 * t,
        -17 * t,
      ];
      p.yaw = 19;
      p.center[0] = weighted ? 0 : -24;
      incline = 27 * t;
      arms = weighted ? "goblet" : "guard";
      break;
    }
    case "hip-hinge":
    case "romanian-deadlift":
    case "dumbbell-row":
    case "single-leg-hinge": {
      const row = key === "dumbbell-row",
        single = key === "single-leg-hinge";
      const bend = row ? 1 : t;
      p.pelvis = [single ? -7 : 0, 92 - 11 * bend, -(single ? 19 : 24) * bend];
      incline = (single ? 71 : 54) * bend;
      if (single) {
        b.ankle = add(
          p.pelvis,
          [0, -Math.cos(incline * rad), -Math.sin(incline * rad)],
          81,
        );
        b.ankle[0] = 9;
        b.foot = [0, -t, 1 - t];
      }
      arms = single
        ? "reach"
        : row
          ? "pull"
          : key === "hip-hinge"
            ? "hips"
            : "carry";
      p.yaw = 70;
      break;
    }
    case "calf-raise":
    case "bent-knee-raise": {
      const bent = key === "bent-knee-raise";
      for (const l of [a, b]) {
        l.ankle = [l.sign * 12, 8 + 9 * t, 4 * t];
        l.foot = [0, -0.58 * t, 1];
      }
      p.pelvis = [0, (bent ? 82 : 92) + 9 * t, (bent ? 0 : 1) + 9 * t];
      arms = "balance";
      p.yaw = 74;
      break;
    }
    case "single-leg-balance":
      p.yaw = 32;
      p.pelvis[0] = -9 * t;
      b.ankle = [12, 8 + 40 * t, 2 * t];
      arms = "hips";
      break;
    case "suitcase-march":
    case "farmer-carry": {
      const walk = key === "farmer-carry";
      // Plant before transferring weight. Finish by bending to put the
      // weights down while both feet stay still.
      const finish = ease((u - 0.73) / 0.27);
      const pace = Math.min(1, u / 0.73);
      p.yaw = walk ? 58 : 39;
      if (walk) {
        const start = ease(3 * pace);
        const stride = ease(3 * pace - 1);
        const stop = ease(3 * pace - 2);
        a.ankle = [
          -12,
          8 + 7 * Math.abs(Math.sin((start + stop) * Math.PI)),
          30 * (start + stop - 1),
        ];
        b.ankle = [12, 8 + 7 * Math.sin(stride * Math.PI), 60 * stride - 30];
        p.pelvis[2] = (a.ankle[2] + b.ankle[2]) / 2;
      } else {
        const gait = Math.sin(2 * Math.PI * pace);
        p.pelvis[0] = -7 * gait;
        for (const l of [a, b]) {
          const step = Math.max(0, gait * l.sign);
          l.ankle = [12 * l.sign, 8 + 25 * step, 4 * step];
        }
      }
      p.pelvis[1] = 90 - finish * 49;
      p.pelvis[2] -= finish * 28;
      incline = 62 * finish;
      arms = "carry";
      break;
    }
    case "band-walk":
    case "shuffle": {
      const n = key === "band-walk" ? 23 : 37;
      const across = ease(2 * t),
        follow = ease(2 * t - 1);
      p.pelvis = [-n * t, 77, -13];
      incline = 22;
      for (const l of [a, b]) {
        const phase = l === a ? across : follow;
        l.ankle = [
          l.sign * 19 - n * phase,
          8 + 6 * Math.sin(phase * Math.PI),
          0,
        ];
      }
      p.center[0] = -n / 2;
      p.yaw = 12;
      break;
    }
    case "band-press":
    case "band-row":
    case "band-rotation":
    case "band-pull":
    case "hammer-curl": {
      arms =
        key === "band-press"
          ? "press"
          : key === "band-row"
            ? "row"
            : key === "band-rotation"
              ? "turn"
              : key === "band-pull"
                ? "open"
                : "curl";
      p.yaw = arms === "row" ? 64 : arms === "press" ? 36 : 21;
      if (arms === "press" || arms === "row") {
        p.center[0] = arms === "press" ? -19 : 25;
      }
      break;
    }
    case "wall-sit":
      p.pelvis = [0, 80 - 19 * t, -35];
      for (const l of [a, b]) l.ankle[2] = 4;
      support(p, [0, 0, -47], [0, 183, -47], 4);
      arms = "guard";
      p.yaw = 77;
      p.center[2] = -14;
      break;
    case "wall-slide":
      p.pelvis = [0, 91, -10];
      p.yaw = 14;
      for (const x of [-48, 48]) support(p, [x, 0, -22], [x, 195, -22]);
      support(p, [-48, 195, -22], [48, 195, -22]);
      arms = "wall";
      p.height = 224;
      p.center[1] = 102;
      break;
    case "wall-push-up": {
      incline = 11 + 12 * t;
      p.pelvis = [
        0,
        8 + 84 * Math.cos(incline * rad),
        84 * Math.sin(incline * rad),
      ];
      support(p, [0, 0, 80], [0, 184, 80], 4);
      p.center[2] = 35;
      p.yaw = 75;
      arms = "push";
      break;
    }
    case "reach-back":
      lower(16, 15, 25);
      p.pelvis[0] = -8;
      b.ankle = [15, 10 + 5 * t, -9 - 52 * t];
      b.foot = [0, -t, 1];
      arms = "hips";
      p.yaw = 57;
      break;
    case "band-abduction":
      b.ankle = [12 + 37 * t, 8 + 11 * t, 0];
      p.pelvis[0] = -8 * t;
      p.yaw = 4;
      arms = "balance";
      break;
    case "half-kneeling-press":
      p.pelvis = [0, 50, 0];
      a.ankle = [-12, 8, 43];
      b.ankle = [12, 15, -40];
      b.foot = [0, -1, 1];
      arms = "overhead";
      p.yaw = 48;
      break;
    case "band-clam":
      bench(p, 0, 44, -6, 46, 40);
      p.pelvis = [0, 53, 0];
      for (const l of [a, b]) l.ankle = [l.sign * 15, 8, 41];
      arms = "guard";
      p.yaw = 33;
      p.center[1] = 68;
      p.height = 162;
      break;
    case "skater-bound":
    case "squat-jump":
    case "lateral-hop": {
      const skater = key === "skater-bound",
        upward = key === "squat-jump";
      const travel = skater ? 82 : upward ? 0 : 43;
      const flight = Math.max(0, Math.min(1, (u - 0.3) / 0.34));
      const air = 4 * flight * (1 - flight);
      const drop =
        u < 0.3
          ? Math.sin((u * Math.PI) / 0.3)
          : ease((u - 0.64) / 0.17) * (1 - 0.35 * ease((u - 0.81) / 0.19));
      const lift = air * (upward ? 20 : 11);
      const base = travel * (flight - 0.5);
      p.pelvis = [
        base,
        90 + lift - (skater ? 13 : 25) * drop - (skater ? 6 : 0),
        -drop * 18,
      ];
      for (const l of [a, b]) {
        const free = skater ? (l === a ? flight : 1 - flight) : 0;
        l.ankle = [
          base + l.sign * (skater ? 7 : 14),
          8 + lift + free * 21,
          -4 * air - free * 26,
        ];
        l.foot = [0, -air * 0.3 - free * 0.5, 1];
      }
      incline = (skater ? 18 : 0) + drop * 24;
      p.yaw = upward ? 63 : 10;
      arms = skater ? "walk" : "reach";
      armTime = skater ? flight : air - 0.45 * drop;
      p.height = 228;
      p.center[1] = 100;
      break;
    }
    default:
      return false;
  }
  posture(p, incline);
  for (const l of [a, b]) {
    const s = l.sign;
    const at = (x: number, y: number, z: number): Point =>
      add(l.shoulder, [s * x, y, z]);
    switch (arms) {
      case "hips":
        l.wrist = add(p.pelvis, [s * 15, 10, 6]);
        l.armPole = [s, -0.6, -1];
        break;
      case "guard":
      case "goblet":
        l.wrist = add(l.shoulder, [-s * 12, -12, 22]);
        break;
      case "carry":
        if (key === "staggered-hinge") {
          l.wrist = at(1, -51, 20 - 14 * t);
          l.hand = add(l.wrist, [0, -5, 0]);
          dumbbell(p, l.hand, right);
          break;
        }
        l.wrist = at(5, -55, 0);
        if (key === "romanian-deadlift") l.wrist = at(-1, -52, 3);
        if (key === "suitcase-march" && s === 1) l.wrist = at(10, -49, 12);
        else if (key === "offset-squat" && s === 1) l.wrist = at(4, -27, 34);
        else
          dumbbell(p, l.wrist, key === "romanian-deadlift" ? right : forward);
        break;
      case "walk":
        l.wrist = at(3, -31, 35 * s * (1 - armTime * 2));
        break;
      case "balance":
        l.wrist = at(28, -46, 4);
        break;
      case "reach": {
        const angle = 1.48 * armTime;
        l.wrist = at(0, -55 * Math.cos(angle), 55 * Math.sin(angle));
        break;
      }
      case "pull":
        l.wrist = at(4, -55 + 30 * t, -33 * t);
        l.armPole = [s * 0.15, 0, -1];
        dumbbell(p, l.wrist);
        break;
      case "curl":
        l.elbow = at(3, -29, 1);
        l.wrist = add(l.elbow, [
          0,
          -26 * Math.cos(2.32 * t),
          26 * Math.sin(2.32 * t),
        ]);
        dumbbell(p, l.wrist);
        break;
      case "press":
        l.wrist = at(-14, -12, 14 + 38 * t);
        l.armPole = [s, -1, -1];
        break;
      case "row":
        l.wrist = at(1, -13, 53 - 38 * t);
        l.armPole = [s * 0.25, -0.1, -1];
        break;
      case "turn":
        l.elbow = at(2, -30, 0);
        l.wrist = add(l.elbow, [
          26 * s * Math.sin(0.95 * t - 0.32),
          0,
          26 * Math.cos(0.95 * t - 0.32),
        ]);
        break;
      case "open":
        l.wrist = at(
          54 * Math.sin(0.25 + t * 1.1),
          -6,
          54 * Math.cos(0.25 + t * 1.1),
        );
        break;
      case "wall":
        l.wrist = at(19 + 7 * t, 23 + 27 * t, -9);
        l.armPole = [s, -1, 0];
        break;
      case "push":
        l.wrist = [s * 18, 129, 76];
        l.armPole = [s * 0.65, -1, -1];
        break;
      case "overhead":
        l.wrist = s === 1 ? at(4, 3 + 51 * t, 9 * (1 - t)) : at(9, -43, 17);
        if (s === 1) dumbbell(p, l.wrist);
        break;
    }
    const fixed = l.elbow;
    limbs(l);
    if (arms === "turn" || arms === "curl") l.elbow = fixed;
    if (key === "band-clam")
      l.knee = [s * (15 + 15 * t), 49 - 2 * t, 42 - 5 * t];
    if (key === "half-kneeling-press")
      l.knee = s === 1 ? [10, 7, 0] : [-12, 50, 43];
  }
  if (arms === "goblet") dumbbell(p, mix(a.wrist, b.wrist, 0.5), up);
  if (arms === "turn" || arms === "open") {
    band(p, add(a.wrist, forward, 4), add(b.wrist, forward, 4), 3.5);
  }
  if (arms === "row") for (const l of [a, b]) band(p, [0, 130, 111], l.wrist);
  if (arms === "press") band(p, [-100, 130, 16], a.wrist);
  if (
    key === "band-abduction" ||
    key === "band-walk" ||
    key === "band-clam" ||
    key === "band-squat"
  )
    band(p, mix(a.knee, a.hip, 0.23), mix(b.knee, b.hip, 0.23), 5);
  if (key === "lateral-hop") support(p, [0, 1, -31], [0, 1, 33], 1.4);
  return true;
}
