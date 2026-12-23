import type { Moves, Tools } from "../stage";

const SENTENCE = ["It’s just", "X’s and", "O’s"];
const LEAVE = "cubic-bezier(.5,0,.6,1)";
const PULL = "cubic-bezier(.5,0,.2,1.28)";

const bright = () => document.documentElement.dataset.wornScheme === "light";
/** Knot is the line that parts the lace above from the lace below. */
const colors = () =>
  bright()
    ? {
        field: "#ffd3dc",
        heart: "#ff7d9f",
        lace: "#b3123f",
        thread: "#ffd3dc",
        weave: "#8c0c35",
        knot: "#ffd3dc",
        ring: "#5c0628",
        hole: "#fff3f3",
        tip: "#5c0628",
        crimp: "#ffd3dc",
        type: "#000",
      }
    : {
        field: "#7a0c38",
        heart: "#ff5c8a",
        lace: "#fff1ee",
        thread: "#d21f55",
        weave: "#e3b9bf",
        knot: "#4a0520",
        ring: "#d21f55",
        hole: "#3c0419",
        tip: "#ffb9ca",
        crimp: "#7a0c38",
        type: "#fff1ee",
      };
type Colors = ReturnType<typeof colors>;
type Point = readonly [x: number, y: number];
type Curve = readonly [Point, Point, Point];

const px = (value: number) => `${value}px`;
const f = (value: number) => Math.round(value * 100) / 100;
const xy = ([x, y]: Point) => `${f(x)} ${f(y)}`;
const line = (points: Point[]) => `M${points.map(xy).join("L")}`;
const turn = (a: Point, b: Point) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const apart = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
/** The angle nearest to another one, so that a piece never turns the long way. */
const nearest = (angle: number, other: number) =>
  angle - Math.round((angle - other) / (2 * Math.PI)) * 2 * Math.PI;

/* The way of the lace. One unit is the heart's height by 1.87: from the tip up
 * the right side, through the eyelet in the dip, down the left side. */
const TIGHT = {
  tip: [0, 0.95] as Point,
  up: [0.55, 0.4] as Point,
  down: [-0.55, 0.4] as Point,
  curves: [
    [
      [0.55, 0.4],
      [1.05, 0.1],
      [1.05, -0.35],
    ],
    [
      [1.05, -0.72],
      [0.8, -0.92],
      [0.52, -0.92],
    ],
    [
      [0.3, -0.92],
      [0.13, -0.76],
      [0, -0.52],
    ],
    [
      [-0.13, -0.76],
      [-0.3, -0.92],
      [-0.52, -0.92],
    ],
    [
      [-0.8, -0.92],
      [-1.05, -0.72],
      [-1.05, -0.35],
    ],
    [
      [-1.05, 0.1],
      [-0.55, 0.4],
      [0, 0.95],
    ],
  ] as Curve[],
};
const LOOSE: typeof TIGHT = {
  tip: [0.1, 1],
  up: [0.5, 0.6],
  down: [-0.4, 0.56],
  curves: [
    [
      [0.5, 0.6],
      [1.12, 0.6],
      [1.12, 0.08],
    ],
    [
      [1.12, -0.4],
      [0.9, -0.56],
      [0.62, -0.56],
    ],
    [
      [0.36, -0.56],
      [0.28, -0.16],
      [0.04, -0.2],
    ],
    [
      [-0.16, -0.24],
      [-0.02, -1.14],
      [-0.56, -1.14],
    ],
    [
      [-1, -1.14],
      [-1.12, -0.6],
      [-1.1, -0.2],
    ],
    [
      [-1.08, 0.3],
      [-0.4, 0.56],
      [0.1, 1],
    ],
  ],
};

/** A heart on the page: its middle, its size, its turn, how wide the lace is,
 * and where the lace comes from and goes to. */
type Heart = {
  x: number;
  y: number;
  r: number;
  turn: number;
  width: number;
  from: Point;
  to: Point;
};
const place = ({ x, y, r, turn: angle }: Omit<Heart, "from" | "to">) => {
  const [cos, sin] = [Math.cos(angle) * r, Math.sin(angle) * r];
  return ([a, b]: Point): Point => [
    x + a * cos - b * sin,
    y + a * sin + b * cos,
  ];
};

