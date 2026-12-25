/** The referee's signals, made by an empty striped sweater. Every drawing is built from the constants here, never from a rule's text. */

type Point = [x: number, y: number];
type Three = [x: number, y: number, direction: number];
type Arrow = [
  x: number,
  y: number,
  bx: number,
  by: number,
  u: number,
  v: number,
  grows?: number,
];
type Side = "r" | "l";
type End = "open" | "shut" | "flat" | "slab" | "point";
type Thing = "whistle" | "puck" | "net" | "line";
/** Where a sleeve's cuff ends, or its two angles. */
type Arm = {
  to?: Point;
  turn?: [number, number];
  bend?: number;
  end?: End;
  hand?: number;
  up?: number;
  low?: number;
  near?: number;
  layer?: "front" | "back";
};
export type Signal = {
  /** What the official does, in words. */
  say: string;
  r?: Arm;
  l?: Arm;
  from?: { r?: Arm; l?: Arm };
  over?: Side;
  back?: boolean;
  lean?: number;
  arrow?: Arrow[];
  hit?: Three;
  things?: Partial<Record<Thing, Point>>;
  /** How often and how fast; roll: the two cuffs go round each other. */
  n?: number;
  ms?: number;
  roll?: { at: Point; by: number };
};
export type Moment = {
  t?: number;
  arrow?: number;
  marks?: boolean;
  trails?: boolean;
  land?: boolean;
};
type Joint = {
  a: number;
  b: number;
  up: number;
  low: number;
  near: number;
  end: End;
  h: number | null;
  layer?: "front" | "back";
};
type Sleeve = {
  s: Point;
  e: Point;
  c: Point;
  h: number;
  near: number;
  end: End;
  layer?: "front" | "back";
  b: number;
};

const UP = 51,
  LOW = 51,
  HAND = 24,
  R = [18.5, 15, 12] as const;
const SHOULDER: Record<Side, Point> = { r: [58, 45], l: [142, 45] };
const HANG: Arm = { turn: [9, 4] };
const SIDES: Side[] = ["r", "l"];
const CORNERS: Point[] = [
  [50, 20],
  [150, 20],
  [48, 168],
  [152, 168],
];
const GHOSTS = [
  [0, 0.3],
  [0.5, 0.55],
] as const;

