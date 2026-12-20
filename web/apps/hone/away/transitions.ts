import {
  add,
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
  support,
} from "./rig";

export function quickSteps(p: Pose, u: number) {
  const gait = u < 0.89 ? Math.sin((8 * Math.PI * u) / 0.89) : 0;
  p.yaw = -37;
  p.pelvis = [-1.5 * gait, 81 + 0.7 * gait ** 2, -8];
  posture(p, 15);
  for (const l of [p.left, p.right]) {
    const swing = gait * l.sign;
    const lift = Math.max(0, swing);
    l.ankle = [l.sign * 15, 8 + 8 * lift, 2 * lift];
    l.foot = [0, -0.16 * lift, 1];
    l.knee = hinge(l.hip, l.ankle, forward, 43, 42);
    const angle = -0.71 * swing;
    l.elbow = add(l.shoulder, [0, -Math.cos(angle), Math.sin(angle)], 30);
    l.wrist = add(l.elbow, [0, Math.sin(angle), Math.cos(angle)], 26);
  }
}

export function tandem(p: Pose, u: number) {
  const first = ease(u * 2);
  const next = ease(u * 2 - 1);
  const width = 2;
  const stride = 22;
  p.center[2] = stride / 2;
  p.yaw = -68;
  p.pitch = 3;
  support(p, [0, 0, -40], [0, 0, 73], 1.4);
  p.pelvis = [
    -2 * Math.sin(u * Math.PI * 2),
    89,
    (first + next - 0.5) * stride + 4,
  ];
  posture(p, 0);
  for (const l of [p.left, p.right]) {
    const moving = l === p.right;
    const step = moving ? first : next;
    const lift = Math.sin(step * Math.PI);
    l.ankle = [
      l.sign * (width + 7 * lift),
      8 + 9 * lift,
      (step * 2 - Number(moving)) * stride,
    ];
    l.foot = [0, 0.16 * lift, 1];
    l.wrist = add(l.shoulder, [l.sign * 54, -11, 3]);
    limbs(l);
  }
}

export function broadJump(p: Pose, u: number) {
  // Plant both feet during the load and the catch. The centre of the
  // body travels forward in flight while the feet come through to land.
  const load = ease(u / 0.2) - ease((u - 0.2) / 0.14);
  const launch = ease((u - 0.2) / 0.14);
  const flight = Math.max(0, Math.min(1, (u - 0.34) / 0.34));
  const air = 4 * flight * (1 - flight);
  const arrive = ease((u - 0.68) / 0.16);
  const distance = 91;
  const rise = 6 * (launch - arrive);
  p.yaw = 75;
  p.height = 244;
  p.center = [0, 103, distance / 2];
  p.pelvis = [
    0,
    91 - 24 * load + rise + 16 * air - 10 * flight - 14 * arrive,
    -17 * load + 11 * launch + (distance - 19) * flight - 10 * arrive,
  ];
  posture(p, 36 * load + 17 * launch + 13 * arrive);
  const swing = (-49 * load + 116 * launch - 37 * arrive) * rad;
  for (const l of [p.left, p.right]) {
    l.ankle = [15 * l.sign, 8 + 21 * air, distance * ease(flight)];
    l.foot = forward;
    pivot(l, "soleFront", [0, -0.51 * (launch - arrive), 1]);
    l.wrist = add(l.shoulder, [0, -Math.cos(swing), Math.sin(swing)], 55);
    limbs(l);
  }
}

// A high plank rests on the balls of the feet and the palms. Find the
// common shoulder-to-ankle line from their heights and the limb lengths.
const ankleHeight = 19.5;
const shoulderHeight = 60;
const plankAngle = Math.acos((shoulderHeight - ankleHeight) / (85 + 51));
const hips = shoulderHeight - 51 * Math.cos(plankAngle);
const shoulderZ = 51 * Math.sin(plankAngle);

export function highPlank(
  p: Pose,
  key: "mountain-climber" | "plank-reach" | "squat-thrust",
  t: number,
  u: number,
) {
  const thrust = key === "squat-thrust";
  const reach = key === "plank-reach";
  const phase = Math.min(u, 1 - u);
  const crouch = thrust ? ease(phase / 0.21) : 1;
  // Hands land first. Reverse the foot order on the way back up.
  const first = thrust ? ease((phase - 0.22) / 0.12) : 1;
  const second = thrust ? ease((phase - 0.35) / 0.11) : 1;
  // Move the pelvis back with the first foot so its leg can extend
  // and remain planted throughout the second step.
  const squat: Point = [0, 38, -26];
  const lean = 72;
  const width = reach ? 21 : 13;
  const span = Math.sqrt(
    85 ** 2 - (hips - ankleHeight) ** 2 - (width - 9) ** 2,
  );
  const palm = thrust ? 10 : shoulderZ;
  p.pelvis = mix(
    [0, 90, 0],
    mix(squat, [0, hips, palm - shoulderZ], first),
    crouch,
  );
  posture(p, crouch * (lean + (plankAngle / rad - lean) * first));
  p.yaw = thrust ? -66 : -71;
  p.pitch = thrust ? 4 : 2;
  if (!thrust) p.other = { yaw: -35, pitch: 23 };
  p.height = thrust ? 211 : reach ? 166 : 139;
  p.center = thrust ? [0, 91, -33] : [0, 36, reach ? 10 : -7];
  for (const l of [p.left, p.right]) {
    const s = l.sign;
    const step = l === p.right ? first : second;
    const lift = Math.sin(Math.PI * step);
    l.ankle = [
      s * (27 + (width - 27) * step + 5 * lift),
      8 + (ankleHeight - 8) * step + 9 * lift,
      (palm - shoulderZ - span) * step,
    ];
    l.foot = [0, -step, 1 - step * 0.83];
    l.legPole = [s * (0.6 + 0.22 * lift), -step, 1 - step];
    // Lower the hands with the shoulders until contact. From here
    // the palms stay planted while the feet move independently.
    l.wrist = [s * 18, 4.3, palm];
    if (crouch < 1) {
      const down: Point = [
        0,
        l.wrist[1] - squat[1] - 51 * Math.cos(lean * rad),
        palm - squat[2] - 51 * Math.sin(lean * rad),
      ];
      l.wrist = add(l.shoulder, mix([s * 7, -54, 5], down, crouch));
    }
    l.hand = add(l.wrist, [0, -(1 - crouch), crouch], 6);
    if (l === p.right && reach) {
      const angle = (t * Math.PI) / 2;
      const direction: Point = [0, -Math.cos(angle), Math.sin(angle)];
      l.wrist = add(l.shoulder, direction, 55.7);
      l.hand = add(l.wrist, forward, 7);
    }
    limbs(l);
    if (l === p.right && key === "mountain-climber") {
      // Fold the thigh first. A small outward arc clears the floor
      // while the knee comes through beneath the body.
      const angle = -plankAngle + (plankAngle + 56 * rad) * t;
      const sweep =
        (width - 9) * (1 - t) * (43 / 85) + 21 * Math.sin(Math.PI * t);
      const radius = Math.sqrt(43 ** 2 - sweep ** 2);
      l.knee = add(l.hip, [
        sweep,
        -radius * Math.cos(angle),
        radius * Math.sin(angle),
      ]);
      const dy = ankleHeight + 6 * t + 5 * Math.sin(Math.PI * t) - l.knee[1];
      const dx = width - l.knee[0];
      l.ankle = add(l.knee, [dx, dy, -Math.sqrt(42 ** 2 - dx ** 2 - dy ** 2)]);
    }
  }
}
