// Builds the app icon (the reverse "Four" mark on a Rafters square, clear space
// of one bar plus one gap) and its PNGs, and copies the served brand files.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { APP_NAMES } from "../src/core/app-names.ts";

const root = new URL("../", import.meta.url);
const path = (p) => new URL(p, root);
const file = (p) => fileURLToPath(path(p));
const reverse = await readFile(path("assets/brand/four-reverse.svg"), "utf8");
const marks = [...reverse.matchAll(/<path [^>]*\/>/g)].map((m) => m[0]);
if (marks.length !== 2) throw new Error("four-reverse.svg: expected two paths");

const icon = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 23 23"><title>Sharpen</title><rect width="23" height="23" fill="#0F161C"/><g transform="translate(4 4)">${marks.join("")}</g></svg>\n`;
await writeFile(path("assets/icon.svg"), icon);
for (const size of [128, 512])
  await sharp(Buffer.from(icon), { density: (72 * size) / 512 })
    .resize(size, size)
    .png()
    .toFile(file(`assets/icon-${size}.png`));

await mkdir(path("public/brand"), { recursive: true });
for (const name of [
  "four-reverse.svg",
  "four-favicon-16.svg",
  "four-favicon-32.svg",
])
  await copyFile(path(`assets/brand/${name}`), path(`public/brand/${name}`));
await sharp(file("assets/brand/four-favicon-32.svg"))
  .resize(32, 32)
  .png()
  .toFile(file("public/brand/favicon-32.png"));

// The mark in the middle of skate-label QR codes: reverse on the dark paper,
// the ink version on the white paper.
const labelMark = async (name) =>
  (
    await sharp(file(`assets/brand/${name}`), { density: 72 * (128 / 15) })
      .resize(128, 128)
      .png()
      .toBuffer()
  ).toString("base64");
await writeFile(
  path("src/label-icon.json"),
  `${JSON.stringify({ data: await labelMark("four-reverse.svg"), light: await labelMark("four.svg") }, null, 2)}\n`,
);

// The bare domain represents Sharpen, including when saved to an iOS home screen.
await sharp(Buffer.from(icon))
  .resize(180, 180)
  .png()
  .toFile(file("public/apple-touch-icon.png"));

// Small tabs get a larger drawing. Maskable tiles keep the entire drawing in
// the central safe circle, even when Android applies a circular mask.
for (const app of Object.keys(APP_NAMES)) {
  const dir = `public/app-icons/${app}`;
  // Match Sharpen's transparent tab mark. Only the ink changes in dark tabs.
  const mark = await readFile(path(`${dir}/mark.svg`), "utf8");
  const favicon = mark
    .replaceAll('="256"', '="32"')
    .replaceAll('fill="#F2F5F4"', 'class="ink"')
    .replace(
      "</title>",
      "</title><style>.ink{fill:#0F161C}@media (prefers-color-scheme:dark){.ink{fill:#F2F5F4}}</style>",
    );
  await writeFile(path(`${dir}/favicon.svg`), favicon);
  for (const size of [16, 32])
    await sharp(Buffer.from(favicon))
      .resize(size, size)
      .png()
      .toFile(file(`${dir}/${size}.png`));
  for (const [name, size, drawing] of [
    ["180", 180, 120],
    ["192", 192, 128],
    ["512", 512, 342],
    ["512-maskable", 512, 304],
  ]) {
    const inset = (size - drawing) / 2;
    const background = "#0F161C";
    await sharp(file(`${dir}/mark.svg`), { density: 144 })
      .resize(drawing, drawing)
      .flatten({ background })
      .extend({
        top: inset,
        bottom: inset,
        left: inset,
        right: inset,
        background,
      })
      .png()
      .toFile(file(`${dir}/${name}.png`));
  }
}