const DRAWN = {
  hooking: {
    say: "Both fists pull in toward the stomach",
    n: 3,
    ms: 260,
    from: {
      r: { to: [68, 136], end: "shut", near: 1.4 },
      l: { to: [132, 136], end: "shut", near: 1.4 },
    },
    r: { to: [78, 110], end: "shut", hand: 14 },
    l: { to: [122, 110], end: "shut", hand: 166 },
    arrow: [[100, 190, 100, 160, 100, 128, -1]],
  },
  tripping: {
    say: "A hand strikes the side of the knee and follows through",
    n: 2,
    ms: 360,
    lean: -19,
    from: { r: { to: [-34, 146], end: "flat" } },
    r: { to: [44, 158], end: "flat", hand: 62, layer: "front" },
    arrow: [[-36, 186, 0, 214, 48, 206]],
  },
  "high-stick": {
    say: "Two fists, one right above the other, beside the head",
    over: "l",
    r: { to: [36, -26], end: "shut", hand: -18, near: 1.2 },
    l: { to: [66, 4], end: "shut", hand: 180, near: 1.2 },
  },
  interference: {
    say: "Crossed forearms held in front of the chest, fists closed",
    over: "r",
    r: { to: [126, 70], end: "shut" },
    l: { to: [74, 70], end: "shut" },
  },
  slashing: {
    say: "One hand chops across the other forearm",
    n: 2,
    ms: 230,
    over: "r",
    from: { r: { to: [84, 40], bend: 1, end: "flat", hand: -30 } },
    r: { to: [84, 84], end: "flat", hand: 38 },
    l: { to: [76, 124], end: "shut" },
    arrow: [[126, 34, 136, 56, 126, 90]],
  },
  holding: {
    say: "One hand clasps the other wrist in front of the chest",
    over: "r",
    r: { to: [98, 122], up: 1.2, end: "flat", hand: -82, near: 1.35 },
    l: { to: [80, 76], end: "shut", hand: 184 },
  },
  "cross-checking": {
    say: "Both fists push out from the chest",
    n: 2,
    ms: 260,
    from: {
      r: { to: [80, 72], end: "shut" },
      l: { to: [120, 72], end: "shut" },
    },
    r: { to: [70, 138], end: "shut", near: 1.5, hand: 90 },
    l: { to: [130, 138], end: "shut", near: 1.5, hand: 90 },
    arrow: [[100, 82, 100, 116, 100, 158, 1]],
  },
  roughing: {
    say: "One punch straight out to the side",
    n: 2,
    ms: 240,
    from: { r: { to: [30, 90], end: "shut" } },
    r: { to: [-43, 48], end: "shut" },
    arrow: [[14, 84, -12, 84, -46, 80]],
  },
  elbowing: {
    say: "A hand taps the other elbow",
    n: 2,
    ms: 230,
    over: "r",
    from: { r: { to: [96, 128], end: "flat" } },
    r: { to: [122, 104], end: "flat", hand: -4 },
    l: { to: [120, 62], end: "shut" },
    hit: [158, 106, 0],
  },
  boarding: {
    say: "A fist strikes the open palm of the other hand",
    n: 1,
    ms: 230,
    over: "r",
    from: { r: { to: [26, 96], end: "shut" } },
    r: { to: [84, 98], end: "shut", hand: 0, near: 1.15 },
    l: { to: [122, 120], end: "flat", hand: -94, near: 1.35 },
    arrow: [[28, 126, 56, 132, 88, 128]],
    hit: [124, 72, -70],
  },
  charging: {
    say: "Closed fists roll around each other in front of the chest",
    n: 2,
    ms: 620,
    roll: { at: [100, 102], by: 21 },
    r: { end: "shut" },
    l: { end: "shut" },
    arrow: [
      [70, 74, 100, 42, 130, 74],
      [130, 134, 100, 166, 70, 134],
    ],
  },
  "checking-from-behind": {
    say: "A bent arm behind the back, forearm level",
    back: true,
    r: { turn: [10, -88], up: 1.3, end: "shut" },
    l: { turn: [8, 4] },
  },
  kneeing: {
    say: "The right hand taps the right knee once",
    n: 1,
    ms: 240,
    lean: -19,
    from: { r: { to: [-14, 122], end: "flat", hand: 70 } },
    r: { to: [8, 162], end: "flat", hand: 80, layer: "front" },
    arrow: [[-24, 140, -28, 158, -22, 184]],
    hit: [14, 196, 90],
  },
  "body-checking": {
    say: "An open hand comes across to the opposite shoulder",
    n: 1,
    ms: 380,
    over: "r",
    from: { r: { to: [52, 136], end: "flat" } },
    r: { to: [116, 62], end: "flat", hand: -24 },
    arrow: [[84, 134, 122, 128, 134, 88]],
  },
  "head-contact": {
    say: "An open hand on the back of the helmet",
    back: true,
    r: { to: [70, -8], end: "flat", hand: 0, near: 1.15 },
    l: { turn: [8, 4] },
  },
  "butt-ending": {
    say: "A closed fist slides under the other forearm",
    n: 2,
    ms: 300,
    over: "l",
    from: { r: { to: [50, 132], end: "shut" } },
    r: { to: [118, 120], end: "shut" },
    l: { to: [86, 90], end: "flat", hand: 180 },
    arrow: [[60, 152, 90, 154, 128, 148]],
  },
  spearing: {
    say: "Both fists together jab forward from the chest",
    n: 1,
    ms: 240,
    over: "r",
    from: {
      r: { to: [88, 78], end: "shut" },
      l: { to: [114, 78], end: "shut" },
    },
    r: { to: [88, 136], end: "shut", near: 1.5, hand: 78 },
    l: { to: [112, 124], end: "shut", near: 1.4, hand: 102 },
    arrow: [[146, 104, 148, 140, 138, 184, 1]],
  },
  delay: {
    say: "An open hand goes from across the chest straight out in front",
    n: 1,
    ms: 420,
    from: { r: { to: [106, 88], end: "flat", hand: 0 } },
    r: { to: [50, 140], end: "flat", hand: 94, near: 1.55 },
    arrow: [[124, 104, 128, 150, 88, 178, 1]],
  },
  "hand-pass": {
    say: "An open hand swings up from the side, underhand",
    n: 1,
    ms: 380,
    from: { r: { to: [30, 142], end: "flat" } },
    r: { to: [88, 128], end: "flat", hand: -20, near: 1.35 },
    arrow: [[28, 182, 82, 204, 122, 164]],
    things: { puck: [146, 138] },
  },
  facemask: {
    say: "A closed fist is pulled straight down in front of the face",
    n: 1,
    ms: 360,
    from: { r: { to: [84, -46], end: "shut", hand: -40 } },
    r: { to: [86, 4], end: "shut", hand: -14 },
    arrow: [[132, -50, 132, -24, 132, 12]],
  },
  misconduct: {
    say: "Both hands on the hips",
    r: { to: [50, 120], end: "open" },
    l: { to: [150, 120], end: "open" },
  },
  match: {
    say: "An open palm taps the top of the head",
    n: 2,
    ms: 220,
    from: { r: { to: [66, -58], end: "flat", hand: -24 } },
    r: { to: [74, -32], end: "flat", hand: 6 },
    arrow: [[122, -74, 124, -56, 122, -34]],
    hit: [92, -18, 90],
  },
  "penalty-shot": {
    say: "Arms crossed above the head, fists closed",
    over: "r",
    r: { to: [122, -26], end: "shut" },
    l: { to: [78, -26], end: "shut" },
  },
  "delayed-penalty": {
    say: "One arm straight up",
    r: { to: [52, -57], end: "flat" },
    l: { turn: [8, 4] },
  },
  icing: {
    say: "One arm goes up, then both fold across the chest",
    n: 1,
    ms: 520,
    over: "r",
    from: { r: { to: [40, -55], end: "flat" } },
    r: { to: [118, 104], end: "flat", hand: -6 },
    l: { to: [84, 88], end: "flat", hand: 186 },
    arrow: [[8, -40, -14, 10, 10, 56]],
  },
  offside: {
    say: "An arm points along the blue line",
    r: { to: [-44, 48], end: "flat" },
    l: { turn: [8, 4] },
    things: { line: [-66, 76] },
  },
  washout: {
    say: "Both arms swing out to the sides, palms down",
    n: 2,
    ms: 340,
    over: "r",
    from: {
      r: { to: [112, 88], end: "flat" },
      l: { to: [88, 98], end: "flat" },
    },
    r: { to: [-40, 60], end: "flat", hand: 184 },
    l: { to: [240, 60], end: "flat", hand: -4 },
    arrow: [
      [36, 100, 0, 104, -40, 96],
      [164, 100, 200, 104, 240, 96],
    ],
  },
  goal: {
    say: "One point at the net, with the whistle",
    n: 1,
    ms: 280,
    over: "l",
    from: { r: { to: [2, 74], end: "point" } },
    r: { to: [-18, 106], end: "point", hand: 146 },
    l: { to: [118, 4], end: "shut", hand: 200 },
    things: { net: [-72, 126], puck: [-70, 162], whistle: [100, -4] },
  },
  "time-out": {
    say: "Two hands make a T",
    over: "l",
    r: { to: [99, 128], up: 1.3, end: "slab", hand: -90, near: 1.6 },
    l: { to: [122, 72], end: "slab", hand: 180, near: 1.5 },
  },
} satisfies Record<string, Signal>;
const f = (n: number) => Math.round(n * 10) / 10,
  rad = Math.PI / 180,
  mix = (a: number, b: number, t: number) => a + (b - a) * t;
