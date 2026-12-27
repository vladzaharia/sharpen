// One small forward solver: from the hips, the lean of the trunk, the places of
// the feet and the stick to the 14 joints, with every bone at its own length.
// Meters and degrees here: x ahead, y left, z up. A turn goes to the left.
import type { RawTrack } from "../track";

export type V = [number, number, number];
/** A row of numbers over time. */
export type Rows = (t: number) => number[];

/** The bones of model/rig.py. */
export const BONE = {
  ...{ thigh: 0.45, shank: 0.44, upperArm: 0.3, forearm: 0.27, trunk: 0.47, nape: 0.1 },
  ...{ crown: 0.29, hip: 0.11, shoulder: 0.2, ankle: 0.12, blade: 0.29 },
} as const;
/** Butt to heel. */
// biome-ignore lint/suspicious/noApproximativeNumericConstant: a length, no logarithm.
const SHAFT = { skater: 1.442, goalie: 1.3 };
/** The stick's heel above the ice when the blade lies on it. */
const LIES = { skater: 0.035, goalie: 0.045 };
/** From the wrist to the middle of the shaft: along the hand and into the palm. */
const HAND = [0.085, 0.012] as const;
/** From the shoulder to a shaft that a hand still closes around. */
const REACH = 0.6;
const RATE = 30;
const FOOT = 0.3048;
/** Moments before the start and after the end of a loop, so that its seam is as smooth as the rest. */
const OVER = 8;