/** Points on a curve, without the one it starts from. */
const along = (start: Point, [q, r, s]: Curve, count: number) =>
  Array.from({ length: count }, (_, i): Point => {
    const t = (i + 1) / count;
    const u = 1 - t;
    const on = (axis: 0 | 1) =>
      u * u * u * start[axis] +
      3 * u * u * t * q[axis] +
      3 * u * t * t * r[axis] +
      t * t * t * s[axis];
    return [on(0), on(1)];
  });

/** The same way in equal steps. `at` turns a number of a point into its step. */
function steps(points: Point[], count: number | ((length: number) => number)) {
  const far = [0];
  points.forEach((point, i) => {
    const before = points[i - 1];
    if (before) far.push((far[i - 1] ?? 0) + apart(before, point));
  });
  const all = far.at(-1) ?? 0;
  const n = typeof count === "number" ? count : Math.round(count(all));
  let j = 0;
  const even = Array.from({ length: n + 1 }, (_, i): Point => {
    const d = (all * i) / n;
    while (j < points.length - 2 && (far[j + 1] ?? 0) < d) j++;
    const [a, b] = [points[j] ?? [0, 0], points[j + 1] ?? [0, 0]];
    const start = far[j] ?? 0;
    const t = Math.min(1, (d - start) / ((far[j + 1] ?? 0) - start || 1));
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  });
  return {
    points: even,
    at: (i: number) => Math.round(((far[i] ?? 0) / all) * n),
  };
}

function lace(
  heart: Heart,
  shape: typeof TIGHT,
  tan: number,
  count: Parameters<typeof steps>[1],
) {
  const map = place(heart);
  const { from, to, r } = heart;
  const tip = map(shape.tip);
  const beyond = (next: Point): Point => {
    const long = apart(tip, next) || 1;
    return [
      tip[0] + ((tip[0] - next[0]) / long) * r * 0.42,
      tip[1] + ((tip[1] - next[1]) / long) * r * 0.42,
    ];
  };
  const run = (tip[0] - from[0]) * 0.62;
  const rest = (to[0] - tip[0]) * 0.5;
  const curves: Curve[] = [
    [[from[0] + run, from[1] - run * tan], beyond(map(shape.up)), tip],
    ...shape.curves.map(([a, b, c]): Curve => [map(a), map(b), map(c)]),
    [beyond(map(shape.down)), [to[0] - rest, to[1] + rest * tan], to],
  ];
  const points = [from];
  for (const curve of curves)
    points.push(...along(points.at(-1) ?? from, curve, 26));
  const even = steps(points, count);
  // After the first curve the tip, after the fourth the dip, after the
  // seventh the tip again.
  return {
    points: even.points,
    tip: even.at(26),
    dip: even.at(104),
    back: even.at(182),
  };
}

const outline = (heart: Heart) => {
  const map = place(heart);
  return `M${xy(map(TIGHT.tip))}${TIGHT.curves
    .map((curve) => `C${curve.map((point) => xy(map(point))).join(" ")}`)
    .join("")}z`;
};

/** One pixel across the way at each point. */
const across = (points: Point[]) =>
  points.map((point, i): Point => {
    const [a, b] = [points[i - 1] ?? point, points[i + 1] ?? point];
    const long = apart(a, b) || 1;
    return [-(b[1] - a[1]) / long, (b[0] - a[0]) / long];
  });
const beside = (points: Point[], off: number) => {
  const sides = across(points);
  return points.map(([x, y], i): Point => {
    const [dx, dy] = sides[i] ?? [0, 0];
    return [x + dx * off, y + dy * off];
  });
};
const stroke = (color: string, width: number, d: string) =>
  `<path fill="none" stroke="${color}" stroke-width="${f(width)}" d="${d}"/>`;

