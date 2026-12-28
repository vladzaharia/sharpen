import {
  type ReplayIndex,
  type ReplayPart,
  type ReplaySpot,
  type ReplayTick,
  validReplayMap,
} from "../../../../src/team/coaching/replay-format";
import { decoderOffset, sameExposure } from "./clock";
import { type Pose, replayTickAt, seamPose } from "./lens";
import { readReplayFile } from "./media";

export type DeckState = {
  seconds: number;
  playing: boolean;
  loading: boolean;
  ended: boolean;
};

export type DeckOptions = {
  /** A deliberate seek, even within one displayed frame. */
  jumped?(): void;
  index: ReplayIndex;
  load: (index: number, map: boolean, signal: AbortSignal) => Promise<Response>;
  /** Cookie sessions only. Bearer clients leave this unset and use load for both assets. */
  movieUrl?: (part: number) => URL | undefined;
  /** Only the first picture across a natural mapped boundary can join.
   * The viewer still has to verify the track and observation clock. */
  frame: (
    video: HTMLVideoElement,
    seconds: number,
    tick: ReplayTick | null,
    join?: boolean,
    /** Intervening observations only. A single null-spots tick stops follow. */
    skipped?: ReplayTick[],
  ) => void;
  /** Always erase pixels. A pending join can retain tentative camera state only. */
  clear: (join?: boolean) => void;
  state: (state: DeckState) => void;
  /** Only when forward playback reaches the end of this exact cue. */
  completed?: (start: number, end: number) => void;
  error: (reason: "unavailable" | "revoked" | "blocked") => void;
};

type Slot = {
  part: ReplayPart;
  video: HTMLVideoElement;
  controller: AbortController;
  probe?: number;
  blob?: string;
  ticks?: ReplayTick[];
  samples?: CameraSample[];
  sampleIndex?: Map<ReplaySpot[], number>;
  previous?: number | { tail: ReplayTick[]; toEdgeUs: number };
  offset: number;
  decoderTarget?: number;
  exposure?: number;
  leading?: Pose;
  handoff?: "pending" | "shown" | "interrupted";
  prepared: boolean;
  primed: boolean;
  ready: boolean;
  blanks: number;
  requestedPicture: boolean;
  cancel?: () => void;
};

// Camera composition only. Markers and tracking must still be driven by the
// exact exposure and skipped observations handed to frame().
export type CameraSample = { tick: ReplayTick; us: number };
export type Preview = (tick: ReplayTick, horizon: number) => CameraSample[];

const endOf = (part: ReplayPart) => part.start + part.seconds;
const contiguous = (part: ReplayPart, next: ReplayPart) =>
  !part.plain &&
  !next.plain &&
  next.index === part.index + 1 &&
  Math.abs(next.start - endOf(part)) <= 2 * Number.EPSILON * next.start;
// Bound only idle decoder probes. A pending fetch or seek is not a failed frame.
const maxPictureProbes = 90;

// Interpolated poses omit the local timestamp but retain the exact measured
// array. Weak keys keep its game clock available through a handoff without
// retaining the outgoing map or changing the serialized samples.
const observations = new WeakMap<ReplaySpot[], number>();

export function observationUs(spots: ReplaySpot[]) {
  return observations.get(spots);
}

// The director subtracts rounded absolute timestamps. Rounding a part
// duration instead can move a fractional split by one microsecond.
function validStep(toEdgeUs: number, headUs = 0) {
  const delta = toEdgeUs + headUs;
  return toEdgeUs > 0 && delta >= 100_000 && delta <= 300_000;
}

// Carry just the undrawn end of the outgoing map across a tentative join.
// Four entries are enough to reject an overlong gap without keeping the map.
function remainingSamples(next: ReplayPart, slot?: Slot) {
  if (!slot?.ticks || typeof slot.previous !== "number") return;
  const last = slot.ticks.length - 1;
  const stamp = slot.ticks[last]?.[5] ?? last * 200_000;
  return {
    tail: slot.ticks.slice(slot.previous + 1, slot.previous + 5),
    toEdgeUs:
      Math.round(next.start * 1e6) - Math.round(slot.part.start * 1e6) - stamp,
  };
}

