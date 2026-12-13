// Keep the source silhouettes intact. Only the app UI, installed icons and
// their tab marks use these colours, independently of the public site.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
  APP_MARK_ACCENTS,
  APP_SNOW,
  APP_THEME,
  appMarkPath,
  interfaceMarkPath,
} from "../src/core/app-names.ts";

const asset = (path) =>
  fileURLToPath(new URL(`../public${path}`, import.meta.url));
for (const [app, accent] of Object.entries(APP_MARK_ACCENTS)) {
  const dir = asset(`/app-icons/${app}`);
  await mkdir(dir, { recursive: true });
  const source = await readFile(
    asset(app === "launcher" ? "/brand/four-reverse.svg" : appMarkPath(app)),
    "utf8",
  );
  const mark = (variant) => source.replaceAll("#169B88", accent[variant]);
  for (const [name, ink] of [
    ["ink", APP_THEME],
    ["snow", APP_SNOW],
  ]) {
    await writeFile(
      asset(interfaceMarkPath(app, name)),
      mark(name).replaceAll("#F2F5F4", ink),
    );
  }
  // Keep the light-scheme fills as the fallback for static PNGs.
  const darkAccent =
    accent.snow === accent.ink
      ? ""
      : `[fill="${accent.ink}"]{fill:${accent.snow}}`;
  const favicon = mark("ink")
    .replaceAll(/="(?:256|240)"/g, '="32"')
    .replaceAll('fill="#F2F5F4"', 'class="ink"')
    .replace(
      "</title>",
      `</title><style>.ink{fill:${APP_THEME}}@media (prefers-color-scheme:dark){.ink{fill:${APP_SNOW}}${darkAccent}}</style>`,
    );
  await writeFile(`${dir}/favicon.svg`, favicon);
  for (const size of app === "launcher" ? [32] : [16, 32]) {
    await sharp(Buffer.from(favicon))
      .resize(size, size)
      .png()
      .toFile(`${dir}/${size}.png`);
  }
  if (app === "launcher") continue;
  // The maskable tile keeps the drawing inside Android's safe circle.
  for (const [name, size, drawing] of [
    ["180", 180, 120],
    ["192", 192, 128],
    ["512", 512, 342],
    ["512-maskable", 512, 304],
  ]) {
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