/** Woven: two threads in the lace's own color, small chevrons between. */
function cord(points: Point[], width: number, c: Colors) {
  const sides = across(points);
  const weave = points
    .slice(1)
    .map(([x, y], i) => {
      const [dx, dy] = sides[i + 1] ?? [0, 0];
      const on = (side: number, back: number) =>
        `${f(x + (dx * side - dy * back) * width)} ${f(y + (dy * side + dx * back) * width)}`;
      return `M${on(-0.46, 0.3)}L${on(0, 0)}L${on(0.46, 0.3)}`;
    })
    .join("");
  const threads = [-0.21, 0.21]
    .map((side) => line(beside(points, width * side)))
    .join("");
  return (
    stroke(c.lace, width, line(points)) +
    stroke(c.weave, width * 0.11, weave) +
    stroke(c.thread, width * 0.17, threads)
  );
}

/** The hard end, pressed twice. It points to the right from 0 0. */
const aglet = (width: number, c: Colors) =>
  `<g transform="scale(${f(width)})"><path fill="${c.tip}" d="M0-.5L.36-.31H2.5Q2.72-.31 2.72 0T2.5.31H.36L0 .5z"/><path fill="${c.crimp}" d="M.62-.31h.15v.62H.62zM.94-.31h.15v.62H.94z"/><path fill="${c.lace}" d="M1.34-.17h1v.14h-1z"/></g>`;
const eyelet = ([x, y]: Point, r: number, c: Colors) =>
  [
    [r + 1, c.knot],
    [r, c.ring],
    [r * 0.62, c.hole],
  ]
    .map(
      ([size, fill]) =>
        `<circle cx="${f(x)}" cy="${f(y)}" r="${f(Number(size))}" fill="${fill}"/>`,
    )
    .join("");

/** The heart, tied: under, through the eyelet, over. */
function tied(heart: Heart, c: Colors, tan: number) {
  const { width: w } = heart;
  const { points, tip, dip, back } = lace(
    heart,
    TIGHT,
    tan,
    (length) => length / (w * 0.62),
  );
  const under = points.slice(Math.max(0, tip - 9), tip + 10);
  const band = [...beside(under, w / 2), ...beside(under, -w / 2).reverse()];
  const [last, before] = [points.at(-1) ?? heart.to, points.at(-2) ?? heart.to];
  return `<path fill="${c.heart}" d="${outline(heart)}"/>${cord(points.slice(0, dip + 1), w, c)}${eyelet(points[dip] ?? heart.to, w * 0.98, c)}<clipPath id="va-under"><path d="${line(band)}z"/></clipPath><g clip-path="url(#va-under)">${stroke(c.knot, w * 1.34, line(points.slice(back - 6, back + 7)))}</g>${cord(points.slice(dip), w, c)}<g transform="translate(${xy(last)}) rotate(${f((turn(before, last) * 180) / Math.PI)})">${aglet(w, c)}</g>`;
}

const drawing = (
  k: Tools,
  inner: string,
  inside?: Element,
  width = k.width,
  height = k.height,
) =>
  k.draw(
    `<svg width="${f(width)}" height="${f(height)}">${inner}</svg>`,
    inside,
  );

/** The lace in pieces on one sheet. It runs in along the loose way with its hard
 * end in front, and then is pulled tight. */
