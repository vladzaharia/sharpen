// From joints seen five times a second, each a few inches off, to one smooth
// movement that can be asked for at any time, forwards or backwards. Nothing is
// remembered between two questions: the same time gives the same stance.
//
// In: feet on the rink, x along, y across, z up. Out: meters, +Y up, origin in
// the middle of the ice, +X toward the end at x = 200, +Z toward the side y = 0.

export const POINTS = [
  ...["r_ankle", "r_knee", "r_hip", "l_hip", "l_knee", "l_ankle"],
  ...["neck", "head", "r_wrist", "r_elbow", "r_shoulder"],
  ...["l_shoulder", "l_elbow", "l_wrist"],
] as const;
export const P = {
  rAnkle: 0,
  rKnee: 1,
  rHip: 2,
  lHip: 3,
  lKnee: 4,
  lAnkle: 5,
  neck: 6,
  head: 7,
  rWrist: 8,
  rElbow: 9,
  rShoulder: 10,
  lShoulder: 11,
  lElbow: 12,
  lWrist: 13,
  butt: 14,
  heel: 15,
  toe: 16,
} as const;

/** One person's way through the film, in the record's own form. */
export type RawTrack = {
  /** Moments a second. */
  rate: number;
  /** The first moment's number. */
  from: number;
  /** 42 numbers a moment, or null where nothing is known. */
  xyz: (ArrayLike<number> | null)[];
  /** 14 signs a moment: s seen, w worked out between looks, f filled in. */
  how?: (string | null)[];
  /** 14 numbers a moment, 0 to 1. */
  sure?: (ArrayLike<number> | null)[];
  stick?: {
    xyz: (ArrayLike<number> | null)[];
    how?: (string | null)[];
    sure?: (ArrayLike<number> | null)[];
  } | null;
  /** Turn and tip of the right and the left skate, in degrees, where known. */
  skates?: (ArrayLike<number> | null)[];
  /** Turn and tip of the head, in degrees, where known. */
  head?: (ArrayLike<number> | null)[];
  /** Written by hand, not seen: every value is meant, however quick it moves. */
  clean?: boolean;
};

/** Everything the figure needs for one moment. Reused between questions. */
export type Stance = {
  /** 17 points: the 14, then butt, heel and toe of the stick. */
  points: Float32Array;
  /** Meters a second of the hips. */
  velocity: Float32Array;
  /** Where each skate points on the ice, a unit vector: right x, z, left x, z. */
  skates: Float32Array;
  /** How much each skate stands on the ice, 0 to 1: right, left. */
  onIce: Float32Array;
  /** Where the eyes look, a unit vector. */
  look: Float32Array;
  /** How firmly each hand holds the stick, 0 to 1: right, left. */
  hold: Float32Array;
  /**
   * Where things turn to around a line that itself says nothing of it, in unit
   * vectors: right and left elbow, right and left knee, the thumb of the right
   * and of the left hand around the forearm, the blade around the shaft.
   */
  ways: Float32Array;
  /** 0 when there is no stick, 1 when there is. */
  stick: number;
  /** How well each of the 17 points is known, 0 to 1. */
  known: Float32Array;
  /** Which hand is the lower one. */
  shoots: "right" | "left";
};

export type Track = {
  /** Seconds of the film. */
  from: number;
  to: number;
  shoots: "right" | "left";
  /** False where nobody is there. */
  at(t: number, into: Stance): boolean;
};

const FOOT = 0.3048;
/** Thigh and shank of the usual size. */
const LEG = 0.89;
/** Butt to heel and heel to toe of the usual stick. */
const [SHAFT, BLADE] = [1.442, 0.29];
/** Steps between two looks: the curve is worked out this much finer. */
const FINE = 4;

export const newStance = (): Stance => ({
  points: new Float32Array(51),
  velocity: new Float32Array(3),
  skates: new Float32Array(4),
  onIce: new Float32Array(2),
  look: new Float32Array(3),
  hold: new Float32Array(2),
  ways: new Float32Array(21),
  stick: 0,
  known: new Float32Array(17),
  shoots: "right",
});

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * The smoothest curve near the values: least squares against the change of the
 * acceleration. `weight` says how much each value counts, 0 where there is none.
 * A band matrix with three lines beside the middle one, so it takes one pass
 * down and one up however long the way is.
 */
