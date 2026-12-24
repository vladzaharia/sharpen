import type { Moves, Tools } from "../stage";

/* Kraken Day: water only, and it always turns the same way. */
const NIGHT = "#022b3a";
const ICE = "#a6e0ea";
const FOAM = "#eefcfb";
const DEEP = "#000b10";
const ARMS = 5;
const SPREAD = (Math.PI * 2) / ARMS;
const K = 0.3;

type Point = readonly [x: number, y: number];
type Tones = readonly [string, string, string];

const bright = () => document.documentElement.dataset.wornScheme === "light";
const f = (value: number) => Math.round(value * 100) / 100;
const px = (value: number) => `${f(value)}px`;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const way = (points: Point[]) =>
  points.map(([x, y]) => `${f(x)} ${f(y)}`).join("L");
const steps = (n: number) => Array.from({ length: n + 1 }, (_, i) => i / n);
const inward = (t: number) => 1 - (1 - t) ** 2.2;
const outward = (t: number) => t ** 2.4;

/** A logarithmic spiral, running inward and clockwise. */
const spiral = (far: number, t: number, a: number): Point => {
  const r = far * Math.exp(-K * t);
  return [r * Math.cos(a + t), r * Math.sin(a + t)];
};
const pen = (one: Point[], other: Point[]) =>
  `M${way([...one, ...other.reverse()])}z`;

function arm(
  far: number,
  a: number,
  end: number,
  from: number,
  wide: number,
  grow: number,
) {
  const one: Point[] = [];
  const other: Point[] = [];
  for (let t = from; t <= end; t += 0.09) {
    const swell = Math.sin((Math.min(1, (t - from) / grow) * Math.PI) / 2);
    one.push(spiral(far, t, a));
    other.push(spiral(far, t, a + wide * swell));
  }
  return pen(one, other);
}

/** The whole whirlpool round its own middle: water, deeper water and foam. */
function pool(far: number, hole: number): Tones {
  const end = Math.log(far / hole) / K;
  let [water, deep, foam] = ["", "", ""];
  for (let i = 0; i < ARMS; i++) {
    const a = i * SPREAD + 0.2;
    water += arm(far, a, end, 0, SPREAD * 0.56, 1.5);
    deep += arm(far, a, end, (i % 2) * 0.12, SPREAD * 0.32, 2.1);
    foam += arm(far, a - 0.015, end, (i % 3) * 0.16, SPREAD * 0.13, 2.4);
  }
  return [water, deep, foam];
}

/** The hole breaks where the arms run in: five crests, all the same way round. */
const rim = (r: number, turn: number): Point[] =>
  Array.from({ length: ARMS * 14 }, (_, j) => {
    const u = (j % 14) / 14;
    const a = (Math.floor(j / 14) + u) * SPREAD + turn;
    const dent =
      u < 0.12
        ? mix(Math.exp(-K * SPREAD * 0.95), 1, u / 0.12)
        : Math.exp(-K * SPREAD * ((u - 0.12) / 0.88) * 0.95);
    const d = r * mix(1, dent, 0.6);
    return [d * Math.cos(a), d * Math.sin(a)];
  });