function tie(
  k: Tools,
  sheet: SVGSVGElement,
  heart: Heart,
  c: Colors,
  time: { run: number; wait: number; tight: number },
) {
  const delay = 60;
  const n = k.wide ? 96 : 64;
  const loose = lace(heart, LOOSE, k.tan, n);
  const tight = lace(heart, TIGHT, k.tan, n);
  const w = heart.width;
  const none: Point = [0, 0];
  const span = (points: Point[], i: number) =>
    apart(points[i] ?? none, points[i + 1] ?? none);
  const angle = (points: Point[], i: number) =>
    turn(points[i] ?? none, points[i + 1] ?? none);
  const long = span(tight.points, 5);
  const group = (html: string, inside: Element = sheet) => {
    inside.insertAdjacentHTML("beforeend", html);
    return inside.lastElementChild as SVGGElement;
  };
  const at = ([x, y]: Point, radians: number, size = 1) =>
    `translate(${f(x)}px,${f(y)}px) rotate(${f(radians)}rad) scaleX(${f(size)})`;
  const all = time.run + time.wait + time.tight;
  const when = (ms: number) => Math.min(1, ms / all);
  const pulled = when(time.run + time.wait);

  const filled = group(`<path fill="${c.heart}" d="${outline(heart)}"/>`);
  filled.style.transformOrigin = `${heart.x}px ${heart.y}px`;
  k.play(
    filled,
    [
      { transform: "scale(.55)", opacity: 0 },
      { transform: "scale(.7)", opacity: 1, offset: 0.12 },
      { transform: "scale(1)", opacity: 1 },
    ],
    {
      duration: time.tight * 0.55,
      delay: delay + time.run + time.wait + time.tight * 0.1,
    },
  );

  const under = group("<g/>");
  const ring = group(`<g>${eyelet(none, w * 0.98, c)}</g>`);
  const over = group("<g/>");
  const weave = [0.12, 0.62]
    .map(
      (x) =>
        `M${f(long * x)} ${f(-w * 0.46)}L${f(long * x + w * 0.3)} 0L${f(long * x)} ${f(w * 0.46)}`,
    )
    .join("");
  const threads = [-0.295, 0.125]
    .map(
      (y) =>
        `M${f(-w * 0.14)} ${f(w * y)}H${f(long + w * 0.12)}v${f(w * 0.17)}H${f(-w * 0.14)}z`,
    )
    .join("");
  const piece = `<path fill="${c.lace}" d="M${f(-w * 0.12)} ${f(-w / 2)}H${f(long + w * 0.12)}V${f(w / 2)}H${f(-w * 0.12)}z"/>${stroke(c.weave, Math.max(0.8, w * 0.07), weave)}<path fill="${c.thread}" d="${threads}"/>`;
  const parting = `<path fill="${c.knot}" d="M-1 ${f(-w / 2 - 2)}H${f(long + 1)}V${f(w / 2 + 2)}H-1z"/>`;
  for (let i = 0; i < n; i++) {
    const crossing = i >= tight.back - 2 && i <= tight.back + 3;
    const part = group(
      `<g>${crossing ? parting : ""}${piece}</g>`,
      i < tight.dip ? under : over,
    );
    const end = angle(tight.points, i);
    const from = at(
      loose.points[i] ?? none,
      nearest(angle(loose.points, i), end),
      span(loose.points, i) / long,
    );
    const to = at(tight.points[i] ?? none, end, span(tight.points, i) / long);
    k.play(
      part,
      [
        { transform: from, opacity: 0, easing: "step-end" },
        { transform: from, opacity: 1, offset: when((time.run * i) / n) },
        { transform: from, opacity: 1, offset: pulled, easing: PULL },
        { transform: to, opacity: 1 },
      ],
      { duration: all, delay, easing: "linear" },
    );
  }
  const open = at(loose.points[tight.dip] ?? none, 0);
  k.play(
    ring,
    [
      { transform: `${open} scale(0)`, easing: "step-end" },
      { transform: `${open} scale(1)`, offset: when(time.run * 0.4) },
      { transform: `${open} scale(1)`, offset: pulled, easing: PULL },
      { transform: `${at(tight.points[tight.dip] ?? none, 0)} scale(1)` },
    ],
    { duration: all, delay, easing: "linear" },
  );

  const head = group(`<g>${aglet(w, c)}</g>`);
  let was = angle(loose.points, 0);
  const frames: Keyframe[] = loose.points.map((point, i) => {
    if (i) was = nearest(angle(loose.points, i - 1), was);
    return { transform: at(point, was), offset: when((time.run * i) / n) };
  });
  k.play(
    head,
    [
      ...frames,
      {
        transform: at(loose.points[n] ?? none, was),
        offset: pulled,
        easing: PULL,
      },
      {
        transform: at(
          tight.points[n] ?? none,
          nearest(angle(tight.points, n - 1), was),
        ),
      },
    ],
    { duration: all, delay, easing: "linear" },
  );
  k.play(
    group(`<g>${tied(heart, c, k.tan)}</g>`),
    [{ opacity: 0 }, { opacity: 1 }],
    { duration: 60, delay: delay + all },
  );
}

/** The part of the page between two lines along the cut, in parts of its height. */
const between = (k: Tools, from: number, to: number) => {
  const rise = k.width * k.tan;
  const [a, b] = [from * (k.height + rise), to * (k.height + rise)];
  return {
    clipPath: `polygon(0 ${f(a)}px,100% ${f(a - rise)}px,100% ${f(b - rise)}px,0 ${f(b)}px)`,
  };
};