const go = ([x, y]: Point, a: number, d: number): Point => [
  x + Math.cos(a) * d,
  y + Math.sin(a) * d,
];
const aim = (p: Point, q: Point) => Math.atan2(q[1] - p[1], q[0] - p[0]);
const P = (...p: Point[]) => p.map(([x, y]) => `${f(x)} ${f(y)}`).join("L");

/* The body and its collar: the kit's sweater, a little shorter. The back carries a number, so it is known for the back */
const SHIRT =
  "M75 17Q100 23 125 17L146 25Q144 52 148 76L151 110 152 164Q100 180 48 164L49 110 52 76Q56 52 54 25Z";
const BANDS = [-51, -30.5, -10.2, 10.2, 30.5, 51]
  .map(
    (x) =>
      `M${f(100 + x - 4.7)} 10H${f(100 + x + 4.7)}L${f(100 + x * 1.03 + 5)} 184H${f(100 + x * 1.03 - 5)}Z`,
  )
  .join("");
const FRONT =
  '<path d="M74 16.500Q100 24 126 16.500L117 34 100 51 83 34Z" class="sg-k"/><path d="M80 19Q100 25 120 19L113 32 100 43 87 32Z" class="sg-in"/><path d="M80 19Q100 25 120 19L118 23.500Q100 29.500 82 23.500Z" class="sg-w"/>';
const BACK =
  '<path d="M73 16Q100 23 127 16 120 31 100 31.500 80 31 73 16Z" class="sg-k"/><path d="M81 19.500Q100 24 119 19.500 114 24.500 100 25 86 24.500 81 19.500Z" class="sg-in"/><path d="M78 42H122V88H78Z" class="sg-w"/><path d="M85 58V47H115V68H96V74H115V83H85V62H104V56H96V58Z" class="sg-k"/>';

