import {
  mapBytes,
  movieBytes,
  type ReplayIndex,
  type ReplayPart,
  type ReplayTick,
  validReplayMap,
} from "../../../../src/team/coaching/replay-format";

import { type Pose, replayTickAt, seamPose } from "./lens";

export type DeckState = {
  seconds: number;
  playing: boolean;
  loading: boolean;
  ended: boolean;
};

export type DeckOptions = {
  index: ReplayIndex;
  load: (index: number, map: boolean, signal: AbortSignal) => Promise<Response>;
  /** Cookie sessions only. Bearer clients leave this unset and use load for both assets. */
  movieUrl?: (part: number) => URL | undefined;
  frame: (
    video: HTMLVideoElement,
    seconds: number,
    tick: ReplayTick | null,
  ) => void;
  clear: () => void;
  state: (state: DeckState) => void;
  error: (reason: "unavailable" | "revoked" | "blocked") => void;
};

type Slot = {
  part: ReplayPart;
  video: HTMLVideoElement;
  controller: AbortController;
  probe?: number;
  blob?: string;
  ticks?: ReplayTick[];
  offset: number;
  decoderTarget?: number;
  exposure?: number;
  leading?: Pose;
  prepared: boolean;
  primed: boolean;
  ready: boolean;
  cancel?: () => void;
};

const endOf = (part: ReplayPart) => part.start + part.seconds;

// Our replays have microsecond timestamps or 30 Hz frame boundaries. After
// subtracting a segment start, truncation in the decoder can land just before
// the chosen picture. Nudge only those boundaries, never the displayed clock.
function decoderTime({ offset, part }: Slot, end: number) {
  if (offset === 0) return 0;
  const onBoundary = (rate: number) =>
    Math.abs(Math.round(offset * rate) / rate - offset) < 1e-10;
  if (!onBoundary(1e6) && !onBoundary(30)) return offset;
  const inside = offset + 0.5e-6;
  return inside < part.seconds && part.start + inside < end ? inside : offset;
}

const hasFrameCallback = (video: HTMLVideoElement) =>
  typeof video.requestVideoFrameCallback === "function";

const progressive = new WeakMap<HTMLVideoElement, string>();

/** Only the decoder that Deck opened for this exact movie may feed the surface. */
export function progressiveSource(video: HTMLVideoElement): boolean {
  const source = progressive.get(video);
  return (
    source !== undefined && video.src === source && video.currentSrc === source
  );
}

// A media element cannot use request()'s origin check or its bearer header.
// Accept only a cookie-authenticated movie for this exact archive part.
function movieSource(source: URL, index: number) {
  const url = new URL(source.href);
  const params = url.searchParams;
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.origin !== location.origin ||
    url.username ||
    url.password ||
    url.hash ||
    !/^\/api\/(player|gameday)\/hone\/replay$/.test(url.pathname) ||
    params.size !== 4 ||
    !params.get("guild") ||
    !params.get("team") ||
    !params.get("id") ||
    params.get("part") !== String(index)
  )
    throw new Error("Invalid replay source");
  return url.href;
}

// request() stops forwarding aborts once headers arrive. Stop the body too,
// including a stale response that only reached us after a scrub or dismissal.
async function read(response: Response, map: boolean, signal: AbortSignal) {
  const limit = map ? mapBytes : movieBytes;
  const reader = response.body?.getReader();
  const cancel = () => void reader?.cancel().catch(() => {});
  if (
    !reader ||
    signal.aborted ||
    response.status !== 200 ||
    response.redirected ||
    Number(response.headers.get("content-length")) > limit
  ) {
    cancel();
    throw response;
  }
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const chunks: BlobPart[] = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        cancel();
        throw new Error("Oversize replay part");
      }
      chunks.push(value);
    }
    if (!size) throw new Error("Empty replay part");
    return new Blob(chunks, { type: map ? "application/json" : "video/mp4" });
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

function cancelFrame(slot: Slot) {
  if (slot.probe !== undefined) cancelAnimationFrame(slot.probe);
  slot.probe = undefined;
  slot.cancel?.();
  slot.cancel = undefined;
}

// On engines without video-frame callbacks, HAVE_CURRENT_DATA can still
// yield a transparent canvas. MP4 frames are opaque, including black ones.
function drawable(video: HTMLVideoElement) {
  const probe = document.createElement("canvas");
  probe.width = probe.height = 1;
  const ctx = probe.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.drawImage(video, 0, 0, 1, 1, 0, 0, 1, 1);
  return !!ctx.getImageData(0, 0, 1, 1).data[3];
}

