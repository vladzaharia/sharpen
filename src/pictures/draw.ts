// What the faces of the ticket share. Letters are Archivo outlines from
// glyphs.json (SIL Open Font License, see OFL.txt), so no font is loaded and a
// face is the same wherever it is drawn.
import font from "./glyphs.json";

export const WIDTH = 680;
export const HEIGHT = 408;
/** Where the stub starts. */
export const STUB_X = 548;
export const TAN = 0.0875;
export const INK = "#04182e";
export const SNOW = "#f3f7f8";
export const WHITE = "#ffffff";
/** Somebody is missing. */
export const AMBER = "#ffbd60";

export type Logo = {
  href: string;
  w: number;
  h: number;
  tones: string[];
  /** The colour of its outline, where it is cut out: what parts it from any field. */
  rim?: string;
};
export type Club = {
  name: string;
  short: string;
  primary: string;
  secondary?: string;
  logo?: Logo;
};

/** Ready for the SVG: control characters, which XML has no place for, are dropped. */
export const escapeXml = (text: string) =>
  text
    .replace(/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu, "")
    .replace(
      /[&<>"]/g,
      (c) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[
          c
        ] as string,
    );
export const f1 = (n: number) => String(Math.round(n * 10) / 10);

/* ---- colour */
type Triple = [number, number, number];
const rgb = (hex: string): Triple => {
  let s = hex.replace("#", "");
  if (s.length === 3) s = [...s].map((c) => c + c).join("");
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) / 255) as Triple;
};
const linear = (v: number) =>
  v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
