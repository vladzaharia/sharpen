// Stick and puck: a player who shoots right and whose net is ahead. The body is
// told first (hips, trunk), then the top hand with the way the shaft points and
// how high the blade is; the lower hand follows down the shaft.
import { drive, type Form, keyed, type Plan, ramp, type Rows, wave } from "./form";

const at = (rows: number[], n: number) => rows[n] as number;

type Shot = {
  /** Meters a second over the ice while it happens. */
  speed: number;
  seconds: number;
  /** Time, hips ahead, left, up, the pelvis turned, lean, side, twist. */
  body: number[][];
  /** Time, the top hand ahead, left, up, where the shaft points, the blade's height. */
  stick: number[][];
  /** Time, ahead, left, up. */
  right: number[][];
  left: number[][];
  /** Time, turn, tip. */
  look: number[][];
  /** From the top hand down to the lower one: time, meters. */
  down: number[][];
  soft?: number;
};
function shot(told: Shot): (t: number) => Form {
  const [body, right, left, look, down] = [told.body, told.right, told.left, told.look, told.down].map((rows) =>
    keyed(rows, { soft: 0.045 }),
  ) as [Rows, Rows, Rows, Rows, Rows];
  const stick = keyed(told.stick, { soft: told.soft ?? 0.02 });
  const way = drive((t) => told.speed * (1 - 0.12 * ramp(0, told.seconds, t)), () => 0, told.seconds);
  return (t) => {
    const [x, y, z, yaw, lean, side, twist] = body(t) as [number, number, number, number, number, number, number];
    const [a, l, u, aim, heel] = stick(t) as [number, number, number, number, number];
    return {
      way: way(t),
      hips: [x, y, z],
      ...{ yaw, lean, side, twist, roll: 0.12 * yaw },
      skates: [
        { at: right(t), turn: -6, edge: 1 },
        { at: left(t), turn: 4, edge: 1 },
      ],
      stick: { at: [a, l, u], aim, heel },
      other: { down: at(down(t), 0) },
      elbows: [
        [-0.45, 0.6, -0.5],
        [-0.7, 0.6, -0.65],
      ],
      look: look(t),
    };
  };
}

const wrist: Plan = {
  name: "Wrist shot",
  kind: "skater",
  seconds: 2.3,
  loop: false,
  at: shot({
    speed: 2.6,
    seconds: 2.3,
    body: [
      [0, -0.06, 0, 0.8, -10, 39, -4, 21],
      [0.3, -0.07, 0, 0.8, -14, 39, -4, 20],
      [0.78, -0.17, -0.04, 0.755, -38, 41, -7, -14],
      [1.0, 0.06, -0.01, 0.765, -16, 40, -5, -4],
      [1.12, 0.14, 0.01, 0.785, -2, 37, -2, 8],
      [1.34, 0.17, 0.03, 0.81, 10, 31, 0, 16],
      [1.6, 0.15, 0.03, 0.81, 8, 32, 0, 14],
      [2.3, -0.04, 0, 0.8, -10, 39, -4, 21],
    ],
    stick: [
      [0, 0.18, 0.19, 0.94, -32, 0],
      [0.3, 0.16, 0.2, 0.9, -40, 0],
      [0.78, 0.18, -0.02, 0.82, -112, 0],
      [0.94, 0.29, 0.1, 0.82, -86, 0],
      [1.08, 0.33, 0.18, 0.89, -46, 0.01],
      [1.2, 0.29, 0.3, 0.92, -16, 0.28],
      [1.38, 0.24, 0.32, 1, 3, 0.62],
      [1.62, 0.23, 0.32, 0.99, 3, 0.58],
      [2.3, 0.18, 0.19, 0.94, -32, 0],
    ],
    right: [
      [0, -0.12, -0.18, 0], [0.7, -0.2, -0.2, 0], [1.08, -0.24, -0.18, 0], [1.2, -0.32, -0.17, 0.02], [1.36, -0.46, -0.16, 0.12],
      [1.58, -0.44, -0.16, 0.12], [1.9, -0.18, -0.17, 0.03], [2.0, -0.12, -0.18, 0], [2.3, -0.1, -0.18, 0],
    ],
    left: [[0, 0.12, 0.17, 0], [0.4, 0.14, 0.17, 0], [0.85, 0.27, 0.15, 0], [1.3, 0.22, 0.13, 0], [2.3, 0.1, 0.17, 0]],
    look: [[0, 0, -5], [0.55, -26, -20], [0.85, -12, -9], [1.1, 0, -4], [2.3, 0, -4]],
    down: [[0, 0.42], [0.5, 0.45], [0.9, 0.5], [1.5, 0.46], [2.3, 0.42]],
  }),
};

