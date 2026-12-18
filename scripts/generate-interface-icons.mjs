// Keep the source silhouettes intact. Only the app UI, installed icons and
// their tab marks use these colours, independently of the public site.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
  APP_MARK_ACCENTS,
  APP_SNOW,
  APP_THEME,
  appMarkPath,
  interfaceMarkPath,
} from "../src/core/app-names.ts";
import { editionNames } from "../src/core/editions.ts";
import { TEAL } from "../src/core/theme.ts";
import { editionDrawing } from "./edition-icons.ts";

const asset = (path) =>
  fileURLToPath(new URL(`../public${path}`, import.meta.url));
const readDrawing = (name) =>
  readFile(new URL(`../assets/interface/${name}.svg`, import.meta.url), "utf8");

// A PNG-backed ICO keeps older tab and bookmark requests on the same drawing.
function ico(png) {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header[6] = header[7] = 32;
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(header.length, 18);
  return Buffer.concat([header, png]);
}

const paths = {};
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
  // The live preview, browser tile and phone launchers use these exact paths.
  const shapes = [
    ...snow.matchAll(/<path [^>]*?fill="(#[\da-f]+)"[^>]*? d="([^"]+)"/gi),
  ];
  if (!shapes.length || shapes.length !== snow.match(/<path /g)?.length)
    throw new Error(`Unexpected artwork for ${app}`);
  paths[app] = shapes.map(([, fill, d]) => ({
    accent: fill === accent.snow,
    d,
  }));
  await mkdir(`${dir}/editions`, { recursive: true });
  for (const edition of editionNames) {
    await writeFile(
      `${dir}/editions/${edition}.svg`,
      editionDrawing(app, edition, paths[app]),
    );
  }
  await writeFile(asset(interfaceMarkPath(app, "snow")), snow);
  await writeFile(asset(interfaceMarkPath(app, "ink")), ink);
  // The originals span 14 of 16 units. Center 12 of those units on a
  // rounded tab tile so the outer edges land on pixels at both tab sizes.
  const favicon = snow
    .replaceAll('="256"', '="32"')
    .replace(
      "<path",
      `<rect width="16" height="16" rx="3.5" fill="${APP_THEME}"/><g transform="translate(8 8) scale(${12 / 14}) translate(-8 -8)"><path`,
    )
    .replace("</svg>", "</g></svg>");
  await writeFile(`${dir}/favicon.svg`, favicon);
  for (const size of [16, 32]) {
    const png = await sharp(Buffer.from(favicon), { density: (72 * size) / 32 })
      .png()
      .toBuffer();
    await writeFile(`${dir}/${size}.png`, png);
    if (size === 32) await writeFile(`${dir}/favicon.ico`, ico(png));
  }
  // Phone launchers supply the corner mask. Keep the whole tile opaque,
  // with extra room for the artwork inside Android's safe circle.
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

await writeFile(
  new URL("../src/core/mark-paths.json", import.meta.url),
  `${JSON.stringify(paths, null, 2)}\n`,
);

for (const [file, alias] of [
  ["180.png", "/apple-touch-icon.png"],
  ["32.png", "/brand/favicon-32.png"],
  ["favicon.ico", "/favicon.ico"],
])
  await copyFile(asset(`/app-icons/launcher/${file}`), asset(alias));

// Rally's method switch uses one ink even when a team color is selected.
await writeFile(
  asset("/app-icons/gameday/hone-mono.svg"),
  (await readDrawing("hone")).replaceAll(TEAL, APP_SNOW),
);
