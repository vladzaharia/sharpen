// The goalie's moves: a goalie who catches with the left hand, so the right one
// holds the stick at the top of the paddle.
import { type Form, keyed, type Plan, wave } from "./form";
import { ease } from "./steps";

const at = (rows: number[], n: number) => rows[n] as number;
/** From the butt to the hand on the paddle. */
const HELD = 0.6;
const ELBOWS: [number[], number[]] = [
  [-0.35, 0.8, -0.55],
  [-0.35, 0.8, -0.55],
];

type Parts = {
  way?: number[];
  hips: number[];
  yaw?: number;
  roll?: number;
  lean: number;
  side?: number;
  twist?: number;
  /** Right and left ankle: ahead, left, up; how far each toe is turned out. */
  feet: [number[], number[]];
  out?: [number, number];
  knees?: [number[], number[]];
  blocker: number[];
  aim: number;
  heel?: number;
  glove: number[];
  look?: number[];
};
const goalie = (told: Parts): Form => {
  const [r, l] = told.feet;
  const [outR, outL] = told.out ?? [12, 12];
  // Knees in: over the inner edges.
  const [kneeR, kneeL] = told.knees ?? [
    [0.55, at(r, 1) * 0.72, 0.45],
    [0.55, at(l, 1) * 0.72, 0.45],
  ];
  return {
    way: told.way ?? [0, 0, 0],
    ...{ hips: told.hips, yaw: told.yaw, roll: told.roll, lean: told.lean, side: told.side, twist: told.twist },
    skates: [
      { at: r, turn: -outR, knee: kneeR },
      { at: l, turn: outL, knee: kneeL },
    ],
    stick: { hand: 0, held: HELD, at: told.blocker, aim: told.aim, heel: told.heel },
    other: { at: told.glove },
    elbows: ELBOWS,
    look: told.look ?? [0, -8],
  };
};

const stance: Plan = {
  name: "Stance",
  kind: "goalie",
  seconds: 4,
  loop: true,
  at(t) {
    const u = t / 4;
    const breath = wave(2 * u);
    const shift = wave(u - 0.2);
    return goalie({
      hips: [-0.15 + 0.006 * breath, 0.03 * shift, 0.7 + 0.006 * wave(2 * u - 0.1)],
      yaw: shift,
      lean: 38 - breath,
      side: -shift,
      feet: [
        [0, -0.4, 0],
        [0, 0.4, 0],
      ],
      blocker: [0.33 + 0.006 * wave(2 * u - 0.2), -0.41 + 0.01 * shift, 0.68 + 0.004 * breath],
      aim: 78 + 2 * shift,
      glove: [0.37 + 0.012 * wave(u + 0.1), 0.45 + 0.01 * shift, 0.8 + 0.014 * wave(u - 0.4)],
      look: [4 * wave(u - 0.45), -8 + wave(3 * u)],
    });
  },
};

const SHUFFLE = 27 / 30;
const STEP = 0.46;
// How far each has come, in steps: the body, the leading left foot, the right foot that pushed.
const slides = (keys: number[][]) => {
  const gone = keyed([...keys.map(([t, v]) => [(t as number) - 1, (v as number) - 1]), ...keys, ...keys.map(([t, v]) => [(t as number) + 1, (v as number) + 1])], { soft: 0.03 });
  return (u: number) => {
    const whole = Math.floor(u);
    return at(gone(u - whole), 0) + whole;
  };
};
const bodyGone = slides([[0.05, 0], [0.4, 0.55], [0.75, 0.93]]);
const leftGone = slides([[0.08, 0], [0.32, 0.6], [0.52, 1]]);
const rightGone = slides([[0.4, 0], [0.62, 0.65], [0.8, 1]]);
const shuffle: Plan = {
  name: "Shuffle",
  kind: "goalie",
  seconds: SHUFFLE,
  loop: true,
  at(t) {
    const u = t / SHUFFLE;
    const body = bodyGone(u) * STEP;
    const [r, l] = [rightGone(u) * STEP - body, leftGone(u) * STEP - body];
    const push = wave(u - 0.36);
    return goalie({
      way: [0, body, 0],
      hips: [-0.15, 0, 0.695 + 0.008 * wave(2 * u - 0.4)],
      roll: 1.5 * push,
      lean: 38,
      side: 2.5 * push,
      feet: [
        [0, -0.37 + r, 0],
        [0, 0.37 + l, 0],
      ],
      // Toes to the shooter: the skates slide square across the way.
      out: [3, 3],
      blocker: [0.33, -0.41 - 0.01 * push, 0.68],
      aim: 78 + 3 * push,
      glove: [0.37, 0.45, 0.8 + 0.008 * push],
      look: [5, -8],
    });
  },
};