function release(slot?: Slot) {
  if (!slot) return;
  progressive.delete(slot.video);
  cancelFrame(slot);
  slot.controller.abort();
  const { video, blob } = slot;
  video.pause();
  if (video.src) {
    // Abort native range requests too, including while still waiting for a map.
    video.removeAttribute("src");
    video.load();
  }
  if (blob) URL.revokeObjectURL(blob);
}

/** One displayed part and at most one authenticated successor. All public
 * positions are game seconds. Only the media element uses part-local time. */
export class Deck {
  private current?: Slot;
  private next?: Slot;
  private start = 0;
  private end: number;
  private seconds = 0;
  private playing = false;
  private ended = false;
  private rate = 1;
  private disposed = false;
  private generation = 0;

  constructor(private readonly options: DeckOptions) {
    this.end = this.last();
  }

  private last() {
    const { parts, seconds } = this.options.index;
    const part = parts.at(-1);
    return part ? Math.min(seconds, endOf(part)) : 0;
  }

  play() {
    if (this.disposed || this.playing) return;
    this.playing = true;
    if (!this.current || this.ended) return this.seek(this.start);
    this.update();
    this.resume(this.current);
  }

  pause() {
    if (this.disposed || !this.playing) return;
    this.playing = false;
    this.stop();
    this.update();
  }

  speed(rate: number) {
    if (this.disposed || ![0.25, 0.5, 1, 1.5, 2].includes(rate)) return;
    this.rate = rate;
    if (this.current) this.current.video.playbackRate = rate;
  }

  /** Restrict playback to a half-open game window and show its first frame. */
  cue(start: number, end = this.options.index.seconds, resume = start) {
    if (this.disposed || !Number.isFinite(start) || !Number.isFinite(end))
      return;
    this.playing = false;
    this.start = Math.max(0, start);
    this.end = Math.max(0, Math.min(this.last(), end));
    this.seek(resume >= this.start && resume < this.end ? resume : this.start);
  }

  /** Widen playback only to the existing authorized index. */
  releaseCue() {
    this.start = this.options.index.parts[0]?.start ?? 0;
    this.end = this.last();
  }

  seek(seconds: number) {
    if (this.disposed || !Number.isFinite(seconds)) return;
    const at = Math.max(this.start, seconds);
    const parts = this.options.index.parts;
    const part = parts.find(
      (p, i) =>
        endOf(p) > at &&
        p.start < this.end &&
        (parts[i + 1]?.start ?? Infinity) > at,
    );
    if (!part || at >= this.end) {
      this.options.clear();
      this.drop();
      this.finish(this.end);
      return;
    }
    this.move(part, Math.max(at, part.start));
  }

  private move(part: ReplayPart, at: number, leading?: Pose) {
    this.stop();
    this.ended = false;
    this.seconds = at;
    if (this.current?.part !== part) {
      release(this.current);
      if (this.next?.part !== part) {
        release(this.next);
        this.next = undefined;
      }
      this.current = this.next ?? this.open(part);
      this.next = undefined;
    } else if (this.next && this.next.part.start >= this.end) {
      release(this.next);
      this.next = undefined;
    }
    const slot = this.current;
    slot.leading = leading;
    const local = at - part.start;
    const same = slot.offset === local;
    slot.offset = local;
    const target = decoderTime(slot, this.end);
    const head = slot.video.currentTime;
    // A new cue can exclude the primed picture or allow a more precise seek.
    if (
      slot.ready &&
      part.start + Math.max(head, slot.exposure ?? local) <
        Math.min(this.end, endOf(part)) &&
      (head === target ||
        (same &&
          slot.decoderTarget === target &&
          Math.abs(head - local) < 1e-6))
    ) {
      this.paint(slot, local);
    } else {
      this.options.clear();
      slot.ready = false;
      slot.exposure = undefined;
      this.update();
      if (slot.prepared) this.align(slot);
    }
    this.resume(slot);
  }

  redraw() {
    const slot = this.current;
    if (!slot?.ready || this.ended) return;
    const head = slot.video.currentTime;
    // Pause may cancel the callback after the decoder has advanced a picture.
    if (slot.part.start + head >= Math.min(this.end, endOf(slot.part))) return;
    const local = this.seconds - slot.part.start;
    this.paint(slot, Math.abs(head - local) < 1e-6 ? local : head);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.playing = false;
    this.stop();
    this.drop();
    this.options.clear();
  }

  private update() {
    this.options.state({
      seconds: this.seconds,
      playing: this.playing,
      loading: !this.ended && !!this.current && !this.current.ready,
      ended: this.ended,
    });
  }

  private stop() {
    ++this.generation;
    if (this.current?.ready) cancelFrame(this.current);
    this.current?.video.pause();
  }

