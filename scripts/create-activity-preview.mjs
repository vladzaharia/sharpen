// Rebuild the Discord preview. --review DIR writes both encodes there instead.
// Requires ffmpeg, ffprobe and Playwright's Chromium. No external assets.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { ink, source } from "./activity-reel/arena.mjs";
import { draw, fps, frames } from "./activity-reel/reel-src.js";

const {
  values: { review },
} = parseArgs({ options: { review: { type: "string" } } });
const destination = review
  ? path.resolve(review)
  : fileURLToPath(new URL("../assets/activity", import.meta.url));
const work = await mkdtemp(path.join(tmpdir(), "sharpen-reel-"));
const width = 1920;
const height = 1080;

function face(family) {
  const font = source(
    `public/fonts/${family.toLowerCase()}-latin.woff2`,
  ).toString("base64");
  const stretch = family === "Archivo" ? "font-stretch:62% 125%;" : "";
  return `@font-face{font-family:${family};font-weight:100 900;${stretch}src:url(data:font/woff2;base64,${font}) format("woff2")}`;
}

async function render() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.route("**/*", (route) => route.abort());
    await page.setContent(`<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
       ${face("Archivo")}${face("Inter")}
       body{margin:0;background:${ink}}svg{display:block;width:100vw;height:100vh}
       </style></head><body><svg id="stage" viewBox="0 0 1024 576" stroke-linejoin="round" stroke-linecap="round"></svg></body></html>`);
    const loaded = await page.evaluate(async () => {
      const fonts = await Promise.all(
        ["820 64px Archivo", "600 48px Inter"].map((f) =>
          document.fonts.load(f),
        ),
      );
      await document.fonts.ready;
      return fonts.map((f) => f.length);
    });
    assert.deepEqual(loaded, [1, 1]);
    assert.equal(
      draw(0),
      draw(frames - 1),
      "Loop seam must return to the invitation",
    );
    for (let i = 0; i < frames; ++i) {
      await page.evaluate((scene) => {
        document.querySelector("#stage").innerHTML = scene;
      }, draw(i));
      await page.screenshot({
        path: path.join(work, `f${String(i).padStart(4, "0")}.png`),
      });
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

async function encode(name, w, h, quality) {
  const file = path.join(work, name);
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-framerate",
      String(fps),
      "-i",
      path.join(work, "f%04d.png"),
      "-vf",
      `scale=${w}:${h}:flags=lanczos+accurate_rnd:out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv`,
      "-an",
      "-c:v",
      "libx264",
      "-threads",
      "4",
      "-profile:v",
      "high",
      "-preset",
      "slow",
      "-crf",
      String(quality),
      "-colorspace",
      "bt709",
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
      "-movflags",
      "+faststart",
      file,
    ],
    { stdio: "inherit" },
  );
  const { streams, format } = JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-count_frames",
        "-show_entries",
        "stream=codec_name,codec_type,width,height,pix_fmt,color_space,color_primaries,color_transfer,color_range,avg_frame_rate,nb_read_frames:format=duration,size",
        "-of",
        "json",
        file,
      ],
      { encoding: "utf8" },
    ),
  );
  assert.equal(streams.length, 1, "The reel must be silent");
  const [video] = streams;
  assert.equal(video.codec_name, "h264");
  assert.equal(video.codec_type, "video");
  assert.equal(video.width, w);
  assert.equal(video.height, h);
  assert.equal(video.pix_fmt, "yuv420p");
  assert.equal(video.color_range, "tv");
  for (const key of ["color_space", "color_primaries", "color_transfer"])
    assert.equal(video[key], "bt709");
  assert.equal(video.avg_frame_rate, `${fps}/1`);
  assert.equal(Number(video.nb_read_frames), frames);
  assert.equal(Number(format.duration), frames / fps);
  assert.ok(Number(format.duration) < 10);
  const mp4 = await readFile(file);
  assert.ok(
    mp4.indexOf("moov") > 0 && mp4.indexOf("moov") < mp4.indexOf("mdat"),
    "Metadata must lead the stream",
  );
  if (w === 640)
    assert.ok(mp4.length < 1_000_000, "Preview must fit Discord's 1 MB limit");
  const output = path.join(destination, name);
  await copyFile(file, output);
  console.log(
    `${output} · ${w}×${h} · ${format.duration}s · ${format.size} bytes`,
  );
}

try {
  await render();
  await mkdir(destination, { recursive: true });
  await encode("preview.mp4", 640, 360, 16);
  if (review) await encode("master.mp4", width, height, 13);
} finally {
  await rm(work, { recursive: true, force: true });
}
