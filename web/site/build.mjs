// The homepage and the earlier motion studies share original drawings.
// The Worker fills install and account links on each request.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync, transformSync } from "esbuild";
import { productHead } from "../../src/core/app-head.ts";
import { APP_NAMES } from "../../src/core/app-names.ts";
import { publicUrl } from "../../src/hosts.ts";
import { napkinPreview } from "../../src/napkin-preview.ts";
import { CANONICAL_ORIGIN } from "../../src/origin.ts";
import { homepage, palette, reviewPage, sheetPage } from "./editions.mjs";
import { emojiDefs as emojiDefsOf } from "./emoji.mjs";
import { buildHome } from "./home/build.mjs";
import { renderModule } from "./ice/compile.mjs";
import { prepareNapkins } from "./napkin/studies.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const EMOJI = join(DIR, "../../assets/emojis");
const metadata =
  readFileSync(join(DIR, "metadata.html"), "utf8")
    .trim()
    .replaceAll("{{home}}", publicUrl("/", CANONICAL_ORIGIN))
    .replaceAll(
      "{{share}}",
      publicUrl("/brand/sharpen-og.png", CANONICAL_ORIGIN),
    )
    .replaceAll(
      "{{share-alt}}",
      "Sharpen asks “Who’s skating Thursday?” under a row of hockey sweaters. One is still an empty outline.",
    ) + productHead("launcher");
const stage = (name, players = "") =>
  readFileSync(join(DIR, "rinkside", `${name}.html`), "utf8")
    .trim()
    .replace("{{players}}", () => players);
const script = buildSync({
  entryPoints: [join(DIR, "skating.mjs")],
  format: "iife",
  globalName: "RinkPlays",
  minify: true,
  write: false,
  target: "es2022",
}).outputFiles[0].text;
const { html: featuredPage, parts: napkinParts } = prepareNapkins(
  readFileSync(join(DIR, "page.html"), "utf8")
    .replace("{{metadata}}", metadata.replace("{{theme}}", "#0F161C"))
    .replace(/\{\{stage:(\w+)\}\}/g, (_, name) => stage(name))
    .replace("/* skating */", () => script),
);
let html = featuredPage.replace("{{night-rink-palette}}", () => palette);
for (const [id, name] of Object.entries(APP_NAMES))
  html = html.replaceAll(`{{app:${id}}}`, name);

