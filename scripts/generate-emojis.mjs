// The emoji set, in one command:
//   npm run generate:emojis
// The SVG files in assets/emojis/ are the drawings. This script redraws the jersey numbers number_00 ... number_99
// and renders every SVG to the 128 x 128 PNG that scripts/register-emojis.ts uploads.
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