export const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map(linear) as Triple;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
export const mix = (a: string, b: string, t: number) => {
  const to = rgb(b);
  return `#${rgb(a)
    .map((v, i) =>
      Math.round((v + ((to[i] as number) - v) * t) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
};
const oklab = (hex: string): Triple => {
  const [r, g, b] = rgb(hex).map(linear) as Triple;
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b);
  const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
  const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  return [
    0.2105 * l + 0.7936 * m - 0.0041 * s,
    1.978 * l - 2.4286 * m + 0.4506 * s,
    0.0259 * l + 0.7828 * m - 0.8087 * s,
  ];
};
const distance = (a: string, b: string) => {
  const x = oklab(a);
  const y = oklab(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};
/** How far a colour is from grey. */
export const chroma = (hex: string) => {
  const [, a, b] = oklab(hex);
  return Math.hypot(a, b);
};
/** The first of the colours that reads on `bg`, else white or near black. */
export const read = (bg: string, ...tries: (string | undefined)[]) =>
  tries.find((c) => c && contrast(bg, c) >= 4.5) ??
  ([WHITE, "#0b0d10"].sort(
    (a, b) => contrast(bg, b) - contrast(bg, a),
  )[0] as string);

/**
 * The dark of a club that has only one colour, made in OKLCH so that it stays
 * that colour: its hue, a lightness of 0.28 and its own chroma, at least 0.07
 * where it is not a grey, as far as the screen's gamut goes. Cyan and light blue
 * lean to blue, which is what their dark is called.
 */
export function dusk(hex: string, light = 0.28) {
  const [, a, b] = oklab(hex);
  const own = Math.hypot(a, b);
  let hue = Math.atan2(b, a);
  const degrees = ((hue * 180) / Math.PI + 360) % 360;
  if (degrees > 180 && degrees < 262)
    hue += (((262 - degrees) * 0.7) / 180) * Math.PI;
  for (let c = own > 0.03 ? Math.max(own, 0.07) : own; ; c -= 0.004) {
    const x = Math.max(c, 0) * Math.cos(hue);
    const y = Math.max(c, 0) * Math.sin(hue);
    const l = (light + 0.3963 * x + 0.2158 * y) ** 3;
    const m = (light - 0.1056 * x - 0.0639 * y) ** 3;
    const s = (light - 0.0895 * x - 1.2915 * y) ** 3;
    const channels = [
      4.0767 * l - 3.3077 * m + 0.231 * s,
      -1.2684 * l + 2.6098 * m - 0.3413 * s,
      -0.0042 * l - 0.7034 * m + 1.7076 * s,
    ];
    if (c > 0 && channels.some((v) => v < -0.001 || v > 1.001)) continue;
    return `#${channels
      .map((v) => {
        const n = Math.min(Math.max(v, 0), 1);
        const srgb =
          n <= 0.0031308 ? n * 12.92 : 1.055 * n ** (1 / 2.4) - 0.055;
        return Math.round(srgb * 255)
          .toString(16)
          .padStart(2, "0");
      })
      .join("")}`;
  }
}

/** Two fields and what is readable on each. `field` is the bright one, `deep` the dark one. */
export function paint(club: Club) {
  const p = club.primary;
  const q = club.secondary ?? SNOW;
  const field =
    luminance(p) < 0.09 && luminance(q) > 0.16 && chroma(q) > 0.05 ? q : p;
  let deep =
    [luminance(p) < 0.09 && p, luminance(q) < 0.05 && q].find(
      (c): c is string =>
        !!c && luminance(c) < 0.09 && distance(c, field) > 0.16,
    ) ?? dusk(field);
  if (distance(deep, field) < 0.12) deep = mix(field, "#ffffff", 0.16);
  // Seen on Discord's dark: steps toward the club's colour, then toward a light
  // grey, which gets there from any colour.
  for (const [toward, steps] of [
    [chroma(field) > 0.02 ? field : "#8b98a0", 24],
    ["#8b98a0", 12],
  ] as const)
    for (let i = 0; i < steps && contrast(deep, "#1a1a1e") < 1.28; i++)
      deep = mix(deep, toward, 0.1);
  const tint = mix(mix(field, "#000000", 0.86), INK, 0.5);
  return {
    field,
    ink: read(field, tint, WHITE),
    deep,
    onDeep: read(deep, field, q, WHITE),
  };
}

/** A plain logo gets the field on which it shows. */
export function shows(club: Club, fields: [string, ...string[]]) {
  const { tones, rim } = club.logo ?? {};
  if (!tones?.length) return fields[0];
  const rimmed = rim && fields.find((c) => contrast(c, rim) >= 1.7);
  if (rimmed) return rimmed;
  const part = (c: string) =>
    tones.filter((t) => contrast(c, t) >= 1.7).length / tones.length;
  return (
    fields.find((c) => part(c) >= 0.99) ??
    (fields.slice().sort((a, b) => part(b) - part(a))[0] as string)
  );
}

/** The other club's field beside ours. Same colour as us: they wear white, or their dark one where ours is the light one. */
export function beside(club: Club, us: Club, ground: string) {
  const p = paint(club);
  const same = distance(p.field, paint(us).field) < 0.15;
  const tries = (same ? [SNOW, p.deep] : [p.field, SNOW, p.deep]).filter(
    (c) => distance(c, ground) >= 0.17,
  );
  return shows(club, tries.length ? (tries as [string]) : [SNOW]);
}

/* ---- type as outlines */
type Source = [string, number[], string, string, string];
const glyphs = font.g as unknown as Record<string, Source>;
const kerning = font.kern as unknown as Record<string, [number, string][]>;
type Glyph = { ops: string; points: number[]; advance: number };
const cache = new Map<string, Glyph>();
const numbers = (text: string) => (text ? text.split(" ").map(Number) : []);

/** One glyph at a width between 62 and 125. */
function glyph(ch: string, width: number): Glyph {
  const key = ch + width;
  const known = cache.get(key);
  if (known) return known;
  const g = (glyphs[ch] ?? glyphs["?"]) as Source;
  const t = width <= 100 ? (100 - width) / 38 : (width - 100) / 25;
  const delta = numbers(g[width <= 100 ? 3 : 4]);
  const normal = g[1][1] as number;
  const out = {
    ops: g[0],
    points: numbers(g[2]).map((v, i) => v + (delta[i] ?? 0) * t),
    advance: normal + ((g[1][width <= 100 ? 0 : 2] as number) - normal) * t,
  };
  cache.set(key, out);
  return out;
}

/** As much as a form takes; fitting a line costs the square of its length. */
const WORDS_MAX = 120;

/** What the outlines can write: accents we have not are dropped; another script gives "". */
export function writable(text: string | undefined) {
  const s = [...(text ?? "").slice(0, WORDS_MAX).normalize("NFC")]
    .map((c) =>
      glyphs[c] ? c : [...c.normalize("NFD")].filter((x) => glyphs[x]).join(""),
    )
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return /[\p{L}\p{N}]/u.test(s) ? s : "";
}

const kern = (a: string, b: string) =>
  kerning[a]?.find(([, after]) => after.includes(b))?.[0] ?? 0;

type Line = {
  run: [Glyph, number][];
  x0: number;
  y0: number;
  w: number;
};
/** One line at a size of 1000: every glyph with its place, and its ink. */
function line(text: string, exact: number): Line {
  // Whole widths only, so the glyphs that are kept have an end.
  const width = Math.floor(exact);
  let x = 0;
  const run: [Glyph, number][] = [];
  let x0 = 1e9;
  let y0 = 1e9;
  let x1 = -1e9;
  const chars = [...text];
  chars.forEach((ch, i) => {
    const g = glyph(ch, width);
    run.push([g, x]);
    for (let j = 0; j < g.points.length; j += 2) {
      const px = (g.points[j] as number) + x;
      x0 = Math.min(x0, px);
      y0 = Math.min(y0, g.points[j + 1] as number);
      x1 = Math.max(x1, px);
    }
    const next = chars[i + 1];
    x +=
      g.advance +
      (next ? kern(ch, next) : 0) +
      (ch === " " && width < 75 ? 55 : 0);
  });
  return { run, x0, y0, w: x1 - x0 };
}

let capHeight = 0;
const cap = () => {
  capHeight ||= -line("H", 100).y0;
  return capHeight;
};
const POINTS: Record<string, number> = { M: 1, L: 1, Q: 2, Z: 0 };
const trace = (l: Line, k: number, x: number, y: number) =>
  l.run
    .map(([g, gx]) => {
      let i = 0;
      return [...g.ops]
        .map((op) => {
          let out = op;
          for (let j = 0; j < (POINTS[op] as number); j++, i += 2)
            out += `${j ? " " : ""}${f1(x + ((g.points[i] as number) + gx - l.x0) * k)} ${f1(y + (g.points[i + 1] as number) * k)}`;
          return out;
        })
        .join("");
    })
    .join("");
const CLIMB = 'transform="matrix(1 -.0875 0 1 0 0)"';

/** A line of words: `h` is the height of a capital, `w` the room there is. First it gets narrower, then smaller (down to `small`), then it ends in a dot-dot-dot. */
export function words(
  text: string,
  x: number,
  y: number,
  h: number,
  w: number,
  fill: string,
  {
    wide = 84,
    align = "start",
    level = false,
    small = 22,
    stroke,
  }: {
    wide?: number;
    align?: "start" | "middle" | "end";
    level?: boolean;
    small?: number;
    stroke?: [string, number];
  } = {},
) {
  let t = writable(text);
  if (!t) return "";
  let k = h / cap();
  let width = wide;
  let l = line(t, width);
  if (l.w * k > w) {
    let lo = 62;
    let hi = wide;
    for (let i = 0; i < 9; i++) {
      width = (lo + hi) / 2;
      l = line(t, width);
      if (l.w * k <= w) lo = width;
      else hi = width;
    }
    width = lo;
    l = line(t, width);
  }
  if (l.w * k > w) k = Math.max(small / cap(), w / l.w);
  for (let n = t.length; n > 1 && l.w * k > w + 0.5; n--) {
    t = `${t.replace(/…$/, "").slice(0, -1).trimEnd()}…`;
    l = line(t, width);
  }
  const at =
    align === "middle" ? x - (l.w * k) / 2 : align === "end" ? x - l.w * k : x;
  const edge = stroke
    ? ` stroke="${stroke[0]}" stroke-width="${stroke[1]}" stroke-linejoin="round" paint-order="stroke"`
    : "";
  return `<path fill="${fill}"${edge} ${level ? "" : CLIMB} d="${trace(l, k, at, y)}"/>`;
}

/** Figures that fill a box: the width of the letters gives way first, then the height. */
export function fill(
  text: string,
  x: number,
  base: number,
  h: number,
  w: number,
  color: string,
  { level = false, max = 125 } = {},
) {
  const t = writable(text);
  if (!t) return "";
  let lo = 62;
  let hi = max;
  let k = h / cap();
  for (let i = 0; i < 10; i++) {
    const m = (lo + hi) / 2;
    if (line(t, m).w * k <= w) lo = m;
    else hi = m;
  }
  const l = line(t, lo);
  const s = Math.min(1, w / (l.w * k));
  k *= s;
  const at = x + (w - l.w * k) / 2;
  return `<path fill="${color}" ${level ? "" : CLIMB} d="${trace(l, k, at, base - (h - h * s) / 2)}"/>`;
}

/** How wide `words` comes out at this height, before it is made to fit. */
export const measure = (text: string, h: number, wide = 84) =>
  line(writable(text), wide).w * (h / cap());

/** The giant figures, set by hand: tight, with a short dash. `max` lets them grow wider to fill the room. */
export function giant(text: string, h: number, w: number, gap = 11, max = 62) {
  const k0 = h / cap();
  const set = (wide: number) =>
    [...writable(text)].map((ch) => {
      if (ch === "–") return { dash: true, w: h * 0.3 };
      if (ch === " ") return { w: h * 0.14 };
      const l = line(ch, wide);
      return { l, w: l.w * k0 };
    });
  const long = (of: { w: number }[]) =>
    of.reduce((sum, c) => sum + c.w, 0) + gap * (of.length - 1);
  let cells = set(62);
  for (let wide = 64; wide <= max; wide += 2) {
    const wider = set(wide);
    if (long(wider) > w) break;
    cells = wider;
  }
  const width = long(cells);
  const s = Math.min(1, w / width);
  let x = 0;
  let d = "";
  for (const c of cells) {
    if (c.l) d += trace(c.l, k0 * s, x, h * s);
    else if (c.dash)
      d += `M${f1(x)} ${f1(h * 0.33 * s)}h${f1(c.w * s)}v${f1(h * 0.16 * s)}h${f1(-c.w * s)}Z`;
    x += (c.w + gap) * s;
  }
  return { d, h: h * s, w: width * s };
}

/* ---- the ticket */
export type Point = [number, number];
export const polygon = (...points: Point[]) =>
  `M${points.map(([x, y]) => `${f1(x)} ${f1(y)}`).join("L")}Z`;
export const area = (color: string, ...points: Point[]) =>
  `<path fill="${color}" d="${polygon(...points)}"/>`;
export const field = (color: string) =>
  area(color, [0, 0], [STUB_X, 0], [STUB_X, HEIGHT], [0, HEIGHT]);
export const band = (y0: number, y1: number, color: string) =>
  area(
    color,
    [0, y0],
    [STUB_X, y0 - STUB_X * TAN],
    [STUB_X, y1 - STUB_X * TAN],
    [0, y1],
  );
/** A thin navy line where white paper ends, so that it ends on a white page too. */
export const edge = (color: string, ...points: Point[]) =>
  luminance(color) > 0.8
    ? `<path fill="none" stroke="${INK}" stroke-width="7" d="M${points.map(([x, y]) => `${f1(x)} ${f1(y)}`).join("L")}"/>`
    : "";
/** The perforation: a bite at each end and small holes between. */
export function holes(x = STUB_X, height = HEIGHT, r = 15) {
  const n = Math.floor((height - 2 * r - 20) / 19);
  const y0 = height / 2 - (n - 1) * 9.5;
  const bite = (y: number) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
  return (
    bite(0) +
    bite(height) +
    Array.from(
      { length: n },
      (_, i) => `<circle cx="${STUB_X}" cy="${f1(y0 + i * 19)}" r="3.6"/>`,
    ).join("")
  );
}
export const punch = (
  id: string,
  body: string,
  cut: string,
  w = WIDTH,
  h = HEIGHT,
) =>
  `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${h}"><path fill="#fff" d="M0 0H${w}v${h}H0Z"/><g fill="#000">${cut}</g></mask><g mask="url(#${id})">${body}</g>`;
