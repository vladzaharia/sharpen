// Rebuilds assets/activity/preview.mp4 from the drawing sources in scripts/activity-reel/.
// Needs ffmpeg and ffprobe on the path and Playwright's Chromium.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const reel = path.join(root, "scripts/activity-reel");
const output = path.join(root, "assets/activity/preview.mp4");
const { chromium } = createRequire(import.meta.url)("playwright");
const fps = 30;
const frameCount = 298;

const reverse = await readFile(
  path.join(root, "assets/brand/four-reverse.svg"),
  "utf8",
);
const ds = [...reverse.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
const bars = [
  ...ds[0]
    .split("Z")
    .filter(Boolean)
    .map((d) => `${d}Z`),
  ds[1],
];
assert.equal(bars.length, 4, "expected four bars in the mark");
const font = async (file) =>
  (await readFile(path.join(root, "public/fonts", file))).toString("base64");
const face = async (family, file) =>
  `@font-face{font-family:"${family}";font-weight:100 900;font-display:block;src:url(data:font/woff2;base64,${await font(file)}) format("woff2")}`;
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Sharpen preview reel</title>
<style>
${await face("Big Shoulders", "big-shoulders-latin.woff2")}
${await face("Public Sans", "public-sans-latin.woff2")}
html,body{margin:0;background:#0F161C}
svg{display:block;width:100vw;height:auto;max-height:100vh}
</style></head>
<body><svg id="reel" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 576"></svg>
<script>
${await readFile(path.join(reel, "lib.cjs"), "utf8")}
Art.init(${JSON.stringify(bars)});
${await readFile(path.join(reel, "reel-src.js"), "utf8")}
</script></body></html>`;

const scratch = await mkdtemp(path.join(os.tmpdir(), "sharpen-activity-reel-"));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await writeFile(path.join(scratch, "reel.html"), html);
  await page.goto(
    `${pathToFileURL(path.join(scratch, "reel.html")).href}?render`,
  );
  await page.evaluate(async () => {
    await document.fonts.load('800 64px "Big Shoulders"');
    await document.fonts.load('600 18px "Public Sans"');
    await document.fonts.ready;
  });
  const period = await page.evaluate(() => window.REEL.T);
  assert.ok(
    Math.abs(period - frameCount / fps) < 1e-9,
    `reel period ${period} does not match ${frameCount} frames`,
  );
  for (let index = 0; index < frameCount; index++) {
    await page.evaluate((t) => window.frame(t), index / fps);
    await page.screenshot({
      path: path.join(scratch, `f${String(index).padStart(4, "0")}.png`),
      clip: { x: 0, y: 0, width: 1280, height: 720 },
    });
  }
  assert.deepEqual(errors, [], "the reel page raised errors");
  execFileSync(
    "ffmpeg",
    [
      ...["-hide_banner", "-loglevel", "error", "-y"],
      ...["-framerate", String(fps), "-i", path.join(scratch, "f%04d.png")],
      ...["-vf", "scale=640:360:flags=lanczos,format=yuv420p"],
      ...["-c:v", "libx264", "-preset", "slow", "-crf", "18"],
      ...["-profile:v", "high", "-pix_fmt", "yuv420p"],
      ...["-colorspace", "bt709", "-color_primaries", "bt709"],
      ...["-color_trc", "bt709", "-movflags", "+faststart", "-an", output],
    ],
    { stdio: "inherit" },
  );
} finally {
  await browser.close();
  await rm(scratch, { recursive: true, force: true });
}

const details = JSON.parse(
  execFileSync(
    "ffprobe",
    [
      ...["-v", "error", "-show_entries"],
      "stream=codec_name,width,height,pix_fmt,nb_frames:format=duration,size",
      ...["-of", "json", output],
    ],
    { encoding: "utf8" },
  ),
);
const [video] = details.streams;
assert.equal(details.streams.length, 1, "preview must have no audio");
assert.equal(video.codec_name, "h264");
assert.equal(video.width, 640);
assert.equal(video.height, 360);
assert.equal(video.pix_fmt, "yuv420p");
assert.equal(Number(video.nb_frames), frameCount);
assert.ok(
  Number(details.format.duration) > 9.9 && Number(details.format.duration) < 10,
);
assert.ok(
  (await stat(output)).size < 500000,
  "Preview must fit Discord's 0.5 MB limit",
);
console.log(
  `Created ${output}: 640×360, ${details.format.duration} seconds, ${details.format.size} bytes`,
);
