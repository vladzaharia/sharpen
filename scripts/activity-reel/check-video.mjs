import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { fps, frames } from "./reel-src.js";

export async function checkVideo(input, w, h) {
  const file = input instanceof URL ? fileURLToPath(input) : input;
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
  return format;
}
