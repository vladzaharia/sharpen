// Original, cyclic practice movements. These clips have no input from a
// recording and may be distributed inside the reusable glTF.
import { MathUtils, Vector3 } from "three";
import type { Stance } from "../pose";
import type { Rink } from "../rink";
import { emptyStance } from "../sample";
import type { Uniform } from "../uniform";
import { type PathPoint, skateStep } from "./skating";

export const sheet: Rink = {
  length: 200,
  width: 85,
  goals: [
    [11, 42.5],
    [189, 42.5],
  ],
  blue: [75, 125],
};
export const home: Uniform = {
  primary: "#153458",
  secondary: "#10bea7",
  number: "27",
  rehearsal: { name: "NORTH" },
};
export const falcons: Uniform = {
  primary: "#ce1936",
  secondary: "#10203b",
  number: "27",
  rehearsal: { name: "NORTH" },
};
export const away: Uniform = {
  primary: "#f7f9fb",
  secondary: "#bd2543",
  number: "31",
  rehearsal: { name: "WEST" },
};
export type Move = "stride" | "shot" | "crossover" | "goalie";

export { emptyStance };

const { sin, cos, PI, sqrt } = Math;
const cycle = PI * 2;
const foot = 0.3048;
const ease = (t: number, a: number, b: number) => MathUtils.smoothstep(t, a, b);

function bend(from: Vector3, to: Vector3, pole: Vector3, a: number, b: number) {
  const along = to.clone().sub(from);
  const r = MathUtils.clamp(along.length(), 0.05, a + b - 0.0001);
  along.normalize();
  const d = (r * r + a * a - b * b) / (2 * r);
  return from
    .clone()
    .addScaledVector(along, d)
    .addScaledVector(
      pole.projectOnPlane(along).normalize(),
      sqrt(Math.max(0, a * a - d * d)),
    );
}

export const release = 0.415;
const { lerp } = MathUtils;