/** `cut` goes through the paper, like the holes. */
export const ticket = (body: string, stubbed: string, cut = "") =>
  punch("m", body + stubbed, holes() + cut);

/** Where the ticket tore, step by step from the top. */
const TEAR = [
  0, 7, -3, 5, -6, 3, 8, -2, 6, -5, 2, 7, -4, 5, 0, 6, -5, 3, 7, -3, 4, -6, 5,
  1, -3,
];
/** The ticket after it was used: torn beside the perforation, its stub fallen to the side. */
export function torn(body: string, stubbed: string, at = 1) {
  // Before it is all the way off, the paper goes on under the stub: a whole ticket at the start.
  const edge = TEAR.map(
    (j, i): Point => [520 + j * 0.9, Math.min(HEIGHT, i * 17)],
  );
  const off = edge.map(([x, y]): Point => [x + 28 * at, y]);
  return `<clipPath id="kept"><path d="${polygon([0, 0], ...edge, [0, HEIGHT])}"/></clipPath><g clip-path="url(#kept)">${body}</g><clipPath id="off"><path d="${polygon(...off, [WIDTH, HEIGHT], [WIDTH, 0])}"/></clipPath><g transform="translate(${66 * at} ${26 * at}) rotate(${7 * at} 614 204) scale(${1 - 0.12 * at})"><g clip-path="url(#off)">${at < 1 ? body : ""}${stubbed}</g></g>`;
}

