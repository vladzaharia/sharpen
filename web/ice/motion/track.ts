// The worker fits a continuous path at four intermediate steps per sample.
// The resulting arrays also work for seeking or playing backwards.

import { sampler } from "./sample";
import {
  BLADE_LENGTH,
  dimensions,
  type Fit,
  FOOT,
  P,
  type Piece,
  type RawTrack,
  type Track,
} from "./stance";

export { newStance, P, type RawTrack, type Stance, type Track } from "./stance";

const LEG = 0.89;
const FINE = 4;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Fit a trajectory by penalizing changes in acceleration. The normal matrix
// is W + stiff * DᵀD, with the row [-1, 3, -3, 1] in D shifted one sample at
// a time. Factor the four bands once for every axis of the same observation.
function filter(weight: Float64Array, stiff: number) {
  const n = weight.length;
  if (n < 4) return (v: Float64Array) => v.slice();
  const a = new Float64Array(n);
  const b = new Float64Array(n);
  const c = new Float64Array(n);
  const d = new Float64Array(n);
  const at = (band: Float64Array, i: number) =>
    i < 0 ? 0 : (band[i] as number);
  for (let i = 0; i < n; i++) {
    // The four possible rows through sample i. At the ends some are absent.
    const r0 = i + 3 < n ? stiff : 0;
    const r1 = i > 0 && i + 2 < n ? stiff : 0;
    const r2 = i > 1 && i + 1 < n ? stiff : 0;
    const r3 = i > 2 ? stiff : 0;
    const b1 = at(b, i - 1),
      c2 = at(c, i - 2),
      d3 = at(d, i - 3);
    const first = b1 * at(a, i - 1),
      second = c2 * at(a, i - 2);
    const diagonal = (weight[i] as number) + 1e-9 + r0 + 9 * r1 + 9 * r2 + r3;
    // LDLᵀ without square roots, in place.
    const pivot = diagonal - b1 * first - c2 * second - d3 * d3 * at(a, i - 3);
    a[i] = pivot;
    b[i] =
      (-3 * r0 -
        9 * r1 -
        3 * r2 -
        first * at(c, i - 1) -
        second * at(d, i - 2)) /
      pivot;
    c[i] = (3 * r0 + 3 * r1 - first * at(d, i - 1)) / pivot;
    d[i] = -r0 / pivot;
  }
  return (values: Float64Array) => {
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      out[i] =
        (weight[i] as number) * (values[i] as number) -
        at(b, i - 1) * at(out, i - 1) -
        at(c, i - 2) * at(out, i - 2) -
        at(d, i - 3) * at(out, i - 3);
    }
    for (let i = n - 1; i >= 0; i--) {
      out[i] =
        (out[i] as number) / (a[i] as number) -
        (i + 1 < n ? (b[i] as number) * (out[i + 1] as number) : 0) -
        (i + 2 < n ? (c[i] as number) * (out[i + 2] as number) : 0) -
        (i + 3 < n ? (d[i] as number) * (out[i + 3] as number) : 0);
    }
    return out;
  };
}

const smoothest = (values: Float64Array, weight: Float64Array, stiff: number) =>
  filter(weight, stiff)(values);

/** What is asked of a curve: movements faster than `hertz` go away by half or more. */
const stiffness = (hertz: number, rate: number) =>
  1 / FINE / (2 * Math.sin((Math.PI * hertz) / (rate * FINE))) ** 6;

/** A value that jumps is looked at again: far from the curve counts less. */
function curve(
  axes: Float64Array[],
  weight: Float64Array,
  stiff: number,
  loose: number,
  rounds = 3,
) {
  // One or two observations don't constrain a jerk penalty. Interpolate
  // exactly instead of letting the singular system pull the pose to zero.
  if (weight.length <= FINE + 1)
    return axes.map((a) =>
      a.map(
        (_, i) =>
          (a[0] as number) +
          (((a.at(-1) as number) - (a[0] as number)) * i) / FINE,
      ),
    );
  let fit = axes.map(filter(weight, stiff));
  for (let round = 0; round < rounds; round++) {
    const again = weight.map((w, i) => {
      if (w === 0) return 0;
      let off = 0;
      for (const [k, one] of axes.entries())
        off +=
          ((one[i] as number) - ((fit[k] as Float64Array)[i] as number)) ** 2;
      return w / (1 + off / (loose * loose));
    });
    fit = axes.map(filter(again, stiff));
  }
  return fit;
}

const short = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Looks in which right and left were taken for each other: of the legs (1), of
 * the arms (2) or of both (3). Nobody turns half around between two looks, so
 * the cheapest way through all of them tells.
 */
function mistaken(
  turns: { legs: number; arms: number; when: number }[],
): number[] {
  const facing = (one: (typeof turns)[number], s: number) => {
    const [l, a] = [
      one.legs + (s & 1 ? Math.PI : 0),
      one.arms + (s & 2 ? Math.PI : 0),
    ];
    return { way: l + short(a - l) / 2, twist: Math.abs(short(a - l)) };
  };
  const own = (one: (typeof turns)[number], s: number) =>
    ([0, 0.8, 0.8, 1.1][s] as number) + Math.min(4, facing(one, s).twist ** 2);
  const before: number[][] = [];
  let cost = [0, 1, 2, 3].map((s) => (turns[0] ? own(turns[0], s) : 0));
  for (let k = 1; k < turns.length; k++) {
    const [was, is] = [turns[k - 1], turns[k]] as [
      (typeof turns)[number],
      (typeof turns)[number],
    ];
    const free = 0.5 + 3 * (is.when - was.when);
    const from: number[] = [];
    cost = [0, 1, 2, 3].map((s) => {
      const ways = cost.map(
        (c, b) =>
          c +
          Math.min(
            6,
            (short(facing(is, s).way - facing(was, b).way) / free) ** 2,
          ),
      );
      from[s] = ways.indexOf(Math.min(...ways));
      return (ways[from[s] as number] as number) + own(is, s);
    });
    before.push(from);
  }
  let s = cost.indexOf(Math.min(...cost));
  const out = [s];
  for (let k = before.length - 1; k >= 0; k--) {
    s = before[k]?.[s] as number;
    out.unshift(s);
  }
  return out;
}

