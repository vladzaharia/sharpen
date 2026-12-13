// Keep the source silhouettes intact. Only the app UI, installed icons and
// their tab marks use these colours, independently of the public site.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
  APP_MARK_ACCENTS,
  APP_NAMES,
  APP_SNOW,
  APP_THEME,
  appMarkPath,
  interfaceMarkPath,
} from "../src/core/app-names.ts";
import { TEAL } from "../src/core/theme.ts";

const asset = (path) =>
  fileURLToPath(new URL(`../public${path}`, import.meta.url));
const readDrawing = (name) =>
  readFile(new URL(`../assets/interface/${name}.svg`, import.meta.url), "utf8");

for (const [app, accent] of Object.entries(APP_MARK_ACCENTS)) {
  const dir = asset(`/app-icons/${app}`);
  await mkdir(dir, { recursive: true });
  // The four destinations share their original drawings with the public site.
  const drawing = { launcher: "slot-cut", auth: "slot-lock" }[app];
  const snow = drawing
    ? await readDrawing(drawing)
    : (await readFile(asset(appMarkPath(app)), "utf8"))
        .replaceAll("#169B88", accent.snow)
        .replaceAll("#F2F5F4", APP_SNOW);
  const ink = snow
    .replaceAll(accent.snow, accent.ink)
    .replaceAll(APP_SNOW, APP_THEME);
  await writeFile(asset(interfaceMarkPath(app, "snow")), snow);
  await writeFile(asset(interfaceMarkPath(app, "ink")), ink);
  // Keep the light-scheme fills as the fallback for static PNGs.
  const darkAccent =
    accent.snow === accent.ink
      ? ""
      : `[fill="${accent.ink}"]{fill:${accent.snow}}`;
  const favicon = ink
    .replaceAll('="256"', '="32"')
    .replaceAll(`fill="${APP_THEME}"`, 'class="ink"')
    .replace(
      "</title>",
      `</title><style>.ink{fill:${APP_THEME}}@media (prefers-color-scheme:dark){.ink{fill:${APP_SNOW}}${darkAccent}}</style>`,
    );
  await writeFile(`${dir}/favicon.svg`, favicon);
  for (const size of [16, 32]) {
    await sharp(Buffer.from(favicon))
      .resize(size, size)
      .png()
      .toFile(`${dir}/${size}.png`);
  }
  // The maskable tile keeps the drawing inside Android's safe circle.
  for (const [name, size, drawing] of [
    ["180", 180, 120],
    ["192", 192, 128],
    ["512", 512, 342],
    ["512-maskable", 512, 304],
  ]) {
    if (!Object.hasOwn(APP_NAMES, app) && size !== 180) continue;
    const inset = (size - drawing) / 2;
    await sharp(asset(interfaceMarkPath(app, "snow")), { density: 144 })
      .resize(drawing, drawing)
      .flatten({ background: APP_THEME })
      .extend({
        top: inset,
        bottom: inset,
        left: inset,
        right: inset,
        background: APP_THEME,
      })
      .png()
      .toFile(`${dir}/${name}.png`);
  }
}

// Rally's method switch uses one ink even when a team color is selected.
await writeFile(
  asset("/app-icons/gameday/hone-mono.svg"),
  (await readDrawing("hone")).replaceAll(TEAL, APP_SNOW),
);