export function practice(
  move: Move,
  time: number,
  centerX = 0,
  centerY = 0,
  path?: PathPoint,
) {
  const stance = emptyStance();
  const yaw = path?.yaw ?? 0,
    ca = cos(yaw),
    sa = sin(yaw);
  const put = (i: number, p: Vector3) => {
    stance.points.set(
      [
        (ca * p.x + sa * p.z) / foot + centerX,
        centerY + (sa * p.x - ca * p.z) / foot,
        p.y / foot,
      ],
      3 * i,
    );
    stance.as[i] = 0;
    stance.sure[i] = 100;
  };
  const goalie = move === "goalie",
    shot = move === "shot";
  const skating = !goalie && !shot;
  const turn = path?.turn ?? (move === "crossover" ? 1 : 0);
  const swing = shot ? ease(time, 0.265, 0.57) - ease(time, 0.685, 1) : 0;
  const load = shot ? ease(time, 0, 0.22) - ease(time, 0.255, release) : 0;
  const lift = shot ? ease(time, release, 0.544) - ease(time, 0.66, 0.968) : 0;
  const down = goalie ? ease(time, 0.164, 0.338) - ease(time, 0.61, 0.932) : 0;
  const a = cycle * time;
  const q = skating ? (time + 0.43) % 1 : 0;
  const wave = q * cycle;
  const push = skating ? cos(wave - 0.57) : 0;
  const rise = skating ? 0.028 * cos(2 * wave + 0.12) : 0.009 * sin(a);
  const bank = 0.284 * turn + 0.048 * push;
  const x = skating
    ? lerp(0.107 * push, 0.134 + 0.053 * push, turn)
    : goalie
      ? 0.032 * sin(a) * (1 - down)
      : -0.093 * load + 0.086 * swing;
  const y = goalie
    ? lerp(0.686 + rise, 0.548, down)
    : 0.765 + rise - 0.037 * turn - 0.058 * load + 0.031 * swing;
  const p = new Vector3(x, y, shot ? -0.071 * load + 0.056 * swing : 0);
  const lean = goalie
    ? 0.352 - 0.173 * down
    : 0.574 - rise + 0.104 * load - 0.156 * swing + 0.055 * turn;
  const up = new Vector3(sin(bank), cos(lean), sin(lean)).normalize();
  const twist = -0.217 * push + 0.47 * load - 0.51 * swing - 0.184 * turn;
  const side = new Vector3(cos(twist), 0, sin(twist))
    .projectOnPlane(up)
    .normalize();
  const chest = p.clone().addScaledVector(up, 0.45);
  const neck = p.clone().addScaledVector(up, 0.57);
  put(6, neck);
  put(
    7,
    neck
      .clone()
      .addScaledVector(new Vector3(0.16 * turn, 1, 0.2).normalize(), 0.29),
  );
  stance.head = {
    turn:
      -90 +
      MathUtils.radToDeg(
        yaw + 0.1 * sin(a - 0.54) + 0.432 * turn - 0.104 * load + 0.136 * swing,
      ),
    tip: -4 + 3 * sin(a),
    as: 0,
    sure: 100,
  };

  // Long gloves and blocker have a grip centre in the palm, ahead of the
  // wrist joint. The top hand leads the pull, the lower hand slides.
  const reach =
    0.482 + 0.043 * sin(a - 0.47) + 0.079 * load - 0.063 * swing - 0.026 * turn;
  const butt = goalie
    ? new Vector3(-0.414, 1.229 - 0.122 * down, 0.194)
    : new Vector3(
        x + 0.116 - 0.05 * sin(a) + load * 0.081 - 0.038 * swing,
        p.y + 0.232 + 0.033 * cos(a) + 0.157 * lift,
        reach + p.z,
      );
  const angle = shot
    ? 0.927 + 0.832 * load - 0.91 * swing
    : 0.744 + 0.318 * cos(a - 0.66) - 0.158 * turn;
  const length = goalie ? 1298 / 1000 : 1442 / 1000;
  const altitude = 0.001 + 0.583 * lift;
  const distance = sqrt(length ** 2 - (butt.y - altitude) ** 2);
  const heel = goalie
    ? new Vector3(-0.182 + 0.035 * sin(a), altitude, 0)
    : new Vector3(
        butt.x - sin(angle) * distance,
        altitude,
        butt.z + cos(angle) * distance,
      );
  if (goalie) heel.z = sqrt(distance ** 2 - (heel.x - butt.x) ** 2) + butt.z;
  const bladeAngle = goalie
    ? -1.492
    : shot
      ? 1.347 - 0.415 * lift
      : angle - 0.485 + 0.165 * sin(a);
  const bladeTip = new Vector3(
    -sin(bladeAngle),
    lift * 0.45,
    cos(bladeAngle),
  ).normalize();
  put(18, butt);
  put(19, heel);
  put(20, heel.clone().addScaledVector(bladeTip, 0.29));

  for (const s of [-1, 1]) {
    const right = s < 0;
    const hipYaw = skating
      ? 0.249 * cos(wave - 0.12) - 0.107 * turn
      : 0.26 * load - 0.256 * swing;
    const h = p
      .clone()
      .add(new Vector3(0.11 * s * cos(hipYaw), 0, 0.11 * s * sin(hipYaw)));
    const pushOff = skateStep(s, q, turn, path?.change);
    const target = goalie
      ? new Vector3(s * (0.366 + 0.16 * down), 0.12, -0.041 + 0.026 * down)
      : shot
        ? new Vector3(s * 0.263, 0.12, s * 0.154)
        : pushOff.target;
    const pole = goalie
      ? new Vector3(s * (0.16 - 0.485 * down), -0.83 * down, 1 - 0.64 * down)
      : new Vector3(s * (0.21 + pushOff.load * 0.18) + turn * 0.19, 0, 1);
    const knee = bend(h, target, pole, 0.45, 0.44);
    if (goalie) knee.lerp(new Vector3(0.153 * s, 0.154, 0.215), down);
    put(right ? 2 : 3, h);
    put(right ? 1 : 4, knee);
    put(right ? 0 : 5, target);
    const heading = goalie
      ? s * (0.25 + 1.37 * down)
      : shot
        ? 0.224 * s + 0.11 * swing
        : pushOff.yaw;
    const pitch = skating ? pushOff.pitch : 0;
    for (const [k, offset] of [
      [0, -0.105],
      [1, 0.213],
    ] as const) {
      const d = offset * cos(pitch) + 0.12 * sin(pitch);
      put(
        (right ? 14 : 16) + k,
        new Vector3(
          target.x + sin(heading) * d,
          target.y - 0.12 * cos(pitch) + offset * sin(pitch),
          target.z + cos(heading) * d,
        ),
      );
    }
    const shoulder = chest.clone().addScaledVector(side, s * 0.2);
    const grip = goalie
      ? 0.595
      : right
        ? 0.421 +
          0.029 * load -
          0.046 * swing +
          0.036 * cos(a + 0.16) -
          0.019 * turn
        : 0.068;
    const hand =
      goalie && !right
        ? new Vector3(0.491, 1.012 + 0.067 * sin(a) - 0.163 * down, 0.341)
        : butt.clone().lerp(heel, grip / length);
    const elbow = bend(
      shoulder,
      hand,
      new Vector3(s * 0.99, -0.37, -0.65),
      0.3,
      0.337,
    );
    put(right ? 10 : 11, shoulder);
    put(right ? 9 : 12, elbow);
    put(right ? 8 : 13, hand);
  }
  return stance;
}

export function practicePuck(stance: Stance) {
  const p = stance.points;
  const x = p[57] as number,
    y = p[58] as number;
  const dx = (p[60] as number) - x,
    dy = (p[61] as number) - y;
  return [x + 0.62 * dx - 0.21 * dy, y + 0.62 * dy + 0.21 * dx] as const;
}