const sheet = (width: number, height: number, inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${f(width)}" height="${f(height)}">${inner}</svg>`;
const fill = (color: string, d: string) => `<path fill="${color}" d="${d}"/>`;

type Middle = { x: number; y: number; q: number; deep: number };

/** A disc that lies in perspective on the page, ready to be turned. */
function flat(k: Tools, o: Middle, inner: string, inside?: Element) {
  const lies = k.part(
    {
      left: "0",
      top: "0",
      transformOrigin: "0 0",
      transform: `matrix(1,${f(-k.tan * 100) / 100},0,${o.q},${f(o.x)},${f(o.y)})`,
    },
    inside,
  );
  const disc = k.part({ left: "0", top: "0", transformOrigin: "0 0" }, lies);
  k.draw(sheet(2, 2, inner), disc);
  return disc;
}

/** The sea over the whole page, the deep in its middle, foam round the hole. */
function sea(k: Tools, o: Middle, close: number) {
  const light = bright();
  const t = light
    ? { ground: "#4fb0c6", water: ICE, deep: "#127490", foam: "#ffffff" }
    : { ground: "#07495e", water: NIGHT, deep: "#11708b", foam: FOAM };
  const far =
    Math.hypot(
      Math.max(o.x, k.width - o.x),
      Math.max(o.y, k.height - o.y) / o.q,
    ) * 1.25;
  const [water, deep, foam] = pool(far * 1.35, o.deep * 0.8);
  const line = k.wide ? 17 : 10;
  // What is left of the page in the hole goes dark before the hole is small.
  k.play(
    k.part({ inset: "0", background: DEEP }),
    [
      { opacity: 0 },
      { opacity: 0, offset: 0.35 },
      { opacity: 1, offset: 0.7 },
      { opacity: 1 },
    ],
    { duration: close },
  );
  const page = k.part({ inset: "0", background: t.ground });
  const disc = flat(
    k,
    o,
    `${fill(t.water, water)}${fill(t.deep, deep)}${fill(t.foam, foam)}<path fill="${DEEP}" stroke="${t.foam}" stroke-width="${line * 2}" paint-order="stroke" stroke-linejoin="round" d="M${way(rim(o.deep, 0.3))}z"/>`,
    page,
  );
  const edge = k.part({ inset: "0", background: t.foam });
  return { far, t, page, edge, line, disc };
}

/** The hole goes from one width to another while it turns; its foam is cut from
 * the same line and keeps its thickness. */
function pull(
  k: Tools,
  o: Middle,
  s: ReturnType<typeof sea>,
  [r0, r1]: Point,
  [a0, a1]: Point,
  ease: (t: number) => number,
  timing: KeyframeAnimationOptions,
) {
  const hole = (r: number, turn: number) => {
    const points = rim(Math.max(r, 0.01), turn).map(
      ([x, y]) => `${px(o.x + x)} ${px(o.y + o.q * y - k.tan * x)}`,
    );
    return `${points.join(",")},${points[0]}`;
  };
  const times = steps(16);
  const at = (t: number) => [mix(r0, r1, ease(t)), mix(a0, a1, t)] as const;
  const linear = { ...timing, easing: "linear" };
  k.play(
    s.page,
    times.map((offset) => {
      const [r, a] = at(offset);
      return {
        offset,
        clipPath: `polygon(evenodd,-9px -9px,calc(100% + 9px) -9px,calc(100% + 9px) calc(100% + 9px),-9px calc(100% + 9px),-9px -9px,${hole(r, a)},-9px -9px)`,
      };
    }),
    linear,
  );
  k.play(
    s.edge,
    times.map((offset) => {
      const [r, a] = at(offset);
      const foam = Math.min(
        s.line,
        r * 0.3,
        r0 > r1 ? Math.max(0, r - o.deep * 0.8) * 0.3 : s.line,
      );
      return {
        offset,
        clipPath: `polygon(evenodd,${hole(r + foam, a)},${hole(r - Math.min(1, foam), a)})`,
      };
    }),
    linear,
  );
}

/** A cut wave, foot on zero: a long back, a lip that falls over, a hollow. */
function breaker(
  w: number,
  h: number,
  [foam, body, low]: Tones,
  under: number,
) {
  const d = (path: string) =>
    path.replace(
      /(-?[\d.]+),(-?[\d.]+)/g,
      (_, x, y) => `${f(x * w)} ${f(-y * h)}`,
    );
  const foot = (a: number, b: number) => d(`L${b},${-under} ${a},${-under}z`);
  return [
    fill(
      foam,
      d(
        "M0,0C.3,.02 .42,.45 .56,.8C.64,1 .86,1.06 .97,.7C.88,.86 .76,.84 .735,.62C.7,.36 .8,.08 1.02,0",
      ) + foot(0, 1.02),
    ),
    fill(
      body,
      d(
        "M.03,0C.32,.02 .44,.43 .575,.75C.65,.93 .8,.95 .9,.84C.8,.86 .715,.78 .7,.6C.67,.34 .77,.07 .97,0",
      ) + foot(0.03, 0.97),
    ),
    fill(
      low,
      d("M.4,0C.54,.1 .58,.35 .65,.62C.625,.35 .65,.1 .78,0") + foot(0.4, 0.78),
    ),
    fill(
      foam,
      d("M.2,0C.42,.06 .5,.42 .6,.7C.5,.36 .46,.05 .27,0") + foot(0.2, 0.27),
    ),
  ].join("");
}

const piece = (k: Tools) => k.part({ left: "0", top: "0" });

/** The water closes over the page and turns, the sentence stands in the deep,
 * then the page rises from the middle and pushes the water out. */
function on(k: Tools) {
  const o = {
    x: k.width / 2,
    y: k.height * 0.47,
    q: 0.74,
    deep: Math.min(k.width * 0.56, k.height * 0.5),
  };
  const s = sea(k, o, 480);
  k.play(
    s.disc,
    [
      { transform: "rotate(0deg) scale(1.3)" },
      { transform: "rotate(100deg) scale(1)" },
    ],
    { duration: 1960, easing: "cubic-bezier(.45,0,.2,1)" },
  );
  pull(k, o, s, [s.far * 1.1, 0], [0, 2.2], inward, { duration: 480 });
  const long = o.deep * 1.16;
  ["Don’t look", "under the ice"].forEach((text, i) => {
    const size = long / (i ? 5.3 : 4.1);
    const line = k.part(
      {
        left: px(o.x - long / 2),
        top: px(o.y - long * 0.22 + i * long * 0.22),
        // Sized, or the cut below measures an empty box and hides the word.
        width: px(long),
        height: px(size),
      },
      s.page,
    );
    const drawing = k.draw(
      sheet(
        long,
        size,
        `<text y="${f(size * 0.82)}" textLength="${f(long)}" lengthAdjust="spacingAndGlyphs" fill="${FOAM}">${text}</text>`,
      ),
      line,
    );
    Object.assign(drawing.style, {
      font: `900 ${px(size)}/1 var(--heading)`,
      fontStretch: "62%",
    });
    k.play(
      line,
      [
        {
          transform: "translateY(60%) scale(.8)",
          clipPath: "inset(-10% -5% 112% -5%)",
        },
        { transform: "none", clipPath: "inset(-10% -5% -40% -5%)" },
      ],
      { duration: 300, delay: 300 + i * 80, easing: k.settle },
    );
  });
  pull(k, o, s, [0, s.far * 1.1], [2.2, 4.2], outward, {
    duration: 470,
    delay: 1490,
    fill: "forwards",
  });
}

/** A few low waves run off the button, one behind the other, along the cut. */
function comeIn(k: Tools) {
  const n = k.working ? 3 : 6;
  const w = Math.min(128, Math.max(76, k.from.width * 0.78));
  const h = w * 0.42;
  const tones: Tones = bright()
    ? ["#ffffff", NIGHT, "#127490"]
    : [FOAM, "#11708b", ICE];
  const x0 = k.from.x + k.from.width / 2;
  const y0 = k.from.y;
  for (let i = 0; i < n; i++) {
    const wave = piece(k);
    k.draw(sheet(w, 1, breaker(w, h, tones, 0)), wave);
    const tall = 1 - i * 0.09;
    const to = (dx: number, up: number) => {
      const x = x0 - w * 0.12 + i * w * 0.86 + dx;
      return `translate(${px(x)},${px(y0 + 1 - (x + w / 2 - x0) * k.tan)}) scale(${f(tall)},${f(Math.max(0.01, up * tall))})`;
    };
    wave.style.transformOrigin = "0 0";
    k.play(
      wave,
      [
        { transform: to(-w * 0.35, 0) },
        { transform: to(0, 1.1), offset: 0.38, easing: "linear" },
        { transform: to(w * 0.3, 1), offset: 0.68, easing: "ease-in" },
        { transform: to(w * 0.6, 0) },
      ],
      { duration: 520, delay: i * (360 / n) },
    );
  }
}

/** One breaker goes over the page along the cut, with two more in its back. */
function goal(k: Tools) {
  const n = k.working ? 2 : 3;
  const long = k.wide ? k.width * 0.95 : k.width * 2;
  const tones: Tones[] = bright()
    ? [
        ["#ffffff", "#127490", ICE],
        [ICE, ICE, ICE],
        ["#4fb0c6", "#4fb0c6", "#4fb0c6"],
      ]
    : [
        [FOAM, "#11708b", ICE],
        ["#11708b", "#11708b", "#11708b"],
        ["#07495e", "#07495e", "#07495e"],
      ];
  tones.slice(0, n).forEach((tone, i) => {
    const tall = k.height * (k.wide ? 1.08 : 1) * (1 - i * 0.2);
    const wave = piece(k);
    k.draw(sheet(long, 1, breaker(long, tall, tone, 0.4)), wave);
    const at = (x: number) =>
      `translate(${px(x)},${px(k.height * 1.02 - (x - k.width) * k.tan)})`;
    k.play(
      wave,
      [{ transform: at(-long * 1.03) }, { transform: at(k.width + 9) }],
      {
        duration: 860,
        delay: i * 105,
        easing: "cubic-bezier(.25,.3,.6,.85)",
      },
    );
  });
}

/** What the puck leaves behind it: a long point, on the way it came. */
function tail(r: number) {
  const one: Point[] = [];
  const other: Point[] = [];
  for (let i = 0; i <= 16; i++) {
    const u = i / 16;
    const a = -1.9 * u;
    const q = r * Math.exp(0.19 * u);
    const w = r * 0.1 * (1 - u);
    one.push([(q + w) * Math.cos(a), (q + w) * Math.sin(a)]);
    other.push([(q - w) * Math.cos(a), (q - w) * Math.sin(a)]);
  }
  return pen(one, other);
}

/** The whole page is the whirlpool. A puck goes round, closer each time, and
 * down. The water spits, and the page is back. */
function win(k: Tools) {
  const o = {
    x: k.width * 0.5,
    y: k.height * 0.47,
    q: 0.74,
    deep: Math.min(k.width * 0.15, k.height * 0.12),
  };
  const s = sea(k, o, 330);
  const far = Math.min(k.width * 0.47, k.height * 0.5);
  const r = k.wide ? 58 : 36;
  const wait = 170;
  const run = 900;
  k.play(
    s.disc,
    [
      { transform: "rotate(0deg) scale(1.35)" },
      { transform: "rotate(90deg) scale(1)" },
    ],
    { duration: 1760, easing: "cubic-bezier(.45,0,.2,1)" },
  );
  pull(k, o, s, [s.far * 1.1, 0], [0, 1.8], inward, { duration: 330 });
  const times = steps(40);
  const turn = (t: number) => -2.5 + 10.4 * t ** 1.35;
  const wide = (t: number) => far * (1 - t ** 1.7) + 0.02 * far;
  const wake = flat(k, o, fill(s.t.foam, tail(100)));
  const behind = { duration: run, delay: wait };
  k.play(
    wake,
    times.map((t) => ({
      offset: t,
      transform: `rotate(${f(turn(t))}rad) scale(${f(wide(t) / 100)})`,
    })),
    behind,
  );
  k.play(
    wake.parentElement as Element,
    [{ opacity: 1 }, { opacity: 1, offset: 0.92 }, { opacity: 0 }],
    behind,
  );
  const puck = piece(k);
  k.draw(
    sheet(
      2,
      2,
      `<path fill="#3a5561" d="M${-r} 0V${f(r * 0.42)}A${r} ${f(r * 0.56)} 0 0 0 ${r} ${f(r * 0.42)}V0z"/><ellipse rx="${r}" ry="${f(r * 0.56)}" fill="#000"/>`,
    ),
    puck,
  );
  puck.style.transformOrigin = "0 0";
  k.play(
    puck,
    times.map((t) => {
      const a = turn(t);
      const d = wide(t);
      const down = Math.max(0, (t - 0.88) / 0.12);
      const small = 0.42 + 0.58 * (d / far);
      return {
        offset: t,
        transform: `translate(${px(o.x + d * Math.cos(a))},${px(o.y + o.q * d * Math.sin(a) - k.tan * d * Math.cos(a) - r * 0.3 + down * r * 0.9)}) rotate(${f(-8 + 16 * Math.sin(a))}deg) scale(${f(small * (1 - down * 0.99))})`,
      };
    }),
    behind,
  );
  const n = k.working ? 7 : 16;
  for (let i = 0; i < n; i++) {
    const drop = piece(k);
    const color = i % 3 ? s.t.foam : bright() ? NIGHT : "#96d3df";
    k.draw(
      sheet(
        2,
        2,
        fill(color, "M0-13C2-5 8-1 8 5A8 8 0 0 1-8 5C-8-1-2-5 0-13z"),
      ),
      drop,
    );
    drop.style.transformOrigin = "0 0";
    const u = (i + 0.5) / n - 0.5;
    const x = u * k.width * (k.wide ? 0.6 : 1.1);
    const up = k.height * (0.2 + 0.2 * (1 - 4 * u * u) + (i % 3) * 0.05);
    const z = (k.wide ? 1.7 : 1.1) * (0.7 + (i % 4) * 0.2);
    const to = (dx: number, dy: number, angle: number, size: number) =>
      `translate(${px(o.x + dx)},${px(o.y + dy)}) rotate(${f(angle)}deg) scale(${f(size)})`;
    k.play(
      drop,
      [
        {
          transform: to(0, 0, u * 50, 0),
          easing: "cubic-bezier(.1,.6,.4,1)",
        },
        {
          transform: to(x * 0.6, -up, u * 60, z),
          offset: 0.48,
          easing: "cubic-bezier(.6,0,.9,.6)",
        },
        { transform: to(x, k.height * 0.62, 180 - u * 60, z) },
      ],
      { duration: 640, delay: wait + run - 40 + (i % 4) * 25 },
    );
  }
  pull(k, o, s, [0, s.far * 1.1], [1.8, 3.9], outward, {
    duration: 470,
    delay: 1290,
    fill: "forwards",
  });
}

/** Crests ride the front of the cut. */
function change(k: Tools) {
  const lean = k.height * k.tan;
  const w = k.wide ? 30 : 17;
  const n = Math.ceil(k.height / (k.wide ? 104 : 70));
  const h = k.height / n;
  const front = (x: number, d: number) => {
    let path = `M${f(lean + x)} 0`;
    for (let i = 0; i < n; i++) {
      const across = (v: number) => f(lean * (1 - (i + v) / n) + x);
      const down = (v: number) => f((i + v) * h);
      path += `C${f(across(0.2) - d * 0.1)} ${down(0.25)} ${f(across(0.4) - d * 0.3)} ${down(0.45)} ${f(across(0.62) - d)} ${down(0.62)}C${f(across(0.7) - d * 0.3)} ${down(0.68)} ${across(0.8)} ${down(0.8)} ${across(1)} ${down(1)}`;
    }
    return path;
  };
  const rows: [string, number][] = bright()
    ? [
        ["#ffffff", 0],
        [NIGHT, 0.45],
        ["#127490", 1.7],
        [ICE, 2.9],
      ]
    : [
        [FOAM, 0],
        ["#11708b", 0.45],
        [ICE, 1.7],
        [NIGHT, 2.9],
      ];
  const long = w * 4.4;
  const crests = piece(k);
  k.draw(
    sheet(
      long + lean,
      k.height,
      rows
        .map(([color, x], i) =>
          fill(
            color,
            `${front(x * w, w * 1.1)}H${f(long - 6 + i * 2)}L${f(long + lean - 6 + i * 2)} 0z`,
          ),
        )
        .join(""),
    ),
    crests,
  );
  k.play(
    crests,
    [
      { transform: `translateX(${px(k.width + w)})` },
      { transform: `translateX(${px(-long - lean)})` },
    ],
    { duration: 300, easing: "cubic-bezier(.35,.2,.3,1)" },
  );
}

export const moves: Moves = {
  on,
  in: comeIn,
  goal,
  win,
  change,
  pose: { on: 1200, goal: 250, win: 620 },
};
