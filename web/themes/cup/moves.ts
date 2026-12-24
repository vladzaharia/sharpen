import type { Moves, Tools } from "../stage";

/* Stanley Cup: the cup itself, in silver. Drawn level from measured
 * photographs: one unit is a hundredth of the barrel's width, and the whole is
 * 104 by 245. Flat tones with hard edges; the light follows the outline. A win
 * cuts the club's name into the one blank band of the barrel. */

/** Five tones of silver from white to nearly black, and `e`, the outermost
 * edge, which always parts the cup from its field. */
type Tone = "w" | "l" | "m" | "d" | "k" | "e";
type Tones = Record<Tone, string>;

const bright = () => document.documentElement.dataset.wornScheme === "light";
const tones = (): Tones => ({
  w: "#ffffff",
  l: "#dce3e8",
  m: "#a9b5bf",
  d: "#66737e",
  k: "#1f282f",
  e: bright() ? "#1f282f" : "#8a97a2",
});
const field = () =>
  bright()
    ? ["#b4bfc8", "#d5dde3", "#f1f4f6"]
    : ["#1b242b", "#27333c", "#34434e"];

const f = (value: number) => Math.round(value * 100) / 100;
const px = (value: number) => `${f(value)}px`;
const sin = (angle: number) => Math.sin((angle * Math.PI) / 180);
const cos = (angle: number) => Math.cos((angle * Math.PI) / 180);

type Kind = "bowl" | "band" | "ring";
/** A right half, from the lip down: its outline, and for a straight piece
 * where it starts, how tall and how wide it is. */
type Piece = { d: string; kind: Kind; y: number; h: number; r: number };
const shaped = (d: string, kind: Kind): Piece => ({
  d,
  kind,
  y: -1,
  h: 0,
  r: 0,
});
const ring = (y: number, h: number, r: number): Piece => ({
  d: `M0 ${y}H${r - 0.9}Q${r + 0.9} ${y + h / 2} ${r - 0.9} ${y + h}H0z`,
  kind: "ring",
  y,
  h,
  r,
});
const band = (y: number, h: number, r: number): Piece => ({
  d: `M0 ${y}H${r}V${y + h}H0z`,
  kind: "band",
  y,
  h,
  r,
});
const PARTS: Piece[] = [
  shaped("M0 4H38C38.3 14 37.5 24 33 30.5C29 36 22 40 15.5 42H0z", "bowl"),
  ring(0, 4, 40),
  shaped("M0 41.5H15.5C12.6 44 12.6 47 16 50H0z", "band"),
  ring(50, 5, 22.5),
  band(55, 11, 21.5),
  ring(66, 4.5, 26),
  band(70.5, 11.5, 24.5),
  ring(82, 2.5, 26),
  shaped("M0 84.5H26.5C29 86 30 87.5 30 89.5H0z", "ring"),
  band(89.5, 11.5, 29),
  ring(101, 2.5, 30.5),
  shaped("M0 103.5H30C33.5 105.5 35.5 108 35.5 112H0z", "band"),
  ring(112, 2.5, 37),
  shaped("M0 114.5H37C45 115.5 50 118.5 50 124H0z", "band"),
  ring(124, 3, 51),
  band(127, 20, 50),
  ring(147, 2.5, 51),
  band(149.5, 21, 50),
  ring(170.5, 2.5, 51),
  band(173, 21, 50),
  ring(194, 2.5, 51),
  band(196.5, 21, 50),
  ring(217.5, 2.5, 51),
  band(220, 19.5, 50),
  shaped("M0 239.5H50.5C51 241.5 52.5 242.5 52.5 245H0z", "ring"),
];