const slap: Plan = {
  name: "Slap shot",
  kind: "skater",
  seconds: 2.6,
  loop: false,
  at: shot({
    speed: 2.2,
    seconds: 2.6,
    soft: 0.014,
    body: [
      [0, -0.06, 0, 0.81, -12, 39, -4, 21],
      [0.3, -0.06, 0, 0.81, -18, 39, -4, 18],
      [0.95, -0.17, -0.05, 0.795, -44, 34, -4, -32],
      [1.06, -0.13, -0.05, 0.78, -40, 36, -5, -30],
      [1.24, 0.07, -0.02, 0.745, -18, 43, -6, -8],
      [1.42, 0.17, 0.01, 0.765, 4, 40, -2, 10],
      [1.68, 0.18, 0.03, 0.8, 18, 33, 2, 27],
      [1.85, 0.17, 0.03, 0.8, 16, 33, 2, 28],
      [2.6, -0.04, 0, 0.81, -10, 39, -4, 21],
    ],
    stick: [
      [0, 0.18, 0.19, 0.94, -32, 0],
      [0.32, 0.18, 0.18, 0.9, -52, 0],
      [0.62, 0.24, 0.06, 0.86, -104, 0.4],
      [0.98, 0.3, -0.22, 0.82, -158, 1.08],
      [1.06, 0.3, -0.22, 0.81, -156, 1.05],
      [1.2, 0.38, 0.06, 0.8, -118, 0.3],
      [1.255, 0.36, 0.14, 0.8, -92, 0.0],
      [1.3, 0.36, 0.21, 0.82, -68, 0.0],
      [1.4, 0.34, 0.3, 0.88, -22, 0.28],
      [1.54, 0.33, 0.31, 0.97, 14, 0.82],
      [1.72, 0.22, 0.3, 1.05, 30, 1.12],
      [1.86, 0.2, 0.3, 1.05, 29, 1.08],
      [2.6, 0.18, 0.19, 0.94, -32, 0],
    ],
    right: [
      [0, -0.14, -0.18, 0], [0.8, -0.2, -0.2, 0], [1.35, -0.27, -0.18, 0], [1.46, -0.33, -0.17, 0.015], [1.66, -0.43, -0.15, 0.1],
      [1.85, -0.42, -0.15, 0.1], [2.2, -0.18, -0.17, 0.02], [2.3, -0.13, -0.18, 0], [2.6, -0.12, -0.18, 0],
    ],
    left: [[0, 0.14, 0.17, 0], [0.8, 0.14, 0.17, 0], [1.2, 0.33, 0.16, 0], [1.6, 0.27, 0.13, 0], [2.6, 0.12, 0.17, 0]],
    look: [[0, 0, -5], [0.5, -30, -24], [1.2, -34, -26], [1.36, -14, -12], [1.6, 0, -2], [2.6, 0, -4]],
    down: [[0, 0.42], [0.35, 0.44], [0.8, 0.55], [1.5, 0.52], [2.6, 0.42]],
  }),
};

const pass: Plan = {
  name: "Pass",
  kind: "skater",
  seconds: 1.8,
  loop: false,
  at: shot({
    speed: 3,
    seconds: 1.8,
    body: [
      [0, -0.06, 0, 0.8, -6, 39, -4, 21],
      [0.55, -0.12, -0.03, 0.775, -22, 41, -6, -8],
      [0.85, 0.02, 0, 0.775, -8, 41, -4, 4],
      [1.05, 0.06, 0.01, 0.785, 0, 39, -3, 22],
      [1.25, 0.05, 0.01, 0.79, 0, 39, -3, 22],
      [1.8, -0.05, 0, 0.8, -6, 39, -4, 21],
    ],
    stick: [
      [0, 0.17, 0.19, 0.94, -32, 0],
      [0.15, 0.14, 0.2, 0.92, -36, 0],
      [0.55, 0.24, 0.12, 0.84, -98, 0],
      [0.72, 0.26, 0.17, 0.84, -76, 0],
      [0.9, 0.24, 0.22, 0.9, -38, 0],
      [1.06, 0.24, 0.24, 0.93, -14, 0.05],
      [1.25, 0.23, 0.24, 0.94, -12, 0.07],
      [1.8, 0.17, 0.19, 0.94, -32, 0],
    ],
    right: [[0, -0.1, -0.18, 0], [0.55, -0.16, -0.19, 0], [1.1, -0.2, -0.17, 0], [1.8, -0.08, -0.18, 0]],
    left: [[0, 0.1, 0.17, 0], [0.5, 0.13, 0.17, 0], [0.9, 0.2, 0.15, 0], [1.8, 0.08, 0.17, 0]],
    look: [[0, 8, -5], [0.4, -16, -16], [0.75, 0, -7], [1.05, 6, -4], [1.8, 6, -4]],
    down: [[0, 0.42], [0.55, 0.45], [1.1, 0.44], [1.8, 0.42]],
  }),
};

