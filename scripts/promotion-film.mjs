// Draws the two widget films that Promotions offers. Run it after a change to
// the artwork: node scripts/promotion-film.mjs
import { execFile } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";
import { chromium } from "./browsers.mjs";

const run = promisify(execFile);
const folder = await mkdtemp(join(tmpdir(), "promotion-film-"));
const browser = await chromium.launch();
try {
  const outfile = join(folder, "scenes.mjs");
  await build({
    entryPoints: ["scripts/promotion-film-scenes.ts"],
    outfile,
    bundle: true,
    format: "esm",
    platform: "node",
  });
  const { film, frame, scene, settled } = await import(pathToFileURL(outfile));
  const page = await browser.newPage({
    viewport: { width: film.width, height: film.height },
  });
  for (const phone of ["iPhone", "Android"]) {
    const frames = join(folder, phone);
    await mkdir(frames);
    let last = "";
    for (let n = 0; n < film.fps * film.seconds; n++) {
      const at = n / film.fps;
      const index = Math.floor(at / scene + 1e-9);
      const t = at - index * scene;
      const file = join(frames, `${String(n).padStart(4, "0")}.png`);
      if (t > settled && last) await copyFile(last, file);
      else {
        await page.setContent(
          `<style>*{margin:0}svg{display:block}</style>${frame(phone, index, t)}`,
        );
        await writeFile(file, await page.screenshot());
        last = file;
      }
    }
    const name = `web/promotion/media/widget-video-${phone.toLowerCase()}`;
    await run("ffmpeg", [
      ...["-y", "-v", "error", "-framerate", String(film.fps)],
      ...["-i", join(frames, "%04d.png")],
      ...["-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"],
      ...["-c:v", "libx264", "-preset", "slow", "-crf", "17"],
      ...["-color_primaries", "bt709", "-color_trc", "bt709"],
      ...["-colorspace", "bt709", "-color_range", "tv"],
      ...["-map_metadata", "-1", "-movflags", "+faststart", `${name}.mp4`],
    ]);
    const poster = join(frames, `${String(film.fps * 2).padStart(4, "0")}.png`);
    const png = await readFile(poster, "base64");
    const webp = await page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext("2d")?.drawImage(image, 0, 0);
      return canvas.toDataURL("image/webp", 0.92).split(",")[1] ?? "";
    }, png);
    await writeFile(`${name}.webp`, webp, "base64");
  }
} finally {
  await browser.close();
  await rm(folder, { recursive: true, force: true });
}
