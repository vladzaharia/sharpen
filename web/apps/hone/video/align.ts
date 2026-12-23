import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
import type { ReadReplay } from "../replay/context";
import { readReplayFile } from "../replay/media";
import { validIndex } from "../replay/timeline";
import {
  activity,
  height,
  hz,
  matchMotion,
  sampleWindow,
  type Trace,
  width,
} from "./motion-match";

function wait(
  video: HTMLVideoElement,
  event: "loadeddata" | "seeked",
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    function done() {
      clear();
      resolve();
    }
    function fail() {
      clear();
      reject(signal.reason ?? Error("Video unavailable"));
    }
    function clear() {
      video.removeEventListener(event, done);
      video.removeEventListener("error", fail);
      signal.removeEventListener("abort", fail);
    }
    video.addEventListener(event, done);
    video.addEventListener("error", fail);
    signal.addEventListener("abort", fail);
  });
}

async function trace(
  blob: Blob,
  origin: number,
  first: number,
  last: number,
  signal: AbortSignal,
): Promise<Trace> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw Error();
  const media = document.createElement("video");
  media.muted = true;
  media.playsInline = true;
  media.preload = "auto";
  const url = URL.createObjectURL(blob);
  const samples: number[][] = [[], [], []];
  // WebKit on Linux draws transparent pixels from a video outside the document.
  media.style.cssText = "position:fixed;inline-size:0;block-size:0";
  document.body.appendChild(media);
  try {
    const ready = wait(media, "loadeddata", signal);
    media.src = url;
    await ready;
    let previous: Uint8ClampedArray | undefined;
    for (let n = first; n <= last; n++) {
      signal.throwIfAborted();
      // Sample just inside a frame. A seek on the boundary can decode the
      // preceding picture after subtracting a large session timestamp.
      const time = (n - origin * hz) / hz + 1 / 48;
      if (time >= media.duration) break;
      if (Math.abs(time - media.currentTime) > 0.001) {
        const seeking = wait(media, "seeked", signal);
        media.currentTime = Math.max(0, time);
        await seeking;
      }
      ctx.drawImage(media, 0, 0, width, height);
      const pixels = ctx.getImageData(0, 0, width, height).data;
      if (previous)
        activity(previous, pixels).forEach((v, i) => {
          samples[i]?.push(v);
        });
      previous = pixels;
    }
    return { first, samples };
  } finally {
    media.removeAttribute("src");
    media.load();
    media.remove();
    URL.revokeObjectURL(url);
  }
}

// Only after the goalie selects a file. Reuse one already authorized rink
// part, never a whole game or a provider request. No local picture leaves.
export async function alignFootage(
  file: File,
  seconds: number,
  estimate: number,
  replay: Pick<ReplayListing, "id" | "seconds">,
  load: ReadReplay,
  signal: AbortSignal,
) {
  const response = await load(replay.id, {}, signal);
  const manifest = await readReplayFile(response, "json", signal);
  const index: unknown = JSON.parse(await manifest.text());
  if (!validIndex(index) || index.seconds !== replay.seconds) return;
  const window = sampleWindow(index, estimate, seconds);
  if (!window) return;
  const { part, from, to, first, end } = window;
  const reference = await load(replay.id, { part: part.index }, signal);
  const blob = await readReplayFile(reference, "movie", signal);
  signal.throwIfAborted();
  const rink = await trace(blob, part.start, first, end, signal);
  const local = await trace(file, 0, from, to, signal);
  return matchMotion(local, rink, estimate);
}