/**
 * The way of a skate, moved as little as can be so that on the ice it runs along
 * its steel and never sideways: least squares, solved by conjugate gradients.
 * `turn`: where the steel points; `firm`: how much each moment holds to it.
 */
function alongSteel(
  x: Float64Array,
  z: Float64Array,
  turn: Float64Array,
  firm: Float64Array,
  dt: number,
) {
  const n = x.length;
  // How far a step may be moved, and how fast it may slide, in meters and seconds.
  const own = 1 / 0.025 ** 2;
  const slide = 1 / (0.1 * dt) ** 2;
  const calm = (0.012 / dt ** 2) ** 2;
  const side = turn.map((v, i) =>
    i + 1 < n ? v + short((turn[i + 1] as number) - v) / 2 : v,
  );
  const [nx, nz] = [side.map(Math.sin), side.map(Math.cos)];
  const hold = firm.map((v, i) =>
    i + 1 < n ? slide * Math.min(v, firm[i + 1] as number) : 0,
  );
  const pull = (
    px: Float64Array,
    pz: Float64Array,
    ox: Float64Array,
    oz: Float64Array,
    sliding: boolean,
  ) => {
    for (let i = 0; i + 1 < n; i++) {
      const v =
        (hold[i] as number) *
        ((nx[i] as number) * ((px[i + 1] as number) - (px[i] as number)) +
          (nz[i] as number) * ((pz[i + 1] as number) - (pz[i] as number)));
      ox[i + 1] = (ox[i + 1] as number) + v * (nx[i] as number);
      ox[i] = (ox[i] as number) - v * (nx[i] as number);
      oz[i + 1] = (oz[i + 1] as number) + v * (nz[i] as number);
      oz[i] = (oz[i] as number) - v * (nz[i] as number);
    }
    if (sliding) return;
    for (const [p, o] of [
      [px, ox],
      [pz, oz],
    ] as [Float64Array, Float64Array][]) {
      for (let i = 0; i < n; i++)
        o[i] = (o[i] as number) + own * (p[i] as number);
      for (let i = 1; i + 1 < n; i++) {
        const bend =
          calm *
          ((p[i + 1] as number) - 2 * (p[i] as number) + (p[i - 1] as number));
        o[i + 1] = (o[i + 1] as number) + bend;
        o[i] = (o[i] as number) - 2 * bend;
        o[i - 1] = (o[i - 1] as number) + bend;
      }
    }
  };
  const [cx, cz] = [new Float64Array(n), new Float64Array(n)];
  const [rx, rz] = [new Float64Array(n), new Float64Array(n)];
  pull(x, z, rx, rz, true);
  for (let i = 0; i < n; i++)
    [rx[i], rz[i]] = [-(rx[i] as number), -(rz[i] as number)];
  const [tx, tz] = [rx.slice(), rz.slice()];
  const [ax, az] = [new Float64Array(n), new Float64Array(n)];
  const dot = (
    a: Float64Array,
    b: Float64Array,
    c: Float64Array,
    d: Float64Array,
  ) => {
    let sum = 0;
    for (let i = 0; i < n; i++)
      sum +=
        (a[i] as number) * (b[i] as number) +
        (c[i] as number) * (d[i] as number);
    return sum;
  };
  let size = dot(rx, rx, rz, rz);
  const enough = size * 1e-7 + 1e-9;
  for (let round = 0; round < 240 && size > enough; round++) {
    ax.fill(0);
    az.fill(0);
    pull(tx, tz, ax, az, false);
    const step = size / dot(tx, ax, tz, az);
    for (let i = 0; i < n; i++) {
      cx[i] = (cx[i] as number) + step * (tx[i] as number);
      cz[i] = (cz[i] as number) + step * (tz[i] as number);
      rx[i] = (rx[i] as number) - step * (ax[i] as number);
      rz[i] = (rz[i] as number) - step * (az[i] as number);
    }
    const next = dot(rx, rx, rz, rz);
    for (let i = 0; i < n; i++) {
      tx[i] = (rx[i] as number) + (next / size) * (tx[i] as number);
      tz[i] = (rz[i] as number) + (next / size) * (tz[i] as number);
    }
    size = next;
  }
  for (let i = 0; i < n; i++) {
    x[i] = (x[i] as number) + (cx[i] as number);
    z[i] = (z[i] as number) + (cz[i] as number);
  }
}

type V3 = [number, number, number];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: V3): V3 => {
  const long = Math.hypot(...a) || 1;
  return [a[0] / long, a[1] / long, a[2] / long];
};
/** What of `a` stands across the line `l`. */
const off = (a: V3, l: V3): V3 => {
  const d = dot3(a, l);
  return [a[0] - d * l[0], a[1] - d * l[1], a[2] - d * l[2]];
};

/**
 * The way something turns to around a moving line: an elbow around the line from
 * shoulder to wrist, a blade around its shaft. `lines` are unit vectors, `seen`
 * what each moment says, the longer the surer. The turn is counted in a frame that
 * goes along with the line and never turns around it, and made as smooth as a
 * joint is: where a limb is straight and says nothing, it goes on calmly instead
 * of snapping to the other side.
 */
