// Keep Discord's square and the printed center marks on the same source as Home.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { APP_THEME, interfaceMarkPath } from "../src/core/app-names.ts";
import "./generate-interface-icons.mjs";

const root = new URL("../", import.meta.url);
const path = (p) => new URL(p, root);
const file = (p) => fileURLToPath(path(p));
const launcher = (mode) => file(`public${interfaceMarkPath("launcher", mode)}`);
const drawing = await readFile(launcher("snow"), "utf8");
const marks = [...drawing.matchAll(/<path [^>]*\/>/g)].map((m) => m[0]);
if (marks.length !== 2) throw new Error("Slot Cut needs its body and blade.");

// Inside Discord's circular crop, even the outer corners need clear space.
const icon = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 16 16"><title>Sharpen</title><rect width="16" height="16" fill="${APP_THEME}"/><g transform="translate(8 8) scale(0.75) translate(-8 -8)">${marks.join("")}</g></svg>\n`;
await writeFile(path("assets/icon.svg"), icon);
for (const size of [128, 512, 1024])
  await sharp(Buffer.from(icon))
    .resize(size, size)
    .flatten({ background: APP_THEME })
    .png()
    .toFile(file(`assets/icon-${size}.png`));

// Preserve the original public paths for previous downloads and bookmarks.
await mkdir(path("public/brand"), { recursive: true });
for (const name of [
  "four-reverse.svg",
  "four-favicon-16.svg",
  "four-favicon-32.svg",
])
  await copyFile(path(`assets/brand/${name}`), path(`public/brand/${name}`));

const labelMark = async (mode) =>
  (await sharp(launcher(mode)).resize(128, 128).png().toBuffer()).toString(
    "base64",
  );
await writeFile(
  path("src/label-icon.json"),
  `${JSON.stringify({ data: await labelMark("snow"), light: await labelMark("ink") }, null, 2)}\n`,
);
