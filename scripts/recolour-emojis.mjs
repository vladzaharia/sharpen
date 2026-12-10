// Moves the custom emoji artwork to the Night rink colours, then regenerates every PNG from its SVG:
//   npm run recolour:emojis
// Old value -> new value (case-insensitive, so a rerun changes nothing). White bodies, Amber and red stay.
//   keyline and dark ink  #102236 -> Rafters #0F161C
//   brand green           #28a07c -> Clock   #169B88   (the art uses no lighter or darker green;
//                                                      Clock light #7FD3C2 and Clock deep #0B6E60 are not needed)
// Order: recolour the SVG sources and the generators' constants, run the team generator (which redraws sharpen,
// pos_s, locker and venue and re-wraps the retrofitted glyphs), then render every PNG at 128 x 128.
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import { Resvg } from "@resvg/resvg-js";

const MAP = [
  [/#102236/gi, "#0F161C"],
  [/#28a07c/gi, "#169B88"],
];
const recolour = (text) =>
  MAP.reduce((t, [from, to]) => t.replace(from, to), text);

const assets = new URL("../assets/emojis/", import.meta.url);
const files = [
  ...(await fs.readdir(assets))
    .filter((n) => n.endsWith(".svg"))
    .map((n) => new URL(n, assets)),
  new URL("generate-profile-emojis.mjs", import.meta.url),
  new URL("generate-duty-emojis.mjs", import.meta.url),
  new URL("generate-team-emojis.mjs", import.meta.url),
];
let recoloured = 0;
for (const file of files) {
  const before = await fs.readFile(file, "utf8");
  const after = recolour(before);
  if (after !== before) {
    await fs.writeFile(file, after);
    recoloured++;
  }
}

const generated = spawnSync(
  process.execPath,
  [new URL("generate-team-emojis.mjs", import.meta.url).pathname],
  { stdio: "inherit" },
);
if (generated.status !== 0) process.exit(generated.status ?? 1);

let rendered = 0;
for (const name of await fs.readdir(assets)) {
  if (!name.endsWith(".svg")) continue;
  const svg = await fs.readFile(new URL(name, assets), "utf8");
  const png = new Resvg(svg, {
    fitTo: { mode: "width", value: 128 },
    font: { loadSystemFonts: false },
  })
    .render()
    .asPng();
  await fs.writeFile(new URL(name.replace(/\.svg$/, ".png"), assets), png);
  rendered++;
}
console.log(`Recoloured ${recoloured} files, rendered ${rendered} PNGs.`);