/* A joint chain from a sleeve: shoulder, elbow, cuff. Kept as angles, so a sleeve swings and never shrinks */
const solve = (k: Side, d: Arm, at: Point): Joint => {
  const m = k === "l" ? 1 : -1,
    up = d.up ?? 1,
    low = d.low ?? 1,
    own = { up, low, near: d.near ?? 1, end: d.end ?? ("open" as End) };
  let a: number;
  let b: number;
  if (d.to) {
    const u = UP * up,
      w = LOW * low,
      far = Math.hypot(d.to[0] - at[0], d.to[1] - at[1]),
      reach = Math.min(far, u + w - 0.01),
      line = aim(at, d.to);
    const open =
      Math.acos(
        Math.max(
          -1,
          Math.min(1, (u * u + reach * reach - w * w) / (2 * u * reach)),
        ),
      ) *
      m *
      (d.bend ?? 1) *
      (d.to[1] < at[1] - 4 && d.bend == null ? 1 : -1);
    a = line + open;
    const el = go(at, a, u);
    b = aim(el, go(at, line, reach));
  } else {
    const [s, e] = d.turn ?? [0, 0];
    a = (90 - m * s) * rad;
    b = (90 - m * e) * rad;
  }
  return {
    ...own,
    a,
    b,
    h: d.hand == null ? null : d.hand * rad,
    layer: d.layer,
  };
};
const near = (x: number, y: number) => {
  let d = (y - x) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return d;
};
const between = (p: Joint, q: Joint, t: number): Joint => ({
  ...q,
  a: p.a + near(p.a, q.a) * t,
  b: p.b + near(p.b, q.b) * t,
  up: mix(p.up, q.up, t),
  low: mix(p.low, q.low, t),
  near: mix(p.near, q.near, t),
  h: (p.h ?? p.b) + near(p.h ?? p.b, q.h ?? q.b) * t,
  layer: t > 0.5 ? q.layer : (p.layer ?? q.layer),
});
const points = (s: Joint, at: Point): Sleeve => {
  const e = go(at, s.a, UP * s.up),
    c = go(e, s.b, LOW * s.low);
  return {
    s: at,
    e,
    c,
    h: s.h ?? s.b,
    near: s.near,
    end: s.end,
    layer: s.layer,
    b: s.b,
  };
};

/* One half of a sleeve, and the stripes along it */
const half = (p: Point, q: Point, r: number, w: number) => {
  const a = aim(p, q) + Math.PI / 2;
  return `M${P(go(p, a, r), go(q, a, w))}A${f(w)} ${f(w)} 0 0 0 ${P(go(q, a, -w))}L${P(go(p, a, -r))}A${f(r)} ${f(r)} 0 0 0 ${P(go(p, a, r))}Z`;
};
const flat = (p: Point, q: Point, r: number, w: number) => {
  const a = aim(p, q) + Math.PI / 2;
  return `M${P(go(p, a, r), go(q, a, w), go(q, a, -w), go(p, a, -r))}Z`;
};
const strip = (
  p: Point,
  q: Point,
  r: number,
  w: number,
  x: number,
  y: number,
) => {
  const a = aim(p, q) + Math.PI / 2;
  return `M${P(go(p, a, r * x), go(q, a, w * x), go(q, a, w * y), go(p, a, r * y))}Z`;
};
const bands = (
  p: Point,
  z: Point,
  r: number,
  w: number,
  q: Point = go(z, aim(p, z), 1.5),
) => strip(p, q, r, w, -0.66, -0.2) + strip(p, q, r, w, 0.2, 0.66);
const place = (q: Sleeve) =>
  `transform="translate(${f(q.c[0])} ${f(q.c[1])}) rotate(${f(q.h / rad)}) scale(${f(q.near * 100) / 100} ${f((Math.cos(q.h) < -0.01 ? -1 : 1) * q.near * 100) / 100})"`;
