import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(root, "assets/activity/preview.mp4");
const scratch = await mkdtemp(
  path.join(os.tmpdir(), "sharpen-activity-promo-"),
);
const fps = 24;
const frameCount = 239;
const navy = "#0b1118";
const teal = "#28a07c";
const white = "#f3f6f8";
const readImage = async (file) =>
  `data:image/png;base64,${(await readFile(path.join(root, file))).toString("base64")}`;
const [art, cover, radius, fire, half, fiveEighths, threeEighths] =
  await Promise.all(
    [
      "assets/activity/promo-art.png",
      "assets/activity/cover.png",
      "assets/emojis/radius_ring.png",
      "assets/emojis/fire_ring.png",
      "assets/emojis/hollow_1_2.png",
      "assets/emojis/hollow_5_8.png",
      "assets/emojis/hollow_3_8.png",
    ].map(readImage),
  );
const clamp = (n) => Math.max(0, Math.min(1, n));
const ease = (n) => 1 - (1 - clamp(n)) ** 3;
const enter = (time, start, duration = 0.4) => ease((time - start) / duration);
const visibility = (time, start, end) =>
  clamp((time - start) / 0.22) * clamp((end - time) / 0.22);
const image = (source, x, y, width, height) =>
  `<image href="${source}" x="${x}" y="${y}" width="${width}" height="${height}"/>`;
const text = (copy, x, y, size, fill = white, spacing = -1.2) =>
  `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" font-weight="700" letter-spacing="${spacing}" font-family="Arial, DejaVu Sans, sans-serif">${copy}</text>`;
const check = (x, y, progress, color = white, scale = 1) =>
  `<path d="M0 0l8 8 16-19" transform="translate(${x} ${y}) scale(${scale})" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="40" stroke-dashoffset="${40 * (1 - clamp(progress))}"/>`;

function frame(time) {
  const intro = visibility(time + 0.22, 0, 2.68);
  const hollows = visibility(time, 2.28, 5.09);
  const slots = visibility(time, 4.87, 7.97);
  const end = enter(time, 7.62, 0.36);
  const zoom = 1.045 + 0.018 * Math.sin((time / 10) * Math.PI);
  const background = `<g transform="translate(${320 - 320 * zoom} ${180 - 180 * zoom}) scale(${zoom})">${image(art, 0, 0, 640, 360)}</g>`;
  const copyIn = enter(time, 0.08);
  let content = `<g opacity="${intro}"><g transform="translate(${(1 - copyIn) * -18} 0)" opacity="${copyIn}">
    <rect x="44" y="80" width="${40 + enter(time, 0.15) * 30}" height="3" rx="1.5" fill="${teal}"/>
    ${text("GAME DAY.", 40, 145, 57)}
    <g opacity="${enter(time, 0.48)}" transform="translate(0 ${(1 - enter(time, 0.48)) * 12})">${text("GET AN EDGE.", 43, 191, 36, white, -0.8)}</g>
  </g></g>`;
  const hollowTime = time - 2.28;
  content += `<g opacity="${hollows}"><rect width="640" height="360" fill="${navy}" opacity="0.55"/>
    <g transform="translate(0 ${(1 - enter(hollowTime, 0)) * 14})">${text("YOUR HOLLOW.", 43, 112, 43)}</g>`;
  const choices = [
    [radius, half],
    [radius, fiveEighths],
    [fire, threeEighths],
  ];
  for (const [index, [ring, size]] of choices.entries()) {
    const appear = enter(hollowTime, 0.13 + index * 0.1);
    const x = 44 + index * 176;
    const selected = enter(hollowTime, 0.95);
    content += `<g opacity="${appear}" transform="translate(0 ${(1 - appear) * 20})">
      <rect x="${x}" y="150" width="152" height="102" rx="17" fill="${navy}" fill-opacity="0.86" stroke="${index === 0 && selected ? teal : "#2b3d4b"}" stroke-width="${index === 0 ? 1 + selected * 1.5 : 1}"/>
      ${image(ring, x + 12, 170, 65, 65)}${image(size, x + 79, 171, 60, 60)}
      ${index === 0 ? `<g opacity="${selected}"><circle cx="${x + 137}" cy="245" r="13" fill="${teal}"/>${check(x + 129, 247, selected, white, 0.65)}</g>` : ""}
    </g>`;
  }
  content += `</g>`;
  const slotTime = time - 4.87;
  content += `<g opacity="${slots}"><rect width="640" height="360" fill="${navy}" opacity="0.25"/>
    <g transform="translate(${(1 - enter(slotTime, 0)) * -18} 0)">
      ${text("RESERVE", 42, 119, 51)}${text("YOUR SLOT.", 42, 174, 51)}
    </g>`;
  for (let index = 0; index < 3; index++) {
    const x = 44 + index * 105;
    const appear = enter(slotTime, 0.18 + index * 0.09);
    const selected = index === 1 ? enter(slotTime, 1.05) : 0;
    content += `<g opacity="${appear}" transform="translate(0 ${(1 - appear) * 14})">
      <rect x="${x}" y="214" width="88" height="62" rx="13" fill="${selected ? teal : navy}" fill-opacity="${selected ? 1 : 0.9}" stroke="${selected ? teal : "#486171"}" stroke-width="${selected ? 2 : 1}"/>
      <g opacity="${1 - selected}">${text(`0${index + 1}`, x + 25, 255, 27, "#becbd3", 1)}</g>
      <g opacity="${selected}">${check(x + 31, 247, selected)}</g>
    </g>`;
  }
  content += `</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 640 360">
    <defs><linearGradient id="shade"><stop stop-color="${navy}" stop-opacity="0.18"/><stop offset="0.8" stop-color="${navy}" stop-opacity="0"/></linearGradient></defs>
    <rect width="640" height="360" fill="${navy}"/>${background}<rect width="640" height="360" fill="url(#shade)"/>
    ${content}<g opacity="${end}">${image(cover, 0, 0, 640, 360)}</g>
  </svg>`;
}