/* ---------- Custom emoji ---------- */
const used = new Set();
// A player's jersey number is always the jersey emoji: #7 uses number_07, which
// draws a plain 7 (only the name is padded). The single-digit number_N emoji are
// scoreboard digits, for scores only.
const emo = (raw) => {
  const name = raw.startsWith("#")
    ? `number_${raw.slice(1).padStart(2, "0")}`
    : raw;
  used.add(name);
  return `<svg class="emo" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><use href="#e-${name}" width="64" height="64"/></svg>`;
};
// {{n:19 Kim rank_c}}: a player's number, name and optional mark, kept on one line.
html = html.replace(
  /\{\{n:(\d+) (\w+)(?: (\w+))?\}\}/g,
  (_, number, who, mark) =>
    `<span class="nw">${emo(`#${number}`)} ${who}${mark ? ` ${emo(mark)}` : ""}</span>`,
);
html = html.replace(/\{\{e:([#\w]+)\}\}/g, (_, raw) => emo(raw));
// Emoji drawn inside other SVG (the skate label) reference the sprite directly.
for (const [, name] of html.matchAll(/href="#e-(\w+)"/g)) used.add(name);

function source(name) {
  for (const file of [name, `sharpen_${name}`]) {
    const path = join(EMOJI, `${file}.svg`);
    if (existsSync(path)) return readFileSync(path, "utf8");
  }
  throw new Error(`No emoji named ${name}`);
}

const emojiDefs = emojiDefsOf(used, source);

/* ---------- Board numerals ---------- */
const SEGMENTS = {
  0: "abcdef",
  1: "bc",
  2: "abged",
  3: "abgcd",
  4: "fgbc",
  5: "afgcd",
  6: "afgecd",
  7: "abc",
  8: "abcdefg",
  9: "abcdfg",
};
const DIGIT = 38;
const COLON = 9;
const GAP = 10;

function digitPath(d, x) {
  const on = new Set(SEGMENTS[d]);
  const lit = (...names) => names.some((n) => on.has(n));
  const across = (yt, yb, left, right) => {
    const yc = (yt + yb) / 2;
    return (
      (left
        ? `M${x + 12.5} ${yb}L${x + 7} ${yc}L${x + 12.5} ${yt}`
        : `M${x} ${yb}L${x} ${yt}`) +
      (right
        ? `L${x + 25.5} ${yt}L${x + 31} ${yc}L${x + 25.5} ${yb}Z`
        : `L${x + DIGIT} ${yt}L${x + DIGIT} ${yb}Z`)
    );
  };
  const upper = (xl, top) =>
    `${
      top
        ? `M${xl} 12.5L${xl + 5.5} 7L${xl + 11} 12.5`
        : `M${xl} 0L${xl + 11} 0`
    }L${xl + 11} 21L${xl + 5.5} 26.5L${xl} 21Z`;
  const lower = (xl, bottom) =>
    `M${xl} 35L${xl + 5.5} 29.5L${xl + 11} 35` +
    (bottom
      ? `L${xl + 11} 43.5L${xl + 5.5} 49L${xl} 43.5Z`
      : `L${xl + 11} 56L${xl} 56Z`);
  let p = "";
  if (lit("a")) p += across(0, 11, lit("f"), lit("b"));
  if (lit("b")) p += upper(x + 27, lit("a"));
  if (lit("c")) p += lower(x + 27, lit("d"));
  if (lit("d")) p += across(45, 56, lit("e"), lit("c"));
  if (lit("e")) p += lower(x, lit("d"));
  if (lit("f")) p += upper(x, lit("a"));
  if (lit("g")) p += across(22.5, 33.5, lit("f", "e"), lit("b", "c"));
  return p;
}
const colonPath = (x) => `M${x} 12.3h9v9h-9ZM${x} 34.7h9v9h-9Z`;

/** Lays out a time or number; a leading 1 is trimmed to its lit column. */
function layout(text) {
  const parts = [];
  let x = 0;
  for (const ch of text) {
    if (ch === ":") {
      parts.push({ ch, x });
      x += COLON + GAP;
    } else {
      parts.push({ ch, x });
      x += DIGIT + GAP;
    }
  }
  const last = parts.at(-1);
  const width = last.x + (last.ch === ":" ? COLON : DIGIT);
  const start = text[0] === "1" ? 27 : 0;
  return { parts, start, width };
}
const glyph = ({ ch, x }) =>
  ch === ":" ? colonPath(x) : digitPath(Number(ch), x);

html = html.replace(/\{\{board:([\d:]+)\}\}/g, (_, text) => {
  const { parts, start, width } = layout(text);
  return `<svg class="board" viewBox="${start} 0 ${width - start} 56" aria-hidden="true" focusable="false"><path d="${parts.map(glyph).join("")}"/></svg>`;
});

html = html.replace("{{emoji}}", emojiDefs);

/* ---------- Brand mark ---------- */
// The header, footer and bot avatar draw the mark from the brand source, so it cannot drift.
const MARK = join(DIR, "../../assets/brand/four-reverse.svg");
if (!existsSync(MARK)) throw new Error(`Missing brand mark: ${MARK}`);
const paths = [
  ...readFileSync(MARK, "utf8").matchAll(
    /<path d="([^"]+)"[^>]*fill="([^"]+)"/g,
  ),
];
if (paths.length !== 2) throw new Error("Brand mark must have two paths");
const bars = [
  ...paths[0][1]
    .split("Z")
    .filter(Boolean)
    .map((d) => [`${d}Z`, "currentColor"]),
  [paths[1][1], paths[1][2]],
];
html = html.replace(
  "{{mark}}",
  bars
    .map(
      ([d, fill], i) =>
        `<path class="bar bar-${i + 1}" d="${d}" fill="${fill}"/>`,
    )
    .join(""),
);

const honeMark = readFileSync(
  join(DIR, "../../public/brand/hone-reverse.svg"),
  "utf8",
);
html = html.replace(
  "{{hone-mark}}",
  [...honeMark.matchAll(/<path [^>]+\/>/g)]
    .map(([bar], i) =>
      bar.replace("<path ", `<path class="b" style="--h:${i}" `),
    )
    .join(""),
);

const left = (html.match(/\{\{[^}]*\}\}/g) ?? []).filter(
  (token) =>
    !["{{install}}", "{{account-path}}", "{{account-label}}"].includes(token),
);
if (left.length) throw new Error(`Unexpanded placeholders: ${left.join(", ")}`);

mkdirSync(join(DIR, "../generated"), { recursive: true });
// The Worker's policy admits exactly these inline blocks, by hash.
// Per-request links only change markup outside script and style blocks.
const hashes = (page, tag, asset) => {
  if (asset && tag === "script") {
    if (!page.includes(asset.tag))
      throw new Error("Missing signed homepage script");
    page = page.replace(asset.tag, "");
  }
  const bodies = [
    ...page.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g")),
  ].map((m) => m[1]);
  if (
    bodies.length !==
    (page.match(new RegExp(`<${tag}[\\s>]`, "g")) ?? []).length
  )
    throw new Error(
      `A <${tag}> tag has attributes or no closing tag and would not be hashed`,
    );
  return [
    ...new Set(
      bodies.map((body) => {
        if (body.includes("{{install}}"))
          throw new Error(`{{install}} inside a ${tag} block`);
        return `'sha256-${createHash("sha256").update(body).digest("base64")}'`;
      }),
    ),
  ].join(" ");
};
// Rebuilding identical inline documents must not invalidate the running Worker preview.
function writeGenerated(name, contents) {
  const path = join(DIR, "../generated", name);
  if (!existsSync(path) || readFileSync(path, "utf8") !== contents)
    writeFileSync(path, contents);
}
const legacy = homepage(html, "current")
  .replace(
    /<script>([\s\S]*?)<\/script>/g,
    (_, script) =>
      `<script>${transformSync(script, { minifyWhitespace: true, target: "es2022" }).code}</script>`,
  )
  .replace(
    /<style>([\s\S]*?)<\/style>/g,
    (_, css) =>
      `<style>${transformSync(css, { loader: "css", minifyWhitespace: true }).code}</style>`,
  );
const { supportPage } = await renderModule("support.tsx");
for (const name of ["bot", "emojis", "terms", "privacy"]) {
  const article = readFileSync(join(DIR, "..", `${name}.html`), "utf8");
  writeGenerated(`${name}.html`, supportPage(name, article));
}
const { page: current, asset } = await buildHome(source, metadata);
for (const [name, page] of [
  ["site", current],
  ["napkin-review", napkinPreview(legacy, napkinParts)],
  ["rinkside", homepage(html, "rinkside")],
  ["motion-review", reviewPage()],
  ["game-sheet", sheetPage()],
]) {
  const script = name === "site" ? asset.bytes : 0;
  const kb = (Buffer.byteLength(page) + script) / 1024;
  if (kb > 300) throw new Error(`${name} over 300 KB: ${kb.toFixed(1)}`);
  writeGenerated(`${name}.html`, page);
  writeGenerated(
    `${name}-csp.json`,
    JSON.stringify({
      script:
        name === "site"
          ? `${hashes(page, "script", asset)} '${asset.integrity}'`
          : hashes(page, "script"),
      style: hashes(page, "style"),
    }),
  );
}