const MITT: Partial<Record<End, string>> = {
  slab: "M-5-8.500H22Q28.500-7 28.500 0 28.500 7 22 8.500H-5Z",
  shut: "M-5-11H7Q17-11 17 0 17 11 7 11H-5Z",
  flat: "M-5-8.500L4-9 8-15Q11-18.500 14-16 15.500-14 14-9.500L22-8.500Q28.500-7 28.500 0 28.500 7 22 8.500L-5 8.500Z",
  point: "M-5-10H5L27-8.500Q31-8 31-4.500 31-1 27-.8L14 0Q15 10 5 10.500H-5Z",
};
const cuff = (q: Sleeve, w: number) => {
  const c0 = go(q.c, q.b, -13),
    c1 = go(q.c, q.b, -7);
  return `<path d="${strip(c0, c1, w * 1.03, w * 1.02, -1, 1)}" class="sg-k"/>${q.end === "open" ? `<ellipse cx="${f(q.c[0])}" cy="${f(q.c[1])}" rx="4.600" ry="${f(w)}" transform="rotate(${f(q.b / rad)} ${f(q.c[0])} ${f(q.c[1])})" class="sg-in sg-edge"/>` : ""}`;
};
const mitt = (q: Sleeve) =>
  MITT[q.end]
    ? `<g ${place(q)}><path d="${MITT[q.end]}" class="sg-case"/><path d="${MITT[q.end]}" class="sg-k"/></g>`
    : "";
const upper = (q: Sleeve) =>
  `<path d="${half(q.s, q.e, R[0], R[1])}" class="sg-case"/><path d="${half(q.s, q.e, R[0], R[1])}" class="sg-line"/><path d="${half(q.s, q.e, R[0], R[1])}" class="sg-w"/><path d="${bands(q.s, q.e, R[0], R[1])}" class="sg-k"/>`;
/* The lower half brings the end of the upper half along, so no seam crosses the elbow */
const lower = (q: Sleeve, whole: boolean) => {
  const w = R[2] * ((q.near - 1) * 0.7 + 1),
    low = flat(q.e, q.c, R[1], w),
    knob = half(q.e, go(q.e, q.b, 1), R[1], R[1]);
  const k = whole ? 0 : 0.62,
    r = mix(R[0], R[1], k),
    from: Point = [mix(q.s[0], q.e[0], k), mix(q.s[1], q.e[1], k)],
    a = aim(q.s, q.e) + Math.PI / 2;
  const top = whole ? half(q.s, q.e, R[0], R[1]) : flat(from, q.e, r, R[1]),
    rails = whole
      ? top
      : `M${P(go(from, a, r), go(q.e, a, R[1]))}M${P(go(from, a, -r), go(q.e, a, -R[1]))}`;
  return `${mitt(q)}<path d="${low}${knob}${whole ? top : ""}" class="sg-case"/><path d="${low}${knob}" class="sg-line"/><path d="${rails}" class="sg-line sg-butt"/><path d="${top}${knob}" class="sg-w"/><path d="${low}" class="sg-w"/><path d="${bands(from, q.e, r, R[1])}${bands(q.e, q.c, R[1], w)}" class="sg-k"/>${cuff(q, w)}`;
};
const trail = (q: Sleeve, o: number, part?: boolean) =>
  part
    ? `<path d="${half(q.s, q.e, R[0], R[1])}" class="sg-trail" opacity="${o}"/>`
    : `<g opacity="${o}"><path d="${half(q.e, q.c, R[1], R[2] * q.near)}" class="sg-trail"/>${MITT[q.end] ? `<path d="${MITT[q.end]}" ${place(q)} class="sg-trail"/>` : ""}</g>`;