function skippedSamples(slot: Slot, tick: ReplayTick | null, playing: boolean) {
  const { previous, ticks, sampleIndex } = slot;
  // replayTickAt interpolates the camera only. Its spot array still belongs
  // to the exact decoded exposure, including on irregularly timed maps.
  const current = tick?.[4] ? sampleIndex?.get(tick[4]) : undefined;
  slot.previous = current;
  if (
    !playing ||
    !ticks ||
    !sampleIndex ||
    !tick?.[4] ||
    previous === undefined ||
    previous === current
  )
    return;
  const stop = (): ReplayTick[] => [[tick[0], tick[1], tick[2], 0, null]];
  if (current === undefined) return stop();
  const start = typeof previous === "number" ? previous + 1 : 0;
  const edge = typeof previous === "number" ? undefined : previous;
  if (edge && !validStep(edge.toEdgeUs, ticks[0]?.[5])) return stop();
  const count = current - start + (edge?.tail.length ?? 0);
  if (count === 0) return;
  if (count < 0 || count > 3) return stop();
  const local = ticks.slice(start, current);
  const skipped = edge ? edge.tail.concat(local) : local;
  if (skipped.some((t) => !t[4] || t[4].some((s) => s.length !== 15)))
    return stop();
  return skipped;
}

function decoderTime({ offset, part }: Slot, end: number) {
  const inside = decoderOffset(offset, part.seconds);
  return part.start + inside < end ? inside : offset;
}

// Firefox can round the half-microsecond seek adjustment up. Compare to
// that decoder target only while showing the requested frame.
function atSeek(slot: Slot, time: number, local = slot.offset) {
  return (
    Math.abs(time - local) < 1e-6 ||
    (local === slot.offset &&
      slot.decoderTarget !== undefined &&
      sameExposure(time, slot.decoderTarget))
  );
}

const hasFrameCallback = (video: HTMLVideoElement) =>
  typeof video.requestVideoFrameCallback === "function";

const progressive = new WeakMap<HTMLVideoElement, string>();

// A timed part can start between two observations. Only Deck knows that
// its leading camera-only picture precedes the map, as opposed to a real
// null row. Keep that distinction local to this decoder and natural join.
const leadingPicture = new WeakMap<HTMLVideoElement, ReplayTick>();

export function beforeSample(video: HTMLVideoElement, tick: ReplayTick | null) {
  return leadingPicture.get(video) === tick;
}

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
  slot.previous = undefined;
  progressive.delete(slot.video);
  leadingPicture.delete(slot.video);
  cancelFrame(slot);
  slot.controller.abort();
  const { video, blob } = slot;
  video.pause();
  if (video.src) {
    // Abort native range requests too, including while still waiting for a map.
    video.removeAttribute("src");
    video.load();
  }
  if (video.isConnected) video.remove();
  if (blob) URL.revokeObjectURL(blob);
}

/** One displayed part and at most one authenticated successor. All public
 * positions are game seconds. Only the media element uses part-local time. */
/** The second to show when film that was lost comes back: the held one only
 * for the same range. */
export function rejoin(
  lost: { seconds: number; asked?: number },
  then?: { start: number; end: number },
  now?: { start: number; end: number },
) {
  if (lost.asked !== undefined) return lost.asked;
  if (then?.start === now?.start && then?.end === now?.end) return lost.seconds;
  return now?.start ?? lost.seconds;
}