const rad = (degrees: number) => (degrees * Math.PI) / 180;
const deg = (radians: number) => (radians * 180) / Math.PI;
export const wave = (x: number) => Math.cos(2 * Math.PI * x);
export const ramp = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const plus = (a: V, b: V, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const minus = (a: V, b: V) => plus(a, b, -1);
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const times = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const long = (a: V) => Math.hypot(...a);
const unit = (a: V): V => times(a, 1 / (long(a) || 1));
/** What of a lies square to the unit vector b. */
const square = (a: V, b: V) => unit(plus(a, b, -dot(a, b)));
const spin = (a: V, axis: V, degrees: number): V => {
  const [c, s] = [Math.cos(rad(degrees)), Math.sin(rad(degrees))];
  return plus(plus(times(a, c), cross(axis, a), s), axis, dot(axis, a) * (1 - c));
};
const yaw = (a: V, degrees: number) => spin(a, [0, 0, 1], degrees);
const UP: V = [0, 0, 1];
/** x, but never under `least`, with a soft bend where the two meet. */
const atLeast = (x: number, least: number, soft = 0.015) =>
  x - least > 20 * soft ? x : least + soft * Math.log1p(Math.exp((x - least) / soft));

/**
 * A curve through keys [time, ...values]. It never swings past a key, holds
 * still between two equal ones, and `soft` seconds round off every corner.
 * With `loop` it comes back to its start after that many seconds.
 */
export function keyed(keys: number[][], { loop = 0, soft = 0.03 } = {}): Rows {
  const wide = (keys[0] as number[]).length - 1;
  let list = keys;
  if (loop) {
    const moved = (by: number) => keys.map(([t, ...rest]) => [(t as number) + by, ...rest]);
    list = [...moved(-loop), ...keys, ...moved(loop)];
  }
  const time = list.map((key) => key[0] as number);
  const n = list.length;
  const value = (k: number, j: number) => (list[k] as number[])[j + 1] as number;
  const slopes = Array.from({ length: wide }, (_, j) => {
    const step = (k: number) => (time[k + 1] as number) - (time[k] as number);
    const rise = (k: number) => (value(k + 1, j) - value(k, j)) / step(k);
    return time.map((_, k) => {
      if (k === 0 || k === n - 1) return 0;
      const [a, b] = [rise(k - 1), rise(k)];
      if (a * b <= 0) return 0;
      const [p, q] = [2 * step(k) + step(k - 1), step(k) + 2 * step(k - 1)];
      return (p + q) / (p / a + q / b);
    });
  });
  const sharp = (t: number, out: number[], weight: number) => {
    let k = 0;
    while (k < n - 2 && t > (time[k + 1] as number)) k++;
    const h = (time[k + 1] as number) - (time[k] as number);
    const u = Math.min(1, Math.max(0, (t - (time[k] as number)) / h));
    const [u2, u3] = [u * u, u * u * u];
    for (let j = 0; j < wide; j++) {
      const row = slopes[j] as number[];
      const there =
        (2 * u3 - 3 * u2 + 1) * value(k, j) +
        (u3 - 2 * u2 + u) * h * (row[k] as number) +
        (3 * u2 - 2 * u3) * value(k + 1, j) +
        (u3 - u2) * h * (row[k + 1] as number);
      out[j] = (out[j] as number) + weight * there;
    }
  };
  const taps = [-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2].map((x) => [x * soft, Math.exp((-x * x) / 2)] as const);
  const sum = taps.reduce((s, [, w]) => s + w, 0);
  return (t) => {
    const at = loop ? ((t % loop) + loop) % loop : t;
    const out = new Array<number>(wide).fill(0);
    if (n === 1) return (keys[0] as number[]).slice(1);
    for (const [by, w] of taps) sharp(at + by, out, w / sum);
    return out;
  };
}

/** The way over the ice from speed (m/s) and turning (degrees a second): x, y, heading. */
export function drive(speed: (t: number) => number, turning: (t: number) => number, seconds: number): Rows {
  const fine = 480;
  const size = Math.ceil((seconds + 1.2) * fine);
  const way = new Float64Array(3 * (size + 1));
  const start = Math.round(0.6 * fine);
  const go = (from: number, by: 1 | -1) => {
    for (let i = from; by > 0 ? i < size : i > 0; i += by) {
      const t = (i + by / 2 - start) / fine;
      const mid = (way[3 * i + 2] as number) + (turning(t) * by) / fine / 2;
      const step = (speed(t) * by) / fine;
      way[3 * (i + by)] = (way[3 * i] as number) + step * Math.cos(rad(mid));
      way[3 * (i + by) + 1] = (way[3 * i + 1] as number) + step * Math.sin(rad(mid));
      way[3 * (i + by) + 2] = (way[3 * i + 2] as number) + (turning(t) * by) / fine;
    }
  };
  go(start, 1);
  go(start, -1);
  return (t) => {
    const f = Math.min(size - 1e-6, Math.max(0, t * fine + start));
    const i = Math.floor(f);
    return [0, 1, 2].map((k) => {
      const [a, b] = [way[3 * i + k] as number, way[3 * i + 3 + k] as number];
      return a + (b - a) * (f - i);
    });
  };
}

export type Skate = {
  /** Ahead, left, and how high it is lifted, 0 on the ice. */
  at: number[];
  /** Where it points, against the player's heading. */
  turn: number;
  /** 1: it runs along its own steel, so its way over the ice says where it points. 0: as `turn` says. */
  edge?: number;
  /** It runs backwards. */
  back?: boolean;
  /** Where the knee is, about; else over the skate. */
  knee?: number[];
};
export type Form = {
  /** Where the player is on the ice (x, y) and where he is headed. Everything else is told from there. */
  way: number[];
  /** Ahead, left, up. */
  hips: number[];
  /** The pelvis: turned to the left, its left side up. */
  yaw?: number;
  roll?: number;
  /** The trunk: ahead of upright, to the left of it, shoulders turned to the left of the pelvis. */
  lean: number;
  side?: number;
  twist?: number;
  /** Right, left. */
  skates: [Skate, Skate];
  /** Which hand carries the stick, 0 right or 1 left, where (ahead, left, up), where the shaft points and how high the heel is. */
  stick: { hand?: 0 | 1; held?: number; at: number[]; aim: number; heel?: number; roll?: number };
  /** The other hand: so far down the shaft from the first, or free at a place (ahead, left, up). */
  other: { down: number } | { at: number[] } | { down: number; at: number[]; free: number };
  /** Where the elbows go from the shoulders, ahead, out, up: right, left. */
  elbows?: [number[], number[]];
  /** Head: turn and tip, against the player's heading. */
  look?: number[];
};

/** The middle joint of a limb bent toward a place, and the end where the limb reaches. */
function bend(from: V, to: V, pole: V, a: number, b: number) {
  const line = minus(to, from);
  const want = long(line);
  const far = Math.min((a + b) * 0.998, Math.max(Math.abs(a - b) + 0.02, want));
  const dir = unit(line);
  const along = (a * a + far * far - b * b) / (2 * far);
  const out = Math.sqrt(Math.max(0, a * a - along * along));
  const middle = plus(plus(from, dir, along), square(minus(pole, from), dir), out);
  return { middle, end: plus(from, dir, far), over: want - far };
}

/** How far a limb had to be cut short, in meters: for the one who writes a move. */
export type Short = { legs: number; arms: number; /** The least from hand to hand. */ down?: number };

/** The joints, the stick and the skates' turns in the rink's meters. */
export function shape(form: Form, turns: [number, number], kind: "skater" | "goalie", short?: Short) {
  const [x, y, heading] = form.way as V;
  const out = (a: V): V => plus([x, y, 0], yaw(a, heading));
  const pelvis = heading + (form.yaw ?? 0);
  const ahead = yaw([1, 0, 0], pelvis);
  const across = spin(yaw([0, 1, 0], pelvis), ahead, form.roll ?? 0);
  const hips = out(form.hips as V);
  const { lean, side = 0, twist = 0 } = form;
  const up = unit(
    plus(
      plus(times(ahead, Math.sin(rad(lean))), yaw([0, 1, 0], pelvis), Math.sin(rad(side)) * Math.cos(rad(lean))),
      UP,
      Math.cos(rad(lean)) * Math.cos(rad(side)),
    ),
  );

  // Feet: a stiff boot leans with the shin and its ankle comes down with it.
  const legs = [0, 1].map((i) => {
    const skate = form.skates[i] as Skate;
    const sign = i === 0 ? -1 : 1;
    const way = turns[i] as number;
    const point = yaw([1, 0, 0], way);
    const left = yaw([0, 1, 0], way);
    const lift = skate.at[2] ?? 0;
    const floor = out([skate.at[0] as number, skate.at[1] as number, 0]);
    let ankle = plus(floor, UP, BONE.ankle + lift);
    let knee: V = [0, 0, 0];
    let over = 0;
    const socket = plus(hips, across, sign * BONE.hip);
    // A knee stands over its own toes.
    const between = times(plus(socket, ankle), 0.5);
    const pole = skate.knee ? out(skate.knee as V) : plus(plus(between, point), left, sign * 0.06);
    for (let round = 0; round < 3; round++) {
      const leg = bend(socket, ankle, pole, BONE.thigh, BONE.shank);
      [knee, over] = [leg.middle, leg.over];
      const shin = unit(minus(knee, ankle));
      const tilt = 0.9 * Math.min(0.75, Math.max(-0.75, Math.atan2(dot(shin, left), Math.max(0.2, shin[2]))));
      ankle = plus(floor, UP, BONE.ankle * Math.cos(tilt) + lift);
    }
    const leg = bend(socket, ankle, pole, BONE.thigh, BONE.shank);
    if (short) short.legs = Math.max(short.legs, over);
    return { socket, knee: leg.middle, ankle: leg.end };
  }) as [Leg, Leg];
  type Leg = { socket: V; knee: V; ankle: V };

  const thorax = plus(hips, up, BONE.trunk);
  const wide = spin(square(across, up), up, twist);
  const front = cross(wide, up);
  const shoulders = [-1, 1].map((sign) => plus(plus(thorax, wide, sign * BONE.shoulder), up, -0.02)) as [V, V];
  // The upper back is a little rounder than the trunk; the head comes up again.
  const [turn = 0, tip = -6] = form.look ?? [];
  const eyes = yaw([1, 0, 0], heading + turn);
  const neck = plus(thorax, unit(plus(up, front, 0.16)), BONE.nape);
  const head = plus(neck, unit(plus(plus(times(UP, 0.8), up, 0.35), eyes, 0.12 - tip / 90)), BONE.crown);

  // The stick hangs from the hand that carries it.
  const { hand = 1, held = 0.1, at, aim, heel: lift = 0, roll = 0 } = form.stick;
  let grip = out(at as V);
  if (kind === "skater")
    for (let round = 0; round < 4; round++) {
      // A glove has its own size: outside the sweater, and far enough from its shoulder for the elbow.
      const from = shoulders[hand] as V;
      grip = plus(from, unit(minus(grip, from)), atLeast(long(minus(grip, from)), 0.3));
      const spine = plus(hips, up, dot(minus(grip, hips), up));
      grip = plus(spine, unit(minus(grip, spine)), atLeast(long(minus(grip, spine)), 0.255));
    }
  const rest = SHAFT[kind] - held;
  const fall = Math.max(-0.995, Math.min(0.995, (grip[2] - LIES[kind] - lift) / rest));
  const shaft = plus(times(yaw([1, 0, 0], heading + aim), Math.sqrt(1 - fall * fall)), UP, -fall);
  const butt = plus(grip, shaft, -held);
  const heel = plus(grip, shaft, rest);
  const lies = 1 - ramp(0.03, 0.2, lift);
  const flat = spin(square(UP, shaft), shaft, roll);
  let blade = plus(times(shaft, Math.SQRT1_2), flat, Math.SQRT1_2);
  blade = unit([blade[0], blade[1], blade[2] * (1 - lies)]);
  const toe = plus(heel, blade, BONE.blade);

  const free = "at" in form.other ? out(form.other.at as V) : null;
  const down = "down" in form.other ? form.other.down : 0;
  const loose = "free" in form.other ? form.other.free : free ? 1 : 0;
  const elbows = form.elbows ?? [[-0.35, 0.7, -0.6], [-0.7, 0.6, -0.65]];
  const arms = [0, 1].map((i) => {
    const sign = i === 0 ? -1 : 1;
    const [a, o, u] = elbows[i] as V;
    const from = shoulders[i] as V;
    const pole = plus(plus(plus(from, front, a), wide, sign * o), up, u);
    let spot = i === hand ? grip : plus(grip, shaft, down);
    if (i !== hand && down && loose < 1) {
      // The lower hand goes as far down as its arm reaches.
      const foot = dot(minus(from, grip), shaft);
      const off = long(minus(minus(from, grip), times(shaft, foot)));
      const most = foot + Math.sqrt(Math.max(0, REACH * REACH - off * off));
      spot = plus(grip, shaft, -atLeast(-down, -most, 0.006));
      if (short) short.down = Math.min(short.down ?? 9, -atLeast(-down, -most, 0.006));
    }
    // Closed around the shaft: square across it as far as a wrist bends.
    let wrist = spot;
    let arm = bend(from, wrist, pole, BONE.upperArm, BONE.forearm);
    for (let round = 0; round < 6; round++) {
      const fore = unit(minus(spot, arm.middle));
      let along = square(fore, shaft);
      const turned = Math.acos(Math.min(1, dot(along, fore)));
      if (turned > 0.7) along = unit(plus(times(along, 0.7 / turned), fore, 1 - 0.7 / turned));
      const thumb = square(shaft, along);
      const palm = times(cross(thumb, along), -sign);
      wrist = plus(plus(spot, along, -HAND[0]), palm, -HAND[1]);
      arm = bend(from, wrist, pole, BONE.upperArm, BONE.forearm);
    }
    if (i !== hand && free && loose > 0) {
      wrist = plus(times(wrist, 1 - loose), free, loose);
      arm = bend(from, wrist, pole, BONE.upperArm, BONE.forearm);
    }
    if (short) short.arms = Math.max(short.arms, arm.over);
    return { elbow: arm.middle, wrist: arm.end };
  }) as [{ elbow: V; wrist: V }, { elbow: V; wrist: V }];

  const [r, l] = legs;
  return {
    body: [r.ankle, r.knee, r.socket, l.socket, l.knee, l.ankle, neck, head,
      arms[0].wrist, arms[0].elbow, shoulders[0], shoulders[1], arms[1].elbow, arms[1].wrist],
    stick: [butt, heel, toe],
    look: [heading + turn, tip],
  };
}

/** Near half a turn or not: the short way from a to b. */
const short180 = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

/** Where each skate points on the ice. What runs along its steel points where it goes. */
function turnsOf(at: (t: number) => Form, t: number): [number, number] {
  const step = 0.008;
  const [a, now, b] = [at(t - step), at(t), at(t + step)];
  const floor = (form: Form, i: number) => {
    const skate = form.skates[i] as Skate;
    const [x, y] = yaw([skate.at[0] as number, skate.at[1] as number, 0], form.way[2] as number);
    return [x + (form.way[0] as number), y + (form.way[1] as number)] as const;
  };
  return [0, 1].map((i) => {
    const skate = now.skates[i] as Skate;
    const told = (now.way[2] as number) + skate.turn;
    const [p, q] = [floor(a, i), floor(b, i)];
    const go = [(q[0] - p[0]) / (2 * step), (q[1] - p[1]) / (2 * step)] as const;
    const pull = (skate.edge ?? 0) * ramp(0.4, 1.4, Math.hypot(...go));
    if (pull === 0) return told;
    const goes = deg(Math.atan2(go[1], go[0])) + (skate.back ? 180 : 0);
    return told + short180(goes - told) * pull;
  }) as [number, number];
}

export type Plan = {
  name: string;
  kind: "skater" | "goalie";
  seconds: number;
  loop: boolean;
  at: (t: number) => Form;
};
export type Move = {
  name: string;
  kind: "skater" | "goalie";
  /** One time through. A loop's track goes on a little before and after it. */
  seconds: number;
  loop: boolean;
  /** How far one round goes, in feet, and how far it turns to the left, in degrees, around the middle of the ice. */
  travel: [number, number];
  turn: number;
  track(): RawTrack;
};

/** Written out as the film would have seen it: feet on the rink, from its middle on. */
export function written(plan: Plan, short?: Short): RawTrack {
  const { seconds, kind, at } = plan;
  const over = plan.loop ? OVER : 0;
  const size = Math.round(seconds * RATE) + 1 + 2 * over;
  const feet = (all: V[]) => all.flatMap(([x, y, z]) => [x / FOOT + 100, y / FOOT + 42.5, z / FOOT]);
  const track = {
    rate: RATE,
    from: -over,
    clean: true,
    xyz: [] as number[][],
    sure: [] as number[][],
    stick: { xyz: [] as number[][], sure: [] as number[][] },
    skates: [] as number[][],
    head: [] as number[][],
  };
  for (let k = 0; k < size; k++) {
    const t = (k - over) / RATE;
    const turns = turnsOf(at, t);
    const one = shape(at(t), turns, kind, short);
    track.xyz.push(feet(one.body));
    track.sure.push(new Array<number>(14).fill(1));
    track.stick.xyz.push(feet(one.stick));
    track.stick.sure.push([1, 1, 1]);
    track.skates.push([turns[0], 0, turns[1], 0]);
    track.head.push(one.look);
  }
  return track;
}

export function move(plan: Plan): Move {
  const [a, b] = [plan.at(0).way as V, plan.at(plan.seconds).way as V];
  let track: RawTrack | undefined;
  return {
    name: plan.name,
    kind: plan.kind,
    seconds: plan.seconds,
    loop: plan.loop,
    travel: [(b[0] - a[0]) / FOOT, (b[1] - a[1]) / FOOT],
    turn: b[2] - a[2],
    track: () => {
      track ??= written(plan);
      return track;
    },
  };
}
