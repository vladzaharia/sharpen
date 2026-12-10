// Builds the app icon (the reverse "Four" mark on a Rafters square, clear space
// of one bar plus one gap) and its PNGs, and copies the served brand files.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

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

// The three installable apps' icons. The artwork sits inside the central 80%
// on a full-bleed ground, so the maskable file is the same square.
for (const app of ["player", "gameday", "sharpening"]) {
  const dir = `public/app-icons/${app}`;
  await mkdir(path(dir), { recursive: true });
  const source = file(`assets/app-icons/${app}.svg`);
  for (const [name, size] of [
    ["180", 180],
    ["192", 192],
    ["512", 512],
    ["512-maskable", 512],
  ])
    await sharp(source, { density: (72 * size) / 512 })
      .resize(size, size)
      .png()
      .toFile(file(`${dir}/${name}.png`));
}