try {
  const reviewFrames = new Map([
    [30, "game-day"],
    [89, "your-hollow"],
    [161, "reserve-slot"],
    [221, "sharpen"],
  ]);
  for (let index = 0; index < frameCount; index++) {
    const png = new Resvg(frame(index / fps)).render().asPng();
    const destination = path.join(
      scratch,
      `${String(index).padStart(4, "0")}.png`,
    );
    await writeFile(destination, png);
    if (process.env.SHARPEN_ART_REVIEW_DIR && reviewFrames.has(index)) {
      await mkdir(process.env.SHARPEN_ART_REVIEW_DIR, { recursive: true });
      await copyFile(
        destination,
        path.join(
          process.env.SHARPEN_ART_REVIEW_DIR,
          `${reviewFrames.get(index)}.png`,
        ),
      );
    }
  }
  const common = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-framerate",
    String(fps),
    "-i",
    path.join(scratch, "%04d.png"),
    "-vf",
    "scale=640:360:flags=lanczos,format=yuv420p",
    "-an",
    "-frames:v",
    String(frameCount),
    "-r",
    String(fps),
    "-c:v",
    "libx264",
    "-preset",
    "slow",
    "-profile:v",
    "main",
    "-b:v",
    "340k",
    "-passlogfile",
    path.join(scratch, "encode"),
  ];
  execFileSync("ffmpeg", [...common, "-pass", "1", "-f", "null", os.devNull]);
  execFileSync("ffmpeg", [
    ...common,
    "-pass",
    "2",
    "-movflags",
    "+faststart",
    "-metadata",
    "title=Sharpen — Game day. Get an edge.",
    output,
  ]);
  const details = JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_name,width,height,pix_fmt,nb_frames:format=duration,size",
        "-of",
        "json",
        output,
      ],
      { encoding: "utf8" },
    ),
  );
  assert.equal(details.streams.length, 1);
  assert.equal(details.streams[0].codec_name, "h264");
  assert.equal(details.streams[0].width, 640);
  assert.equal(details.streams[0].height, 360);
  assert.equal(details.streams[0].pix_fmt, "yuv420p");
  assert.equal(Number(details.streams[0].nb_frames), frameCount);
  assert.ok(
    Number(details.format.duration) > 9.9 &&
      Number(details.format.duration) < 10,
  );
  assert.ok(
    (await stat(output)).size < 500000,
    "Preview must fit Discord's 0.5 MB limit",
  );
  console.log(
    `Created ${output}: 640×360, ${details.format.duration} seconds, ${details.format.size} bytes`,
  );
} finally {
  await rm(scratch, { recursive: true, force: true });
}
