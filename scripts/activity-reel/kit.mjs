// What the Discord pictures are drawn with: the brand's paints, its lettering as
// outlines, and the parts of the tickets as the app itself draws them.
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";

const root = new URL("../../", import.meta.url);
export const source = (name) => readFileSync(new URL(name, root));

const built = buildSync({
  stdin: {
    contents: `
      export * from "./src/pictures/draw";
      export { announced } from "./src/pictures/faces/announced";
      export { emptySweater, sweater } from "./src/pictures/faces/sweater";
      export { yours } from "./src/pictures/faces/yours";
      export { ICE } from "./packages/ui/src/ice";
      export { cuts } from "./packages/ui/src/numerals";
      export { rim } from "./web/hollows/blade";
      export { ICE_OWLS, player } from "./src/review/cast";`,
    resolveDir: new URL(".", root).pathname,
  },
  bundle: true,
  write: false,
  format: "esm",
  logLevel: "error",
});
export const product = await import(
  `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].contents).toString("base64")}`
);
const { f1, giant, words } = product;

export const BLACK = "#000000";
export const SNOW = "#f3f7f8";
export const LIME = "#c9fa3d";
export const CYAN = "#14d6ff";
export const RED = "#ff5064";
export const GREEN = "#24fa94";
export const INK = product.INK;
/** Five degrees, up to the right. */
export const TAN = 0.0875;

export const xml = (text) =>
  String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export const group = (transform, body) =>
  `<g transform="${transform}">${body}</g>`;
export const at = (x, y, scale, body) =>
  group(
    `translate(${f1(x)} ${f1(y)}) scale(${Number(scale.toFixed(4))})`,
    body,
  );
/** Climbs about `x`: what stands there keeps its height. */
export const climb = (x, body) =>
  group(`matrix(1 ${-TAN} 0 1 0 ${f1(x * TAN)})`, body);
export const rect = (x, y, w, h, fill, r = 0) =>
  `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}"${r ? ` rx="${r}"` : ""} fill="${fill}"/>`;
export const path = (d, fill, more = "") =>
  `<path d="${d}" fill="${fill}"${more}/>`;
export const line = (d, color, width, more = "") =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}"${more}/>`;
/** Two drawings in one picture may not share an id. */
export const own = (name, body) =>
  body
    .replace(/ id="([^"]+)"/g, ` id="${name}$1"`)
    .replace(/url\(#([^)]+)\)/g, `url(#${name}$1)`);

/* ---- lettering */
const lettering = JSON.parse(
  source("scripts/activity-reel/lettering.json").toString(),
);
/** One line, level: `cap` is the height of a capital. */
function set({ cap, glyphs }, text, x, y, size, fill, anchor, track) {
  const k = size / cap;
  let width = 0;
  const run = [...text].map((ch) => {
    if (!glyphs[ch]) throw new Error(`No outline for ${ch}`);
    const [advance, d] = glyphs[ch];
    const place = width;
    width += advance + track;
    return d && `<path transform="translate(${f1(place)} 0)" d="${d}"/>`;
  });
  width = (width - track) * k;
  const from = x - { start: 0, middle: width / 2, end: width }[anchor];
  return {
    width,
    drawn: `<g fill="${fill}" transform="translate(${f1(from)} ${f1(y)}) scale(${k.toFixed(5)})">${run.join("")}</g>`,
  };
}
export const fact = (text, x, y, size, fill, anchor = "start") =>
  set(lettering.facts, text, x, y, size, fill, anchor, -8).drawn;

/** A line set by itself, flat, its top at 0: as wide as `w`, or as its letters go. */
export function headline(text, h, w, { wide = 125, small = 1 } = {}) {
  const d = words(text, 0, h, h, w, "", { wide, small, level: true }).match(
    / d="([^"]*)"/,
  )[1];
  let right = 0;
  let bottom = 0;
  for (const [, x, y] of d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)) {
    right = Math.max(right, Number(x));
    bottom = Math.max(bottom, Number(y));
  }
  return { d, w: right, h, bottom };
}

/* ---- the mark */
const logo = source("assets/interface/slot-cut.svg").toString();
const part = (id) =>
  logo.match(new RegExp(`<path id="${id}"[^>]* d="([^"]+)"`))[1];
/** The S fills its box: `size` is what is seen. */
export const mark = (x, y, size, body = SNOW, blade = LIME) => {
  const k = size / 14;
  return at(
    x - k,
    y - k,
    k,
    path(part("body"), body) + path(part("blade"), blade),
  );
};
/** The mark and the name, as high as the S; `x` is where they begin, or end. */
export const signed = (x, y, size, color = SNOW, end = false) => {
  const name = (from) =>
    set(
      lettering.name,
      "Sharpen",
      from + size * 1.22,
      y + size * 0.93,
      size * 0.86,
      color,
      "start",
      -12,
    );
  const from = end ? x - size * 1.22 - name(0).width : x;
  return mark(from, y, size, color) + name(from).drawn;
};

/* ---- the clubs of the examples */
const crest = (file, ...tones) => ({
  href: `data:image/svg+xml;base64,${Buffer.from(
    source(`web/site/home/art/${file}.svg`)
      .toString()
      .replace(
        "<svg ",
        '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" ',
      ),
  ).toString("base64")}`,
  w: 160,
  h: 160,
  tones,
});
export const owls = {
  name: "Ice Owls",
  short: "OWL",
  primary: "#7fd6f7",
  secondary: "#0d2744",
  logo: crest("ice-owls", "#ffffff"),
};
export const northshore = {
  name: "Northshore",
  short: "NOR",
  primary: "#17976a",
  secondary: "#ffc94a",
  logo: crest("northshore", "#ffffff"),
};
export const game = {
  us: owls,
  them: northshore,
  day: "Thu",
  date: "17",
  month: "Dec",
  time: "9:30 PM",
  rink: "Rink 2",
};

/* ---- the net and the faces of a ticket this folder needs beside the app's */
const MESH =
  [28, 49, 70, 91, 112]
    .map(
      (x) =>
        `M${x} 10Q${f1(70 + (x - 70) * 0.94)} 50 ${f1(70 + (x - 70) * 0.9)} ${x === 28 || x === 112 ? 84 : 80}`,
    )
    .join("") +
  [26, 44, 62].map((y) => `M10 ${y}Q70 ${y + 7} 130 ${y}`).join("");
/** An empty net in a box of 140 by 104; `more` widens every line, for a rim. */
export const net = (x, y, h, color, more = 0, frame = color) => {
  const k = h / 104;
  const w = (v) => f1(v + (more * 2) / k);
  return `<g transform="translate(${f1(x)} ${f1(y)}) scale(${k.toFixed(4)})" fill="none" stroke-linecap="round"><path stroke="${color}" stroke-width="${w(3)}" d="${MESH}"/><path stroke="${frame}" stroke-width="${w(6)}" d="M12 99Q30 80 70 80T128 99"/><path stroke="${frame}" stroke-width="${w(10)}" d="M8 101V24Q8 8 24 8H116Q132 8 132 24V101"/></g>`;
};
export { giant };
/** The ring of a half-inch hollow, as Grind draws it. */
export const ring = (x, y, size) =>
  at(
    x,
    y,
    size / 100,
    `<g fill="none"><circle cx="50" cy="50" r="31" stroke="#15191b" stroke-width="32"/><circle cx="50" cy="50" r="43.5" stroke="${product.rim("1/2")}" stroke-width="8"/><circle cx="50" cy="50" r="21" stroke="#fff" stroke-width="2.4" stroke-dasharray="26 17.98" stroke-linecap="butt" opacity=".7"/></g>`,
  );
