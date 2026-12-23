import { mkdir } from "node:fs/promises";
import sharp from "sharp";
import {
  APP_MARK_ACCENTS,
  appGround,
  interfaceMarkPath,
} from "../src/core/app-names.ts";
import { startupImages } from "../src/core/app-startup.ts";

// Generate at build time so even a script-free sign-in can launch with its
// own mark. Safari saves the matching portrait and landscape images at install.
for (const id of Object.keys(APP_MARK_ACCENTS)) {
  const drawing = `public${interfaceMarkPath(id, "snow")}`;
  const background = appGround(id);
  const folder = `public/app-icons/${id}/startup`;
  await mkdir(folder, { recursive: true });
  await Promise.all(
    startupImages.map(async ({ width, height, file, scale }) => {
      const size = 96 * scale;
      const x = (width - size) / 2;
      const y = (height - size) / 2;
      await sharp(drawing, { density: 144 })
        .resize(size, size)
        .flatten({ background })
        .extend({
          top: Math.floor(y),
          bottom: Math.ceil(y),
          left: Math.floor(x),
          right: Math.ceil(x),
          background,
        })
        .png({ compressionLevel: 9 })
        .toFile(`${folder}/${file}`);
    }),
  );
}
