// The emoji set, in one command:
//   npm run generate:emojis
// The SVG files in assets/emojis/ are the drawings. This script redraws the jersey numbers number_00 ... number_99, the
// hollow fractions, and renders every SVG to the 128 x 128 PNG that scripts/register-emojis.ts uploads.
// Jersey numbers are Anton (SIL OFL 1.1) outlined to paths in anton.json: no font ships or is read.
import fs from "node:fs/promises";
import { Resvg } from "@resvg/resvg-js";

const directory = new URL("../assets/emojis/", import.meta.url);
const anton = JSON.parse(
  await fs.readFile(new URL("anton.json", import.meta.url), "utf8"),
).glyphs;

// Bare white digits carry the dark keyline alone, so theirs is heavier than the rest of the set's.
const keyline = `<filter id="k" filterUnits="userSpaceOnUse" x="-6" y="-6" width="76" height="76"><feMorphology in="SourceAlpha" operator="dilate" radius="3.5" result="d"/><feFlood flood-color="#0F161C"/><feComposite in2="d" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;

// One or two digits, tracked tight and condensed where needed to fit 46 units across. Jersey 7 reads 7, never
// 07; number_00 is both zeros.
function jerseyNumber(label) {
  const glyphs = [...label].map((digit) => anton[digit]);
  const track = 40;
  const width =
    glyphs.reduce((sum, glyph) => sum + glyph.advance + track, 0) -
    track -
    glyphs[0].box[0] -
    (glyphs.at(-1).advance - glyphs.at(-1).box[2]);
  const height = 46;
  const scale = height / 1760;
  const condense = Math.min(1, 46 / (width * scale));
  let offset = -glyphs[0].box[0];
  const paths = glyphs.map((glyph) => {
    const path = `<path transform="translate(${+offset.toFixed(1)} 0)" d="${glyph.d}"/>`;
    offset += glyph.advance + track;
    return path;
  });
  const left = 32 - (width * scale * condense) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><title>Jersey ${label === "00" ? "0 or 00" : label}</title><defs>${keyline}</defs><g filter="url(#k)"><g transform="translate(${+left.toFixed(2)} 55) scale(${+(scale * condense).toFixed(5)} ${+scale.toFixed(5)})" fill="#fff">${paths.join("")}</g></g></svg>`;
}

for (let n = 0; n < 100; n++) {
  const name = String(n).padStart(2, "0");
  await fs.writeFile(
    new URL(`number_${name}.svg`, directory),
    `${jerseyNumber(n ? String(n) : name)}\n`,
  );
}

// Hollow fractions share the digits' outlines. At 22 px a numeral needs every unit of the
// tile, so these carry no rings, frames or small marks; a whole inch alone keeps its inch mark, which tells it
// from the jersey of the same number.
function tile(title, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><title>${title}</title><defs>${keyline.replace('radius="3.5"', 'radius="3.2"')}</defs><g filter="url(#k)">${body}</g></svg>`;
}

// `label` centred on x, standing on `baseline`, stretched or condensed towards `width` so counters stay open.
function lettering(label, x, baseline, height, width) {
  const glyphs = [...label].map((character) => anton[character]);
  const track = 130;
  const first = glyphs[0];
  const last = glyphs.at(-1);
  const ink =
    glyphs.reduce((sum, glyph) => sum + glyph.advance + track, 0) -
    track -
    first.box[0] -
    (last.advance - last.box[2]);
  const scale = height / 1760;
  const across = Math.min(1.8 * scale, width / ink);
  let offset = -first.box[0];
  const paths = glyphs.map((glyph) => {
    const path = `<path transform="translate(${+offset.toFixed(1)} 0)" d="${glyph.d}"/>`;
    offset += glyph.advance + track;
    return path;
  });
  return `<g transform="translate(${+(x - (ink * across) / 2).toFixed(2)} ${baseline}) scale(${+across.toFixed(5)} ${+scale.toFixed(5)})" fill="#fff">${paths.join("")}</g>`;
}

// Signs stand one above the other in a list, so a fraction keeps to the middle 70 % of the tile and leans: numerator
// up left, denominator down right, the lime stroke between them.
function hollow(size) {
  const parts = size.split("_");
  const [whole] = parts;
  const [numerator, denominator] = parts.slice(-2);
  const title = `${parts.length === 3 ? `${whole}-` : ""}${parts.length === 1 ? whole : `${numerator}/${denominator}`} inch hollow`;
  if (parts.length === 1)
    return tile(
      title,
      `${lettering(size, 25, 54.5, 45, 25)}<path d="M43 9.5v13M54 9.5v13" stroke="#c9fa3d" stroke-width="5.6"/>`,
    );
  const mixed = parts.length === 3;
  const [left, right] = mixed
    ? [27, 52]
    : [numerator.length > 1 ? 16 : 15.5, denominator.length > 1 ? 47 : 48];
  const [over, under] = mixed
    ? [15, 18]
    : [numerator, denominator].map((figures) => (figures.length > 1 ? 27 : 22));
  const middle = mixed ? 39 : 32;
  return tile(
    title,
    `${mixed ? lettering(whole, 10, 54.5, 45, 14) : ""}<path d="M${middle + 7.5} 9.5L${middle - 7.5} 54.5" stroke="#c9fa3d" stroke-width="5"/>${lettering(numerator, left, 36, 26.5, over)}${lettering(denominator, right, 54.5, 26.5, under)}`,
  );
}

for (const size of "1 1_1_2 1_1_4 1_1_8 1_2 1_3_4 1_4 11_16 13_16 15_16 3_4 3_8 5_16 5_8 7_16 7_8 9_16".split(
  " ",
))
  await fs.writeFile(
    new URL(`hollow_${size}.svg`, directory),
    `${hollow(size)}\n`,
  );

let rendered = 0;
for (const name of (await fs.readdir(directory)).sort()) {
  if (!name.endsWith(".svg")) continue;
  const svg = await fs.readFile(new URL(name, directory), "utf8");
  const png = new Resvg(svg, {
    fitTo: { mode: "width", value: 128 },
    font: { loadSystemFonts: false },
  })
    .render()
    .asPng();
  await fs.writeFile(new URL(name.replace(/\.svg$/, ".png"), directory), png);
  rendered++;
}
console.log(`Rendered ${rendered} emojis.`);