export function smoothest(
  values: Float64Array,
  weight: Float64Array,
  stiff: number,
): Float64Array {
  const n = values.length;
  if (n < 4) return values.slice();
  const [a, b, c, d] = [0, 1, 2, 3].map(() => new Float64Array(n)) as [
    Float64Array,
    Float64Array,
    Float64Array,
    Float64Array,
  ];
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    // A breath of weight everywhere keeps long gaps solvable.
    a[i] = (weight[i] as number) + 1e-9;
    out[i] = (weight[i] as number) * (values[i] as number);
  }
  const jerk = [-1, 3, -3, 1];
  const bands = [a, b, c, d];
  for (let i = 0; i + 3 < n; i++)
    for (let j = 0; j < 4; j++)
      for (let k = j; k < 4; k++)
        (bands[k - j] as Float64Array)[i + j] =
          ((bands[k - j] as Float64Array)[i + j] as number) +
          stiff * (jerk[j] as number) * (jerk[k] as number);
  // Cholesky without roots.
  const at = (band: Float64Array, i: number) => (i < 0 ? 0 : (band[i] as number));
  for (let i = 0; i < n; i++) {
    const d1 = at(a, i - 1);
    const d2 = at(a, i - 2);
    const d3 = at(a, i - 3);
    a[i] =
      (a[i] as number) -
      at(b, i - 1) ** 2 * d1 -
      at(c, i - 2) ** 2 * d2 -
      at(d, i - 3) ** 2 * d3;
    const own = a[i] as number;
    b[i] =
      ((b[i] as number) -
        at(b, i - 1) * at(c, i - 1) * d1 -
        at(c, i - 2) * at(d, i - 2) * d2) /
      own;
    c[i] = ((c[i] as number) - at(b, i - 1) * at(d, i - 1) * d1) / own;
    d[i] = (d[i] as number) / own;
    out[i] =
      (out[i] as number) -
      at(b, i - 1) * at(out, i - 1) -
      at(c, i - 2) * at(out, i - 2) -
      at(d, i - 3) * at(out, i - 3);
  }
  for (let i = 0; i < n; i++) out[i] = (out[i] as number) / (a[i] as number);
  for (let i = n - 1; i >= 0; i--)
    out[i] =
      (out[i] as number) -
      (i + 1 < n ? (b[i] as number) * (out[i + 1] as number) : 0) -
      (i + 2 < n ? (c[i] as number) * (out[i + 2] as number) : 0) -
      (i + 3 < n ? (d[i] as number) * (out[i + 3] as number) : 0);
  return out;
}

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
  let fit = axes.map((one) => smoothest(one, weight, stiff));
  for (let round = 0; round < rounds; round++) {
    const again = weight.map((w, i) => {
      if (w === 0) return 0;
      let off = 0;
      for (const [k, one] of axes.entries())
        off += ((one[i] as number) - ((fit[k] as Float64Array)[i] as number)) ** 2;
      return w / (1 + off / (loose * loose));
    });
    fit = axes.map((one) => smoothest(one, again, stiff));
  }
  return fit;
}

/** An angle between two moments, the short way around. */
function degrees(rows: RawTrack["skates"], at: number, n: number) {
  const k = Math.floor(at);
  const a = rows?.[k]?.[n] ?? 0;
  const b = rows?.[k + 1]?.[n] ?? a;
  return a + (((((b - a + 180) % 360) + 360) % 360) - 180) * (at - k);
}

const short = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Looks in which right and left were taken for each other: of the legs (1), of
 * the arms (2) or of both (3). Nobody turns half around between two looks, so
 * the cheapest way through all of them tells.
 */