function around(lines: V3[], seen: V3[], enough: number, stiff: number): V3[] {
  const n = lines.length;
  const [angle, weight] = [new Float64Array(n), new Float64Array(n)];
  const frame: [V3, V3][] = [];
  let r = off(seen[0] as V3, lines[0] as V3);
  if (Math.hypot(...r) < 1e-4) r = off([0.3, 0.5, 0.8], lines[0] as V3);
  r = unit(r);
  for (let i = 0; i < n; i++) {
    const l = lines[i] as V3;
    if (i) {
      const before = lines[i - 1] as V3;
      const k = dot3(r, l) / Math.max(0.05, 1 + dot3(before, l));
      r = unit(
        off(
          [
            r[0] - k * (before[0] + l[0]),
            r[1] - k * (before[1] + l[1]),
            r[2] - k * (before[2] + l[2]),
          ],
          l,
        ),
      );
    }
    const s = cross3(l, r);
    frame.push([r, s]);
    const c = off(seen[i] as V3, l);
    const [a, b] = [dot3(c, r), dot3(c, s)];
    const now = Math.atan2(b, a);
    angle[i] = i
      ? (angle[i - 1] as number) + short(now - (angle[i - 1] as number))
      : now;
    const size = a * a + b * b;
    weight[i] = size / (size + enough * enough) + 1e-4;
  }
  // A look that says nothing must not count a whole turn: unwound once more along the calm way.
  const smooth = filter(weight, stiff);
  const calm = smooth(angle);
  for (let i = 0; i < n; i++)
    angle[i] =
      (calm[i] as number) + short((angle[i] as number) - (calm[i] as number));
  const turned = smooth(angle);
  return frame.map(([a, b], i) => {
    const [c, s] = [
      Math.cos(turned[i] as number),
      Math.sin(turned[i] as number),
    ];
    return [a[0] * c + b[0] * s, a[1] * c + b[1] * s, a[2] * c + b[2] * s];
  });
}

const HOW: Record<string, number> = { s: 1, w: 0.4, f: 0.15, "-": 0 };
const certainty = (mark?: string, sure = 0.8) => (HOW[mark ?? "s"] ?? 0) * sure;

// Fit each uninterrupted stick run in isolation, keeping the body continuous
// through a release or a gap. Only the samples in the run are copied back.
function fitRuns(
  runs: [number, number][],
  axes: Float64Array[],
  weight: Float64Array,
  stiff: number,
  loose: number,
) {
  const out = axes.map(() => new Float64Array(weight.length));
  for (const [start, end] of runs) {
    const fit = curve(
      axes.map((a) => a.subarray(start, end)),
      weight.subarray(start, end),
      stiff,
      loose,
    );
    for (const [n, a] of fit.entries()) out[n]?.set(a, start);
  }
  return out;
}