/** Light on a turned thing: hard bands, from the edge in, left and right. */
type Light = [number, Tone][];
const LIGHT: Record<Kind | "name", [Light, Light]> = {
  bowl: [
    [
      [1, "e"],
      [0.95, "l"],
      [0.8, "m"],
      [0.62, "l"],
      [0.3, "w"],
    ],
    [
      [1, "e"],
      [0.95, "d"],
      [0.84, "k"],
      [0.66, "d"],
      [0.44, "m"],
      [0.24, "l"],
    ],
  ],
  band: [
    [
      [1, "e"],
      [0.95, "l"],
      [0.8, "m"],
      [0.62, "d"],
      [0.5, "m"],
      [0.36, "l"],
      [0.12, "w"],
    ],
    [
      [1, "e"],
      [0.95, "m"],
      [0.88, "k"],
      [0.72, "d"],
      [0.46, "m"],
      [0.3, "l"],
      [0.14, "w"],
    ],
  ],
  ring: [
    [
      [1, "e"],
      [0.95, "w"],
      [0.76, "l"],
      [0.5, "w"],
    ],
    [
      [1, "e"],
      [0.95, "l"],
      [0.86, "d"],
      [0.66, "m"],
      [0.44, "l"],
      [0.24, "w"],
    ],
  ],
  name: [
    [
      [1, "e"],
      [0.95, "l"],
      [0.7, "w"],
    ],
    [
      [1, "e"],
      [0.95, "m"],
      [0.86, "l"],
      [0.5, "w"],
    ],
  ],
};

function lit({ d }: Piece, kind: Kind | "name", c: Tones) {
  const halves = LIGHT[kind]
    .map((list, i) =>
      list
        .map(
          ([x, tone]) =>
            `<path fill="${c[tone]}" transform="scale(${f(x * (i ? 1 : -1))} 1)" d="${d}"/>`,
        )
        .join(""),
    )
    .join("");
  // The streak also closes the joint of the two halves.
  const from = d.match(/^M0 ([\d.]+)/)?.[1];
  const to = d.match(/([\d.]+)H0z$/)?.[1];
  return `${halves}<path fill="${c.w}" d="M-1.5 ${from}H1.5V${to}H-1.5z"/>`;
}

/** The bowl's flutes, turning as they go down. */
function flutes(c: Tones) {
  let drawn = "";
  for (let a = -84; a <= 70; a += 14) {
    const x1 = f(37.4 * sin(a));
    const x2 = f(17 * sin(a + 22));
    const w = f(Math.max(1.3, 4.2 * cos(a)));
    const y = f(19 + 2.5 * Math.abs(sin(a * 3)));
    drawn += `<path fill="${c.k}" d="M${x1} ${y}C${f(x1 + w)} ${y + 1} ${f(x1 * 0.98 + w * 0.8)} 30 ${f(x2 + w * 0.5)} 41.2H${f(x2 - w * 0.1)}C${f(x1 * 0.9 + w * 0.1)} 33 ${f(x1 - w * 0.5)} 25 ${x1} ${y}z"/><path fill="${c.w}" d="M${f(x1 - w * 0.6)} ${y + 2}C${f(x1 - w * 0.5)} 27 ${f(x1 * 0.9)} 34 ${f(x2 - w * 0.3)} 41H${f(x2 - w * 0.75)}C${f(x1 * 0.86 - w * 0.4)} 34 ${f(x1 - w * 0.9)} 27 ${f(x1 - w * 0.6)} ${y + 2}z"/>`;
  }
  return drawn;
}

/** Names nobody can read: rows of cut lines in three columns, narrower
 * towards the sides. */
function rows({ y, h, r }: Piece, c: Tones) {
  let d = "";
  let n = 0;
  for (const [a, b] of [
    [-66, -30],
    [-20, 16],
    [26, 57],
  ] as const)
    for (let q = y + 3.6; q < y + h - 2.4; q += 3.4) {
      const short = [0, 7, 3, 11, 5][n++ % 5] ?? 0;
      const x = f(r * sin(a));
      d += `M${x} ${f(q)}H${f(r * sin(b - short))}v1.1H${x}z`;
    }
  return `<path fill="${c.k}" d="${d}"/>`;
}