const DOWN = 2.9;
const soft = { soft: 0.03 };
// Time; hips ahead, left, up; lean, side, roll.
const fallBody = keyed(
  [
    [0, -0.15, 0, 0.7, 38, 0, 0], [0.38, -0.15, 0, 0.69, 39, 0, 0], [0.66, -0.17, 0, 0.452, 25, 0, 0], [0.76, -0.17, 0, 0.444, 26, 0, 0], [1.5, -0.17, 0, 0.45, 24, 0, 0],
    [1.72, -0.17, -0.06, 0.475, 28, -6, 3], [1.98, -0.13, 0.03, 0.53, 38, 2, 2], [2.35, -0.14, 0.02, 0.68, 41, 0, 0], [DOWN, -0.15, 0, 0.7, 38, 0, 0],
  ],
  soft,
);
const fallRight = keyed(
  [
    [0, 0, -0.4, 0, 12], [0.42, 0, -0.4, 0, 12], [0.54, -0.012, -0.445, 0.0, 28], [0.64, -0.06, -0.515, 0.0, 50], [0.72, -0.12, -0.55, 0.0, 62], [1.9, -0.12, -0.55, 0.0, 62], [2.06, -0.06, -0.515, 0.0, 50], [2.2, -0.012, -0.445, 0.0, 28], [2.36, 0, -0.4, 0, 13], [DOWN, 0, -0.4, 0, 12],
  ],
  soft,
);
const fallLeft = keyed(
  [
    [0, 0, 0.4, 0, 12], [0.42, 0, 0.4, 0, 12], [0.54, -0.012, 0.445, 0.0, 28], [0.64, -0.06, 0.515, 0.0, 50], [0.72, -0.12, 0.55, 0.0, 62], [1.52, -0.12, 0.55, 0.0, 62], [1.72, 0.0, 0.46, 0.05, 34], [1.88, 0.05, 0.36, 0, 18], [2.4, 0.02, 0.39, 0, 14], [DOWN, 0, 0.4, 0, 12],
  ],
  soft,
);
/** 1 while a knee is on the ice, for the right and the left one. */
const kneeling = keyed([[0, 0, 0], [0.32, 0, 0], [0.58, 1, 1], [1.5, 1, 1], [1.74, 1, 0], [1.98, 1, 0], [2.22, 0, 0], [DOWN, 0, 0]], soft);
const butterfly: Plan = {
  name: "Butterfly",
  kind: "goalie",
  seconds: DOWN,
  loop: false,
  at(t) {
    const [x, y, z, lean, side, roll] = fallBody(t) as [number, number, number, number, number, number];
    const [r, l] = [fallRight(t), fallLeft(t)];
    const [kr, kl] = kneeling(t) as [number, number];
    const low = (0.7 - z) / 0.25;
    const knee = (foot: number[], sign: number, k: number) => [
      0.55 - 0.13 * k,
      at(foot, 1) * 0.72 * (1 - k) + sign * 0.02 * k,
      0.45 - 0.72 * k,
    ];
    return goalie({
      hips: [x, y, z],
      ...{ lean, side, roll },
      feet: [r.slice(0, 3), l.slice(0, 3)],
      out: [at(r, 3), at(l, 3)],
      knees: [knee(r, -1, kr), knee(l, 1, kl)],
      blocker: [0.33 - 0.01 * low, -0.41 + 0.02 * low + y, 0.68 - 0.09 * low],
      aim: 78,
      glove: [0.37 + 0.01 * low, 0.45 + y, 0.8 - 0.15 * low],
      look: [0, -8 - 3 * low],
    });
  },
};

const SAVE = 2.4;
const saveBody = keyed(
  [
    [0, -0.15, 0, 0.7, 38, 0, 0, 0], [0.36, -0.15, -0.015, 0.685, 38, -1, 0, -2], [0.62, -0.11, 0.13, 0.715, 31, 10, 3, 12], [0.86, -0.11, 0.135, 0.71, 32, 10, 3, 12],
    [1.3, -0.14, 0.05, 0.69, 38, 3, 1, -3], [1.6, -0.15, 0.03, 0.69, 38, 1, 0, -2], [SAVE, -0.15, 0, 0.7, 38, 0, 0, 0],
  ],
  { soft: 0.035 },
);
const saveGlove = keyed(
  [
    [0, 0.37, 0.45, 0.8], [0.36, 0.36, 0.45, 0.78], [0.48, 0.42, 0.59, 0.95], [0.62, 0.38, 0.77, 1.21], [0.7, 0.32, 0.77, 1.22], [0.86, 0.35, 0.75, 1.17],
    [1.3, 0.42, 0.23, 0.85], [1.62, 0.42, 0.22, 0.84], [2.1, 0.38, 0.43, 0.8], [SAVE, 0.37, 0.45, 0.8],
  ],
  { soft: 0.02 },
);
const saveLook = keyed([[0, 0, -8], [0.38, 10, -4], [0.62, 34, 4], [0.88, 34, 1], [1.3, 12, -26], [1.6, 10, -26], [2.0, 0, -8], [SAVE, 0, -8]], { soft: 0.03 });
const saveLeft = keyed([[0, 0, 0.4, 0], [0.38, 0, 0.4, 0], [0.5, 0.01, 0.47, 0.012], [0.62, 0.01, 0.53, 0], [1.75, 0.01, 0.53, 0], [1.9, 0, 0.47, 0.012], [2.05, 0, 0.4, 0], [SAVE, 0, 0.4, 0]], soft);
const save: Plan = {
  name: "Glove save",
  kind: "goalie",
  seconds: SAVE,
  loop: false,
  at(t) {
    const [x, y, z, lean, side, roll, twist] = saveBody(t) as [number, number, number, number, number, number, number];
    return goalie({
      hips: [x, y, z],
      ...{ lean, side, roll, twist },
      feet: [[0, -0.4, 0], saveLeft(t)],
      // The step goes square across the skate.
      out: [12, 12 - 11 * ease(0, 0.36, t) + 11 * ease(2.05, SAVE, t)],
      blocker: [0.33 + 0.02 * at(saveBody(t), 1), -0.41 + 0.55 * y, 0.68 + 0.12 * y],
      aim: 78 - 40 * y,
      heel: 0,
      glove: saveGlove(t),
      look: saveLook(t),
    });
  },
};

export const GOALIE_MOVES: Plan[] = [stance, shuffle, butterfly, save];