function mistaken(turns: { legs: number; arms: number; when: number }[]): number[] {
  const facing = (one: (typeof turns)[number], s: number) => {
    const [l, a] = [one.legs + (s & 1 ? Math.PI : 0), one.arms + (s & 2 ? Math.PI : 0)];
    return { way: l + short(a - l) / 2, twist: Math.abs(short(a - l)) };
  };
  const own = (one: (typeof turns)[number], s: number) =>
    [0, 0.8, 0.8, 1.1][s] as number + Math.min(4, facing(one, s).twist ** 2);
  const before: number[][] = [];
  let cost = [0, 1, 2, 3].map((s) => (turns[0] ? own(turns[0], s) : 0));
  for (let k = 1; k < turns.length; k++) {
    const [was, is] = [turns[k - 1], turns[k]] as [(typeof turns)[number], (typeof turns)[number]];
    const free = 0.5 + 3 * (is.when - was.when);
    const from: number[] = [];
    cost = [0, 1, 2, 3].map((s) => {
      const ways = cost.map((c, b) => c + Math.min(6, (short(facing(is, s).way - facing(was, b).way) / free) ** 2));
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
function alongSteel(x: Float64Array, z: Float64Array, turn: Float64Array, firm: Float64Array, dt: number) {
  const n = x.length;
  // How far a step may be moved, and how fast it may slide, in meters and seconds.
  const own = 1 / 0.025 ** 2;
  const slide = 1 / (0.1 * dt) ** 2;
  const calm = (0.012 / dt ** 2) ** 2;
  const side = turn.map((v, i) => (i + 1 < n ? v + short((turn[i + 1] as number) - v) / 2 : v));
  const [nx, nz] = [side.map(Math.sin), side.map(Math.cos)];
  const hold = firm.map((v, i) => (i + 1 < n ? slide * Math.min(v, firm[i + 1] as number) : 0));
  const pull = (px: Float64Array, pz: Float64Array, ox: Float64Array, oz: Float64Array, sliding: boolean) => {
    for (let i = 0; i + 1 < n; i++) {
      const v =
        (hold[i] as number) *
        ((nx[i] as number) * ((px[i + 1] as number) - (px[i] as number)) + (nz[i] as number) * ((pz[i + 1] as number) - (pz[i] as number)));
      ox[i + 1] = (ox[i + 1] as number) + v * (nx[i] as number);
      ox[i] = (ox[i] as number) - v * (nx[i] as number);
      oz[i + 1] = (oz[i + 1] as number) + v * (nz[i] as number);
      oz[i] = (oz[i] as number) - v * (nz[i] as number);
    }
    if (sliding) return;
    for (const [p, o] of [[px, ox], [pz, oz]] as [Float64Array, Float64Array][]) {
      for (let i = 0; i < n; i++) o[i] = (o[i] as number) + own * (p[i] as number);
      for (let i = 1; i + 1 < n; i++) {
        const bend = calm * ((p[i + 1] as number) - 2 * (p[i] as number) + (p[i - 1] as number));
        o[i + 1] = (o[i + 1] as number) + bend;
        o[i] = (o[i] as number) - 2 * bend;
        o[i - 1] = (o[i - 1] as number) + bend;
      }
    }
  };
  const [cx, cz] = [new Float64Array(n), new Float64Array(n)];
  const [rx, rz] = [new Float64Array(n), new Float64Array(n)];
  pull(x, z, rx, rz, true);
  for (let i = 0; i < n; i++) [rx[i], rz[i]] = [-(rx[i] as number), -(rz[i] as number)];
  const [tx, tz] = [rx.slice(), rz.slice()];
  const [ax, az] = [new Float64Array(n), new Float64Array(n)];
  const dot = (a: Float64Array, b: Float64Array, c: Float64Array, d: Float64Array) => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += (a[i] as number) * (b[i] as number) + (c[i] as number) * (d[i] as number);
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
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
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
      r = unit(off([r[0] - k * (before[0] + l[0]), r[1] - k * (before[1] + l[1]), r[2] - k * (before[2] + l[2])], l));
    }
    const s = cross3(l, r);
    frame.push([r, s]);
    const c = off(seen[i] as V3, l);
    const [a, b] = [dot3(c, r), dot3(c, s)];
    const now = Math.atan2(b, a);
    angle[i] = i ? (angle[i - 1] as number) + short(now - (angle[i - 1] as number)) : now;
    const size = a * a + b * b;
    weight[i] = size / (size + enough * enough) + 1e-4;
  }
  // A look that says nothing must not count a whole turn: unwound once more along the calm way.
  const calm = smoothest(angle, weight, stiff);
  for (let i = 0; i < n; i++) angle[i] = (calm[i] as number) + short((angle[i] as number) - (calm[i] as number));
  const turned = smoothest(angle, weight, stiff);
  return frame.map(([a, b], i) => {
    const [c, s] = [Math.cos(turned[i] as number), Math.sin(turned[i] as number)];
    return [a[0] * c + b[0] * s, a[1] * c + b[1] * s, a[2] * c + b[2] * s];
  });
}

type Piece = {
  /** Film seconds of the first fine step. */
  from: number;
  /** Fine steps. */
  size: number;
  points: Float32Array;
  skates: Float32Array;
  onIce: Float32Array;
  look: Float32Array;
  hold: Float32Array;
  ways: Float32Array;
  stick: Float32Array;
  known: Float32Array;
};

const HOW: Record<string, number> = { s: 1, w: 0.4, f: 0.15 };

function piece(raw: RawTrack, first: number, last: number) {
  const looks = last - first + 1;
  const size = (looks - 1) * FINE + 1;
  const rate = raw.rate;
  // The film's cut-offs are for a few noisy looks a second; what is written keeps nearly all.
  const cut = (seen: number, written = 0.42 * rate) => stiffness(raw.clean ? written : seen, rate);
  const rounds = raw.clean ? 0 : 3;
  const known = new Float32Array(17 * size);
  const held = new Float64Array(size);
  const value = Array.from({ length: 51 }, () => new Float64Array(size));
  const weight = Array.from({ length: 17 }, () => new Float64Array(size));
  for (let k = 0; k < looks; k++) {
    const i = k * FINE;
    const row = raw.xyz[first + k];
    const stick = raw.stick?.xyz[first + k];
    held[i] = stick ? 1 : 0;
    for (let p = 0; p < 17; p++) {
      const from = p < 14 ? row : stick;
      if (!from) continue;
      const n = p < 14 ? p : p - 14;
      const part = p < 14 ? raw : raw.stick;
      const sure = part?.sure?.[first + k]?.[n] ?? 0.8;
      const w = (HOW[part?.how?.[first + k]?.[n] ?? "s"] ?? 0.15) * sure;
      (weight[p] as Float64Array)[i] = Math.max(0.02, w * w);
      known[17 * i + p] = Math.min(1, w * 1.15);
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
  // Right and left put straight, and the way the body faces at every look.
  const flat = (a: number, b: number, i: number) =>
    [0, 2].map((k) => (value[3 * a + k]?.[i] as number) - (value[3 * b + k]?.[i] as number)) as [number, number];
  const seen = Array.from({ length: looks }, (_, k) => k * FINE).filter((i) => raw.xyz[first + i / FINE]);
  // Ahead of a line from right to left: headings count from +X toward -Z.
  const heading = ([x, z]: [number, number]) => Math.atan2(-x, -z);
  const turns = seen.map((i) => ({
    legs: heading(flat(P.lHip, P.rHip, i)),
    arms: heading(flat(P.lShoulder, P.rShoulder, i)),
    when: i / FINE / rate,
  }));
  if (!raw.clean)
    for (const [n, s] of mistaken(turns).entries()) {
      const i = seen[n] as number;
      const one = turns[n] as (typeof turns)[number];
      const pairs = [
        ...(s & 1 ? [[P.rHip, P.lHip], [P.rKnee, P.lKnee], [P.rAnkle, P.lAnkle]] : []),
        ...(s & 2 ? [[P.rShoulder, P.lShoulder], [P.rElbow, P.lElbow], [P.rWrist, P.lWrist]] : []),
      ] as [number, number][];
      for (const [r, l] of pairs) {
        for (let k = 0; k < 3; k++) {
          const [x, y] = [value[3 * r + k], value[3 * l + k]] as [Float64Array, Float64Array];
          [x[i], y[i]] = [y[i] as number, x[i] as number];
        }
        const [x, y] = [weight[r], weight[l]] as [Float64Array, Float64Array];
        [x[i], y[i]] = [y[i] as number, x[i] as number];
        [known[17 * i + r], known[17 * i + l]] = [known[17 * i + l] as number, known[17 * i + r] as number];
      }
      if (s & 1) one.legs += Math.PI;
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
  const [turning] = curve([facing], faced, cut(1.2), 0.4, rounds) as [Float64Array];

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
  const middle = axes(P.rHip).map((one, k) =>
    one.map((v, i) => (v + (axes(P.lHip)[k]?.[i] as number)) / 2),
  );
  const hips = curve(middle, both, cut(1.1), 0.12, rounds);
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
  const lay = (p: number, i: number, ahead: number, up: number, side: number) => {
    const [c, s] = [cos[i] as number, sin[i] as number];
    points[51 * i + 3 * p] = (hips[0]?.[i] as number) + ahead * c + side * s;
    points[51 * i + 3 * p + 1] = (hips[1]?.[i] as number) + up;
    points[51 * i + 3 * p + 2] = (hips[2]?.[i] as number) - ahead * s + side * c;
  };
  for (let p = 0; p < (raw.clean ? 17 : P.heel); p++) {
    const w = weight[p] as Float64Array;
    if (!w.some((one) => one > 0)) continue;
    // Beside the hips and turned with the body: a quick turn never shrinks a limb.
    const [x, y, z] = [0, 1, 2].map((k) =>
      (axes(p)[k] as Float64Array).map((v, i) => ((w[i] as number) > 0 ? v - (middle[k]?.[i] as number) : 0)),
    ) as [Float64Array, Float64Array, Float64Array];
    const ahead = x.map((v, i) => v * (cos[i] as number) - (z[i] as number) * (sin[i] as number));
    const beside = x.map((v, i) => v * (sin[i] as number) + (z[i] as number) * (cos[i] as number));
    const [a, b, c] = curve([ahead, y, beside], w, cut(quick[p] ?? 1.25), p >= P.heel ? 0.25 : 0.14, rounds) as [
      Float64Array,
      Float64Array,
      Float64Array,
    ];
    for (let i = 0; i < size; i++) lay(p, i, a[i] as number, b[i] as number, c[i] as number);
  }
  // A seen stick is one stiff thing: where its shaft and its blade point, as
  // turns against the body. Nobody carries it behind his back, whatever a look says.
  const wood = weight[P.heel] as Float64Array;
  if (!raw.clean && wood.some((w) => w > 0)) {
    const [round, tip, blade, sure] = [0, 1, 2, 3].map(() => new Float64Array(size)) as [Float64Array, Float64Array, Float64Array, Float64Array];
    const between = (i: number, a: number, b: number) => {
      const [x, y, z] = [0, 1, 2].map((k) => (value[3 * b + k]?.[i] as number) - (value[3 * a + k]?.[i] as number)) as [number, number, number];
      const long = Math.hypot(x, y, z) || 1;
      const [c, s] = [cos[i] as number, sin[i] as number];
      return { ahead: (x * c - z * s) / long, up: y / long, side: (x * s + z * c) / long };
    };
    for (let i = 0; i < size; i += FINE) {
      if (!(wood[i] as number)) continue;
      const shaft = between(i, P.butt, P.heel);
      const flat = Math.hypot(shaft.ahead, shaft.side);
      round[i] = Math.atan2(shaft.side, shaft.ahead);
      tip[i] = Math.asin(Math.max(-1, Math.min(1, shaft.up)));
      const steel = between(i, P.heel, P.toe);
      blade[i] = short(Math.atan2(steel.side, steel.ahead) - (round[i] as number));
      sure[i] = (wood[i] as number) * Math.max(0.05, 1 - smoothstep(1.7, 2.4, Math.abs(round[i] as number))) * Math.max(0.1, flat);
    }
    const [way, down, turn] = [
      (curve([round], sure, cut(1.2), 0.3, rounds) as [Float64Array])[0],
      (curve([tip], sure, cut(1.4), 0.2, rounds) as [Float64Array])[0],
      (curve([blade], sure, cut(1), 0.4, rounds) as [Float64Array])[0],
    ];
    for (let i = 0; i < size; i++) {
      const at = [0, 1, 2].map((k) => (points[51 * i + 3 * P.butt + k] as number) - (hips[k]?.[i] as number)) as [number, number, number];
      const [c, s] = [cos[i] as number, sin[i] as number];
      const [w, d] = [way[i] as number, down[i] as number];
      const heel = [
        at[0] * c - at[2] * s + SHAFT * Math.cos(d) * Math.cos(w),
        at[1] + SHAFT * Math.sin(d),
        at[0] * s + at[2] * c + SHAFT * Math.cos(d) * Math.sin(w),
      ] as [number, number, number];
      lay(P.heel, i, ...heel);
      const b = w + (turn[i] as number);
      lay(P.toe, i, heel[0] + BLADE * Math.cos(b), heel[1], heel[2] + BLADE * Math.sin(b));
    }
  }

  // How well a point is known, between the looks: a straight line.
  const between = (list: Float32Array | Float64Array, wide: number, n: number) => {
    for (let k = 0; k + 1 < looks; k++)
      for (let j = 1; j < FINE; j++) {
        const a = list[wide * k * FINE + n] as number;
        const b = list[wide * (k + 1) * FINE + n] as number;
        list[wide * (k * FINE + j) + n] = a + ((b - a) * j) / FINE;
      }
  };
  for (let p = 0; p < 17; p++) between(known, 17, p);
  between(held, 1, 0);

  const get = (i: number, p: number, k: number) =>
    points[51 * Math.min(size - 1, Math.max(0, i)) + 3 * p + k] as number;
  const dt = 1 / (rate * FINE);
  const skates = new Float32Array(4 * size);
  const onIce = new Float32Array(2 * size);
  const look = new Float32Array(3 * size);
  const hold = new Float32Array(2 * size);
  const even = new Float64Array(size).fill(1);

  // Skates. Hips and bent knees say roughly where a foot points; on the ice a
  // skate runs along its own steel, forwards or backwards, so its way says it
  // better, and what still slides sideways is taken out of the way itself.
  const gone = (p: number) => {
    const v = [0, 2].map((k) => (i: number) => (get(i + 1, p, k) - get(i - 1, p, k)) / (2 * dt)) as [(i: number) => number, (i: number) => number];
    return (i: number) => [v[0](i), v[1](i)] as [number, number];
  };
  const [right, left] = [gone(P.rHip), gone(P.lHip)];
  const pace = Float64Array.from({ length: size }, (_, i) => Math.hypot(...([0, 1].map((k) => ((right(i)[k] as number) + (left(i)[k] as number)) / 2) as [number, number])));
  const legs = [
    [P.rHip, P.rKnee, P.rAnkle],
    [P.lHip, P.lKnee, P.lAnkle],
  ] as const;
  // How fast each leg grows longer: a leg that pushes does, one that comes back from a push grows short.
  const grows = legs.map(([hip, , ankle]) => {
    const long = Float64Array.from({ length: size }, (_, i) => Math.hypot(...([0, 1, 2].map((k) => get(i, ankle, k) - get(i, hip, k)) as [number, number, number])));
    return long.map((_, i) => ((long[Math.min(size - 1, i + 1)] as number) - (long[Math.max(0, i - 1)] as number)) / (2 * dt));
  }) as [Float64Array, Float64Array];
  for (const [side, [hip, knee, ankle]] of legs.entries()) {
    const out = side === 0 ? -1 : 1;
    const usual = new Float64Array(size);
    const air = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      const base = turning[i] as number;
      const across = [0, 2].map((k) => get(i, P.lHip, k) - get(i, P.rHip, k)) as [number, number];
      const front = short(heading(across) - base);
      const bend = [0, 2].map((k) => get(i, knee, k) - (get(i, hip, k) + get(i, ankle, k)) / 2) as [number, number];
      const knees = short(Math.atan2(-bend[1], bend[0]) - base - front);
      // Toes turn out a little on their own, and go with the knee as far as an ankle can.
      let way = front + out * 0.13 + Math.min(0.8, Math.max(-0.8, knees)) * 0.75 * smoothstep(0.03, 0.12, Math.hypot(...bend));
      const told = raw.skates?.[first + Math.round(i / FINE)]?.[2 * side];
      if (told !== undefined) {
        const turn = ((raw.clean ? degrees(raw.skates, first + i / FINE, 2 * side) : told) * Math.PI) / 180;
        way += short(turn - base - way) * (raw.clean ? 1 : 0.75);
      }
      usual[i] = i ? (usual[i - 1] as number) + short(way - (usual[i - 1] as number)) : way;
      const back = raw.clean
        ? 0
        : smoothstep(0.2, 0.65, -(grows[side]?.[i] as number)) *
          smoothstep(0.1, 0.5, (grows[1 - side]?.[i] as number) - (grows[side]?.[i] as number)) *
          smoothstep(0.8, 2, pace[i] as number);
      air[i] = Math.max(smoothstep(0.16, 0.24, get(i, ankle, 1)), back);
    }
    const calm = (list: Float64Array) => smoothest(list, even, cut(2.6, 8) * FINE).map((v) => Math.min(1, Math.max(0, v)));
    let lifted = calm(air);
    let x = Float64Array.from({ length: size }, (_, i) => get(i, ankle, 0));
    let z = Float64Array.from({ length: size }, (_, i) => get(i, ankle, 2));
    let steel: Float64Array = usual;
    for (let round = 0; round < 3; round++) {
      const [want, count, firm] = [new Float64Array(size), new Float64Array(size), new Float64Array(size)];
      for (let i = 0; i < size; i++) {
        const [a, b] = [Math.max(0, i - 1), Math.min(size - 1, i + 1)];
        const go = [((x[b] as number) - (x[a] as number)) / ((b - a) * dt), ((z[b] as number) - (z[a] as number)) / ((b - a) * dt)] as [number, number];
        const speed = Math.hypot(...go);
        const own = usual[i] as number;
        let off = short(Math.atan2(-go[1], go[0]) - (turning[i] as number) - own);
        // Backwards a skate runs along its steel as well.
        if (Math.abs(off) > Math.PI / 2) off = short(off + Math.PI);
        // Across its steel it scrapes, as in a stop: that is meant.
        const scrape = smoothstep(1.15, 1.45, Math.abs(off)) * (raw.clean ? smoothstep(0.02, 0.2, speed) : smoothstep(0.4, 1.2, speed));
        const most = raw.clean ? [-0.4, 0.4] : out > 0 ? [-0.7, 1.2] : [-1.2, 0.7];
        const down = 1 - (lifted[i] as number);
        const glide = smoothstep(0.5, 1.6, speed) * down * (1 - scrape);
        want[i] = own + Math.min(most[1] as number, Math.max(most[0] as number, off)) * glide;
        count[i] = 0.12 + 0.88 * Math.max(glide, down * (1 - smoothstep(0.3, 1, speed)) * 0.5);
        firm[i] = smoothstep(0.7, 0.98, down) * (1 - scrape);
      }
      steel = smoothest(want, count, cut(2.2) * FINE);
      const [ox, oz] = [x.slice(), z.slice()];
      alongSteel(x, z, steel.map((v, i) => v + (turning[i] as number)), firm, dt);
      if (round === 2) break;
      // A foot that would have to stand elsewhere than it was seen, or farther than
      // the leg reaches, was not on the ice: the place counts, and the skate is lifted.
      let far = false;
      const over = x.map((v, i) => {
        const long = Math.hypot(v - get(i, hip, 0), get(i, ankle, 1) - get(i, hip, 1), (z[i] as number) - get(i, hip, 2)) / LEG;
        const moved = Math.hypot(v - (ox[i] as number), (z[i] as number) - (oz[i] as number));
        const up = Math.max(smoothstep(0.95, 1.01, long) * smoothstep(0, 0.03, moved), raw.clean ? 0 : smoothstep(0.03, 0.08, moved));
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
      // A foot that comes back from a push does so a hand's width over the ice.
      if (!raw.clean) points[51 * i + 3 * ankle + 1] = Math.max(points[51 * i + 3 * ankle + 1] as number, 0.13 + 0.075 * (lifted[i] as number));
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
      const [turn, tip] = [0, 1].map((n) =>
        ((raw.clean ? degrees(raw.head, first + i / FINE, n) : (seen[n] as number)) * Math.PI) / 180,
      ) as [number, number];
      ax = Math.cos(turn) * Math.cos(tip);
      az = -Math.sin(turn) * Math.cos(tip);
      ay = Math.sin(tip);
    } else {
      const go = [0, 2].map(
        (k) => ((hips[k]?.[Math.min(size - 1, i + 6)] as number) - (hips[k]?.[Math.max(0, i - 2)] as number)) / (8 * dt),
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
    gaze[i] = raw.clean ? (i ? (gaze[i - 1] as number) + short(turn - (gaze[i - 1] as number)) : turn) : Math.min(1.2, Math.max(-1.2, turn));
    tips[i] = Math.asin(ay / n);
  }
  const [turned, tipped] = [gaze, tips].map((one) => smoothest(one, even, cut(0.9, 6) * FINE)) as [Float64Array, Float64Array];
  for (let i = 0; i < size; i++) {
    const [turn, tip] = [(turned[i] as number) + (turning[i] as number), tipped[i] as number];
    look.set([Math.cos(turn) * Math.cos(tip), Math.sin(tip), -Math.sin(turn) * Math.cos(tip)], 3 * i);
  }

  // Hands: how near each wrist is to the shaft, and which one is the lower.
  let lower = 0;
  for (const [side, wrist] of [P.rWrist, P.lWrist].entries()) {
    const near = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      if (!(held[i] as number)) continue;
      const d = [0, 1, 2].map((k) => get(i, P.heel, k) - get(i, P.butt, k));
      const to = [0, 1, 2].map((k) => get(i, wrist, k) - get(i, P.butt, k));
      const long = Math.hypot(...d) || 1;
      const along = d.reduce((s, v, k) => s + v * (to[k] as number), 0) / long;
      const spot = Math.min(1, Math.max(0, along));
      const off = Math.hypot(...to.map((v, k) => v - ((d[k] as number) / long) * spot));
      near[i] = 1 - smoothstep(0.24, 0.42, off);
      // One hand alone near the butt is the top one, not the lower.
      lower += (side === 0 ? 1 : -1) * (along - (raw.clean ? 0.25 : 0)) * (near[i] as number);
    }
    const calmly = smoothest(near, even, cut(0.8, 4) * FINE);
    for (let i = 0; i < size; i++)
      hold[2 * i + side] = Math.min(1, Math.max(0, calmly[i] as number)) * (held[i] as number);
  }

  // The ways around: elbows, knees, hands on the shaft, the blade. All in the
  // body's own turning frame, so that a turn of the whole body is no turn of a joint.
  const ways = new Float32Array(21 * size);
  const own = (v: V3, i: number): V3 => {
    const [c, s] = [cos[i] as number, sin[i] as number];
    return [v[0] * c - v[2] * s, v[1], v[0] * s + v[2] * c];
  };
  const spot = (i: number, p: number): V3 => [get(i, p, 0), get(i, p, 1), get(i, p, 2)];
  const from = (a: V3, b: V3): V3 => [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const sum = (...list: [V3, number][]): V3 =>
    list.reduce<V3>((all, [v, by]) => [all[0] + v[0] * by, all[1] + v[1] * by, all[2] + v[2] * by], [0, 0, 0]);
  const moments = Array.from({ length: size }, (_, i) => {
    const [rs, ls, rh, lh] = [spot(i, P.rShoulder), spot(i, P.lShoulder), spot(i, P.rHip), spot(i, P.lHip)];
    const up = unit(from(sum([rh, 0.5], [lh, 0.5]), sum([rs, 0.5], [ls, 0.5])));
    const outward = unit(off(from(rs, ls), up));
    const across = unit(from(rh, lh));
    const shaft = unit(from(spot(i, P.butt), spot(i, P.heel)));
    return { up, outward, ahead: cross3(outward, up), front: unit([across[2], 0, -across[0]]), shaft };
  });
  type Moment = (typeof moments)[number];
  const lead = (n: number, line: (i: number, m: Moment) => V3, seen: (i: number, m: Moment) => V3, enough: number, hertz: number) => {
    const found = around(moments.map((m, i) => own(unit(line(i, m)), i)), moments.map((m, i) => own(seen(i, m), i)), enough, cut(hertz, 3.2) * FINE);
    for (const [i, v] of found.entries()) {
      const [c, s] = [cos[i] as number, sin[i] as number];
      ways.set([v[0] * c + v[2] * s, v[1], v[2] * c - v[0] * s], 21 * i + 3 * n);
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
    lead(side, (i) => from(spot(i, shoulder), spot(i, wrist)),
      (i, m) => sum([from(spot(i, shoulder), spot(i, elbow)), 1], [m.up, -0.13], [m.outward, sign * 0.12], [m.ahead, -0.06]), 0.12, 1.5);
    lead(2 + side, (i) => from(spot(i, hip), spot(i, ankle)),
      (i, m) => sum([from(spot(i, hip), spot(i, knee)), 1], [m.front, 0.1], [[skates[4 * i + 2 * side] as number, 0, skates[4 * i + 2 * side + 1] as number], 0.1]), 0.1, 1.3);
    // Thumbs point down the shaft; those of a free hand ahead when it hangs, up when it reaches.
    lead(4 + side, (i) => from(spot(i, elbow), spot(i, wrist)), (i, m) => {
      const free = cross3(unit(from(spot(i, elbow), spot(i, wrist))), m.outward);
      const firm = hold[2 * i + side] as number;
      return sum([m.shaft, firm], [free, 0.6 * (1 - firm)], [m.up, 0.1 * (1 - firm)]);
    }, 0.4, 1.4);
  }
  // The blade points up and away along the shaft; on the ice it stands upright.
  if (held.some((v) => v > 0))
    lead(6, (_, m) => m.shaft, (i, { shaft }) => {
      const plane = off(sum([unit(from(spot(i, P.heel), spot(i, P.toe))), 1], [[0, 1, 0], 0.35]), shaft);
      const level = 1 - smoothstep(0.03, 0.2, get(i, P.heel, 1) - 0.035);
      const lying = off([plane[0], 0, plane[2]], shaft);
      return sum([plane, 1 - level], [lying, level]);
    }, 0.3, 1.2);

  const done: Piece = {
    from: (raw.from + first) / rate,
    size,
    points,
    skates,
    onIce,
    look,
    hold,
    ways,
    stick: Float32Array.from(held),
    known,
  };
  return { done, lower };
}

/** Holes longer than this many looks part the way into pieces. */
const HOLE = 3;

export function openTrack(raw: RawTrack): Track | null {
  const spans: [number, number][] = [];
  let start = -1;
  let last = -1;
  for (const [k, row] of raw.xyz.entries()) {
    if (!row) continue;
    if (start < 0) start = k;
    else if (k - last > HOLE) {
      spans.push([start, last]);
      start = k;
    }
    last = k;
  }
  if (start < 0) return null;
  spans.push([start, last]);
  const parts = spans.map(([a, b]) => piece(raw, a, b));
  const pieces = parts.map((one) => one.done);
  const shoots =
    parts.reduce((sum, one) => sum + one.lower, 0) >= 0 ? "right" : "left";
  const step = 1 / (raw.rate * FINE);
  const [begin, end] = [pieces[0] as Piece, pieces.at(-1) as Piece];

  function at(t: number, into: Stance): boolean {
    const one = pieces.find(
      (p) => t >= p.from - 1e-6 && t <= p.from + (p.size - 1) * step + 1e-6,
    );
    if (!one) return false;
    const f = Math.min(one.size - 1, Math.max(0, (t - one.from) / step));
    const i = Math.min(Math.max(0, one.size - 2), Math.floor(f));
    const u = f - i;
    // Between two fine steps a cubic, whose slope has no kink.
    const four = (list: Float32Array, wide: number, out: Float32Array) => {
      const row = (k: number) => wide * Math.min(one.size - 1, Math.max(0, k));
      const [a, b, c, d] = [row(i - 1), row(i), row(i + 1), row(i + 2)];
      for (let n = 0; n < wide; n++) {
        const [p, q, r, s] = [list[a + n], list[b + n], list[c + n], list[d + n]] as [
          number,
          number,
          number,
          number,
        ];
        out[n] =
          q +
          0.5 * u * (r - p + u * (2 * p - 5 * q + 4 * r - s + u * (3 * (q - r) + s - p)));
      }
    };
    four(one.points, 51, into.points);
    four(one.skates, 4, into.skates);
    four(one.onIce, 2, into.onIce);
    four(one.look, 3, into.look);
    four(one.hold, 2, into.hold);
    four(one.ways, 21, into.ways);
    four(one.known, 17, into.known);
    into.stick =
      ((one.stick[i] as number) + (one.stick[Math.min(one.size - 1, i + 1)] as number)) / 2 >= 0.5
        ? 1
        : 0;
    into.shoots = shoots;
    const next = 51 * Math.min(one.size - 1, i + 1);
    for (let k = 0; k < 3; k++)
      into.velocity[k] =
        ((one.points[next + 3 * P.rHip + k] as number) +
          (one.points[next + 3 * P.lHip + k] as number) -
          (one.points[51 * i + 3 * P.rHip + k] as number) -
          (one.points[51 * i + 3 * P.lHip + k] as number)) /
        (2 * step);
    return true;
  }

  return {
    from: begin.from,
    to: end.from + (end.size - 1) * step,
    shoots,
    at,
  };
}