  private drop() {
    release(this.current);
    release(this.next);
    this.current = this.next = undefined;
  }

  private finish(seconds: number) {
    this.playing = false;
    this.ended = true;
    this.seconds = seconds;
    this.stop();
    if (this.current) cancelFrame(this.current);
    this.update();
  }

  private fail(error: unknown) {
    const status = (error as { status?: number } | null)?.status;
    this.dispose();
    this.update();
    this.options.error(
      status === 401 || status === 403 || status === 404 || status === 410
        ? "revoked"
        : "unavailable",
    );
  }

  private open(part: ReplayPart): Slot {
    const video = document.createElement("video");
    video.playsInline = true;
    video.muted = video.defaultMuted = true;
    video.disableRemotePlayback = true;
    video.disablePictureInPicture = true;
    video.preload = "auto";
    const controller = new AbortController();
    const slot: Slot = {
      video,
      part,
      controller,
      prepared: false,
      ready: false,
      primed: false,
      offset: 0,
    };
    const { signal } = controller;
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden && this.current === slot) this.pause();
      },
      { signal },
    );
    video.addEventListener("loadedmetadata", () => this.align(slot), {
      signal,
    });
    // A native decoder can finish the first paused frame before registering
    // the frame callback, even with loadedmetadata still queued. Let a real
    // presentation win. If none arrives, probe the ready picture on paint.
    const pictureReady = () => {
      if (
        !slot.prepared ||
        slot.primed ||
        video.seeking ||
        !hasFrameCallback(video) ||
        slot.probe !== undefined
      )
        return;
      slot.probe = requestAnimationFrame(() => {
        slot.probe = undefined;
        if (
          slot.primed ||
          video.seeking ||
          video.readyState < 2 ||
          signal.aborted
        )
          return;
        cancelFrame(slot);
        this.watch(slot, true);
      });
    };
    video.addEventListener("loadeddata", pictureReady, { signal });
    video.addEventListener("seeked", pictureReady, { signal });
    // A second seek inside the same decoded picture need not generate a
    // video-frame callback. Only take this shortcut on a primed decoder.
    video.addEventListener(
      "seeked",
      () => {
        if (!slot.ready && slot.primed && !video.seeking) {
          cancelFrame(slot);
          this.watch(slot, true);
        }
      },
      { signal },
    );
    video.addEventListener(
      "pause",
      () => {
        if (
          this.current === slot &&
          video.paused &&
          !video.ended &&
          !video.seeking
        )
          this.pause();
      },
      { signal },
    );
    video.addEventListener("error", () => this.fail(video.error), { signal });
    video.addEventListener(
      "ended",
      () => {
        if (video.ended && this.current === slot && this.playing)
          this.advance(slot);
      },
      { signal },
    );
    this.prepare(slot).catch((error) => {
      if (!signal.aborted) this.fail(error);
    });
    return slot;
  }

  private async prepare(slot: Slot) {
    const { part, controller, video } = slot;
    const { signal } = controller;
    const source = this.options.movieUrl?.(part.index);
    if (source !== undefined) {
      const url = movieSource(source, part.index);
      video.src = url;
      progressive.set(video, url);
      video.load();
    }
    const load = async (map: boolean) =>
      read(await this.options.load(part.index, map, signal), map, signal);
    const [media, map] = await Promise.all([
      source === undefined ? load(false) : undefined,
      this.options.index.lens && !part.plain ? load(true) : undefined,
    ]);
    if (map) {
      const ticks: unknown = JSON.parse(await map.text());
      if (!validReplayMap(ticks, part)) throw new Error("Invalid replay map");
      slot.ticks = ticks;
    }
    signal.throwIfAborted();
    slot.prepared = true;
    if (media) {
      slot.blob = URL.createObjectURL(media);
      video.src = slot.blob;
      video.load();
    }
    if (video.readyState >= 1) this.align(slot, true);
    else this.watch(slot);
    if (slot === this.current) this.resume(slot);
  }

  private align(slot: Slot, afterMap = false) {
    const { video, offset } = slot;
    if (!slot.prepared || video.readyState < 1) return;
    if (Number.isFinite(video.duration) && video.duration < offset)
      return this.fail(video.error);
    const target = decoderTime(slot, this.end);
    slot.decoderTarget = target;
    if (video.currentTime !== target) {
      cancelFrame(slot);
      video.currentTime = target;
    }
    // A paused native decoder can present its only frame before the map
    // arrives. Probe that picture instead of waiting for another callback.
    this.watch(slot, afterMap && video.readyState >= 2);
  }

  private successor(slot: Slot) {
    const parts = this.options.index.parts;
    const next = parts[parts.indexOf(slot.part) + 1];
    return next && next.start < this.end ? next : undefined;
  }

  private resume(slot: Slot) {
    if (!this.playing || !slot.prepared || this.current !== slot) return;
    const { video } = slot;
    // With only animation frames, WebKit can run past a short cue while
    // drawImage still yields transparent pixels. Start on the first picture.
    if (!slot.ready && !hasFrameCallback(video)) return;
    const id = this.generation;
    video.playbackRate = this.rate;
    video.play().catch((error) => {
      if (id !== this.generation) return;
      if (error?.name !== "NotAllowedError") return this.fail(error);
      this.pause();
      this.options.error("blocked");
    });
    if (slot.ready) this.watch(slot);
    const next = this.successor(slot);
    if (next && !this.next) this.next = this.open(next);
  }

  private adjacent({ part }: Slot) {
    const upcoming = this.next;
    const head = upcoming?.ticks?.[0];
    if (
      upcoming &&
      head &&
      upcoming.part.index === part.index + 1 &&
      upcoming.part.start + (head[5] ?? 0) / 1e6 < this.end &&
      Math.abs(upcoming.part.start - endOf(part)) <= 1e-6
    )
      return { end: part.seconds, tick: head };
  }

  private advance(slot: Slot) {
    const next = this.successor(slot);
    if (!next) return this.finish(Math.min(this.end, endOf(slot.part)));
    const edge = this.adjacent(slot);
    const leading =
      edge?.tick[5] && slot.ticks
        ? seamPose(slot.ticks, Math.round(edge.end * 1e6), edge)
        : undefined;
    this.move(next, next.start, leading);
  }

  // WebKit can fire both loadeddata and seeked before drawImage has a frame.
  // Prime the inactive decoder too so promotion can paint synchronously.
  private watch(slot: Slot, animation = false) {
    if (slot.cancel) return;
    const { video } = slot;
    const native = !animation && hasFrameCallback(video);
    const draw = (time: number) => {
      if (slot.cancel !== cancel) return;
      slot.cancel = undefined;
      if (video.readyState < 2 || video.seeking) return this.watch(slot, true);
      // A decoded first picture can beat the queued metadata event. The
      // native playhead must actually reach the requested millisecond.
      if (!slot.ready && video.currentTime + 0.001 < slot.offset)
        return this.align(slot);
      if (!native && !slot.primed) {
        try {
          if (!drawable(video)) return this.watch(slot, true);
        } catch (error) {
          return this.fail(error);
        }
      }
      if (slot.probe !== undefined) cancelAnimationFrame(slot.probe);
      slot.probe = undefined;
      slot.primed = true;
      // Apply the exclusive end to the picture before snapping the game clock.
      const limit = Math.min(this.end, endOf(slot.part));
      if (slot === this.current && slot.part.start + time >= limit) {
        slot.ready = false;
        slot.exposure = undefined;
        return this.playing ? this.advance(slot) : this.finish(limit);
      }
      const first = !slot.ready;
      const local = first && time < slot.offset + 1e-6 ? slot.offset : time;
      slot.exposure = native ? time : local;
      slot.ready = true;
      if (slot !== this.current) return;
      this.paint(slot, local);
      if (slot !== this.current || !this.playing) return;
      if (first && !hasFrameCallback(video)) this.resume(slot);
      else this.watch(slot);
    };
    let cancel: () => void;
    if (native) {
      const id = video.requestVideoFrameCallback((_, meta) =>
        draw(meta.mediaTime),
      );
      cancel = () => video.cancelVideoFrameCallback(id);
    } else {
      const id = requestAnimationFrame(() => draw(video.currentTime));
      cancel = () => cancelAnimationFrame(id);
    }
    slot.cancel = cancel;
  }

  private paint(slot: Slot, local: number) {
    const { video, part } = slot;
    if (slot !== this.current || video.seeking || video.readyState < 2) return;
    const seconds = part.start + local;
    if (!Number.isFinite(local) || local < 0 || seconds < this.start) return;
    if (seconds >= this.end || seconds >= endOf(part)) {
      if (this.playing) this.advance(slot);
      return;
    }
    this.seconds = seconds;
    let tick: ReplayTick | null = null;
    if (slot.ticks) {
      const edge = this.adjacent(slot);
      // On a precise seek the requested clock can be several milliseconds
      // later than the actual picture on screen. Redraw that picture's marks.
      tick = replayTickAt(slot.ticks, slot.exposure ?? local, edge, {
        holdMissing: true,
        leading: slot.leading,
      });
    }
    this.options.frame(video, seconds, tick);
    this.update();
  }
}