const curve = ([x, y, cx, cy, u, v]: Arrow, t: number): Point => [
  (1 - t) ** 2 * x + 2 * (1 - t) * t * cx + t * t * u,
  (1 - t) ** 2 * y + 2 * (1 - t) * t * cy + t * t * v,
];
const arrow = (a: Arrow, t: number) => {
  if (t < 0.12) return "";
  const grow = a[6],
    w = (k: number) =>
      grow ? mix(grow > 0 ? 2.6 : 6.4, grow > 0 ? 6.4 : 2.8, k) : 4.3,
    big = (grow ?? 0) > 0 ? 15 : 12.5,
    N = 14,
    L: Point[] = [],
    Q: Point[] = [];
  const tip = curve(a, t),
    back = curve(a, Math.max(0, t - 0.06)),
    d = aim(back, tip),
    neck = go(tip, d, -big * 1.05);
  for (let i = 0; i <= N; i++) {
    const k = (i / N) * t,
      p = curve(a, k),
      z = aim(curve(a, Math.max(0, k - 0.02)), curve(a, Math.min(1, k + 0.02)));
    if (Math.hypot(p[0] - tip[0], p[1] - tip[1]) < big * 1.05) break;
    L.push(go(p, z - Math.PI / 2, w(k)));
    Q.unshift(go(p, z + Math.PI / 2, w(k)));
  }
  const head = [
      go(neck, d - Math.PI / 2, big),
      tip,
      go(neck, d + Math.PI / 2, big),
    ],
    e = w(t);
  const path = `M${P(...L, go(neck, d - Math.PI / 2, e), ...head, go(neck, d + Math.PI / 2, e), ...Q)}Z`;
  return `<path d="${path}" class="sg-arrow-case"/><path d="${path}" class="sg-arrow"/>`;
};
const hit = ([x, y, dir]: Three) => {
  const d = [-42, 0, 42]
    .map((k) => {
      const a = (dir + k) * rad;
      return `M${P(go([x, y], a, 6), go([x, y], a, 17))}`;
    })
    .join("");
  return `<path d="${d}" class="sg-hit-case"/><path d="${d}" class="sg-hit"/>`;
};
const THING = {
  puck: ([x, y]: Point) =>
    `<g transform="translate(${x} ${y})"><path d="M-14-4V4Q-14 10 0 10T14 4V-4Z" class="sg-k sg-thing"/><ellipse cy="-4" rx="14" ry="5.500" class="sg-soft"/></g>`,
  whistle: ([x, y]: Point) =>
    `<g transform="translate(${x} ${y})"><path d="M-22-7H4A11 11 0 1 1-6 6L-22 3Z" class="sg-k sg-thing"/><circle cx="4" cy="5" r="4" class="sg-w"/></g>`,
  net: ([x, y]: Point) =>
    `<g transform="translate(${x} ${y})"><path d="M-30 46V6Q-30 0-24 0H24Q30 0 30 6V46" class="sg-mesh-case"/><path d="M-18 2V46M-6 2V46M6 2V46M18 2V46M-29 13H29M-29 25H29M-29 37H29" class="sg-mesh"/><path d="M-30 46V6Q-30 0-24 0H24Q30 0 30 6V46" class="sg-post"/></g>`,
  line: ([x, y]: Point) =>
    `<path d="M${x} ${y}H266V${y + 13}H${x}Z" class="sg-blue"/>`,
};

const spin = (at: Point, lean: number): Point => {
  const a = lean * rad,
    x = at[0] - 100,
    y = at[1] - 166;
  return [
    100 + x * Math.cos(a) - y * Math.sin(a),
    166 + x * Math.sin(a) + y * Math.cos(a),
  ];
};
export const ease = (t: number) =>
  t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
const pose = (d: Signal, t: number) => {
  const lean = d.lean ?? 0,
    at = { r: spin(SHOULDER.r, lean), l: spin(SHOULDER.l, lean) },
    out = {} as Record<Side, Sleeve>;
  for (const k of SIDES) {
    if (d.roll) {
      const a =
          t * 2 * Math.PI + (k === "r" ? Math.PI * 0.75 : -Math.PI * 0.25),
        m = k === "r" ? -11 : 11;
      out[k] = points(
        solve(
          k,
          {
            ...d[k],
            to: [
              d.roll.at[0] + Math.cos(a) * d.roll.by * 0.8 - m * 0.6,
              d.roll.at[1] + Math.sin(a) * d.roll.by,
            ],
          },
          at[k],
        ),
        at[k],
      );
      continue;
    }
    const to = solve(k, d[k] ?? HANG, at[k]),
      was = d.from?.[k];
    out[k] = points(
      was && t < 1 ? between(solve(k, was, at[k]), to, t) : to,
      at[k],
    );
  }
  return out;
};
/* The square that holds everything the signal ever touches, so nothing jumps while it moves */
const boxes = new Map<Signal, number[]>();
const box = (d: Signal): number[] => {
  const known = boxes.get(d);
  if (known) return known;
  const xs: number[] = [],
    ys: number[] = [],
    put = ([x, y]: Point, r: number) => {
      xs.push(x - r, x + r);
      ys.push(y - r, y + r);
    };
  for (const c of CORNERS) put(spin(c, d.lean ?? 0), 4);
  for (const t of d.from || d.roll ? [0, 0.25, 0.5, 0.75, 1] : [1]) {
    const p = pose(d, t);
    for (const k of SIDES) {
      put(p[k].e, 17);
      put(p[k].c, 14);
      if (MITT[p[k].end])
        put(
          go(p[k].c, p[k].h, (p[k].end === "shut" ? 6 : HAND - 4) * p[k].near),
          11 * p[k].near + 5,
        );
    }
  }
  for (const a of d.arrow ?? [])
    for (const t of [0, 0.5, 1]) put(curve(a, t), 12);
  if (d.hit) put(go([d.hit[0], d.hit[1]], d.hit[2] * rad, 12), 8);
  if (d.things?.net) {
    put(d.things.net, 34);
    put([d.things.net[0], d.things.net[1] + 46], 8);
  }
  if (d.things?.puck) put(d.things.puck, 15);
  const x0 = Math.min(...xs),
    x1 = Math.max(...xs),
    y0 = Math.min(...ys),
    y1 = Math.max(...ys),
    size = Math.max(214, x1 - x0, y1 - y0) + 4;
  const b = [
    (x0 + x1) / 2 - size / 2,
    (y0 + y1) / 2 - size / 2,
    size,
    size,
  ].map(f);
  boxes.set(d, b);
  return b;
};

