import type { VideoFeed } from "../../../../src/team/coaching/video-api";
import { FilmError, type Source } from "./model";

export const maxBytes = 8 * 1024 ** 3;
export const maxFeeds = 12;

export function validateSources(sources: Source[], blocks: number) {
  if (sources.length + blocks > maxFeeds)
    throw new FilmError("source", "Use up to 12 videos, including LiveBarn.");
  if (sources.reduce((sum, s) => sum + s.file.size, 0) > maxBytes)
    throw new FilmError("source", "Choose files totaling 8 GiB or less.");
  if (
    sources.some(
      (s) => s.file.size < 1024 || !/[.](mp4|mov)$/i.test(s.file.name),
    )
  )
    throw new FilmError("source", "Choose a nonempty MP4 or MOV.");
  if (new Set(sources.map((s) => s.file)).size !== sources.length)
    throw new FilmError("source", "Use each video once.");
}

/** Read metadata locally. Never leave the full recording attached to the page. */
export function duration(file: File, signal: AbortSignal): Promise<number> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const timer = setTimeout(fail, 30000);
    function release() {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    }
    function abort() {
      release();
      reject(signal.reason);
    }
    function fail() {
      release();
      reject(
        new FilmError(
          "duration",
          "Can’t read this video. Choose a playable MP4 or MOV.",
        ),
      );
    }
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.onloadedmetadata = () => {
      const seconds = Math.ceil(video.duration);
      if (
        !Number.isSafeInteger(seconds) ||
        seconds < 1 ||
        !video.videoWidth ||
        !video.videoHeight
      )
        return fail();
      release();
      resolve(seconds);
    };
    video.onerror = fail;
    signal.addEventListener("abort", abort, { once: true });
    video.src = url;
  });
}

type Upload = (
  file: File,
  progress: (percent: number) => void,
) => Promise<string>;
export async function feedsFor(
  sources: Source[],
  gameSeconds: number,
  blocks: number,
  cache: WeakMap<File, Pick<VideoFeed, "id" | "seconds">>,
  signal: AbortSignal,
  upload: Upload,
  progress: (percent: number) => void,
  inspect = duration,
) {
  const checked = await inspectSources(
    sources,
    gameSeconds,
    blocks,
    cache,
    signal,
    inspect,
  );
  const bytes = sources.reduce((sum, s) => sum + s.file.size, 0);
  let complete = 0;
  const feeds: VideoFeed[] = [];
  for (const { file, ...feed } of checked) {
    signal.throwIfAborted();
    const report = (percent: number) =>
      progress(Math.floor((100 * complete + percent * file.size) / bytes));
    report(0);
    const id = cache.get(file)?.id ?? (await upload(file, report));
    signal.throwIfAborted();
    if (!id)
      throw new FilmError(
        "source",
        "The video didn’t upload. Choose it again.",
      );
    cache.set(file, { id, seconds: feed.seconds });
    feeds.push({ ...feed, id });
    complete += file.size;
  }
  return feeds;
}

export async function inspectSources(
  sources: Source[],
  gameSeconds: number,
  blocks: number,
  cache: WeakMap<File, Pick<VideoFeed, "id" | "seconds">> | undefined,
  signal: AbortSignal,
  inspect = duration,
) {
  validateSources(sources, blocks);
  // Inspect every angle before the first transfer.
  let totalSeconds = blocks ? gameSeconds : 0;
  const checked = [];
  for (const source of sources) {
    signal.throwIfAborted();
    const { angle, file } = source;
    const seconds = cache?.get(file)?.seconds ?? (await inspect(file, signal));
    const offset = Number(source.offset);
    if (
      !source.offset.trim() ||
      !Number.isSafeInteger(offset) ||
      offset > gameSeconds ||
      offset < -1800 ||
      offset + seconds > gameSeconds + 1800
    )
      throw new FilmError(
        "duration",
        "Keep each video within 30 minutes of the game’s start and end.",
      );
    totalSeconds += seconds;
    if (totalSeconds > 240 * 60)
      throw new FilmError(
        "duration",
        "Use up to 240 minutes across all angles, including LiveBarn.",
      );
    checked.push({
      angle,
      file,
      offset,
      seconds,
      ...(angle === "rink" && source.panorama && { panorama: true as const }),
    });
  }
  return checked;
}