export type When = {
  day: string;
  date: string;
  month: string;
  time: string;
  rink: string;
  /** The building, under the rink's own name. */
  arena?: string;
};

/** A name's words over two lines, as even as they go. */
function halves(parts: string[]): [string, string] {
  let best: [string, string] = [parts.join(" "), ""];
  let length = 1e9;
  for (let i = 1; i < parts.length; i++) {
    const cut: [string, string] = [
      parts.slice(0, i).join(" "),
      parts.slice(i).join(" "),
    ];
    const longer = Math.max(cut[0].length, cut[1].length);
    if (longer < length) {
      length = longer;
      best = cut;
    }
  }
  return best;
}

/** The stub: day, date and rink, in the same place on every face. A long rink takes two lines. */
export function stub(
  game: Pick<When, "day" | "date" | "rink" | "arena">,
  bg: string,
  fg: string,
) {
  const c = STUB_X + (WIDTH - STUB_X) / 2 + 2;
  const room = 112;
  const rink = writable(game.rink);
  const centred = { wide: 80, align: "middle" as const, level: true };
  const arena = writable(game.arena);
  let foot = arena
    ? words(rink, c, 322, 27, room, fg, centred) +
      words(arena, c, 354, 21, room, fg, { ...centred, small: 14 })
    : words(rink, c, 330, 27, room, fg, centred);
  if (!arena && rink.includes(" ") && line(rink, 62).w * (27 / cap()) > room) {
    // A line too long even when small loses the name's first words, not its last.
    let parts = rink.split(" ");
    while (
      parts.length > 1 &&
      halves(parts).some((half) => line(half, 62).w * (20 / cap()) > room)
    )
      parts = parts.slice(1);
    const [upper, lower] = halves(parts);
    const two = { ...centred, small: 20 };
    foot =
      words(upper, c, lower ? 324 : 330, lower ? 23 : 27, room, fg, two) +
      words(lower, c, 358, 23, room, fg, two);
  }
  return (
    `<path fill="${bg}" d="M${STUB_X} 0H${WIDTH}V${HEIGHT}H${STUB_X}Z"/>` +
    words(game.day, c, 96, 40, room, fg, { align: "middle", level: true }) +
    (game.date
      ? fill(game.date, c - 52, 252, 96, 104, fg, { level: true })
      : "") +
    foot
  );
}