const inner = (
  d: Signal,
  id: string,
  {
    t = 1,
    arrow: far = 1,
    marks = true,
    trails = true,
    land = t >= 0.98,
  }: Moment = {},
) => {
  const p = pose(d, t),
    order: Side[] = d.over === "r" ? ["l", "r"] : ["r", "l"],
    moves = marks && (d.from || d.roll);
  const things = Object.entries(d.things ?? {}) as [Thing, Point][],
    low = things.filter(
      ([k]) => k !== "whistle" && !(k === "puck" && !d.things?.net),
    ),
    high = things.filter(
      ([k]) => k === "whistle" || (k === "puck" && !d.things?.net),
    );
  const ghosts = (part?: boolean) =>
    moves && trails && !d.roll
      ? SIDES.filter((k) => d.from?.[k])
          .flatMap((k) =>
            GHOSTS.filter(([g]) => t > g + 0.14).map(([g, o]) =>
              trail(pose(d, g)[k], o, part),
            ),
          )
          .join("")
      : "";
  const behind = order.filter((k) => p[k].layer === "back"),
    mid = order.filter((k) => p[k].layer !== "back");
  const free = (q: Sleeve) => q.e[0] < 46 || q.e[0] > 154 || q.e[1] < 24;
  const hangs = (k: Side) => !d[k] || (!!d[k]?.turn && !d[k]?.end);
  return `${ghosts(true)}${low.map(([k, v]) => THING[k](v)).join("")}${behind.map((k) => lower(p[k], true)).join("")}${mid
    .filter((k) => p[k].layer !== "front")
    .map((k) => (hangs(k) ? lower(p[k], true) : upper(p[k])))
    .join("")}
    <g transform="rotate(${d.lean ?? 0} 100 166)"><clipPath id="${id}"><path d="${SHIRT}"/></clipPath><path d="${SHIRT}" class="sg-case"/><path d="${SHIRT}" class="sg-line"/><path d="${SHIRT}" class="sg-shade"/><path d="${BANDS}" class="sg-k" clip-path="url(#${id})"/>${d.back ? BACK : FRONT}</g>
    ${ghosts()}${mid
      .filter((k) => !hangs(k))
      .map((k) => lower(p[k], p[k].layer === "front" || !free(p[k])))
      .join("")}
    ${high.map(([k, v]) => THING[k](v)).join("")}${marks && d.hit && land ? hit(d.hit) : ""}${marks ? (d.arrow ?? []).map((a) => arrow(a, far)).join("") : ""}`;
};

export type SignalName = keyof typeof DRAWN;
export const SIGNALS: Record<SignalName, Signal> = DRAWN;

/** The square that holds all a signal ever touches. */
export const viewOf = (name: SignalName) => box(SIGNALS[name]).join(" ");

/** One moment of a signal as the inside of its SVG; left out, it is the still. `id` names its clip path on the page. */
export const momentOf = (name: SignalName, id: string, moment?: Moment) =>
  inner(SIGNALS[name], id, moment);

/** There, a moment held, and back for another. Gives the drawing at `at` milliseconds, or null once it is over. */
export function playOf(name: SignalName, id: string) {
  const full = SIGNALS[name];
  const held = !full.from && !full.roll;
  const d: Signal = held
    ? {
        ...full,
        from: Object.fromEntries(
          SIDES.filter((k) => full[k]?.to).map((k) => [
            k,
            { turn: [14, 8], end: full[k]?.end },
          ]),
        ),
      }
    : full;
  if (held) boxes.set(d, box(full));
  const ms = d.ms ?? 420;
  const rest = 460;
  const home = d.roll ? 0 : 240;
  const one = ms + (d.roll ? 0 : rest);
  const n = d.n ?? 1;
  const all = n * one + (n - 1) * home;
  return (at: number) => {
    if (at >= all) return null;
    const k = at % (one + home);
    const t = k < ms ? k / ms : k < one ? 1 : 1 - (k - one) / home;
    return d.roll
      ? inner(d, id, { t, arrow: 1 })
      : inner(d, id, {
          t: ease(t),
          arrow: k < one ? ease(t) : 0,
          marks: !held && k < one,
          land: k >= ms && k < one,
        });
  };
}