/** The field over the page, and the sheet the lace is drawn on. */
function board(k: Tools, c: Colors) {
  const page = k.part({ inset: "0", background: c.field });
  return { page, sheet: drawing(k, "", page) };
}

/* An X of two laces, an O of one eyelet. */
const cross = (size: number, c: Colors) => {
  const bar = (lace: string, thread: string) =>
    `<path fill="${lace}" d="M-62-13.5H62v27H-62z"/><path fill="${thread}" d="M-62-3.2H62v6.4H-62z"/>`;
  return `<svg width="${f(size)}" height="${f(size)}" viewBox="-50 -50 100 100"><g transform="rotate(45)">${bar(c.tip, c.field)}</g><g transform="rotate(-45)"><path fill="${c.field}" d="M-18.4-18.4h36.8v36.8h-36.8z"/>${bar(c.lace, c.thread)}</g></svg>`;
};
const nought = (size: number, c: Colors) =>
  `<svg width="${f(size * 0.84)}" height="${f(size * 0.84)}" viewBox="0 0 20 20"><path fill="${c.tip}" fill-rule="evenodd" d="M10 0a10 10 0 1 0 0 20a10 10 0 1 0 0-20zM10 5a5 5 0 1 1 0 10a5 5 0 1 1 0-10z"/></svg>`;
function sign(k: Tools, i: number, size: number, c: Colors, inside?: Element) {
  const piece = k.part({ left: "0", top: "0" }, inside);
  k.draw(i % 2 ? nought(size, c) : cross(size, c), piece);
  return piece;
}

/** Crossed lacing from left to right: two laces that change sides between one
 * eyelet and the next. */
function lacing(
  long: number,
  height: number,
  w: number,
  c: Colors,
  period: number,
) {
  const count = Math.ceil(long / period) + 1;
  const strand = (side: number) => {
    const h = (side * (height - w)) / 2;
    const points: Point[] = [[-period, 0]];
    for (let i = -1; i < count; i++) {
      const on = (part: number, y: number): Point => [(i + part) * period, y];
      const curves: [Curve, number][] = [
        [[on(0.12, 0), on(0.12, -h), on(0.27, -h)], 8],
        [[on(0.42, -h), on(0.58, h), on(0.73, h)], 14],
        [[on(0.88, h), on(0.88, 0), on(1, 0)], 8],
      ];
      for (const [curve, n] of curves)
        points.push(...along(points.at(-1) ?? [0, 0], curve, n));
    }
    return steps(points, (length) => length / (w * 0.8)).points;
  };
  const above = strand(-1);
  let over = "";
  let rings = "";
  for (let i = -1; i < count; i++) {
    const middle = (i + 0.5) * period;
    const near = (more: number) =>
      above.filter(([x]) => Math.abs(x - middle) < w * more);
    over += stroke(c.knot, w + 4, line(near(1.3))) + cord(near(2.1), w, c);
    rings += eyelet([i * period, 0], w * 1.12, c);
  }
  return cord(strand(1), w, c) + cord(above, w, c) + over + rings;
}

