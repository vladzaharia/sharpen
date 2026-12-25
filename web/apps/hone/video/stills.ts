/** Pictures out of a file on this device. The recording is let go again after. */

const count = 9;
const kept = new WeakMap<File, string[]>();

async function draw(
  file: File,
  moments: (seconds: number) => number[],
  width: number,
  signal: AbortSignal,
): Promise<string[]> {
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  const next = (event: "loadeddata" | "seeked") =>
    new Promise<void>((resolve, reject) => {
      const stop = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
      const done = { once: true, signal: stop };
      video.addEventListener(event, () => resolve(), done);
      video.addEventListener("error", () => reject(new Error("film")), done);
      stop.addEventListener("abort", () => reject(new Error("film")), {
        once: true,
      });
    });
  const drawn: string[] = [];
  try {
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    const loaded = next("loadeddata");
    video.src = url;
    await loaded;
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(width, video.videoWidth);
    canvas.height = Math.round(
      (canvas.width * video.videoHeight) / video.videoWidth,
    );
    const pen = canvas.getContext("2d");
    if (!pen) return drawn;
    for (const moment of moments(video.duration)) {
      const seeked = next("seeked");
      video.currentTime = moment;
      await seeked;
      pen.drawImage(video, 0, 0, canvas.width, canvas.height);
      drawn.push(canvas.toDataURL("image/jpeg", 0.7));
    }
  } catch {
    // A file without pictures keeps its plain tape.
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
  return drawn;
}

/** Pictures through the whole file, for its tape. */
export async function stillsOf(file: File, signal: AbortSignal) {
  const before = kept.get(file);
  if (before) return before;
  const drawn = await draw(
    file,
    (seconds) =>
      Array.from({ length: count }, (_, i) => (seconds * (i + 0.5)) / count),
    160,
    signal,
  );
  const stills = [...new Set(drawn)];
  if (!signal.aborted) kept.set(file, stills);
  return stills;
}

/** One larger picture of a moment. */
export const stillAt = async (
  file: File,
  moment: number,
  signal: AbortSignal,
) =>
  (
    await draw(
      file,
      // Past the very start: a seek to where it stands draws nothing in Safari.
      (seconds) => [Math.max(0.05, Math.min(seconds - 0.1, moment))],
      1280,
      signal,
    )
  )[0];