function piece(
  raw: RawTrack,
  first: number,
  last: number,
  goalie: boolean,
): Piece {
  const { shaft: shaftLength, blade: ice } = dimensions(goalie);
  const looks = last - first + 1;
  const size = (looks - 1) * FINE + 1;
  const rate = raw.rate;
  const cut = (seen: number) => stiffness(seen * 1.5, rate);
  const known = new Float32Array(20 * size);
  const held = new Float32Array(size);
  const runs: [number, number][] = [];
  const directions = Array.from({ length: looks }, (_, k) =>
    Array.from(raw.skates?.[first + k] ?? []),
  );
  const value = Array.from({ length: 51 }, () => new Float64Array(size));
  const weight = Array.from({ length: 17 }, () => new Float64Array(size));
  for (let k = 0; k < looks; k++) {
    const i = k * FINE;
    const row = raw.xyz[first + k];
    const stick = raw.stick?.xyz[first + k];
    if (stick) {
      const lastRun = runs.at(-1);
      if (lastRun && lastRun[1] === i - FINE + 1) lastRun[1] = i + 1;
      else runs.push([i, i + 1]);
    }
    const marks = raw.anglesHow?.[first + k];
    for (const side of [0, 1])
      if (raw.skates?.[first + k])
        known[20 * i + P.rSkate + side] = certainty(
          marks?.[side],
          raw.skatesSure?.[first + k]?.[side],
        );
    if (raw.head?.[first + k])
      known[20 * i + P.gaze] = certainty(
        marks?.[2],
        raw.headSure?.[first + k] ?? undefined,
      );
    for (let p = 0; p < 17; p++) {
      const from = p < 14 ? row : stick;
      if (!from) continue;
      const n = p < 14 ? p : p - 14;
      const part = p < 14 ? raw : raw.stick;
      const sure = part?.sure?.[first + k]?.[n] ?? 0.8;
      const w = certainty(part?.how?.[first + k]?.[n], sure);
      (weight[p] as Float64Array)[i] = Math.max(0.02, w * w);
      known[20 * i + p] = w;
      const [x, y, z] = [from[3 * n], from[3 * n + 1], from[3 * n + 2]] as [
        number,
        number,
        number,
      ];
      (value[3 * p] as Float64Array)[i] = (x - 100) * FOOT;
      (value[3 * p + 1] as Float64Array)[i] = z * FOOT;
      (value[3 * p + 2] as Float64Array)[i] = (42.5 - y) * FOOT;
    }
  }
  for (const [a, b] of runs) held.fill(1, a, b);

  // Right and left put straight, and the way the body faces at every look.
  const flat = (a: number, b: number, i: number) =>
    [0, 2].map(
      (k) =>
        (value[3 * a + k]?.[i] as number) - (value[3 * b + k]?.[i] as number),
    ) as [number, number];
  const seen = Array.from({ length: looks }, (_, k) => k * FINE).filter(
    (i) => raw.xyz[first + i / FINE],
  );
  // Ahead of a line from right to left: headings count from +X toward -Z.
  const heading = ([x, z]: [number, number]) => Math.atan2(-x, -z);
  const turns = seen.map((i) => ({
    legs: heading(flat(P.lHip, P.rHip, i)),
    arms: heading(flat(P.lShoulder, P.rShoulder, i)),
    when: i / FINE / rate,
  }));
  for (const [n, s] of mistaken(turns).entries()) {
    const i = seen[n] as number;
    const one = turns[n] as (typeof turns)[number];
    const pairs = [
      ...(s & 1
        ? [
            [P.rHip, P.lHip],
            [P.rKnee, P.lKnee],
            [P.rAnkle, P.lAnkle],
          ]
        : []),
      ...(s & 2
        ? [
            [P.rShoulder, P.lShoulder],
            [P.rElbow, P.lElbow],
            [P.rWrist, P.lWrist],
          ]
        : []),
    ] as [number, number][];
    for (const [r, l] of pairs) {
      for (let k = 0; k < 3; k++) {
        const [x, y] = [value[3 * r + k], value[3 * l + k]] as [
          Float64Array,
          Float64Array,
        ];
        [x[i], y[i]] = [y[i] as number, x[i] as number];
      }
      const [x, y] = [weight[r], weight[l]] as [Float64Array, Float64Array];
      [x[i], y[i]] = [y[i] as number, x[i] as number];
      [known[20 * i + r], known[20 * i + l]] = [
        known[20 * i + l] as number,
        known[20 * i + r] as number,
      ];
    }
    if (s & 1) {
      one.legs += Math.PI;
      const row = directions[n];
      if (row?.length === 4)
        directions[n] = row.slice(2).concat(row.slice(0, 2));
      const r = 20 * i + P.rSkate;
      [known[r], known[r + 1]] = [known[r + 1] as number, known[r] as number];
    }
    if (s & 2) one.arms += Math.PI;
  }
  const facing = new Float64Array(size);
  const faced = new Float64Array(size);
  let before = 0;
  for (const [n, i] of seen.entries()) {
    const { legs, arms } = turns[n] as (typeof turns)[number];
    const now = legs + short(arms - legs) / 2;
    before = n ? before + short(now - before) : now;
    facing[i] = before;
    faced[i] = 1;
  }
  const [turning] = curve([facing], faced, cut(1.2), 0.4) as [Float64Array];

  const axes = (p: number) =>
    [0, 1, 2].map((k) => value[3 * p + k] as Float64Array) as [
      Float64Array,
      Float64Array,
      Float64Array,
    ];

  // The hips carry the body: their middle is the calmest curve. Everything else
  // is a curve beside it, so that speed over the ice never smears a limb.
  const both = weight[P.rHip]?.map(
    (w, i) => (w + (weight[P.lHip]?.[i] as number)) / 2,
  ) as Float64Array;
  const other = axes(P.lHip);
  const middle = axes(P.rHip).map((one, k) =>
    one.map((v, i) => (v + (other[k]?.[i] as number)) / 2),
  );
  const hips = curve(middle, both, cut(1.1), 0.12);
  const points = new Float32Array(51 * size);
  const quick: Partial<Record<number, number>> = {
    [P.rAnkle]: 1.9,
    [P.lAnkle]: 1.9,
    [P.rKnee]: 1.7,
    [P.lKnee]: 1.7,
    [P.rWrist]: 1.8,
    [P.lWrist]: 1.8,
    [P.butt]: 1.7,
    [P.heel]: 1.9,
    [P.toe]: 1.5,
  };
  const [cos, sin] = [turning.map(Math.cos), turning.map(Math.sin)];
  /** From the body's own turning frame, beside the hips, onto the rink. */
  const lay = (
    p: number,
    i: number,
    ahead: number,
    up: number,
    side: number,
  ) => {
    const [c, s] = [cos[i] as number, sin[i] as number];
    points[51 * i + 3 * p] = (hips[0]?.[i] as number) + ahead * c + side * s;
    points[51 * i + 3 * p + 1] = (hips[1]?.[i] as number) + up;
    points[51 * i + 3 * p + 2] =
      (hips[2]?.[i] as number) - ahead * s + side * c;
  };
  for (let p = 0; p <= P.butt; p++) {
    const w = weight[p] as Float64Array;
    if (!w.some((one) => one > 0)) continue;
    // Beside the hips and turned with the body: a quick turn never shrinks a limb.
    const [x, y, z] = [0, 1, 2].map((k) =>
      (axes(p)[k] as Float64Array).map((v, i) =>
        (w[i] as number) > 0 ? v - (middle[k]?.[i] as number) : 0,
      ),
    ) as [Float64Array, Float64Array, Float64Array];
    const ahead = x.map(
      (v, i) => v * (cos[i] as number) - (z[i] as number) * (sin[i] as number),
    );
    const beside = x.map(
      (v, i) => v * (sin[i] as number) + (z[i] as number) * (cos[i] as number),
    );
    const smooth = p === P.butt ? fitRuns.bind(null, runs) : curve;
    const [a, b, c] = smooth(
      [ahead, y, beside],
      w,
      cut(quick[p] ?? 1.25),
      0.14,
    ) as [Float64Array, Float64Array, Float64Array];
    for (let i = 0; i < size; i++)
      lay(p, i, a[i] as number, b[i] as number, c[i] as number);
  }
  // Fit the shaft and blade as rotations relative to the body. An isolated
  // reversal behind the player is usually a bad observation.
  const wood = weight[P.heel] as Float64Array;
  if (runs.length) {
    const pitch = new Float64Array(size);
    const [round, tip, blade, sure] = [0, 1, 2, 3].map(
      () => new Float64Array(size),
    ) as [Float64Array, Float64Array, Float64Array, Float64Array];
    const between = (i: number, a: number, b: number) => {
      const [x, y, z] = [0, 1, 2].map(
        (k) =>
          (value[3 * b + k]?.[i] as number) - (value[3 * a + k]?.[i] as number),
      ) as [number, number, number];
      const long = Math.hypot(x, y, z) || 1;
      const [c, s] = [cos[i] as number, sin[i] as number];
      return {
        ahead: (x * c - z * s) / long,
        up: y / long,
        side: (x * s + z * c) / long,
      };
    };
    for (let i = 0; i < size; i += FINE) {
      if (!(wood[i] as number)) continue;
      const shaft = between(i, P.butt, P.heel);
      const flat = Math.hypot(shaft.ahead, shaft.side);
      round[i] = Math.atan2(shaft.side, shaft.ahead);
      tip[i] = Math.asin(Math.max(-1, Math.min(1, shaft.up)));
      const steel = between(i, P.heel, P.toe);
      pitch[i] = Math.asin(Math.max(-1, Math.min(1, steel.up)));
      blade[i] = short(
        Math.atan2(steel.side, steel.ahead) - (round[i] as number),
      );
      sure[i] =
        (wood[i] as number) *
        Math.max(0.05, 1 - smoothstep(1.7, 2.4, Math.abs(round[i] as number))) *
        Math.max(0.1, flat);
    }
    for (const [first, end] of runs)
      for (let i = first + FINE; i < end; i += FINE) {
        // Give a backswing some weight when adjacent observations in
        // this same stick run agree on its direction.
        const j = i - FINE;
        const gap = Math.abs((round[i] as number) - (round[j] as number));
        const shared = 0.2 * (1 - smoothstep(0.4, 0.92, gap));
        sure[i] = Math.max(sure[i] as number, (wood[i] as number) * shared);
        sure[j] = Math.max(sure[j] as number, (wood[j] as number) * shared);
        // Blade twist wraps around the shaft. Shaft yaw relative to the
        // chest is bounded. Unwrapping that yaw would turn a single
        // mistaken side into an entire revolution through the player.
        const prior = blade[i - FINE] as number;
        blade[i] = prior + short((blade[i] as number) - prior);
      }
    const [way, down, turn, lift] = [
      (fitRuns(runs, [round], sure, cut(1.7), 0.3) as [Float64Array])[0],
      (fitRuns(runs, [tip], sure, cut(1.7), 0.2) as [Float64Array])[0],
      (fitRuns(runs, [blade], sure, cut(1), 0.4) as [Float64Array])[0],
      (fitRuns(runs, [pitch], sure, cut(1.3), 0.25) as [Float64Array])[0],
    ];
    for (let i = 0; i < size; i++) {
      if (!held[i]) continue;
      const at = [0, 1, 2].map(
        (k) =>
          (points[51 * i + 3 * P.butt + k] as number) -
          (hips[k]?.[i] as number),
      ) as [number, number, number];
      const [c, s] = [cos[i] as number, sin[i] as number];
      const [w, d] = [way[i] as number, down[i] as number];
      const heel = [
        at[0] * c - at[2] * s + shaftLength * Math.cos(d) * Math.cos(w),
        at[1] + shaftLength * Math.sin(d),
        at[0] * s + at[2] * c + shaftLength * Math.cos(d) * Math.sin(w),
      ] as [number, number, number];
      lay(P.heel, i, ...heel);
      const b = w + (turn[i] as number);
      // Both endpoints are hip-relative until lay adds the hip height back.
      const floor = ice - (hips[1]?.[i] as number);
      const elevation = lift[i] as number;
      const flat = BLADE_LENGTH * Math.cos(elevation);
      lay(
        P.toe,
        i,
        heel[0] + flat * Math.cos(b),
        Math.max(floor, heel[1] + BLADE_LENGTH * Math.sin(elevation)),
        heel[2] + flat * Math.sin(b),
      );
    }
  }

  // How well a point is known, between the looks: a straight line.
  const between = (
    list: Float32Array | Float64Array,
    wide: number,
    n: number,
  ) => {
    for (let k = 0; k + 1 < looks; k++)
      for (let j = 1; j < FINE; j++) {
        const a = list[wide * k * FINE + n] as number;
        const b = list[wide * (k + 1) * FINE + n] as number;
        list[wide * (k * FINE + j) + n] = a + ((b - a) * j) / FINE;
      }
  };
  for (let p = 0; p < 20; p++) between(known, 20, p);

  const get = (i: number, p: number, k: number) =>
    points[51 * Math.min(size - 1, Math.max(0, i)) + 3 * p + k] as number;
  const dt = 1 / (rate * FINE);
  const skates = new Float32Array(4 * size);
  const skateTips = new Float32Array(2 * size);
  const onIce = new Float32Array(2 * size);
  const look = new Float32Array(3 * size);
  const hold = new Float32Array(2 * size);
  const even = new Float64Array(size).fill(1);

  // Skates. Hips and bent knees say roughly where a foot points; on the ice a
  // skate runs along its own steel, forwards or backwards, so its way says it
  // better, and what still slides sideways is taken out of the way itself.
  const legs = [
    [P.rHip, P.rKnee, P.rAnkle],
    [P.lHip, P.lKnee, P.lAnkle],
  ] as const;
  for (const [side, [hip, knee, ankle]] of legs.entries()) {
    const out = side === 0 ? -1 : 1;
    const pitch = new Float64Array(size);
    const usual = new Float64Array(size);
    const air = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      const base = turning[i] as number;
      const across = [0, 2].map(
        (k) => get(i, P.lHip, k) - get(i, P.rHip, k),
      ) as [number, number];
      const front = short(heading(across) - base);
      const bend = [0, 2].map(
        (k) => get(i, knee, k) - (get(i, hip, k) + get(i, ankle, k)) / 2,
      ) as [number, number];
      const knees = short(Math.atan2(-bend[1], bend[0]) - base - front);
      // Toes turn out a little on their own, and go with the knee as far as an ankle can.
      let way =
        front +
        out * 0.13 +
        Math.min(0.8, Math.max(-0.8, knees)) *
          0.75 *
          smoothstep(0.03, 0.12, Math.hypot(...bend));
      const k = Math.floor(i / FINE);
      const u = i / FINE - k;
      const angle = (n: number, fallback: number) => {
        const a = directions[k]?.[2 * side + n];
        const b = directions[k + 1]?.[2 * side + n];
        const start = a == null ? fallback : (a * Math.PI) / 180;
        return b == null
          ? start
          : start + u * short((b * Math.PI) / 180 - start);
      };
      const trust = known[20 * i + P.rSkate + side] as number;
      way += short(angle(0, base + way) - base - way) * trust;
      pitch[i] = angle(1, 0);
      usual[i] = i
        ? (usual[i - 1] as number) + short(way - (usual[i - 1] as number))
        : way;
      // Airborne evidence is height above the steel, never inferred cadence.
      air[i] = smoothstep(0.14, 0.2, get(i, ankle, 1));
    }
    const tipped = smoothest(pitch, even, cut(1.8) * FINE);
    const calm = (list: Float64Array) =>
      smoothest(list, even, cut(2.6) * FINE).map((v, i) =>
        Math.min(1, Math.max(air[i] as number, v)),
      );
    let lifted = calm(air);
    let x = Float64Array.from({ length: size }, (_, i) => get(i, ankle, 0));
    let z = Float64Array.from({ length: size }, (_, i) => get(i, ankle, 2));
    let steel: Float64Array = usual;
    for (let round = 0; round < 3; round++) {
      const [want, count, firm] = [
        new Float64Array(size),
        new Float64Array(size),
        new Float64Array(size),
      ];
      for (let i = 0; i < size; i++) {
        const [a, b] = [Math.max(0, i - 1), Math.min(size - 1, i + 1)];
        const go = [
          ((x[b] as number) - (x[a] as number)) / (Math.max(1, b - a) * dt),
          ((z[b] as number) - (z[a] as number)) / (Math.max(1, b - a) * dt),
        ] as [number, number];
        const speed = Math.hypot(...go);
        const own = usual[i] as number;
        let off = short(
          Math.atan2(-go[1], go[0]) - (turning[i] as number) - own,
        );
        // Backwards a skate runs along its steel as well.
        if (Math.abs(off) > Math.PI / 2) off = short(off + Math.PI);
        // Across its steel it scrapes, as in a stop: that is meant.
        const scrape =
          smoothstep(1.15, 1.45, Math.abs(off)) * smoothstep(0.4, 1.2, speed);
        const most = out > 0 ? [-0.7, 1.2] : [-1.2, 0.7];
        const down = 1 - (lifted[i] as number);
        const glide = smoothstep(0.5, 1.6, speed) * down * (1 - scrape);
        want[i] =
          own +
          Math.min(most[1] as number, Math.max(most[0] as number, off)) * glide;
        count[i] =
          0.12 +
          0.88 * Math.max(glide, down * (1 - smoothstep(0.3, 1, speed)) * 0.5);
        firm[i] = smoothstep(0.7, 0.98, down) * (1 - scrape);
      }
      steel = smoothest(want, count, cut(2.2) * FINE);
      const [ox, oz] = [x.slice(), z.slice()];
      alongSteel(
        x,
        z,
        steel.map((v, i) => v + (turning[i] as number)),
        firm,
        dt,
      );
      if (round === 2) break;
      // A foot that would have to stand elsewhere than it was seen, or farther than
      // the leg reaches, was not on the ice: the place counts, and the skate is lifted.
      let far = false;
      const over = x.map((v, i) => {
        const long =
          Math.hypot(
            v - get(i, hip, 0),
            get(i, ankle, 1) - get(i, hip, 1),
            (z[i] as number) - get(i, hip, 2),
          ) / LEG;
        const moved = Math.hypot(
          v - (ox[i] as number),
          (z[i] as number) - (oz[i] as number),
        );
        const up = Math.max(
          smoothstep(0.95, 1.01, long) * smoothstep(0, 0.03, moved),
          smoothstep(0.03, 0.08, moved),
        );
        if (up > 0.02) far = true;
        return Math.max(air[i] as number, up);
      });
      if (far) {
        air.set(over);
        lifted = calm(over);
        [x, z] = [ox, oz];
      }
    }
    for (let i = 0; i < size; i++) {
      const turn = (steel[i] as number) + (turning[i] as number);
      skates[4 * i + 2 * side] = Math.cos(turn);
      skates[4 * i + 2 * side + 1] = -Math.sin(turn);
      onIce[2 * i + side] = 1 - (lifted[i] as number);
      points[51 * i + 3 * ankle] = x[i] as number;
      points[51 * i + 3 * ankle + 2] = z[i] as number;
      skateTips[2 * i + side] = tipped[i] as number;
    }
  }

  // Eyes: where the head points when that was seen; else ahead of the shoulders,
  // toward where the player goes, a little down to the ice.
  const [gaze, tips] = [new Float64Array(size), new Float64Array(size)];
  for (let i = 0; i < size; i++) {
    const seen = raw.head?.[first + Math.round(i / FINE)];
    let [ax, az] = [
      -(get(i, P.lShoulder, 2) - get(i, P.rShoulder, 2)),
      get(i, P.lShoulder, 0) - get(i, P.rShoulder, 0),
    ] as [number, number];
    let n = Math.hypot(ax, az) || 1;
    ax /= n;
    az /= n;
    let ay = -0.16;
    if (seen) {
      const [turn, tip] = [0, 1].map(
        (n) => ((seen[n] as number) * Math.PI) / 180,
      ) as [number, number];
      const trust = known[20 * i + P.gaze] as number;
      const flat = Math.atan2(-az, ax);
      const angle = flat + short(turn - flat) * trust;
      ax = Math.cos(angle) * Math.cos(tip);
      az = -Math.sin(angle) * Math.cos(tip);
      ay += (Math.sin(tip) - ay) * trust;
    } else {
      const go = [0, 2].map(
        (k) =>
          ((hips[k]?.[Math.min(size - 1, i + 6)] as number) -
            (hips[k]?.[Math.max(0, i - 2)] as number)) /
          (8 * dt),
      ) as [number, number];
      const speed = Math.hypot(...go);
      const ahead = speed > 0.1 ? (go[0] * ax + go[1] * az) / speed : 0;
      const pull = 0.55 * smoothstep(1, 4, speed) * smoothstep(0, 0.6, ahead);
      ax += (go[0] / (speed || 1) - ax) * pull;
      az += (go[1] / (speed || 1) - az) * pull;
    }
    n = Math.hypot(ax, ay, az) || 1;
    // As turns against the body: nobody's eyes go through the ground when he spins.
    const turn = short(Math.atan2(-az, ax) - (turning[i] as number));
    gaze[i] = Math.min(1.2, Math.max(-1.2, turn));
    tips[i] = Math.asin(ay / n);
  }
  const [turned, tipped] = [gaze, tips].map(filter(even, cut(0.9) * FINE)) as [
    Float64Array,
    Float64Array,
  ];
  for (let i = 0; i < size; i++) {
    const [turn, tip] = [
      (turned[i] as number) + (turning[i] as number),
      tipped[i] as number,
    ];
    look.set(
      [
        Math.cos(turn) * Math.cos(tip),
        Math.sin(tip),
        -Math.sin(turn) * Math.cos(tip),
      ],
      3 * i,
    );
  }

  // Hands: how near each wrist is to the shaft, and which one is the lower.
  const lower = new Float32Array(size);
  for (const [side, wrist] of [P.rWrist, P.lWrist].entries()) {
    const near = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      if (!(held[i] as number)) continue;
      const d = [0, 1, 2].map((k) => get(i, P.heel, k) - get(i, P.butt, k));
      const to = [0, 1, 2].map((k) => get(i, wrist, k) - get(i, P.butt, k));
      const long = Math.hypot(...d) || 1;
      const along = d.reduce((s, v, k) => s + v * (to[k] as number), 0) / long;
      const spot = Math.min(1, Math.max(0, along));
      const off = Math.hypot(
        ...to.map((v, k) => v - ((d[k] as number) / long) * spot),
      );
      // The palm is 86 mm from the wrist. A stick crossing the projection
      // of a free hand isn't enough to move it onto a distant shaft.
      near[i] = goalie && side === 1 ? 0 : 1 - smoothstep(0.1, 0.21, off);
      // One hand alone near the butt is the top one, not the lower.
      lower[i] =
        (lower[i] as number) +
        (side === 0 ? 1 : -1) * (along - 0.25) * (near[i] as number);
    }
    const calmly = smoothest(near, even, cut(0.8) * FINE);
    for (let i = 0; i < size; i++)
      hold[2 * i + side] =
        Math.min(1, Math.max(0, calmly[i] as number)) * (held[i] as number);
  }

  // Choose the lower hand from the local grip only. Neither a distant sample
  // nor a new segment can change the assignment here. A goalie keeps the
  // blocker on the right and the catcher free.
  for (const [start, end] of runs) {
    const totals = new Float64Array(end - start + 1);
    for (let i = start; i < end; i++)
      totals[i - start + 1] =
        (totals[i - start] as number) + (lower[i] as number);
    const radius = Math.round(FINE * rate * 1.7);
    for (let i = start; i < end; i++)
      lower[i] = goalie
        ? 1
        : (totals[Math.min(end, i + radius + 1) - start] as number) -
          (totals[Math.max(start, i - radius) - start] as number);
  }

  // The ways around: elbows, knees, hands on the shaft, the blade. All in the
  // body's own turning frame, so that a turn of the whole body is no turn of a joint.
  const ways = new Float32Array(21 * size);
  const own = (v: V3, i: number): V3 => {
    const [c, s] = [cos[i] as number, sin[i] as number];
    return [v[0] * c - v[2] * s, v[1], v[0] * s + v[2] * c];
  };
  const spot = (i: number, p: number): V3 => [
    get(i, p, 0),
    get(i, p, 1),
    get(i, p, 2),
  ];
  const from = (a: V3, b: V3): V3 => [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const sum = (...list: [V3, number][]): V3 =>
    list.reduce<V3>(
      (all, [v, by]) => [
        all[0] + v[0] * by,
        all[1] + v[1] * by,
        all[2] + v[2] * by,
      ],
      [0, 0, 0],
    );
  const moments = Array.from({ length: size }, (_, i) => {
    const [rs, ls, rh, lh] = [
      spot(i, P.rShoulder),
      spot(i, P.lShoulder),
      spot(i, P.rHip),
      spot(i, P.lHip),
    ];
    const up = unit(from(sum([rh, 0.5], [lh, 0.5]), sum([rs, 0.5], [ls, 0.5])));
    const outward = unit(off(from(rs, ls), up));
    const across = unit(from(rh, lh));
    const shaft = unit(from(spot(i, P.butt), spot(i, P.heel)));
    return {
      up,
      outward,
      ahead: cross3(outward, up),
      front: unit([-across[2], 0, across[0]]),
      shaft,
    };
  });
  type Moment = (typeof moments)[number];
  const lead = (
    n: number,
    line: (i: number, m: Moment) => V3,
    seen: (i: number, m: Moment) => V3,
    enough: number,
    hertz: number,
  ) => {
    const found = around(
      moments.map((m, i) => own(unit(line(i, m)), i)),
      moments.map((m, i) => own(seen(i, m), i)),
      enough,
      cut(hertz) * FINE,
    );
    for (const [i, v] of found.entries()) {
      const [c, s] = [cos[i] as number, sin[i] as number];
      ways.set(
        [v[0] * c + v[2] * s, v[1], v[2] * c - v[0] * s],
        21 * i + 3 * n,
      );
    }
  };
  for (const [side, [shoulder, elbow, wrist, hip, knee, ankle]] of (
    [
      [P.rShoulder, P.rElbow, P.rWrist, P.rHip, P.rKnee, P.rAnkle],
      [P.lShoulder, P.lElbow, P.lWrist, P.lHip, P.lKnee, P.lAnkle],
    ] as const
  ).entries()) {
    const sign = side ? 1 : -1;
    // An elbow hangs down, out and a little back; a knee bends where hips and toes point.
    lead(
      side,
      (i) => from(spot(i, shoulder), spot(i, wrist)),
      (i, m) => {
        // A nearly straight arm supplies a very poor swivel axis, even
        // with a confident elbow. Keep the anatomical pole until it bends.
        const arm = from(spot(i, shoulder), spot(i, elbow));
        const line = unit(from(spot(i, shoulder), spot(i, wrist)));
        const bent = smoothstep(0.07, 0.2, Math.hypot(...off(arm, line)));
        const bias = 1 - 0.85 * bent * (known[20 * i + elbow] as number);
        return sum(
          [arm, 1],
          [m.up, -0.13 * bias],
          [m.outward, sign * 0.12 * bias],
          [m.ahead, -0.06 * bias],
        );
      },
      0.12,
      1.25,
    );
    lead(
      2 + side,
      (i) => from(spot(i, hip), spot(i, ankle)),
      (i, m) =>
        sum(
          [from(spot(i, hip), spot(i, knee)), 1],
          [m.front, 0.03],
          [
            [
              skates[4 * i + 2 * side] as number,
              0,
              skates[4 * i + 2 * side + 1] as number,
            ],
            0.03,
          ],
        ),
      0.1,
      1.3,
    );
    // Thumbs point down the shaft; those of a free hand ahead when it hangs, up when it reaches.
    lead(
      4 + side,
      (i) => from(spot(i, elbow), spot(i, wrist)),
      (i, m) => {
        const free = cross3(
          unit(from(spot(i, elbow), spot(i, wrist))),
          m.outward,
        );
        const firm = hold[2 * i + side] as number;
        return sum(
          [m.shaft, firm],
          [free, 0.6 * (1 - firm)],
          [m.up, 0.1 * (1 - firm)],
        );
      },
      0.4,
      1.4,
    );
  }
  // The shaft's twist is ambiguous when seen end-on. Transport the
  // blade's measured normal within one uninterrupted run only.
  for (const [start, end] of runs) {
    const shafts: V3[] = [];
    const normals: V3[] = [];
    for (let i = start; i < end; i++) {
      const { shaft } = moments[i] as Moment;
      const blade = unit(from(spot(i, P.heel), spot(i, P.toe)));
      shafts.push(own(shaft, i));
      normals.push(own(off(blade, shaft), i));
    }
    const carried = around(shafts, normals, 0.3, cut(1.2) * FINE);
    for (const [n, v] of carried.entries()) {
      const i = start + n;
      const [c, s] = [cos[i] as number, sin[i] as number];
      ways.set([v[0] * c + v[2] * s, v[1], v[2] * c - v[0] * s], 21 * i + 18);
    }
  }

  return {
    from: (raw.from + first) / rate,
    size,
    points,
    skates,
    tips: skateTips,
    onIce,
    look,
    hold,
    ways,
    stick: held,
    lower,
    known,
  };
}

// Treat a missing body or a jump beyond skating speed as a cut. The reader
// already partitions changes of role, identity, access and source.
export function fitTrack(raw: RawTrack, goalie: boolean): Fit {
  const pieces: Piece[] = [];
  let start = -1;
  const limit = 50 / raw.rate + 1;
  for (let k = 0; k <= raw.xyz.length; k++) {
    const row = raw.xyz[k];
    const prev = raw.xyz[k - 1];
    if (
      start >= 0 &&
      (!row ||
        (prev &&
          Math.hypot(
            (row[3 * P.rHip] as number) - (prev[3 * P.rHip] as number),
            (row[3 * P.rHip + 1] as number) - (prev[3 * P.rHip + 1] as number),
          ) > limit))
    ) {
      pieces.push(piece(raw, start, k - 1, goalie));
      start = -1;
    }
    if (start < 0 && row) start = k;
  }
  return { pieces, step: 1 / (raw.rate * FINE) };
}

export function openTrack(raw: RawTrack, goalie = false): Track | null {
  return sampler(fitTrack(raw, goalie));
}