export class Deck {
  private current?: Slot;
  private next?: Slot;
  private start = 0;
  private end: number;
  /** See ahead(). */
  private after?: number;
  private seconds = 0;
  private playing = false;
  private ended = false;
  private rate = 1;
  private disposed = false;
  private generation = 0;
  /** Where the film stood when it failed, for a new deck to go on from. */
  lost?: {
    start: number;
    end: number;
    seconds: number;
    playing: boolean;
    rate: number;
    /** Where the game line was moved to while the film was gone. */
    asked?: number;
  };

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
    this.cancelJoin(this.current);
    this.stop();
    if (this.current && !this.current.ready) this.probe(this.current);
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
    this.after = undefined;
    this.start = Math.max(0, start);
    this.end = Math.max(0, Math.min(this.last(), end));
    this.seek(resume >= this.start && resume < this.end ? resume : this.start);
  }

  /** Widen playback only to the existing authorized index. */
  releaseCue() {
    this.after = undefined;
    this.start = this.options.index.parts[0]?.start ?? 0;
    this.end = this.last();
  }

  /** Where playback goes once this cue is over: its first picture is made ready
   * while the cue still plays. Another cue forgets it. */
  ahead(seconds: number) {
    this.after = seconds;
  }

  /** That second is on this phone, in the part that is open. */
  buffered(seconds: number) {
    const slot = this.current;
    if (!slot || seconds >= endOf(slot.part)) return false;
    const local = seconds - slot.part.start;
    const { buffered } = slot.video;
    for (let index = 0; index < (buffered?.length ?? 0); index++)
      if (local >= buffered.start(index) && local <= buffered.end(index))
        return true;
    return false;
  }

  seek(seconds: number) {
    if (!Number.isFinite(seconds)) return;
    if (this.disposed) {
      if (this.lost) this.lost.asked = seconds;
      return;
    }
    this.options.jumped?.();
    const at = Math.max(this.start, seconds);
    const part = this.holding(at);
    if (!part || part.start >= this.end || at >= this.end) {
      this.options.clear();
      this.drop();
      this.finish(this.end);
      return;
    }
    this.move(part, Math.max(at, part.start));
  }

  /** The part with that second, or the first one after a gap. */
  private holding(at: number) {
    const { parts } = this.options.index;
    return parts.find(
      (p, i) => endOf(p) > at && (parts[i + 1]?.start ?? Infinity) > at,
    );
  }

  private move(part: ReplayPart, at: number, leading?: Pose, join = false) {
    // A seek can reuse the displayed exposure without a decoder event.
    // End a measured selection even on that synchronous repaint.
    const interrupted =
      this.current?.handoff === "pending" ||
      (!join &&
        this.current?.part === part &&
        this.current.previous !== undefined);
    const previous = join ? remainingSamples(part, this.current) : undefined;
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
      this.current.blanks = 0;
      this.next = undefined;
    } else if (this.next && this.next.part !== this.upcoming(this.current)) {
      release(this.next);
      this.next = undefined;
    }
    const slot = this.current;
    slot.leading = leading;
    leadingPicture.delete(slot.video);
    // A seek can reuse the exact same decoder and timestamp as a promotion.
    slot.handoff = join ? "pending" : undefined;
    slot.previous = previous;
    const local = at - part.start;
    const same = slot.offset === local;
    if (!same) {
      slot.blanks = 0;
      slot.requestedPicture = false;
    }
    slot.offset = local;
    const target = decoderTime(slot, this.end);
    const head = slot.video.currentTime;
    // A new cue can exclude the primed picture or allow a more precise seek.
    if (
      slot.ready &&
      !slot.video.seeking &&
      slot.video.readyState >= 2 &&
      part.start + Math.max(head, slot.exposure ?? local) <
        Math.min(this.end, endOf(part)) &&
      (head === target ||
        (same && slot.decoderTarget === target && atSeek(slot, head)))
    ) {
      if (interrupted) this.options.clear();
      this.paint(slot, local);
    } else {
      if (join) this.options.clear(true);
      else this.options.clear();
      if (slot.video.readyState < 2) slot.primed = false;
      slot.ready = false;
      slot.exposure = undefined;
      this.update();
      if (slot.prepared) this.align(slot);
    }
    this.resume(slot);
  }

  /** Current decoder time between video frames for the 3D view. A stall,
   * seek, gap or cue end never authorizes advancing the displayed play. */
  betweenFrames(): number | undefined {
    const slot = this.current;
    if (!slot?.ready || !this.playing || this.disposed || this.ended) return;
    const { video, part } = slot;
    if (video.paused || video.seeking || video.readyState < 3) return;
    const at = part.start + video.currentTime;
    if (at < this.start || at >= Math.min(this.end, endOf(part))) return;
    if (Math.abs(at - this.seconds) > 0.12) return;
    return Math.max(this.seconds, at);
  }

  redraw() {
    const slot = this.current;
    if (!slot?.ready || this.ended) return;
    const head = slot.video.currentTime;
    // Pause may cancel the callback after the decoder has advanced a picture.
    if (slot.part.start + head >= Math.min(this.end, endOf(slot.part))) return;
    const local = this.seconds - slot.part.start;
    this.paint(slot, atSeek(slot, head, local) ? local : head);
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

  private cancelJoin(slot?: Slot) {
    if (!slot) return;
    const pending = slot.handoff === "pending";
    slot.handoff = "interrupted";
    // Cancel only the cross-part proof. The displayed selection can survive
    // a pause or a stall, so it still needs every skipped local measurement.
    // An explicit seek resets the cursor in move().
    if (typeof slot.previous === "object") slot.previous = undefined;
    leadingPicture.delete(slot.video);
    if (pending) this.options.clear();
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
    this.cancelJoin(this.current);
    this.stop();
    if (this.current) cancelFrame(this.current);
    this.update();
  }

  /** Where the film stands now, for another deck to go on from. */
  place(): NonNullable<Deck["lost"]> {
    const { start, end, seconds, playing, rate } = this;
    return { start, end, seconds, playing, rate };
  }

  private fail(error: unknown) {
    const status = (error as { status?: number } | null)?.status;
    this.lost = this.place();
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
    // WebKit on Linux plays and draws a video only while it is in the document.
    // A box of no size does; a hidden one does not.
    if (document.body) {
      video.style.cssText = "position:fixed;width:0;height:0";
      document.body.appendChild(video);
    }
    const controller = new AbortController();
    const slot: Slot = {
      video,
      part,
      controller,
      prepared: false,
      ready: false,
      primed: false,
      blanks: 0,
      requestedPicture: false,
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
    const pictureReady = () => this.probe(slot);
    for (const event of ["loadeddata", "canplay", "seeked", "suspend"])
      video.addEventListener(event, pictureReady, { signal });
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
    video.addEventListener("stalled", () => this.cancelJoin(slot), { signal });
    video.addEventListener("seeking", () => this.cancelJoin(slot), { signal });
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

  private mapped(slot: Slot, ticks: NonNullable<Slot["ticks"]>) {
    const { part } = slot;
    slot.ticks = ticks;
    slot.samples = ticks.map((tick, i) => ({
      tick,
      us: Math.round(part.start * 1e6) + (tick[5] ?? i * 200_000),
    }));
    if (ticks.some((t) => t[4]?.some((s) => s.length === 15))) {
      slot.sampleIndex = new Map();
      for (const [i, { tick, us }] of slot.samples.entries()) {
        if (!tick[4]) continue;
        slot.sampleIndex.set(tick[4], i);
        observations.set(tick[4], us);
      }
    }
  }

  /** The maps of what is loaded, read again after a number changed. The
   * picture stays; a read that fails leaves the old map. */
  async remap() {
    for (const slot of [this.current, this.next]) {
      if (!slot?.prepared || !slot.ticks) continue;
      const { signal } = slot.controller;
      try {
        const map = await readReplayFile(
          await this.options.load(slot.part.index, true, signal),
          "json",
          signal,
        );
        const ticks: unknown = JSON.parse(await map.text());
        if (signal.aborted || !validReplayMap(ticks, slot.part)) continue;
        this.mapped(slot, ticks);
        if (slot === this.current) this.redraw();
      } catch {}
    }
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
      readReplayFile(
        await this.options.load(part.index, map, signal),
        map ? "json" : "movie",
        signal,
      );
    const [media, map] = await Promise.all([
      source === undefined ? load(false) : undefined,
      this.options.index.lens && !part.plain ? load(true) : undefined,
    ]);
    if (map) {
      const ticks: unknown = JSON.parse(await map.text());
      if (!validReplayMap(ticks, part)) throw new Error("Invalid replay map");
      this.mapped(slot, ticks);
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
    // A picture held for after the cue is past its end by design.
    const past = slot.part.start + offset >= this.end;
    const target = decoderTime(slot, past ? Infinity : this.end);
    // WebKit may report the superseded seek's picture to a newly registered
    // frame callback. During a paused drag, sample the settled playhead on
    // the next paint so that neither the clock nor the marks jump back.
    const replacing =
      !this.playing &&
      slot.cancel !== undefined &&
      slot.decoderTarget !== undefined &&
      slot.decoderTarget !== target;
    slot.decoderTarget = target;
    const seek = video.currentTime !== target;
    if (seek || replacing) cancelFrame(slot);
    if (seek) {
      try {
        video.currentTime = target;
      } catch (error) {
        return this.fail(error);
      }
    }
    // A paused native decoder can present its only frame before the map
    // arrives. Probe that picture instead of waiting for another callback.
    this.watch(slot, replacing || (afterMap && video.readyState >= 2));
    if (video.readyState === 1 && video.networkState === 1) this.probe(slot);
  }

  private probe(slot: Slot) {
    const { video } = slot;
    if (
      !slot.prepared ||
      slot.primed ||
      video.seeking ||
      slot.probe !== undefined
    )
      return;
    slot.probe = requestAnimationFrame(() => {
      slot.probe = undefined;
      if (slot.primed || video.seeking || slot.controller.signal.aborted)
        return;
      if (video.readyState === 1 && video.networkState === 1) {
        if (!this.requestPicture(slot) || video.seeking) return;
        if (++slot.blanks >= maxPictureProbes) return this.fail(video.error);
        this.probe(slot);
      } else if (video.readyState >= 2 && hasFrameCallback(video)) {
        cancelFrame(slot);
        this.watch(slot, true);
      }
    });
  }

  // Chrome can reuse a buffered range, report HAVE_ENOUGH_DATA and leave
  // the paused decoder with zero pictures. Re-seeking the exact requested
  // time once asks for a picture without starting playback or advancing
  // past a freeze frame. Never wake an unauthorized or speculative source.
  private requestPicture(slot: Slot) {
    const { video } = slot;
    if (
      this.current !== slot ||
      (this.playing && hasFrameCallback(video)) ||
      !slot.prepared ||
      slot.primed ||
      slot.controller.signal.aborted ||
      !video.paused ||
      video.seeking ||
      !progressiveSource(video)
    )
      return false;
    if (slot.requestedPicture) return true;
    slot.requestedPicture = true;
    try {
      video.currentTime = decoderTime(slot, this.end);
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    }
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
    this.stage(slot);
  }

  /** What is held beside the picture: the next part of the cue, else the part
   * that playback goes to after it. */
  private upcoming(slot: Slot) {
    const next = this.successor(slot);
    if (next || this.after === undefined) return next;
    const part = this.holding(this.after);
    return part === slot.part ? undefined : part;
  }

  private stage(slot: Slot) {
    const part = this.upcoming(slot);
    if (this.next && this.next.part !== part) {
      release(this.next);
      this.next = undefined;
    }
    if (!part || this.next) return;
    this.next = this.open(part);
    if (this.after !== undefined && part !== this.successor(slot))
      this.next.offset = Math.max(0, this.after - part.start);
  }

  private adjacent({ part }: Slot) {
    const upcoming = this.next;
    const head = upcoming?.ticks?.[0];
    if (
      upcoming &&
      head &&
      contiguous(part, upcoming.part) &&
      upcoming.part.start + (head[5] ?? 0) / 1e6 < this.end
    )
      return { end: part.seconds, tick: head };
  }

  // Consult only maps already authorized for this cue. Match the decoded
  // exposure by reference, since the seek clock may be a little ahead.
  readonly preview: Preview = (tick, horizon) => {
    const slot = this.current;
    const spots = tick[4];
    if (
      this.disposed ||
      !spots?.length ||
      !slot?.samples ||
      !slot.ticks ||
      !(horizon > 0 && Number.isFinite(horizon)) ||
      !slot.ready ||
      slot.video.seeking ||
      slot.video.error ||
      slot.controller.signal.aborted
    )
      return [];
    const first =
      slot.sampleIndex?.get(spots) ??
      slot.ticks.findIndex((row) => row[4] === spots);
    const start = slot.samples[first];
    if (!start) return [];
    const end = Math.min(
      Math.round(this.end * 1e6),
      start.us + Math.round(horizon * 1e6),
    );
    if (start.us >= end) return [];
    const samples = [start];
    let last = start.us;
    const append = (rows: CameraSample[], from: number) => {
      for (let i = from; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.us >= end) return false;
        const dt = row.us - last;
        if (dt < 100_000 || dt > 300_000) return false;
        samples.push(row);
        last = row.us;
        if (!row.tick[4]?.length) return false;
      }
      return true;
    };
    if (
      append(slot.samples, first + 1) &&
      this.next?.samples &&
      this.next.handoff !== "interrupted" &&
      !this.next.video.error &&
      !this.next.controller.signal.aborted
    ) {
      const edge = this.adjacent(slot);
      if (
        edge &&
        !edge.tick[5] &&
        seamPose(slot.ticks, Math.round(edge.end * 1e6), edge)
      )
        append(this.next.samples, 0);
    }
    return samples;
  };

  private advance(slot: Slot) {
    const next = this.successor(slot);
    if (!next) {
      if (slot.video.error) return this.fail(slot.video.error);
      const end = Math.min(this.end, endOf(slot.part));
      const finished = this.playing && end === this.end;
      const start = this.start;
      this.finish(end);
      if (finished && this.ended && !this.disposed)
        this.options.completed?.(start, end);
      return;
    }
    // A media error can be set before its queued event reaches the deck.
    const error = slot.video.error ?? this.next?.video.error;
    if (error) return this.fail(error);
    const edge = this.adjacent(slot);
    const leading =
      edge?.tick[5] && slot.ticks
        ? seamPose(slot.ticks, Math.round(edge.end * 1e6), edge)
        : undefined;
    // Allow floating-point addition noise, never a missing microsecond or
    // an omitted archive part. The successor's map may still be in flight.
    const join =
      slot.handoff === "shown" &&
      typeof slot.previous !== "object" &&
      this.next?.handoff !== "interrupted" &&
      !slot.video.seeking &&
      !this.next?.video.seeking &&
      contiguous(slot.part, next);
    this.move(next, next.start, leading, join);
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
          if (!drawable(video)) {
            // A preloaded successor can remain transparent until promotion.
            // Park its decoder without interrupting the current picture.
            if (++slot.blanks >= 2) {
              if (slot !== this.current) return;
              this.requestPicture(slot);
              if (slot.controller.signal.aborted) return;
            }
            if (slot.blanks >= maxPictureProbes) return this.fail(video.error);
            return this.watch(slot, true);
          }
        } catch (error) {
          return this.fail(error);
        }
      }
      if (slot.probe !== undefined) cancelAnimationFrame(slot.probe);
      slot.probe = undefined;
      slot.primed = true;
      slot.blanks = 0;
      // Apply the exclusive end to the picture before snapping the game clock.
      const limit = Math.min(this.end, endOf(slot.part));
      if (slot === this.current && slot.part.start + time >= limit) {
        slot.ready = false;
        slot.exposure = undefined;
        return this.playing ? this.advance(slot) : this.finish(limit);
      }
      const first = !slot.ready;
      const local =
        first && (time < slot.offset || atSeek(slot, time))
          ? slot.offset
          : time;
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
    if (video.error) return this.fail(video.error);
    let seconds = part.start + local;
    if (!Number.isFinite(local) || local < 0 || seconds < this.start) return;
    if (seconds >= this.end || seconds >= endOf(part)) {
      if (this.playing) this.advance(slot);
      return;
    }
    const exposure = slot.exposure ?? local;
    let tick: ReplayTick | null = null;
    if (slot.ticks) {
      const edge = this.adjacent(slot);
      // On a precise seek the requested clock can be several milliseconds
      // later than the actual picture on screen. Redraw that picture's marks.
      tick = replayTickAt(slot.ticks, exposure, edge, {
        holdMissing: true,
        leading: slot.leading,
      });
    }
    // WebKit can draw the playhead first, then report an earlier presentation
    // time for that same measurement. Keep the clock steady on this duplicate
    // so it cannot cancel Follow. A seek clears previous and a different
    // observation still has to pass the normal continuity checks.
    if (
      this.playing &&
      seconds < this.seconds &&
      part.start + video.currentTime >= this.seconds &&
      typeof slot.previous === "number" &&
      tick?.[4] &&
      slot.ticks?.[slot.previous]?.[4] === tick[4]
    )
      seconds = this.seconds;
    this.seconds = seconds;
    const join = slot.handoff === "pending" && this.playing && tick !== null;
    const first = slot.ticks?.[0];
    const waiting =
      this.playing &&
      typeof slot.previous === "object" &&
      tick?.[4] === null &&
      first?.[5] !== undefined &&
      exposure < first[5] / 1e6 &&
      part.start + first[5] / 1e6 < this.end &&
      validStep(slot.previous.toEdgeUs, first[5]) &&
      first[4]?.some((spot) => spot.length === 15);
    if (waiting && tick) leadingPicture.set(video, tick);
    const skipped = waiting
      ? undefined
      : skippedSamples(slot, tick, this.playing);
    slot.handoff = tick ? "shown" : undefined;
    if (skipped)
      this.options.frame(video, seconds, tick, join || undefined, skipped);
    else if (join) this.options.frame(video, seconds, tick, true);
    else this.options.frame(video, seconds, tick);
    if (!waiting) leadingPicture.delete(video);
    this.update();
  }
}