export const moves: Moves = {
  /* The lace runs in under everything, crosses itself, goes through the eyelet
   * and is pulled tight into the heart. */
  on(k) {
    const c = colors();
    const { page, sheet } = board(k, c);
    const { width, height, wide } = k;
    const r = wide
      ? Math.min(height * 0.36, width * 0.21)
      : Math.min(width * 0.44, height * 0.215);
    const w = r * 0.125;
    const middle = {
      x: width * (wide ? 0.29 : 0.5),
      y: height * (wide ? 0.45 : 0.31),
      r,
      width: w,
      turn: -0.05,
    };
    const tip = place(middle)(TIGHT.tip);
    k.play(page, [between(k, 1, 1), between(k, 0, 1)], { duration: 360 });
    tie(
      k,
      sheet,
      {
        ...middle,
        from: [-40, tip[1] + r * 0.22],
        to: [wide ? tip[0] + r * 1.25 : width - w * 3.2, tip[1] + r * 0.1],
      },
      c,
      { run: 500, wait: 40, tight: 330 },
    );

    const size = wide
      ? Math.min(width * 0.125, height * 0.25)
      : Math.min(width * 0.31, height * 0.137);
    const words = k.part({ inset: "0" }, page);
    const said = k.part(
      {
        left: px(width * (wide ? 0.59 : 0.05)),
        top: px(
          wide ? height * 0.4 - size * 0.8 : tip[1] + r * 0.3 + size * 0.2,
        ),
        font: `normal 900 ${size}px/.86 var(--heading)`,
        fontStretch: "62%",
        letterSpacing: "-.014em",
        whiteSpace: "pre",
        color: c.type,
        transform: "skewY(var(--cut))",
        transformOrigin: "0 0",
      },
      words,
    );
    said.textContent = SENTENCE.join("\n");
    k.play(words, [between(k, 0.02, 0.02), between(k, 0.02, 1.1)], {
      duration: 380,
      delay: 360,
    });

    const rise = width * k.tan;
    k.play(
      page,
      [
        {
          clipPath: `polygon(0 0,100% 0,100% ${height}px,0 ${height + rise}px)`,
        },
        { clipPath: `polygon(0 0,100% 0,100% ${-rise}px,0 0)` },
      ],
      { duration: 400, delay: 1560, easing: LEAVE, fill: "forwards" },
    );
  },
  /* The answer is laced in: X, O, X, O along its edge, one after the other. */
  in(k) {
    const c = colors();
    const { from } = k;
    const count = k.working ? 4 : 8;
    const size = k.wide ? 34 : 29;
    const room = Math.min(from.width * 2.2, k.width - from.x - size - 24);
    for (let i = 0; i < count; i++) {
      const piece = sign(k, i, size, c);
      const far = 2 + (room * i) / (count - 1);
      const x = from.x + far;
      const y = from.y - size * 0.6 - far * k.tan;
      const up = 12 + (i % 2) * 10;
      const angle = i % 2 ? 0 : 45;
      const at = (dx: number, dy: number, turned: number, scale: number) =>
        `translate(${f(x + dx)}px,${f(y + dy)}px) rotate(${turned}deg) scale(${scale})`;
      piece.style.transformOrigin = `${size / 2}px ${size / 2}px`;
      k.play(
        piece,
        [
          { transform: at(-10, size, -angle, 0.2), opacity: 0 },
          { transform: at(0, 0, 0, 1), opacity: 1, offset: 0.34 },
          {
            transform: at(up * 0.5, -up, angle * 0.15, 1),
            opacity: 1,
            offset: 0.78,
            easing: "ease-in",
          },
          {
            transform: at(up * 0.7, -up - 8, angle * 0.2, 0),
            opacity: 1,
          },
        ],
        { duration: 600, delay: i * 40 },
      );
    }
  },
  /* One rush: the lacing shoots across the page along the cut, both hard ends
   * in front, and is pulled out after them. */
  goal(k) {
    const c = colors();
    const { width } = k;
    const height = k.wide ? 150 : 92;
    const w = k.wide ? 24 : 15;
    const period = height * 1.62;
    const box = height + 26;
    const middle = Math.min(
      k.height * 0.72,
      Math.max(k.height * 0.22, k.from.y + k.from.height / 2),
    );
    const left = middle + (width * k.tan) / 2;
    const band = k.part({
      left: "0",
      top: px(left - box / 2),
      width: px(width),
      height: px(box),
      transform: "skewY(var(--cut))",
      transformOrigin: "0 50%",
    });
    drawing(
      k,
      `<path fill="${c.field}" d="M0 0H${width}V${box}H0z"/><g transform="translate(${f(-period * 0.14)} ${box / 2})">${lacing(width + period, height, w, c, period)}</g>`,
      band,
      width,
      box,
    );
    k.play(
      band,
      [
        {
          clipPath: `inset(-2px ${width}px -2px -2px)`,
          easing: "cubic-bezier(.3,.1,.3,1)",
        },
        { clipPath: "inset(-2px)", offset: 0.4 },
        {
          clipPath: "inset(-2px)",
          offset: 0.68,
          easing: "cubic-bezier(.5,0,.7,.5)",
        },
        { clipPath: `inset(-2px -2px -2px ${width + 2}px)` },
      ],
      { duration: 1060, easing: "linear" },
    );
    const far = width + 90;
    const lean = `rotate(${f(-Math.atan(k.tan))}rad)`;
    for (const side of [-1, 1]) {
      const end = k.part({
        left: "0",
        top: px(left + side * height * 0.2),
        transformOrigin: "0 0",
      });
      drawing(k, aglet(w, { ...c, crimp: c.field }), end, 1, 1);
      k.play(
        end,
        [
          { transform: `translate(0px,0px) ${lean}` },
          { transform: `translate(${far}px,${f(-far * k.tan)}px) ${lean}` },
        ],
        {
          duration: 424 * (far / width),
          easing: "cubic-bezier(.3,.1,.3,1)",
        },
      );
    }
  },
  /* The whole day: the lace is pulled tight over the page, and X's and O's come
   * down behind the heart. */
  win(k) {
    const c = colors();
    const { page, sheet } = board(k, c);
    const { width, height } = k;
    const r = Math.min(width * 0.47, height * 0.4);
    const w = r * 0.125;
    const middle = { x: width / 2, y: height * 0.46, r, width: w, turn: -0.05 };
    const tip = place(middle)(TIGHT.tip);
    k.play(page, [between(k, 0, 0), between(k, 0, 1)], { duration: 260 });
    const count = k.working ? 14 : 28;
    for (let i = 0; i < count; i++) {
      const size = (k.wide ? 44 : 30) + (i % 3) * (k.wide ? 14 : 9);
      const x = (((i * 61.8 + 9) % 100) / 100) * (width + 40) - 20;
      const y = -size - 20 - ((i * 7) % 11) * 26;
      const angle = i % 2 ? 0 : ((i * 37) % 36) - 18;
      const piece = sign(k, i, size, c, page);
      piece.style.transformOrigin = `${size / 2}px ${size / 2}px`;
      k.play(
        piece,
        [
          { transform: `translate(${f(x)}px,${y}px) rotate(${angle}deg)` },
          {
            transform: `translate(${f(x - 34)}px,${height + 30}px) rotate(${-angle}deg)`,
          },
        ],
        {
          duration: 1120 - (i % 5) * 60,
          delay: 320 + ((i * 5) % 7) * 34,
          easing: "cubic-bezier(.3,.3,.8,.9)",
        },
      );
    }
    page.appendChild(sheet);
    tie(
      k,
      sheet,
      {
        ...middle,
        from: [-40, tip[1] + r * 0.26],
        to: [Math.min(width - w * 3.2, tip[0] + r * 1.7), tip[1] + r * 0.12],
      },
      c,
      { run: 440, wait: 20, tight: 320 },
    );
    const foot = height + width * k.tan;
    k.play(
      page,
      [
        { clipPath: `polygon(0 0,100% 0,100% ${height}px,0 ${foot}px)` },
        {
          clipPath: `polygon(0 ${foot}px,100% ${height}px,100% ${height}px,0 ${foot}px)`,
        },
      ],
      { duration: 290, delay: 1500, easing: LEAVE, fill: "forwards" },
    );
  },
  /* The lacing rides the front of the cut. */
  change(k) {
    const c = colors();
    const height = k.wide ? 46 : 27;
    const w = k.wide ? 9 : 5.5;
    const box = height + 8;
    const lean = k.height * 0.09;
    const strip = k.part({ left: "0", top: "-20px" });
    drawing(
      k,
      `<path fill="${c.field}" d="M0 0H${box}V${k.height + 40}H0z"/><g transform="translate(${box / 2} 20) rotate(90)">${lacing(k.height + 60, height, w, c, height * 2.3)}</g>`,
      strip,
      box,
      k.height + 40,
    );
    k.play(
      strip,
      [
        { transform: `translateX(${k.width + lean}px) skewX(var(--cut))` },
        {
          transform: `translateX(${-height - lean - 20}px) skewX(var(--cut))`,
        },
      ],
      { easing: "cubic-bezier(.35,.2,.3,1)" },
    );
  },
  pose: { on: 1300, goal: 560, win: 1300 },
};