const NAMES: Record<SignalName, [name: string, rule: string]> = {
  hooking: ["Hooking", "hooking"],
  tripping: ["Tripping", "tripping"],
  "high-stick": ["High stick", "high-stick-contact"],
  interference: ["Interference", "player-interference"],
  slashing: ["Slashing", "slashing"],
  holding: ["Holding", "holding"],
  "cross-checking": ["Cross-checking", "cross-checking"],
  roughing: ["Roughing, fighting", "roughing"],
  elbowing: ["Elbowing", "elbowing"],
  boarding: ["Boarding", "boarding"],
  charging: ["Charging", "charging"],
  "checking-from-behind": ["Checking from behind", "checking-from-behind"],
  kneeing: ["Kneeing", "kneeing"],
  "body-checking": ["Body checking", "body-checking"],
  "head-contact": ["Head contact", "head-contact"],
  "butt-ending": ["Butt-ending", "butt-ending"],
  spearing: ["Spearing", "spearing"],
  delay: ["Delay of game", "signals-delayed-and-delay-of-game"],
  "hand-pass": ["Hand pass", "hand-pass"],
  facemask: ["Facemask", "holding"],
  misconduct: ["Misconduct", "misconduct"],
  match: ["Match penalty", "match-penalty-time"],
  "penalty-shot": ["Penalty shot", "taking-a-penalty-shot"],
  "delayed-penalty": ["Delayed penalty", "delayed-penalty"],
  icing: ["Icing", "icing"],
  offside: ["Offside", "offside"],
  washout: ["No goal", "signals-timeout-tripping-washout"],
  goal: ["Goal", "goals-and-assists"],
  "time-out": ["Time-out", "timeout"],
};
export const signalName = (name: SignalName) => NAMES[name][0];
/** The rule a signal leads to, by its key in the book. */
export const signalRule = (name: SignalName) => NAMES[name][1];

export const SIGNAL_GROUPS: [name: string, signals: SignalName[]][] = [
  [
    "Stick fouls",
    [
      "hooking",
      "tripping",
      "slashing",
      "high-stick",
      "cross-checking",
      "spearing",
      "butt-ending",
    ],
  ],
  [
    "Body fouls",
    [
      "interference",
      "holding",
      "roughing",
      "elbowing",
      "kneeing",
      "boarding",
      "charging",
      "checking-from-behind",
      "head-contact",
      "body-checking",
      "facemask",
    ],
  ],
  [
    "Penalties",
    ["delayed-penalty", "delay", "misconduct", "match", "penalty-shot"],
  ],
  ["Play", ["offside", "icing", "hand-pass", "time-out", "goal", "washout"]],
];
export const SIGNAL_COUNT = SIGNAL_GROUPS.flatMap(([, all]) => all).length;

/** Which rules of USA Hockey's book show which signals. The appendix describes two or three at a time. */
export const RULE_SIGNALS: Record<string, SignalName[]> = {
  ...Object.fromEntries(
    (Object.keys(NAMES) as SignalName[])
      .filter((name) => name !== "facemask")
      .map((name) => [NAMES[name][1], [name]]),
  ),
  holding: ["holding", "facemask"],
  fighting: ["roughing"],
  match: ["match"],
  "signals-boarding-and-checking": ["boarding", "body-checking", "butt-ending"],
  "signals-charging-and-cross-checking": [
    "charging",
    "checking-from-behind",
    "cross-checking",
  ],
  "signals-delayed-and-delay-of-game": ["delayed-penalty", "delay"],
  "signals-elbowing-roughing-goal": ["elbowing", "roughing", "goal"],
  "signals-hand-pass-and-high-stick": [
    "hand-pass",
    "head-contact",
    "high-stick",
  ],
  "signals-holding-and-hooking": ["holding", "facemask", "hooking"],
  "signals-icing-and-interference": ["icing", "interference"],
  "signals-kneeing-match-misconduct": ["kneeing", "match", "misconduct"],
  "signals-shot-slash-spear": ["penalty-shot", "slashing", "spearing"],
  "signals-timeout-tripping-washout": ["washout", "time-out", "tripping"],
  "charging-the-goalie": ["charging", "interference"],
  "penalty-shot-choice": ["penalty-shot"],
  "emphasis-stick-on-hands": ["slashing"],
};
