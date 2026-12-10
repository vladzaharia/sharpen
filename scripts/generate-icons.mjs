// Builds the app icon (the reverse "Four" mark on a Rafters square, clear space
// of one bar plus one gap) and its PNGs, and copies the served brand files.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

const root = new URL("../", import.meta.url);
const path = (p) => new URL(p, root);
const reverse = await readFile(path("assets/brand/four-reverse.svg"), "utf8");
const marks = [...reverse.matchAll(/<path [^>]*\/>/g)].map((m) => m[0]);
if (marks.length !== 2) throw new Error("four-reverse.svg: expected two paths");

const icon = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 23 23"><title>Sharpen</title><rect width="23" height="23" fill="#0F161C"/><g transform="translate(4 4)">${marks.join("")}</g></svg>\n`;
await writeFile(path("assets/icon.svg"), icon);
for (const size of [128, 512])
  await sharp(Buffer.from(icon), { density: (72 * size) / 512 })
    .resize(size, size)
    .png()
    .toFile(path(`assets/icon-${size}.png`).pathname);

await mkdir(path("public/brand"), { recursive: true });
for (const name of [
  "four-reverse.svg",
  "four-favicon-16.svg",
  "four-favicon-32.svg",
])
  await copyFile(path(`assets/brand/${name}`), path(`public/brand/${name}`));
await sharp(Buffer.from(icon), { density: 72 * (32 / 512) })
  .resize(32, 32)
  .png()
  .toFile(path("public/brand/favicon-32.png").pathname);