/** The clock without its half of the day, for the large figures. */
export const figures = (time: string) => time.replace(/\s*[AP]M$/, "");

/* ---- a club's sign */
const letters = (club: Club) => writable(club.short).slice(0, 4).toUpperCase();
/** For a club none of whose letters we have: a puck. */
const puck = (color: string) =>
  `<path fill="${color}" stroke="${WHITE}" stroke-width="15" stroke-linejoin="round" paint-order="stroke" d="M18 66a62 24 0 0 1 124 0v28a62 24 0 0 1-124 0Z"/><path fill="none" stroke="${WHITE}" stroke-width="6" d="M18 66a62 24 0 0 0 124 0"/>`;

/** A club's sign in a square: its logo as it is, or its letters. */
export function sign(club: Club, x: number, y: number, s: number) {
  if (club.logo) {
    const { href, w, h } = club.logo;
    const k = (s * 0.92) / Math.max(w, h);
    return `<image x="${f1(x + (s - w * k) / 2)}" y="${f1(y + (s - h * k) / 2)}" width="${f1(w * k)}" height="${f1(h * k)}" href="${escapeXml(href)}"/>`;
  }
  const p = paint(club);
  const t = letters(club);
  const h = t.length > 2 ? 62 : t.length > 1 ? 82 : 104;
  const color =
    contrast(p.deep, WHITE) > contrast(p.field, WHITE) ? p.deep : p.field;
  const inner = t
    ? words(t, 80, 80 + h / 2 + 7, h, 136, color, {
        wide: 110,
        align: "middle",
        stroke: [WHITE, 15],
      })
    : puck(color);
  return `<g transform="translate(${f1(x)} ${f1(y)}) scale(${(s / 160).toFixed(4)})">${inner}</g>`;
}

/** How high the strip is that cuts the figures. */
const STRIP = 68;

/** Figures over the whole face, cut across by a strip: what is under it stands a step lower. */
export function split(
  text: string,
  up: string,
  down: string,
  {
    high = 254,
    y = 200,
    w = 496,
    max = 62,
    cut = 0.528,
    strip = WHITE as string | null,
  } = {},
) {
  const figures = giant(text, high, w, 11, max);
  const top = y - figures.h * cut;
  const half = (id: string, from: number, height: number, color: string) =>
    `<clipPath id="${id}"><path d="M-20 ${from}H${WIDTH + 40}V${height}H-20Z"/></clipPath><g clip-path="url(#${id})"><path fill="${color}" d="${figures.d}" transform="translate(26 ${f1(top)})"/></g>`;
  return `<g ${CLIMB}>${half("up", -200, y + 0.4, up)}<g transform="translate(0 ${STRIP})">${half("down", y - 0.4, 900, down)}</g></g>${strip ? band(y, y + STRIP, strip) : ""}`;
}
