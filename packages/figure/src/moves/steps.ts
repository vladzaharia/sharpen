// Feet told by their steps, against the ice. A skate that stands runs along its
// own steel and nowhere else: the body moves away from it, and the leg grows
// longer by itself. In the air a foot swings home beside the hips.
import { BONE, type Rows, type Skate } from "./form";

export type Step = {
  /** It stands from then to then, in seconds. */
  from: number;
  to: number;
  /** Where it comes down, ahead and left of the player. */
  at: [number, number];
  /** Where it points when it comes down, and where before it pushes; to the left. */
  turn: [number, number];
  /** Since when it turns out to push, and which way (1 to the left). Without it, it only stands. */
  push?: { from: number; way: 1 | -1; /** Most it turns, degrees. */ most?: number; /** How long the leg gets, meters. */ long?: number; /** How much it turns back before it leaves the ice, 0 to 1. */ ease?: number };
  /** How fast it is left behind along its steel, meters a second, once it pushes. */
  lag?: number;
  /** How much it turns on in the air before it comes home. */
  after?: number;
  /** How high the ankle comes on the way to the next step. */
  high?: number;
};
type Body = {
  /** Over the ice: x, y, heading. */
  way: Rows;
  /** The hips beside the player's place: ahead, left, up. */
  hips: Rows;
  yaw?: (t: number) => number;
  roll?: (t: number) => number;
  /** 0 the right foot, 1 the left one. */
  side: 0 | 1;
  /** Seconds after which everything comes again. */
  loop?: number;
};

const FINE = 480;
const rad = Math.PI / 180;
/** Softer than a smoothstep: starts and ends without a jerk. */
export const ease = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * t * (t * (6 * t - 15) + 10);
};
/** The way made by a speed that fades out over `long` seconds, and how much is left of it. */
const fade = (t: number, long: number) => {
  const u = Math.min(1, Math.max(0, t / long));
  return { gone: long * (u - u ** 3 + u ** 4 / 2), left: 1 - u * u * (3 - 2 * u) };
};
const STRETCH = 0.879;
const STOP = 0.1;
/** Where in a push the skate is turned out most. */
const PEAK = 0.62;

type Stood = { step: Step; x: Float64Array; y: Float64Array; turn: (t: number) => number; go: [[number, number], [number, number]] };