/** The whole cup. `name` is where the blank band starts; the rows of the big
 * bands then sit each in a window of its own and turn past. */
function cup(c: Tones, name: number) {
  return PARTS.map((part) => {
    const { kind, y, h, r } = part;
    const metal = lit(part, y === name ? "name" : kind, c);
    if (kind === "bowl") return metal + flutes(c);
    if (kind === "ring" && h)
      return `${metal}<path fill="${c.k}" d="M${-r + 1.2} ${f(y + h - 0.7)}H${r - 1.2}v0.9H${-r + 1.2}z"/>`;
    if (h <= 12) return metal;
    const next =
      y === name ? "" : `<g transform="translate(104 0)">${rows(part, c)}</g>`;
    return `${metal}<svg x="${1 - r}" y="${y}" width="${2 * r - 2}" height="${h}" viewBox="${1 - r} ${y} ${2 * r - 2} ${h}"><g data-turn>${rows(part, c)}${next}</g></svg>`;
  }).join("");
}

const svg = (w: number, h: number, inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${f(w)}" height="${f(h)}" viewBox="0 0 ${f(w)} ${f(h)}" preserveAspectRatio="none">${inner}</svg>`;

/** A piece as large as the page, so that a cut measures the page. */
const board = (k: Tools, inside?: Element) =>
  k.part(
    { left: "0", top: "0", width: px(k.width), height: px(k.height) },
    inside,
  );

const at = (
  parent: Element,
  tag: "div" | "b" | "i",
  style: Partial<CSSStyleDeclaration>,
) => {
  const node = document.createElement(tag);
  Object.assign(node.style, { position: "absolute", ...style });
  parent.appendChild(node);
  return node;
};

/** The metal: one band of the barrel as large as the page, laid on the cut,
 * between two rings. `y1`, `y2`: where the band begins and ends in the middle of
 * the page. */
const LAMP: [number, Tone][] = [
  [0, "d"],
  [0.03, "m"],
  [0.13, "l"],
  [0.3, "w"],
  [0.47, "l"],
  [0.66, "m"],
  [0.72, "l"],
  [0.86, "m"],
  [0.93, "d"],
  [0.965, "k"],
  [0.985, "d"],
];
const COLUMNS = [
  [0.05, 0.3],
  [0.36, 0.63],
  [0.69, 0.92],
] as const;
const SHORT = [0, 0.2, 0.08, 0.3, 0.14];

function metal(k: Tools, y1: number, y2: number, cut: boolean, more = "") {
  const c = tones();
  const { width: W, height: H, tan } = k;
  const r = k.wide ? 22 : 14;
  const far = H + W * tan;
  const box = (x: number, y: number, w: number, h: number, tone: Tone) =>
    `<path fill="${c[tone]}" d="M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}z"/>`;
  const lamp = LAMP.map(([x, tone], i) =>
    box(x * W, -far, ((LAMP[i + 1]?.[0] ?? 1) - x) * W + 1, 3 * far, tone),
  ).join("");
  const hoop = (y: number) =>
    box(0, y, W, r, "l") +
    box(W * 0.13, y, W * 0.34, r, "w") +
    box(W * 0.86, y, W * 0.14, r, "d") +
    box(0, y - 2, W, 2.5, "k") +
    box(0, y + r - 1, W, 2.5, "k");
  const pitch = k.wide ? 42 : 25;
  const names = (from: number, to: number) => {
    let d = "";
    let n = 0;
    for (let y = from; y < to; y += pitch)
      for (const [a, b] of COLUMNS)
        d += `M${f(a * W)} ${f(y)}h${f((b - a) * W * (1 - (SHORT[n++ % 5] ?? 0)))}v${k.wide ? 11 : 7}H${f(a * W)}z`;
    return `<path fill="${c.k}" d="${d}"/>`;
  };
  const lines = cut
    ? names(y1 - r - pitch * Math.ceil(far / pitch), y1 - r - 14) +
      names(y2 + r + 16, far + W * tan)
    : "";
  return svg(
    W,
    H,
    `<g transform="matrix(1 ${-tan} 0 1 0 ${f((W * tan) / 2)})">${lamp}${hoop(y1 - r)}${hoop(y2)}${lines}${more}</g>`,
  );
}

/** A front of light: a slanted bar, white with a dark hair on each side. */
const LEAN = 0.327;
function bar(k: Tools, w: number) {
  const l = k.height * LEAN;
  const H = k.height;
  const piece = k.part({ left: px(-w / 2 - l / 2), top: "0" });
  k.draw(
    svg(
      w + l,
      H,
      `<path fill="#fff" d="M${f(l)} 0h${w}L${w} ${H}H0z"/><path fill="#1f282f" d="M${f(l + w)} 0h2.5L${w + 2.5} ${H}h-2.5zM${f(l - 2.5)} 0h2.5L0 ${H}h-2.5z"/>`,
    ),
    piece,
  );
  return piece;
}
const front = (k: Tools, x: number) =>
  `polygon(-400px 0,${px(x + (k.height * LEAN) / 2)} 0,${px(x - (k.height * LEAN) / 2)} 100%,-400px 100%)`;
/** What was laid comes on from the left behind a front of light. */
function lay(k: Tools, piece: Element, duration: number) {
  const run = (k.height * LEAN) / 2 + 30;
  k.play(
    piece,
    [{ clipPath: front(k, -run) }, { clipPath: front(k, k.width + run) }],
    { duration, easing: "cubic-bezier(.35,.1,.3,1)" },
  );
}

/** The metal opens along the slant, and the page stands between two bars. */
function open(k: Tools, piece: Element, delay: number, duration: number) {
  const l = (k.height * LEAN) / 2;
  const far = k.width / 2 + l + 30;
  const hole = (half: number) => {
    const a = k.width / 2 - half;
    const b = k.width / 2 + half;
    return `polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,${px(a + l)} 0,${px(b + l)} 0,${px(b - l)} 100%,${px(a - l)} 100%,${px(a + l)} 0)`;
  };
  const timing = { duration, delay, easing: "cubic-bezier(.5,0,.6,1)" };
  k.play(piece, [{ clipPath: hole(0) }, { clipPath: hole(far) }], {
    ...timing,
    fill: "forwards",
  });
  for (const side of [-1, 1]) {
    const edge = bar(k, k.wide ? 26 : 14);
    edge.style.opacity = "0";
    k.play(
      edge,
      [
        { transform: `translateX(${px(k.width / 2)})`, opacity: 1 },
        {
          transform: `translateX(${px(k.width / 2 + side * far)})`,
          opacity: 1,
        },
      ],
      { ...timing, fill: "none" },
    );
  }
}

/** Words cut into metal: black, their lower edge takes the light. */
function word(parent: Element, text: string, size: number, top: number) {
  const b = at(parent, "b", {
    display: "block",
    left: "0",
    right: "0",
    top: px(top),
    width: "max-content",
    margin: "auto",
    fontFamily: "var(--heading)",
    fontWeight: "900",
    fontStretch: "62%",
    fontSize: px(size),
    lineHeight: ".86",
    letterSpacing: "-0.005em",
    whiteSpace: "nowrap",
    color: "#0b1013",
    textShadow: "0.012em 0.03em 0 #fff",
  });
  b.textContent = text;
  b.dir = "auto";
  return b;
}

const RTL = /[\u0590-\u08FF\uFB1D-\uFEFC]/;
/** Cuts lines one letter after the other: the cover jumps from letter to
 * letter, and a chip of light stands where the cut is. */
function engrave(
  k: Tools,
  lines: HTMLElement[],
  delay: number,
  duration: number,
) {
  const measured = lines.map((line) => {
    const box = line.getBoundingClientRect();
    const rtl = RTL.test(line.textContent ?? "");
    const range = document.createRange();
    const ends = new Set<number>();
    const text = line.firstChild as Text;
    for (let i = 0; i < text.length; i++) {
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      for (const q of range.getClientRects())
        if (q.width)
          ends.add(Math.round(rtl ? box.right - q.left : q.right - box.left));
    }
    return { line, box, rtl, ends: [...ends].sort((x, y) => x - y) };
  });
  const total = measured.reduce((n, l) => n + l.ends.length, 0) || 1;
  let start = delay;
  for (const { line, box, rtl, ends } of measured) {
    const long = (duration * ends.length) / total;
    const cover = (x: number) => {
      const rest = px(box.width - x);
      return rtl
        ? `inset(-20% -9% -20% ${rest})`
        : `inset(-20% ${rest} -20% -9%)`;
    };
    const stops = [0, ...ends];
    stops[stops.length - 1] = box.width * 1.09;
    const frames = (make: (x: number) => Keyframe) =>
      stops.map((x, i) => ({
        ...make(x),
        offset: i / Math.max(1, stops.length - 1),
        easing: "step-end",
      }));
    k.play(
      line,
      frames((x) => ({ clipPath: cover(x) })),
      { duration: long, delay: start, easing: "linear" },
    );
    const h = line.offsetHeight;
    const chip = at(line.parentElement as Element, "i", {
      left: px(line.offsetLeft),
      top: px(line.offsetTop - h * 0.06),
      width: px(h * 0.09),
      height: px(h * 1.1),
      background: "#fff",
      opacity: "0",
      clipPath: "polygon(60% 0,100% 0,40% 100%,0 100%)",
    });
    k.play(
      chip,
      frames((x) => ({
        transform: `translateX(${px(rtl ? box.width - x : x)})`,
        opacity: 1,
      })),
      { duration: long, delay: start, easing: "linear", fill: "none" },
    );
    start += long;
  }
}

/** Light runs over the metal and leaves it polished; the sentence is cut into
 * the one blank band; the page stands in its reflection. */
function on(k: Tools) {
  const words = k.wide
    ? ["Room for one", "more name"]
    : ["Room for", "one more", "name"];
  const size = k.wide
    ? Math.min(k.width * 0.17, k.height * 0.27)
    : Math.min(k.width * 0.255, k.height * 0.17);
  const tall = words.length * size * 0.84;
  const pad = size * 0.34;
  const y1 = k.height / 2 - tall / 2 - pad;
  const page = board(k);
  k.draw(metal(k, y1, k.height / 2 + tall / 2 + pad, true), page);
  lay(k, page, 460);
  const l = k.height * LEAN * 0.5 + 30;
  k.play(
    bar(k, k.wide ? 60 : 34),
    [
      { transform: `translateX(${px(-l)})` },
      { transform: `translateX(${px(k.width + l)})` },
    ],
    { duration: 460, easing: "cubic-bezier(.35,.1,.3,1)" },
  );
  const text = at(page, "div", {
    left: "0",
    top: px(y1 + pad),
    width: px(k.width),
    transform: "skewY(var(--cut))",
    transformOrigin: "50% 0",
    fontStyle: "normal",
  });
  engrave(
    k,
    words.map((line, i) => word(text, line, size, i * size * 0.84)),
    400,
    440,
  );
  open(k, page, 1480, 480);
}

/** The answer is engraved: a bright line along the button's edge, and the cut
 * silver lifts off it in a short row. */
function comeIn(k: Tools) {
  const light = bright();
  const n = k.working ? 5 : 9;
  const w = k.from.width || 160;
  const base = k.from.y;
  const edge = k.part({
    left: px(k.from.x),
    top: px(base - 1.5),
    width: px(w),
    height: "3px",
    background: light ? "#0b1013" : "#fff",
    transformOrigin: "0 50%",
  });
  k.play(
    edge,
    [
      { transform: "scaleX(0)", opacity: 1, easing: k.settle },
      { transform: "none", opacity: 1, offset: 0.42 },
      { transform: "none", opacity: 1, offset: 0.72 },
      { transform: "none", opacity: 0 },
    ],
    { duration: 760, easing: "linear" },
  );
  for (let i = 0; i < n; i++) {
    const long = [17, 12, 19, 14, 18, 12, 19, 13, 16][i] ?? 14;
    const x = k.from.x + (w * (i + 0.3)) / n;
    const up = 1 + ((i * 7) % 3);
    const a = -26 - ((i * 13) % 17);
    const to = (dx: number, dy: number, r: number, s = 1) =>
      `translate(${px(x + dx)},${px(base - 9 + dy)}) rotate(${r}deg) scaleX(${s})`;
    const piece = k.part({ left: "0", top: "0", transformOrigin: "0 100%" });
    k.draw(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${long}" height="6" viewBox="0 0 38 10" preserveAspectRatio="none"><path fill="#fff" d="M0 10L12 1 38 0z"/><path fill="${light ? "#1f282f" : "#8f9ca7"}" d="M0 10L38 0 27 9z"/></svg>`,
      piece,
    );
    k.play(
      piece,
      [
        { transform: to(0, 0, 0, 0), opacity: 1, easing: k.settle },
        { transform: to(1, -up, a), opacity: 1, offset: 0.4 },
        { transform: to(2, -up - 2, a - 8), opacity: 1, offset: 0.7 },
        { transform: to(9, 2, a + 50), opacity: 1, offset: 0.95 },
        { transform: to(9, 2, a + 50), opacity: 0 },
      ],
      { duration: 600, delay: 40 + i * 28, easing: "linear" },
    );
  }
}

/** One lamp passes over four bands of the barrel, once. */
function goal(k: Tools) {
  const c = tones();
  const t = k.wide ? 84 : 46;
  const r = k.wide ? 18 : 11;
  const W = k.width;
  const mid = Math.min(
    k.height * 0.7,
    Math.max(k.height * 0.2, k.from.y + k.from.height / 2),
  );
  const tops = [-1.5, -0.5, 0.5, 1.5].map((n) => mid + n * (t + r));
  const bands = tops
    .map((centre, i) => {
      let d = "";
      let n = i;
      for (let q = centre - t * 0.3; q < centre + t * 0.38; q += t * 0.23)
        for (const [a, b] of COLUMNS)
          d += `M${f(a * W)} ${f(q)}h${f((b - a) * W * (1 - (SHORT[n++ % 5] ?? 0)))}v${f(t * 0.075)}H${f(a * W)}z`;
      const e = centre + t / 2;
      return `<path fill="${c.k}" d="${d}"/><path fill="${c.w}" d="M0 ${f(e)}h${W}v${r}H0z"/><path fill="${c.k}" d="M0 ${f(e - 1.5)}h${W}v2H0zM0 ${f(e + r - 1)}h${W}v2H0z"/>`;
    })
    .join("");
  const page = board(k);
  k.draw(metal(k, -9999, 9999, false, bands), page);
  const rise = W * k.tan;
  const strip = (a: number, b: number) =>
    `polygon(0 ${px(a + rise / 2)},100% ${px(a - rise / 2)},100% ${px(b - rise / 2)},0 ${px(b + rise / 2)})`;
  const all = 4 * (t + r);
  const open = strip(mid - all / 2, mid + all / 2 + r);
  k.play(
    page,
    [
      { clipPath: strip(mid, mid), easing: k.settle },
      { clipPath: open, offset: 0.2 },
      { clipPath: open, offset: 0.78 },
      { clipPath: strip(mid, mid) },
    ],
    { duration: 1080, easing: "linear" },
  );
  const h = all + rise + 200;
  const l = h * LEAN;
  const w = W * (k.wide ? 0.26 : 0.42);
  const lamp = k.part({ left: "0", top: px(mid - h / 2) }, page);
  k.draw(
    svg(
      w + l,
      h,
      `<path fill="#fff" d="M${f(l)} 0h${f(w * 0.7)}L${f(w * 0.7)} ${f(h)}H0zM${f(l + w * 0.8)} 0h${f(w * 0.12)}L${f(w * 0.92)} ${f(h)}h${f(-w * 0.12)}z"/>`,
    ),
    lamp,
  );
  k.play(
    lamp,
    [
      { transform: `translateX(${px(-w - l)})` },
      { transform: `translateX(${px(W)})` },
    ],
    { duration: 560, delay: 210, easing: "cubic-bezier(.4,.1,.5,1)" },
  );
}

/** The name in the blank band: one line, or two when that makes the letters
 * larger. */
function nameOn(plate: HTMLElement, name: string, room: number, high: number) {
  const probe = word(plate, name, 100, 0);
  const width = (text: string) => {
    probe.textContent = text;
    return probe.offsetWidth || 1;
  };
  const sized = (lines: string[]) =>
    Math.min(
      high * (lines.length > 1 ? 0.51 : 0.98),
      ...lines.map((line) => (room / width(line)) * 100),
    );
  const longest = (lines: string[]) =>
    Math.max(...lines.map((line) => line.length));
  const words = name.split(/\s+/);
  let best = [name];
  let size = sized(best);
  for (let i = 1; i < words.length; i++) {
    const two = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const s = sized(two);
    if (
      s > size * 1.05 ||
      (best.length > 1 && s >= size && longest(two) < longest(best))
    ) {
      best = two;
      size = s;
    }
  }
  probe.remove();
  const step = size * 0.86;
  const start = (high - step * best.length) / 2 + size * 0.03;
  const lines = best.map((line, i) =>
    word(plate, line, size, start + i * step),
  );
  // The size above may be a fallback face's: once the heading face is in, a
  // line that came out wider than the band is drawn in to it.
  const narrow = () => {
    for (const line of lines)
      line.style.scale = `${Math.min(1, room / (line.offsetWidth || 1))} 1`;
  };
  narrow();
  void document.fonts.ready.then(narrow);
  return lines;
}

/** The cup comes up from the foot of the page, the barrel turns to its blank
 * band, the club is cut into it, and white paper falls. */
function win(k: Tools) {
  const c = tones();
  const [f0, f1, f2] = field();
  const { width: W, height: H } = k;
  const wide = W > H;
  const NAME = wide ? 127 : 173;
  const tall = wide ? 20 : 21;
  const u = wide ? H / 165 : Math.min((W * 0.985) / 104, H / 225);
  const x = W / 2;
  const y = H * (wide ? 0.02 : 0.035);
  const sweep = (a: number, b: number, fill: string | undefined) =>
    `<path fill="${fill}" d="M${f(W * a + H * LEAN)} 0H${f(W * b + H * LEAN)}L${f(W * b)} ${H}H${f(W * a)}z"/>`;
  const page = board(k);
  k.draw(
    svg(
      W,
      H,
      `<path fill="${f0}" d="M0 0H${W}V${H}H0z"/>${sweep(-0.35, -0.12, f1)}${sweep(-0.04, 0.02, f2)}${sweep(0.2, 0.62, f1)}${sweep(0.34, 0.44, f2)}${sweep(0.86, 1.1, f1)}`,
    ),
    page,
  );
  const lifted = board(k, page);
  const drawing = k.draw(
    svg(
      W,
      H,
      `<g transform="translate(${f(x)} ${f(y)}) scale(${f(u)})">${cup(c, NAME)}</g>`,
    ),
    lifted,
  );
  lay(k, page, 300);
  k.play(
    lifted,
    [{ transform: `translateY(${px(H)})` }, { transform: "none" }],
    { duration: 500, delay: 40, easing: k.settle },
  );
  for (const turning of drawing.querySelectorAll("[data-turn]"))
    k.play(
      turning,
      [{ transform: "none" }, { transform: "translate(-104px, 0)" }],
      { duration: 560, delay: 160, easing: "cubic-bezier(.3,0,.2,1)" },
    );
  const high = tall * u;
  const plate = at(lifted, "div", {
    left: "0",
    top: px(y + NAME * u),
    width: px(W),
    height: px(high),
    fontStyle: "normal",
  });
  const cut = k.club || k.final;
  if (cut) engrave(k, nameOn(plate, cut, 86 * u, high), 640, 480);
  else {
    // With neither a name nor a score the band stays blank and light passes over it.
    const w = 16 * u;
    plate.style.clipPath = `inset(0 ${px(W / 2 - 49 * u)})`;
    const glint = at(plate, "i", {
      left: "0",
      top: "0",
      width: px(w),
      height: "100%",
      background:
        "linear-gradient(90deg,#a9b5bf 0 12%,#fff 0 80%,#66737e 0 86%,#a9b5bf 0)",
    });
    k.play(
      glint,
      [
        { transform: `translateX(${px(x - 49 * u - w)})` },
        { transform: `translateX(${px(x + 49 * u)})` },
      ],
      { duration: 560, delay: 660, easing: "cubic-bezier(.4,.1,.4,1)" },
    );
  }
  for (let i = 0, n = k.working ? 13 : 28; i < n; i++) {
    const long = (k.wide ? 26 : 17) + (i % 4) * (k.wide ? 7 : 4);
    const h = long * 0.62;
    const left = (((i * 61.8 + 7) % 100) / 100) * W;
    const a = ((i * 47) % 120) - 60;
    const from = -h - 30 - (((i * 11) % 28) / 28) * H * 0.72;
    const paper = k.part({ left: "0", top: "0" }, page);
    k.draw(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${long}" height="${f(h)}" viewBox="0 0 30 18"><path fill="#fff" d="M3 0L30 2 27 18 0 16z"/><path fill="${bright() ? "#66737e" : "#a9b5bf"}" d="M${10 + (i % 3) * 6} ${0.5 + (i % 3) * 0.45}L30 2 27 18z"/></svg>`,
      paper,
    );
    k.play(
      paper,
      [
        { transform: `translate(${px(left)},${px(from)}) rotate(${a}deg)` },
        {
          transform: `translate(${px(left - H * 0.09 + (i % 3) * 18)},${px(H + 60)}) rotate(${a + 190 * (i % 2 ? 1 : -1)}deg)`,
        },
      ],
      {
        duration: 1040 - (i % 9) * 14 - (i % 5) * 30,
        delay: 760 + (i % 9) * 14,
        easing: "cubic-bezier(.2,.35,.75,.85)",
      },
    );
  }
  open(k, page, 1500, 300);
}

/** The rim of the barrel rides the front of the cut. */
function change(k: Tools) {
  const s = k.wide ? 1.9 : 1;
  const l = k.height * 0.09;
  const H = k.height;
  let x = 0;
  const bars = (
    [
      ["#1f282f", 2],
      ["#fff", 9],
      ["#1f282f", 2],
      ["#dce3e8", 12],
      ["#a9b5bf", 10],
      ["#66737e", 5],
      ["#dce3e8", 8],
      ["#fff", 16],
      ["#1f282f", 2],
      ["#dce3e8", 6],
      ["#1f282f", 2],
    ] as const
  )
    .map(([fill, w]) => {
      const a = x * s;
      x += w;
      return `<path fill="${fill}" d="M${f(l + a)} 0h${f(w * s + 0.5)}L${f(a + w * s + 0.5)} ${H}H${f(a)}z"/>`;
    })
    .join("");
  const long = x * s;
  const rim = k.part({ left: "0", top: "0" });
  k.draw(svg(long + l, H, bars), rim);
  k.play(
    rim,
    [
      { transform: `translateX(${px(k.width)})` },
      { transform: `translateX(${px(-long - l)})` },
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
  pose: { on: 1150, goal: 480, win: 1380 },
};