const HANDS = 2;
// Two short touches, then one wide to each side: where the shaft points, and the top hand's way beside it.
const dribble = keyed(
  [
    [0, -40, 0.23, 0.18], [0.22, -14, 0.22, 0.24], [0.44, -40, 0.23, 0.18], [0.68, -12, 0.22, 0.24],
    [1.06, -62, 0.29, 0.05], [1.52, -7, 0.14, 0.24],
  ],
  { loop: HANDS, soft: 0.035 },
);
const handling: Plan = {
  name: "Stickhandling",
  kind: "skater",
  seconds: HANDS,
  loop: true,
  at(t) {
    const [aim, ahead, left] = dribble(t) as [number, number, number];
    // The body answers a little later, the blade leaves the ice between touches.
    const late = (at(dribble(t - 0.06), 0) + 28) / 36;
    const quick = Math.abs(at(dribble(t + 0.03), 0) - at(dribble(t - 0.03), 0)) / 0.06;
    const beat = wave(t / HANDS);
    return {
      way: [0, 0, 0],
      hips: [-0.1, 0.05 * late, 0.785 + 0.008 * wave((2 * t) / HANDS)],
      yaw: 4 * late,
      roll: 1.5 * late,
      lean: 41 + beat,
      side: -3 - 3 * late,
      twist: 26 + 6 * late,
      skates: [
        { at: [-0.03, -0.23, 0], turn: -10 },
        { at: [0.04, 0.23, 0], turn: 10 },
      ],
      stick: { at: [ahead, left, 0.92 + 0.02 * late], aim, heel: 0.028 * ramp(60, 170, quick), roll: 9 * late },
      other: { down: 0.41 },
      elbows: [
        [-0.45, 0.6, -0.5],
        [-0.7, 0.6, -0.65],
      ],
      look: [5 * late, -12 + 2 * beat],
    };
  },
};

const JOY = 4.2;
const lifted = keyed([[0, 0], [0.55, 0], [1.1, 1], [2.75, 1], [3.55, 0], [JOY, 0]], { soft: 0.06 });
const pump = keyed([[0, 0], [1.2, 0], [1.42, 1], [1.72, 0], [1.94, 1], [2.24, 0], [JOY, 0]], { soft: 0.035 });
const letsGo = keyed([[0, 0], [0.4, 0], [0.8, 1], [3.25, 1], [4.05, 0], [JOY, 0]], { soft: 0.05 });
const coast = drive((t) => 5 - 0.35 * t, () => 0, JOY);
const celebration: Plan = {
  name: "Celebration",
  kind: "skater",
  seconds: JOY,
  loop: false,
  at(t) {
    const up = at(lifted(t), 0);
    const knee = at(lifted(t + 0.04), 0);
    const arm = at(lifted(t - 0.06), 0);
    const fist = at(pump(t), 0);
    const down = at(pump(t - 0.05), 0);
    const mix = (a: number, b: number, k: number) => a + (b - a) * k;
    // Halfway up the hand is out in front.
    const swung = Math.sin(Math.PI * arm);
    const stand = 0.8 + 0.115 * up - 0.04 * down;
    return {
      way: coast(t),
      hips: [-0.06 + 0.04 * up, 0.115 * up, stand],
      yaw: -4 * up,
      roll: -5 * up,
      lean: 40 - 32 * up + 9 * down,
      side: -4 + 7 * up - 4 * down,
      twist: 21 - 17 * up + 10 * down,
      skates: [
        {
          at: [mix(-0.02, 0.12, knee), mix(-0.17, -0.06, knee), 0.42 * knee],
          turn: 0,
          edge: 1 - ramp(0, 0.05, knee),
          knee: [mix(0.5, 0.75, knee), -0.17 - 0.05 * knee, mix(0.55, 0.95, knee)],
        },
        { at: [0.02 + 0.02 * up, 0.17 - 0.06 * up, 0], turn: 0, edge: 1 },
      ],
      stick: {
        at: [mix(0.18, 0.16, arm) + 0.3 * swung, mix(0.19, 0.44, arm), mix(0.93, 1.83, arm)],
        aim: mix(-32, 24, arm) - 30 * swung,
        heel: mix(0, 2.98, arm) - 0.06 * down,
      },
      other: {
        down: 0.42,
        free: at(letsGo(t), 0),
        at: [mix(0.4, 0.2, arm) + 0.16 * fist, mix(-0.2, -0.34, arm) + 0.04 * fist, mix(0.9, 1.79, arm) - 0.4 * fist],
      },
      elbows: [
        [mix(-0.45, 0.2, arm), 0.7, mix(-0.5, -0.35, arm)],
        [mix(-0.7, 0.5, arm), 0.6, mix(-0.65, -0.5, arm)],
      ],
      look: [0, -5 + 14 * up],
    };
  },
};

export const SHOOTING: Plan[] = [handling, wrist, slap, pass, celebration];
