import type { ExerciseId } from "../../../../src/training/away/catalog";
import {
  add,
  ease,
  limbs,
  mix,
  type Point,
  type Pose,
  pivot,
  posture,
} from "./rig";

// One repetition toward the right. The return retraces the steps with the
// opposite foot leading. Each foot only travels while it is off the floor.
export function crease(p: Pose, key: ExerciseId, t: number) {
  let x = 0,
    z = 0,
    y = 75,
    turn = 0,
    bend = 17;
  const lead = ease(t / 0.47),
    follow = ease((t - 0.52) / 0.48);
  const travel = (lead + follow) / 2;
  let distance = 0,
    depth = 0;
  let left: Point = [-28, -15, 32],
    right: Point = [28, -15, 32];
  p.yaw = -22;
  switch (key) {
    case "ready-drop":
      y = 89 - 14 * t;
      bend = 3 + 14 * t;
      left = mix([-22, -53, 6], left, t);
      right = mix([22, -53, 6], right, t);
      break;
    case "crease-step":
    case "depth-step":
    case "diagonal-stop":
      distance = key === "depth-step" ? 0 : key === "crease-step" ? 27 : 20;
      depth = key === "crease-step" ? 0 : 24;
      x = distance * travel;
      z = depth * travel;
      y -= 4 * Math.sin(Math.PI * t);
      p.yaw = key === "depth-step" ? -67 : key === "diagonal-stop" ? 26 : -19;
      p.center = [distance / 2, 84, depth / 2];
      break;
    case "rise-set":
      y = 69 + 10 * t;
      x = -7 * Math.sin(Math.PI * t);
      z = -9 * (1 - t);
      p.yaw = -60;
      break;
    case "outlet-turn":
      turn = -24 * t;
      right = [9 + 28 * t, -22, 35];
      left = [-8 + 28 * t, -15, 35];
      p.yaw = 15;
      break;
    case "patience-shift":
      x = 14 * t;
      y -= 4 * t;
      p.yaw = -10;
      break;
    case "low-sweep": {
      const sweep = ease((t - 0.42) / 0.58);
      y -= 5 * t;
      bend += 6 * t;
      right = mix(
        right,
        [21 + 24 * sweep, -43, 32 - 12 * sweep],
        ease(t / 0.55),
      );
      break;
    }
    case "cover-reach":
      y -= 7 * t;
      bend += 5 * t;
      left = mix(left, [-6, -22, 44], t);
      right = mix(right, [6, -22, 44], t);
      p.yaw = -37;
      break;
    case "post-close":
      x = 16 * t;
      y -= 5 * t;
      right = mix(right, [37, -46, 22], lead);
      break;
    case "return-track":
      right = mix([11, 0, 41], [55, 1, 33], t);
      turn = -8 * t;
      p.yaw = 14;
      break;
    case "screen-peek":
      p.yaw = -11;
      left = [-14, 1, 39];
      right = [12, 4, 39];
      break;
    default:
      return false;
  }
  p.pelvis = [x, y, z - bend / 2];
  posture(p, bend, turn);
  if (key === "screen-peek") {
    // Tilt the upper body from the hips while keeping both feet set.
    const tilt = 0.22 * t;
    p.spine = [
      Math.sin(tilt),
      p.spine[1] * Math.cos(tilt),
      p.spine[2] * Math.cos(tilt),
    ];
    p.across = [Math.cos(tilt), -Math.sin(tilt), 0];
    for (const l of [p.left, p.right])
      l.shoulder = add(add(p.pelvis, p.spine, 51), p.across, l.sign * 18);
  }
  for (const l of [p.left, p.right]) {
    const s = l.sign;
    const step = s > 0 ? lead : follow;
    const lift = distance || depth ? 6 * Math.sin(Math.PI * step) : 0;
    l.ankle = [
      s * (key === "patience-shift" ? 30 : 22) + distance * step,
      8 + lift,
      depth * step,
    ];
    if (key === "rise-set" && s === 1) {
      l.ankle = [20, 8 + 7 * Math.sin(Math.PI * t), -35 * (1 - t)];
      pivot(l, "soleFront", [0, -0.6 * (1 - t), 1]);
    }
    if (key === "post-close" && s === 1)
      l.ankle = [22 + 21 * lead, 8 + 5 * Math.sin(Math.PI * lead), 0];
    l.legPole = [0.23 * s, 0, 1];
    l.wrist = add(add(p.pelvis, p.spine, 51), s > 0 ? right : left);
    limbs(l);
  }
  return true;
}
