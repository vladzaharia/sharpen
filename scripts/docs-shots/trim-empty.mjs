// Trims the empty background below the content of desktop shots, keeping name and width.
// Usage: node scripts/docs-shots/trim-empty.mjs   (run after a capture; safe to run twice)
import fs from "node:fs/promises";
import sharp from "sharp";
import { outDir } from "./common.mjs";

const pad = 96;
for (const file of await fs.readdir(outDir)) {
  if (!file.endsWith("-desktop.webp") || file.startsWith("kit-")) continue;
  const { data, info } = await sharp(outDir + file)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  // The sidebar's footer links sit at the bottom of every page, so look right of the sidebar.
  const left = width > 2000 ? Math.floor(width * 0.14) : 0;
  const at = (x, y) => (y * width + x) * channels;
  const ref = at(Math.floor(width * 0.6), height - 1);
  let last = 0;
  for (let y = height - 1; y >= 0 && !last; y--)
    for (let x = left; x < width; x += 2) {
      const o = at(x, y);
      let d = 0;
      for (let k = 0; k < 3; k++) d += Math.abs(data[o + k] - data[ref + k]);
      if (d > 14) {
        last = y;
        break;
      }
    }
  const cut = Math.min(height, last + pad);
  if (height - cut < height * 0.12) continue;
  const buffer = await sharp(data, { raw: info })
    .extract({ left: 0, top: 0, width, height: cut })
    .webp({ quality: 82, effort: 6 })
    .toBuffer();
  await fs.writeFile(outDir + file, buffer);
  console.log(`${file} ${width}x${height} -> ${width}x${cut}`);
}