export function walk(body: Body, steps: Step[]): (t: number) => Skate {
  const { way, hips, side, yaw = () => 0, roll = () => 0, loop } = body;
  const sign = side === 0 ? -1 : 1;
  /** Speed of the player's own frame where the foot is, told in that frame. */
  const under = (t: number, x: number, y: number) => {
    const e = 1 / 240;
    const [a, b] = [way(t - e), way(t + e)] as [number[], number[]];
    const [vx, vy] = [0, 1].map((k) => ((b[k] as number) - (a[k] as number)) / (2 * e)) as [number, number];
    const h = (way(t)[2] as number) * rad;
    const w = (((b[2] as number) - (a[2] as number)) * rad) / (2 * e);
    return [vx * Math.cos(h) + vy * Math.sin(h) - w * y, -vx * Math.sin(h) + vy * Math.cos(h) + w * x] as const;
  };
  const legLong = (t: number, x: number, y: number, up: number) => {
    const [hx, hy, hz] = hips(t) as [number, number, number];
    const a = yaw(t) * rad;
    const r = roll(t) * rad;
    const out = sign * BONE.hip * Math.cos(r);
    return Math.hypot(x - hx + out * Math.sin(a), y - hy - out * Math.cos(a), hz + sign * BONE.hip * Math.sin(r) - 0.105 - up);
  };
  function stand(step: Step, most: number): Stood {
    const { from, to, at, push, lag = 0 } = step;
    const n = Math.max(2, Math.ceil((to - from) * FINE)) + 1;
    const dt = (to - from) / (n - 1);
    const turn = (t: number) => {
      const start = push?.from ?? to;
      const plain = step.turn[0] + (step.turn[1] - step.turn[0]) * ease(from, start, t);
      if (!push) return plain;
      // Out quickly, and a little back before the leg is at its longest: a knee does not snap straight.
      const half = start + (to - start) * PEAK;
      return plain + push.way * most * ease(start - 0.05, half, t) * (1 - (push.ease ?? 0.45) * ease(half - 0.03, to + 0.06, t));
    };
    const speed = (t: number, x: number, y: number): [number, number] => {
      const a = turn(t) * rad;
      const [dx, dy] = [Math.cos(a), Math.sin(a)];
      const [vx, vy] = under(t, x, y);
      const across = -vx * dy + vy * dx;
      const slow = push ? lag * ease(push.from - 0.1, to, t) : 0;
      return [across * dy - slow * dx, -across * dx - slow * dy];
    };
    const [x, y] = [new Float64Array(n), new Float64Array(n)];
    [x[0], y[0]] = at;
    for (let i = 1; i < n; i++) {
      const t = from + (i - 1) * dt;
      const [px, py] = [x[i - 1] as number, y[i - 1] as number];
      const [ax, ay] = speed(t, px, py);
      const [bx, by] = speed(t + dt / 2, px + (ax * dt) / 2, py + (ay * dt) / 2);
      x[i] = px + bx * dt;
      y[i] = py + by * dt;
    }
    return { step, x, y, turn, go: [speed(from, x[0] as number, y[0] as number), speed(to, x[n - 1] as number, y[n - 1] as number)] };
  }
  /** The longest a leg gets on the way out and just after, while the skate still hangs near the ice. */
  const longest = ({ step, x, y, go }: Stood) => {
    const last = x.length - 1;
    let far = 0;
    for (let i = Math.floor(last * 0.5); i <= last; i++) far = Math.max(far, legLong(step.from + ((step.to - step.from) * i) / last, x[i] as number, y[i] as number, 0));
    for (let t = 0; t <= STOP + 0.04; t += 0.01) {
      const { gone } = fade(t, STOP);
      far = Math.max(far, legLong(step.to + t, (x[last] as number) + go[1][0] * gone, (y[last] as number) + go[1][1] * gone, 0.1 * ease(-0.02, 0.13, t)));
    }
    return far;
  };
  const all = steps.map((step) => {
    const { push } = step;
    if (!push) return stand(step, 0);
    // It turns out as far as the leg reaches: no more, no less. If it is too far already, it is left behind less.
    const long = push.long ?? STRETCH;
    const halve = (low: number, high: number, one: (v: number) => Stood) => {
      let [a, b] = [low, high];
      for (let round = 0; round < 20; round++) {
        const mid = (a + b) / 2;
        if (longest(one(mid)) > long) b = mid;
        else a = mid;
      }
      return one(a);
    };
    const { lag = 0 } = step;
    if (longest(stand(step, 0)) > long) return halve(-lag, lag, (v) => stand({ ...step, lag: v }, 0));
    return halve(0, push.most ?? 65, (v) => stand(step, v));
  });
  return (time) => {
    let t = time;
    const first = (steps[0] as Step).from;
    if (loop) t = first + ((((time - first) % loop) + loop) % loop);
    let k = all.length - 1;
    while (k > 0 && t < (all[k] as Stood).step.from) k--;
    const one = all[k] as Stood;
    const { from, to } = one.step;
    const last = one.x.length - 1;
    if (t <= to || (!loop && k === all.length - 1)) {
      const f = Math.min(last, Math.max(0, ((t - from) / (to - from)) * last));
      const i = Math.min(last - 1, Math.floor(f));
      const mix = (list: Float64Array) => (list[i] as number) + ((list[i + 1] as number) - (list[i] as number)) * (f - i);
      return { at: [mix(one.x), mix(one.y), 0], turn: one.turn(Math.max(from, t)) };
    }
    const next = all[(k + 1) % all.length] as Stood;
    const down = next.step.from + (k + 1 === all.length ? (loop ?? 0) : 0);
    const whole = down - to;
    const [gone, comes] = [fade(t - to, STOP).gone, fade(down - t, STOP).gone];
    const home = ease(to + 0.035, down - 0.005, t);
    const at = [0, 1].map((c) => {
      const [p, q] = c === 0 ? [one.x[last], next.x[0]] : [one.y[last], next.y[0]];
      const a = (p as number) + (one.go[1][c] as number) * gone;
      const b = (q as number) - (next.go[0][c] as number) * comes;
      return a + (b - a) * home;
    }) as [number, number];
    const { high = 0.135, after = 0 } = one.step;
    const rise = Math.min(0.11, whole * 0.42);
    const fall = Math.min(0.15, whole * 0.42);
    const lift = high * ease(to - 0.045, to + rise - 0.015, t) * (1 - ease(down - fall, down + 0.015, t));
    const e = 0.004;
    const slope = ((one.turn(to) - one.turn(to - e)) / e) * fade(t - to, 0.1).gone;
    const [was, will] = [one.turn(to) + slope + (one.step.push?.way ?? 0) * after * ease(to, to + 0.14, t), next.turn(next.step.from)];
    return { at: [...at, lift], turn: was + (will - was) * ease(to + 0.05, down - 0.02, t) };
  };
}
