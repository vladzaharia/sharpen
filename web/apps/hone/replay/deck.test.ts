import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  mapBytes,
  movieBytes,
  type ReplayIndex,
  type ReplayTick,
} from "../../../../src/team/coaching/replay-format";
import {
  beforeSample,
  Deck,
  type DeckOptions,
  type DeckState,
  observationUs,
  progressiveSource,
} from "./deck";

// Original file numbers survive viewer filtering. Times are on the game clock.
const index: ReplayIndex = {
  version: 1,
  seconds: 900,
  lens: [-1, 20, 0.7],
  parts: [
    { index: 4, start: 10.25, seconds: 2 },
    { index: 5, start: 12.25, seconds: 2 },
    { index: 17, start: 101, seconds: 2 },
  ],
};

function response(part: number, map: boolean) {
  return map
    ? Response.json(
        Array.from({ length: 10 }, (_, i) => [part, i, 50, 80, null]),
      )
    : new Response(new Uint8Array([part]));
}

function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

class Video extends EventTarget {
  src = "";
  currentSrc = "";
  // Native playback moves the playhead without issuing a script seek.
  playhead = 0;
  get currentTime() {
    return this.playhead;
  }
  set currentTime(value: number) {
    this.playhead = value;
  }
  playbackRate = 1;
  readyState = 0;
  networkState = 2;
  seeking = false;
  ended = false;
  paused = true;
  load = vi.fn();
  play = vi.fn(async () => {
    this.paused = false;
  });
  pause = vi.fn(() => {
    this.paused = true;
  });
  removeAttribute(name: string) {
    if (name === "src") this.src = "";
  }

  draw?: (time: number) => void;
  requestVideoFrameCallback = (callback: VideoFrameRequestCallback) => {
    this.draw = (mediaTime) =>
      callback(0, { mediaTime } as VideoFrameCallbackMetadata);
    return 1;
  };
  cancelVideoFrameCallback() {
    this.draw = undefined;
  }

  event(type: string) {
    this.dispatchEvent(new Event(type));
  }
  metadataOnly() {
    this.currentSrc = this.src;
    this.readyState = 1;
    this.event("loadedmetadata");
  }
  metadata() {
    this.metadataOnly();
    this.readyState = 4;
    this.event("loadeddata");
  }
  suspend() {
    this.networkState = 1;
    this.event("suspend");
  }
  buffered() {
    this.metadata();
    this.event("canplay");
    this.event("canplaythrough");
    this.suspend();
  }
  seeked() {
    this.seeking = false;
    this.event("seeked");
  }
  present(time = this.currentTime) {
    const draw = this.draw;
    this.draw = undefined;
    draw?.(time);
  }
  end() {
    this.ended = this.paused = true;
    this.event("pause");
    this.event("ended");
  }
}

// A same-time assignment still starts a native seek. Deliver its completion
// separately so the caller can check what was visible before the new pixels.
function recordSeeks(v: Video) {
  return vi.spyOn(v, "currentTime", "set").mockImplementation((value) => {
    v.seeking = true;
    v.playhead = value;
  });
}

beforeEach(() => {
  if (vi.isFakeTimers()) return;
  vi.useFakeTimers();
  return () => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  };
});

const flush = () => vi.advanceTimersByTimeAsync(0);

function setup(
  fetchPart: DeckOptions["load"] = async (i, map) => response(i, map),
  source = index,
  movieUrl?: DeckOptions["movieUrl"],
) {
  vi.stubGlobal("location", { origin: "https://app.test" });
  const videos: Video[] = [];
  const probe = {
    drawImage: vi.fn(),
    getImageData: vi
      .fn(() => ({ data: [0, 0, 0, 255] }))
      .mockReturnValueOnce({ data: [0, 0, 0, 0] }),
  };
  const attached = new Set<unknown>();
  const body = { appendChild: (video: unknown) => attached.add(video) };
  const createElement = vi.fn((name) => {
    if (name === "canvas") return { getContext: () => probe };
    expect(name).toBe("video");
    const video = new Video();
    Object.assign(video, { style: {}, remove: () => attached.delete(video) });
    Object.defineProperty(video, "isConnected", {
      configurable: true,
      get: () => attached.has(video),
    });
    videos.push(video);
    return video;
  });
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), { createElement, body, hidden: false }),
  );
  let id = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => {
    frames.set(++id, fn);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (n: number) => frames.delete(n));
  function paint() {
    const queue = [...frames.values()];
    frames.clear();
    for (const frame of queue) frame(0);
  }
  function drain(untilSeek?: Video) {
    // Bound a broken redraw loop without depending on its retry count.
    for (let i = 0; i < 256 && frames.size && !untilSeek?.seeking; i++) paint();
  }
  const live = new Set<string>();
  const created = vi.fn((blob: Blob) => {
    expect(blob.type).toBe("video/mp4");
    const url = `blob:private-${++id}`;
    live.add(url);
    return url;
  });
  const revoked = vi.fn((url: string) => live.delete(url));
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: created,
      revokeObjectURL: revoked,
    }),
  );
  const load = vi.fn(fetchPart);
  const frame = vi.fn<DeckOptions["frame"]>();
  const state = vi.fn<(s: DeckState) => void>();
  const last = () => state.mock.lastCall?.[0];
  const error = vi.fn();
  const clear = vi.fn();
  const completed = vi.fn<(start: number, end: number) => void>();
  const deck = new Deck({
    completed,
    index: source,
    load,
    movieUrl,
    frame,
    state,
    clear,
    error,
  });
  const calls = () => load.mock.calls.map(([i, map]) => [i, map]);
  function video(i: number) {
    const v = videos[i];
    if (!v) throw new Error("Missing decoder");
    return v;
  }
  return {
    attached,
    deck,
    completed,
    frame,
    error,
    clear,
    load,
    calls,
    last,
    created,
    revoked,
    live,
    videos,
    video,
    probe,
    frames,
    paint,
    drain,
  };
}

describe("private replay deck", () => {
  it("tells which seconds are already on the phone", async () => {
    const { deck, video } = setup();
    expect(deck.buffered(10.6)).toBe(false);
    deck.cue(10.5);
    await flush();
    Object.defineProperty(video(0), "buffered", {
      value: { length: 1, start: () => 0, end: () => 0.8 },
    });
    expect([deck.buffered(10.6), deck.buffered(11.5)]).toEqual([true, false]);
    deck.dispose();
  });

  it("advances a series only at a natural cue end, cancelling the old decoder", async () => {
    const { deck, video, last, completed, calls } = setup();
    completed.mockImplementationOnce(() => {
      deck.cue(101, 102);
      deck.play();
    });
    deck.cue(10.5, 11);
    await flush();
    const a = video(0);
    a.metadata();
    a.present();
    deck.play();
    a.present(0.75);
    await flush();
    expect(completed.mock.calls).toEqual([[10.5, 11]]);
    expect(calls().map(([i]) => i)).toEqual([4, 4, 17, 17]);
    a.end();
    expect(last()).toMatchObject({ playing: true, seconds: 101 });
    const b = video(1);
    b.metadata();
    b.present();
    b.present(1);
    expect(completed.mock.calls).toEqual([
      [10.5, 11],
      [101, 102],
    ]);
    expect(last()).toMatchObject({ playing: false, ended: true });
    deck.dispose();
  });

  it.each(["seek", "pause", "failure", "missing part", "dispose"] as const)(
    "does not advance a series on %s",
    async (event) => {
      const { attached, deck, video, completed } = setup();
      deck.cue(10.5, event === "missing part" ? 15 : 11);
      await flush();
      const a = video(0);
      a.metadata();
      a.present();
      deck.play();
      if (event === "seek") deck.seek(11);
      if (event === "pause") deck.pause();
      if (event === "failure")
        Object.assign(a, { error: new Error("decoder") });
      if (event === "dispose") deck.dispose();
      a.end();
      if (event === "missing part") {
        await flush();
        const b = video(1);
        b.metadata();
        b.present();
        b.end();
      }
      expect(completed).not.toHaveBeenCalled();
      deck.dispose();
      expect(attached.size).toBe(0);
    },
  );
  it("holds the picture playback goes to after the cue, and shows it without a gap", async () => {
    const { deck, video, videos, calls, frame, last, clear } = setup();
    deck.cue(10.25, 11.25);
    deck.ahead(101.5);
    await flush();
    expect(calls().map(([part]) => part)).toEqual([4, 4]);
    deck.play();
    await flush();
    expect(calls().map(([part]) => part)).toEqual([4, 4, 17, 17]);
    const [a, b] = [video(0), video(1)];
    a.metadata();
    a.present();
    b.metadata();
    b.present();
    expect(b.currentTime).toBeCloseTo(0.5, 3);
    expect(b.play).not.toHaveBeenCalled();
    deck.seek(10.5);
    a.present();
    expect(b.src).not.toBe("");
    a.present(1);
    expect(last()).toMatchObject({ ended: true });
    clear.mockClear();
    deck.cue(101.5, 102);
    expect(clear).not.toHaveBeenCalled();
    expect(frame).toHaveBeenLastCalledWith(b, 101.5, [17, 2, 50, 80, null]);
    deck.play();
    await flush();
    // The next cue has nothing after it.
    expect(videos).toHaveLength(2);
    deck.dispose();
  });

  it("lets the held picture go when another cue is chosen", async () => {
    const { deck, video } = setup();
    deck.cue(10.25, 11.25);
    deck.ahead(101.5);
    deck.play();
    await flush();
    deck.cue(10.5, 11);
    expect(video(1).src).toBe("");
    deck.dispose();
  });

  it("releases a cue without seeking or gaining footage outside the filtered index", async () => {
    const { deck, video, calls, last, frame } = setup();
    deck.cue(12.5, 12.9);
    await flush();
    const v = video(0);
    v.metadata();
    v.present();
    const before = last();
    deck.releaseCue();
    expect(last()).toBe(before);
    expect(calls()).toEqual([
      [5, false],
      [5, true],
    ]);
    expect(frame).toHaveBeenCalledOnce();
    deck.seek(14.25);
    expect(last()?.seconds).toBe(101);
    deck.seek(-1);
    expect(last()?.seconds).toBe(10.25);
    deck.seek(103);
    expect(last()).toEqual({
      seconds: 103,
      ended: true,
      loading: false,
      playing: false,
    });
    deck.play();
    expect(last()?.seconds).toBe(10.25);
    expect(calls().map(([i]) => i)).toEqual([5, 5, 17, 17, 4, 4, 4, 4]);
    deck.dispose();
    await flush();
  });

  it("never emits a rounded game timestamp at the exclusive end of a part", async () => {
    const { deck, video, frame, last } = setup();
    deck.play();
    await flush();
    const a = video(0),
      b = video(1);
    a.metadata();
    a.present();
    b.metadata();
    b.present();
    a.present(2 - Number.EPSILON);
    expect(last()?.seconds).toBe(12.25);
    expect(frame).toHaveBeenLastCalledWith(
      b,
      12.25,
      [5, 0, 50, 80, null],
      true,
    );
    deck.dispose();
  });

  it("does not label an early decode with the pending seek time", async () => {
    const { deck, video, frame, last } = setup();
    deck.seek(11.625);
    await flush();
    const v = video(0);
    v.readyState = 4;
    v.present(0);
    expect(frame).not.toHaveBeenCalled();
    expect(last()).toMatchObject({ loading: true, seconds: 11.625 });
    v.metadata();
    v.present(1.366);
    expect(frame).toHaveBeenCalledExactlyOnceWith(v, 11.625, [
      4,
      6,
      50,
      80,
      null,
    ]);
    deck.dispose();
  });

  it("loads nothing on mount and prepares only the requested paused frame", async () => {
    const { deck, calls, videos, video, frame, last, live } = setup();
    deck.speed(0.5);
    deck.pause();
    deck.redraw();
    expect(calls()).toEqual([]);
    expect(videos).toHaveLength(0);
    deck.cue(10.675, 12.25);
    await flush();
    expect(calls()).toEqual([
      [4, false],
      [4, true],
    ]);
    const v = video(0);
    expect(v).toMatchObject({
      muted: true,
      playsInline: true,
      src: expect.stringMatching(/^blob:/),
    });
    v.metadata();
    v.event("seeked");
    expect(last()).toMatchObject({ loading: true, playing: false });
    expect(v.currentTime).toBeCloseTo(0.425);
    expect(frame).not.toHaveBeenCalled();
    v.present(0.4);
    expect(frame).toHaveBeenCalledWith(v, 10.675, [4, 2, 50, 80, null]);
    expect(v.play).not.toHaveBeenCalled();
    deck.redraw();
    expect(frame).toHaveBeenCalledTimes(2);
    deck.play();
    deck.play();
    expect(v.play).toHaveBeenCalledOnce();
    expect(v.playbackRate).toBe(0.5);
    expect(calls()).toHaveLength(2);
    deck.dispose();
    expect(live.size).toBe(0);
  });

  it("promotes one primed successor at a time, skips missing footage and ends at the last file", async () => {
    const { deck, video, videos, frame, last, calls, live, clear, revoked } =
      setup();
    deck.play();
    await flush();
    expect(calls()).toEqual([
      [4, false],
      [4, true],
      [5, false],
      [5, true],
    ]);
    expect(videos).toHaveLength(2);
    expect(live.size).toBe(2);
    const a = video(0),
      b = video(1);
    b.metadata();
    b.present();
    expect(b.play).not.toHaveBeenCalled();
    expect(frame).not.toHaveBeenCalled();
    a.metadata();
    a.present();
    a.present(1.612);
    expect(frame).toHaveBeenLastCalledWith(a, 11.862, [4, 8, 50, 80, null]);
    for (const rate of [0.25, 0.5, 1, 1.5, 2]) {
      deck.speed(rate);
      expect(a.playbackRate).toBe(rate);
    }
    deck.speed(9);
    clear.mockClear();
    const stale = a.draw;
    a.end();
    expect(a.src).toBe("");
    expect(frame).toHaveBeenLastCalledWith(
      b,
      12.25,
      [5, 0, 50, 80, null],
      true,
    );
    expect(clear).not.toHaveBeenCalled();
    expect(b.playbackRate).toBe(2);
    expect(b.play).toHaveBeenCalledOnce();
    stale?.(1.72);
    expect(last()?.seconds).toBe(12.25);
    await flush();
    expect(live.size).toBe(2);
    expect(calls().slice(4)).toEqual([
      [17, false],
      [17, true],
    ]);
    const c = video(2);
    b.end();
    expect(last()).toMatchObject({
      seconds: 101,
      loading: true,
      playing: true,
    });
    c.metadata();
    c.present();
    expect(frame).toHaveBeenLastCalledWith(c, 101, [17, 0, 50, 80, null]);
    c.end();
    expect(last()).toEqual({
      seconds: 103,
      loading: false,
      playing: false,
      ended: true,
    });
    deck.dispose();
    deck.dispose();
    expect(revoked).toHaveBeenCalledTimes(3);
    expect(live.size).toBe(0);
  });

  it("clamps a cue across a gap, stops before its exclusive end, and replays only that window", async () => {
    const { deck, video, calls, last, frame } = setup();
    deck.cue(24, 101.6);
    deck.seek(-1);
    deck.play();
    await flush();
    expect(calls()).toEqual([
      [17, false],
      [17, true],
    ]);
    const v = video(0);
    v.metadata();
    v.present();
    v.present(0.5);
    v.present(0.6);
    expect(last()).toMatchObject({
      seconds: 101.6,
      playing: false,
      ended: true,
    });
    expect(frame).toHaveBeenLastCalledWith(v, 101.5, [17, 2, 50, 80, null]);
    expect(v.paused).toBe(true);
    deck.play();
    expect(last()).toMatchObject({ seconds: 101, playing: true, ended: false });
    deck.cue(14.25, 101);
    expect(last()).toMatchObject({ ended: true, playing: false });
    expect(calls()).toHaveLength(2);
    deck.dispose();
  });

  it("rejects stale downloads and callbacks across seeks, pause, and disposal", async () => {
    const late = pending<Response>();
    const { deck, video, frame, clear, last, created, load, live, error } =
      setup(async (i, map) =>
        i === 4 && !map ? late.promise : response(i, map),
      );
    deck.play();
    deck.pause();
    deck.seek(12.25);
    expect(load.mock.calls[0]?.[2].aborted).toBe(true);
    await flush();
    const active = video(1);
    active.metadata();
    active.present();
    const old = active.src;
    late.resolve(response(4, false));
    await flush();
    expect(active.src).toBe(old);
    expect(active.play).not.toHaveBeenCalled();
    expect(created).toHaveBeenCalledOnce();
    deck.play();
    const stale = active.draw;
    deck.seek(101.402);
    deck.pause();
    stale?.(1.82);
    deck.redraw();
    expect(frame).toHaveBeenCalledOnce();
    expect(clear).toHaveBeenCalled();
    deck.dispose();
    const before = last();
    await flush();
    deck.seek(12.25);
    deck.play();
    deck.redraw();
    expect(last()).toEqual(before);
    expect(live.size).toBe(0);
    expect(created).toHaveBeenCalledOnce();
    expect(error).not.toHaveBeenCalled();
  });

  it("fetches only the flat movie when a backup fills a Pano gap, then resumes mapped playback", async () => {
    const data: ReplayIndex = {
      ...index,
      parts: index.parts.map((p) =>
        p.index === 5 ? { ...p, plain: true } : p,
      ),
    };
    const { deck, video, frame, calls } = setup(undefined, data);
    deck.seek(13);
    await flush();
    const flat = video(0);
    flat.metadata();
    flat.present();
    expect(frame).toHaveBeenLastCalledWith(flat, 13, null);
    expect(calls()).toEqual([[5, false]]);
    deck.seek(101);
    await flush();
    const pano = video(1);
    pano.metadata();
    pano.present();
    expect(frame).toHaveBeenLastCalledWith(pano, 101, [17, 0, 50, 80, null]);
    expect(calls().slice(-2)).toEqual([
      [17, false],
      [17, true],
    ]);
    deck.dispose();
  });

  it("paints a paused first frame when the decoder has presented it before callback registration", async () => {
    const { deck, video, frame, paint, last, frames } = setup();
    deck.seek(10.25);
    await flush();
    const v = video(0);
    v.metadata();
    // The synthetic decoder emits loadeddata but no video-frame callback.
    expect(last()?.loading).toBe(true);
    paint();
    paint();
    expect(frame).not.toHaveBeenCalled(); // initial transparent probe
    paint();
    expect(frame).toHaveBeenCalledExactlyOnceWith(v, 10.25, [
      4,
      0,
      50,
      80,
      null,
    ]);
    expect(last()).toMatchObject({ loading: false, playing: false });
    expect(v.play).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
    deck.dispose();
  });

  it("keeps the paused clock when the decoder rounds the seek up to a microsecond", async () => {
    const { deck, frame, last, video } = setup(undefined, {
      ...index,
      lens: undefined,
      parts: [{ index: 3, start: 30, seconds: 10 }],
    });
    deck.seek(35.25);
    await flush();
    const v = video(0);
    v.metadata();
    v.currentTime = Math.round(v.currentTime * 1e6) / 1e6;
    expect(v.currentTime).toBe(5.250001);
    v.present();
    expect(last()?.seconds).toBe(35.25);
    deck.redraw();
    deck.seek(35.25);
    expect(frame.mock.calls.map((call) => call[1])).toEqual([
      35.25, 35.25, 35.25,
    ]);
    v.currentTime = 5.250002;
    deck.redraw();
    expect(last()?.seconds).toBe(35.250002);
    deck.dispose();
  });

  it.each([244.7, 242 + 16 / 30, 247 + 1 / 30])(
    "keeps the teaching picture when a decoder truncates a local seek at %s",
    async (at) => {
      const { deck, frame, last, video } = setup(undefined, {
        ...index,
        lens: undefined,
        parts: [{ index: 12, start: 240, seconds: 20 }],
      });
      deck.seek(at);
      await flush();
      const v = video(0);
      v.metadata();
      const target = (Math.round(at * 30) - 240 * 30) / 30;
      // Chromium truncates seeks to microseconds and rounds packet times.
      // WebKit can compare a truncated seek against the rational packet.
      expect(Math.floor(v.currentTime * 1e6)).toBeGreaterThanOrEqual(
        Math.round(target * 1e6),
      );
      v.currentTime = Math.floor(v.currentTime * 1e7) / 1e7;
      expect(v.currentTime).toBeGreaterThanOrEqual(target);
      expect(v.currentTime).toBeLessThan(target + 1e-6);
      v.present(target);
      deck.redraw();
      deck.seek(at);
      expect(frame).toHaveBeenCalledTimes(3);
      for (const call of frame.mock.calls) expect(call[1]).toBe(at);
      expect(last()?.seconds).toBe(at);
      deck.dispose();
    },
  );

  it.each([
    [11.5, 11.50000025],
    [11.49999975, 12],
    [12.24999975, 12.25],
  ])(
    "keeps a seek at %s inside the requested picture and cue",
    async (at, end) => {
      const { deck, frame, video } = setup();
      deck.cue(at, end);
      await flush();
      const v = video(0);
      v.metadata();
      expect(v.currentTime).toBe(at - 10.25);
      v.present();
      expect(frame.mock.lastCall?.[1]).toBe(at);
      deck.dispose();
    },
  );

  it.each(["native", "seeked", "preloaded"])(
    "keeps the first picture at the cue end out of a late seek (%s)",
    async (mode) => {
      const { deck, frame, last, video, paint } = setup();
      const end = mode === "preloaded" ? 13 : 11.5;
      deck.cue(10.25, end);
      deck.play();
      await flush();
      video(0).metadata();
      video(0).present();
      const preload = mode === "preloaded";
      const v = video(preload ? 1 : 0);
      if (preload) {
        v.metadata();
        v.present();
      }
      deck.seek(end - 1e-6);
      const boundary = end - (preload ? 12.25 : 10.25);
      if (mode === "seeked") {
        v.currentTime = boundary;
        v.event("seeked");
        paint();
      } else v.present(boundary);
      deck.redraw();
      expect(frame).toHaveBeenCalledOnce();
      expect(last()).toEqual({
        seconds: end,
        ended: true,
        playing: false,
        loading: false,
      });
      deck.dispose();
    },
  );

  it("does not redraw a picture that crossed the cue end as playback paused", async () => {
    const { deck, video, frame } = setup();
    deck.cue(10.25, 11.5);
    deck.play();
    await flush();
    const v = video(0);
    v.metadata();
    v.present();
    v.currentTime = 1.2;
    v.present();
    const pending = v.draw;
    v.currentTime = 1.25;
    deck.pause();
    pending?.(1.25);
    deck.redraw();
    expect(frame).toHaveBeenCalledTimes(2);
    deck.dispose();
  });

  it("drops a primed picture when its exposure hits a narrower cue end", async () => {
    const { deck, video, frame, last, clear } = setup();
    const at = 10.25 + 2 / 30;
    deck.cue(10.25, 11, at);
    await flush();
    const v = video(0);
    v.metadata();
    v.currentTime = 0.066667;
    v.present(0.066667);
    expect(frame).toHaveBeenCalledOnce();
    clear.mockClear();
    deck.cue(10.25, 10.316667, at);
    deck.redraw();
    expect(clear).toHaveBeenCalledOnce();
    expect(frame).toHaveBeenCalledOnce();
    expect(last()?.loading).toBe(true);
    v.present(0.066667);
    expect(frame).toHaveBeenCalledOnce();
    expect(last()?.ended).toBe(true);
    deck.dispose();
  });

  it("realigns the same stop when a wider cue permits the corrected seek", async () => {
    const { deck, video, frame } = setup(undefined, {
      ...index,
      lens: undefined,
      parts: [{ index: 12, start: 240, seconds: 20 }],
    });
    deck.cue(240, 244.70000025, 244.7);
    await flush();
    const v = video(0);
    v.metadata();
    v.currentTime = 4.6999999;
    v.present(4 + 20 / 30);
    deck.releaseCue();
    deck.seek(244.7);
    expect(v.currentTime).toBeGreaterThanOrEqual(4.7);
    expect(frame).toHaveBeenCalledOnce();
    v.present(4.7);
    expect(frame).toHaveBeenCalledTimes(2);
    deck.dispose();
  });

  it.each([
    [11.98, 11.216, 1.7, 4],
    [11.216, 11.98, 0.9, 8],
  ])(
    "ignores the previous picture when a paused scrub moves from %s to %s",
    async (before, after, stale, tick) => {
      const { deck, video, frame, last, paint, frames } = setup();
      deck.seek(11.5);
      await flush();
      const v = video(0);
      v.metadata();
      v.present();
      recordSeeks(v);
      frame.mockClear();
      deck.seek(before);
      deck.seek(after);
      // WebKit can deliver the earlier presentation to the newest callback
      // after seeking clears but before the queued seeked event.
      v.seeking = false;
      v.present(stale);
      expect(frame).not.toHaveBeenCalled();
      expect(last()).toMatchObject({ seconds: after, loading: true });
      v.event("seeked");
      paint();
      expect(frame).toHaveBeenCalledExactlyOnceWith(v, after, [
        4,
        tick,
        50,
        80,
        null,
      ]);
      expect(last()).toEqual({
        seconds: after,
        loading: false,
        playing: false,
        ended: false,
      });
      expect(frames.size).toBe(0);
      deck.dispose();
    },
  );

  it("scrubs within a part even when no second picture is decoded", async () => {
    const { deck, frame, video, paint, frames, last } = setup();
    deck.seek(11.05);
    await flush();
    const v = video(0);
    v.metadata();
    v.present(0.8);
    deck.seek(11.056);
    v.event("seeked");
    expect(frames.size).toBe(1);
    deck.seek(11.061);
    v.seeking = true;
    paint();
    expect(frame).toHaveBeenCalledOnce();
    v.seeking = false;
    v.event("seeked");
    paint();
    expect(frame).toHaveBeenLastCalledWith(v, 11.061, [4, 4, 50, 80, null]);
    expect(last()).toMatchObject({ loading: false, playing: false });
    deck.dispose();
    expect(frames.size).toBe(0);
  });

  it("supports a plain Pano on browsers with only animation frames", async () => {
    const { deck, video, paint, frames, frame, calls } = setup(undefined, {
      ...index,
      lens: undefined,
    });
    deck.seek(13);
    const v = video(0);
    Object.defineProperty(v, "requestVideoFrameCallback", { value: undefined });
    await flush();
    expect(calls()).toEqual([[5, false]]);
    paint();
    expect(frame).not.toHaveBeenCalled();
    v.metadata();
    paint();
    expect(frame).not.toHaveBeenCalled();
    paint();
    expect(frame).toHaveBeenLastCalledWith(v, 13, null);
    deck.play();
    v.currentTime = 1;
    paint();
    expect(frame).toHaveBeenLastCalledWith(v, 13.25, null);
    Object.assign(document, { hidden: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(v.paused).toBe(true);
    expect(frames.size).toBe(0);
    deck.dispose();
  });

  it.each(["cookie", "bearer"])(
    "keeps a short cue paused through transparent animation frames (%s)",
    async (session) => {
      const { deck, video, paint, frame, last } = setup(
        undefined,
        index,
        session === "cookie" ? movie : undefined,
      );
      deck.cue(11.95, 12.25);
      const v = video(0);
      Object.defineProperty(v, "requestVideoFrameCallback", {
        value: undefined,
      });
      deck.speed(2);
      deck.play();
      await flush();
      v.metadata();
      paint();
      expect(last()).toMatchObject({ playing: true, loading: true });
      expect(v.play).not.toHaveBeenCalled();
      expect(frame).not.toHaveBeenCalled();
      paint();
      expect(frame).toHaveBeenCalledExactlyOnceWith(v, 11.95, [
        4,
        8,
        50,
        80,
        null,
      ]);
      expect(v.play).toHaveBeenCalledOnce();
      expect(v.playbackRate).toBe(2);
      v.currentTime = 2;
      paint();
      expect(last()).toMatchObject({ seconds: 12.25, ended: true });
      expect(frame).toHaveBeenCalledOnce();
      deck.dispose();
    },
  );
});

function movie(part: number, app = "player") {
  const url = new URL(`/api/${app}/hone/replay`, location.origin);
  url.search = new URLSearchParams({
    guild: "g",
    team: "t",
    id: "clip",
    part: String(part),
  }).toString();
  return url;
}

describe("mapped replay boundaries", () => {
  async function atBoundary(...args: Parameters<typeof setup>) {
    const test = setup(...args);
    test.deck.play();
    await flush();
    const a = test.video(0),
      b = test.video(1);
    a.metadata();
    a.present(1.967);
    test.clear.mockClear();
    return { ...test, a, b };
  }

  it("joins only the first drawn picture of each successive movie", async () => {
    const spot = [3, 1200, 642, 55, 170, null, null, 2, 0, 1, 10, 0];
    const { deck, a, b, video, frame, clear, last } = await atBoundary(
      async (part, map) =>
        map
          ? Response.json(Array(10).fill([part, 10, 56, 85, [spot]]))
          : response(part, false),
      {
        ...index,
        parts: [4, 5, 6].map((i) => ({
          index: i,
          start: 10.25 + (i - 4) * 2,
          seconds: 2,
        })),
      },
    );
    b.metadata();
    b.present();
    const stale = a.draw;
    a.end();
    expect(clear).not.toHaveBeenCalled();
    expect(frame).toHaveBeenLastCalledWith(
      b,
      12.25,
      [5, 10, 56, 85, [spot]],
      true,
    );
    stale?.(2);
    deck.redraw();
    b.present(1.967);
    await flush();
    const c = video(2);
    b.present(2);
    expect(clear).toHaveBeenCalledExactlyOnceWith(true);
    expect(last()).toMatchObject({ loading: true, seconds: 14.25 });
    deck.redraw();
    expect(frame).toHaveBeenLastCalledWith(b, 14.217, [5, 10, 56, 85, [spot]]);
    c.metadata();
    c.present(0.033);
    c.present(0.066);
    expect(
      frame.mock.calls.filter((call) => call[3]).map((call) => call[1]),
    ).toEqual([12.25, 14.283]);
    deck.dispose();
  });

  it("clears lost primed pixels and waits for the actual successor picture", async () => {
    const { deck, a, b, frame, clear, paint, last } = await atBoundary();
    b.metadata();
    b.present();
    b.readyState = 1;
    a.end();
    deck.redraw();
    expect(clear).toHaveBeenCalledExactlyOnceWith(true);
    expect(last()?.loading).toBe(true);
    expect(frame).toHaveBeenCalledOnce();
    b.readyState = 4;
    b.event("loadeddata");
    paint();
    paint();
    expect(frame).toHaveBeenCalledOnce();
    paint();
    expect(frame).toHaveBeenLastCalledWith(
      b,
      12.25,
      [5, 0, 50, 80, null],
      true,
    );
    deck.dispose();
  });

  it.each(["ready", "loading"])(
    "crosses fractional boundaries using only animation frames (%s)",
    async (state) => {
      const { deck, video, paint, frame, clear } = setup(undefined, {
        ...index,
        parts: [
          { index: 4, start: 10.3, seconds: 1.99 },
          { index: 5, start: 12.29, seconds: 2 },
        ],
      });
      deck.play();
      const a = video(0);
      Object.defineProperty(a, "requestVideoFrameCallback", {
        value: undefined,
      });
      await flush();
      a.metadata();
      a.currentTime = 1.967;
      paint();
      paint();
      const b = video(1);
      Object.defineProperty(b, "requestVideoFrameCallback", {
        value: undefined,
      });
      await flush();
      if (state === "ready") {
        b.metadata();
        paint();
      }
      clear.mockClear();
      a.currentTime = 1.99;
      paint();
      if (state === "loading") {
        expect(clear).toHaveBeenCalledExactlyOnceWith(true);
        expect(frame).toHaveBeenCalledOnce();
        b.metadata();
        paint();
      } else expect(clear).not.toHaveBeenCalled();
      expect(frame).toHaveBeenLastCalledWith(
        b,
        12.29,
        [5, 0, 50, 80, null],
        true,
      );
      paint();
      expect(frame).toHaveBeenLastCalledWith(b, 12.29, [5, 0, 50, 80, null]);
      deck.dispose();
    },
  );

  it.each(["allowed", "denied", "corrupt", "error", "disposed"])(
    "clears immediately while a native movie waits for its map (%s)",
    async (result) => {
      const pendingMap = pending<Response>();
      const { deck, a, b, clear, frame, error, paint } = await atBoundary(
        async (i) => (i === 5 ? pendingMap.promise : response(i, true)),
        index,
        movie,
      );
      b.metadata();
      a.end();
      expect(clear).toHaveBeenCalledExactlyOnceWith(true);
      deck.redraw();
      paint();
      expect(frame).toHaveBeenCalledOnce();
      if (result === "error") b.event("error");
      if (result === "disposed") deck.dispose();
      pendingMap.resolve(
        result === "denied"
          ? new Response(null, { status: 403 })
          : result === "corrupt"
            ? Response.json([])
            : response(5, true),
      );
      await flush();
      paint();
      paint();
      if (result === "allowed") {
        expect(frame).toHaveBeenLastCalledWith(
          b,
          12.25,
          [5, 0, 50, 80, null],
          true,
        );
        expect(error).not.toHaveBeenCalled();
      } else {
        expect(clear.mock.calls).toEqual([[true], []]);
        expect(frame).toHaveBeenCalledOnce();
        expect(b.src).toBe("");
        if (result === "disposed") expect(error).not.toHaveBeenCalled();
        else
          expect(error).toHaveBeenCalledExactlyOnceWith(
            result === "denied" ? "revoked" : "unavailable",
          );
      }
      deck.dispose();
    },
  );

  it.each(["seek", "cue", "pause", "blocked", "stall", "seeking"])(
    "cancels a pending join even when the same decoder resumes at the same time (%s)",
    async (action) => {
      const { deck, a, b, clear, frame } = await atBoundary();
      if (action === "blocked")
        b.play.mockRejectedValueOnce(
          new DOMException("Blocked", "NotAllowedError"),
        );
      a.end();
      expect(clear).toHaveBeenCalledExactlyOnceWith(true);
      if (action === "seek") deck.seek(12.25);
      if (action === "cue") deck.cue(12.25, 13);
      if (action === "pause") deck.pause();
      if (action === "stall") b.event("stalled");
      if (action === "seeking") b.event("seeking");
      await flush();
      expect(clear.mock.calls).toEqual([[true], []]);
      deck.play();
      b.metadata();
      b.present();
      expect(frame).toHaveBeenLastCalledWith(b, 12.25, [5, 0, 50, 80, null]);
      deck.dispose();
    },
  );

  it("never joins on a seek into the primed successor or a same-time rebuild", async () => {
    const { deck, b, frame } = await atBoundary();
    b.metadata();
    b.present();
    deck.seek(12.25);
    deck.seek(12.25);
    expect(frame).toHaveBeenCalledTimes(3);
    expect(frame.mock.calls.every((call) => call.length === 3)).toBe(true);
    deck.dispose();
  });

  it("clears a tentative join when seeking past the waiting decoder into a ready one", async () => {
    const { deck, a, b, video, frame, clear } = await atBoundary();
    a.end();
    await flush();
    const c = video(2);
    c.metadata();
    c.present();
    const late = b.draw;
    deck.seek(101);
    late?.(0);
    expect(clear.mock.calls).toEqual([[true], []]);
    expect(frame).toHaveBeenCalledTimes(2);
    expect(frame).toHaveBeenLastCalledWith(c, 101, [17, 0, 50, 80, null]);
    deck.dispose();
  });

  it("drops a denied movie opened at the boundary after widening a cue", async () => {
    const waiting = pending<Response>();
    const { deck, video, videos, clear, frame, live, error } = setup(
      async (i, map) => (i === 5 && !map ? waiting.promise : response(i, map)),
    );
    deck.cue(10.25, 12.25);
    deck.play();
    await flush();
    const a = video(0);
    a.metadata();
    a.present(1.967);
    deck.releaseCue();
    expect(videos).toHaveLength(1);
    clear.mockClear();
    a.end();
    expect(clear).toHaveBeenCalledExactlyOnceWith(true);
    expect(video(1).src).toBe("");
    waiting.resolve(new Response(null, { status: 410 }));
    await flush();
    deck.redraw();
    expect(error).toHaveBeenCalledExactlyOnceWith("revoked");
    expect(clear.mock.calls).toEqual([[true], []]);
    expect(frame).toHaveBeenCalledOnce();
    expect(live.size).toBe(0);
  });

  it.each(["outgoing", "incoming"])(
    "drops a stalled %s movie from the handoff",
    async (which) => {
      const { deck, a, b, frame, clear } = await atBoundary();
      (which === "outgoing" ? a : b).event("stalled");
      a.end();
      expect(clear).toHaveBeenCalledExactlyOnceWith();
      b.metadata();
      b.present();
      expect(frame).toHaveBeenLastCalledWith(b, 12.25, [5, 0, 50, 80, null]);
      deck.dispose();
    },
  );

  it.each(["before", "after"])(
    "rejects a decoder failure %s promotion even when its error event is still queued",
    async (when) => {
      const { deck, a, b, frame, clear, error } = await atBoundary();
      b.metadata();
      if (when === "before") b.present();
      else a.end();
      Object.assign(b, { error: new Error("decode") });
      if (when === "before") a.end();
      else b.present();
      b.event("error");
      expect(frame).toHaveBeenCalledOnce();
      expect(clear.mock.lastCall).toEqual([]);
      expect(error).toHaveBeenCalledExactlyOnceWith("unavailable");
      deck.dispose();
    },
  );

  it.each([
    "gap",
    "overlap",
    "filtered",
    "flat first",
    "flat next",
    "no frame",
  ])("refuses a discontinuity even while playing (%s)", async (kind) => {
    const { deck, video, clear, frame } = setup(undefined, {
      ...index,
      parts: [
        {
          index: 4,
          start: 10.25,
          seconds: 2,
          plain: kind === "flat first" || undefined,
        },
        {
          index: kind === "filtered" ? 6 : 5,
          start:
            12.25 + (kind === "gap" ? 1e-6 : kind === "overlap" ? -1e-6 : 0),
          seconds: 2,
          plain: kind === "flat next" || undefined,
        },
      ],
    });
    deck.play();
    await flush();
    const a = video(0),
      b = video(1);
    a.metadata();
    if (kind !== "no frame") a.present(1.967);
    clear.mockClear();
    a.end();
    expect(clear).toHaveBeenCalledExactlyOnceWith();
    b.metadata();
    b.present();
    expect(frame.mock.lastCall?.[0]).toBe(b);
    expect(frame.mock.lastCall).toHaveLength(3);
    deck.dispose();
  });
});

describe("camera preview", () => {
  const skating = (part: number, at: number, id = 3): ReplayTick => [
    part,
    10,
    56,
    85,
    [[id, 1200 + at, 642, 55, 170, null, null, 2, 0, 1, 10, 0]],
  ];
  it.each([
    "joined",
    "filtered",
    "missing microsecond",
    "overlap",
    "new track",
    "cut",
    "flat",
  ] as const)(
    "only uses an authorized continuous lens and respects the cue (%s)",
    async (kind) => {
      const next = {
        index: kind === "filtered" ? 6 : 5,
        start:
          12.25 +
          (kind === "missing microsecond"
            ? 1e-6
            : kind === "overlap"
              ? -1e-6
              : 0),
        seconds: 2,
        plain: kind === "flat" || undefined,
      };
      const { deck, video, frame, calls } = setup(
        async (part, map) =>
          map
            ? Response.json(
                Array.from({ length: 10 }, (_, i) =>
                  skating(
                    kind === "cut" && part === 5 ? 50 : part,
                    i,
                    kind === "new track" ? part : 3,
                  ),
                ),
              )
            : response(part, false),
        { ...index, parts: [{ index: 4, start: 10.25, seconds: 2 }, next] },
      );
      deck.cue(10.25, 12.65);
      deck.play();
      await flush();
      const a = video(0);
      a.metadata();
      a.present(1.91);
      const row = frame.mock.lastCall?.[2];
      if (!row) throw Error("No displayed sample");
      const before = calls();
      expect(deck.preview(row, 5).map((s) => s.us)).toEqual(
        kind === "joined" ? [12_050_000, 12_250_000, 12_450_000] : [12_050_000],
      );
      expect(deck.preview(row, 0.2).map((s) => s.us)).toEqual([12_050_000]);
      expect(deck.preview(structuredClone(row), 2)).toEqual([]);
      expect(calls()).toEqual(before);
      expect(frame).toHaveBeenCalledTimes(1);
      deck.dispose();
      expect(deck.preview(row, 5)).toEqual([]);
    },
  );
  it("honors irregular sample clocks, blank rows, pending authorization and a fresh seek", async () => {
    const pendingMap = pending<Response>();
    const rows = Array.from({ length: 10 }, (_, i): ReplayTick => {
      const tick = skating(4, i);
      tick[5] = i * 200000 + 12345;
      if (i === 3) tick[4] = null;
      return tick;
    });
    const { deck, video, frame, calls } = setup(async (part, map) =>
      !map
        ? response(part, false)
        : part === 4
          ? Response.json(rows)
          : pendingMap.promise,
    );
    deck.play();
    await flush();
    const a = video(0);
    a.metadata();
    a.present(0.131);
    const first = frame.mock.lastCall?.[2];
    if (!first) throw Error("Missing first reading");
    expect(deck.preview(first, 5).map((s) => s.us)).toEqual([
      10_262_345, 10_462_345, 10_662_345, 10_862_345,
    ]);
    a.present(1.96);
    const last = frame.mock.lastCall?.[2];
    if (!last) throw Error("Missing last reading");
    expect(deck.preview(last, 5).map((s) => s.us)).toEqual([12_062_345]);
    expect(calls()).toHaveLength(4);
    deck.seek(101);
    expect(deck.preview(last, 5)).toEqual([]);
    pendingMap.resolve(Response.json(rows));
    await flush();
    expect(deck.preview(last, 5)).toEqual([]);
    deck.dispose();
  });
});

describe("skipped replay samples", () => {
  function tracked(part: number): ReplayTick[] {
    return Array.from({ length: 10 }, (_, i) => [
      part,
      i,
      50,
      80,
      [
        [
          7,
          960 + i,
          720,
          45,
          120,
          null,
          null,
          2,
          0,
          1,
          0,
          0,
          1,
          1,
          i === 2 ? 0 : null,
        ],
      ],
    ]);
  }

  const mapped = (ticks = tracked) =>
    setup(async (i, map) =>
      map ? Response.json(ticks(i)) : response(i, false),
    );

  const timed = (part: number) =>
    tracked(part).map((t, i) => {
      t[5] = 100_000 + 200_000 * i;
      return t;
    });

  const measuredAt = (tick?: ReplayTick | null) =>
    tick?.[4] && observationUs(tick[4]);

  it("keeps a late presentation of the opening sample from looking like a rewind", async () => {
    const { deck, video, frame, last, clear } = mapped();
    deck.seek(10.65);
    deck.play();
    await flush();
    const a = video(0);
    a.metadata();
    a.playhead = 0.42;
    a.present(0.415);
    const opening = frame.mock.lastCall?.[2]?.[4];
    expect(last()?.seconds).toBeCloseTo(10.665);
    a.playhead = 0.443;
    a.present(0.4);
    expect(frame.mock.lastCall?.[2]?.[4]).toBe(opening);
    expect(frame.mock.lastCall?.[1]).toBeCloseTo(10.665);
    expect(last()?.seconds).toBeCloseTo(10.665);
    a.present(0.433);
    expect(last()?.seconds).toBeCloseTo(10.683);
    // A different observation is still a break even with the head ahead.
    a.present(0.399);
    expect(frame.mock.lastCall?.[4]?.[0]?.[4]).toBeNull();
    expect(last()?.seconds).toBeCloseTo(10.649);
    clear.mockClear();
    deck.seek(10.6);
    a.present(0.35);
    expect(clear).toHaveBeenCalled();
    expect(last()?.seconds).toBeCloseTo(10.6);
    deck.dispose();
  });

  function endpoint(row: ReplayTick | undefined, edge: "start" | "end") {
    const spot = row?.[4]?.[0];
    if (spot?.length !== 15) throw new Error("Expected a tracked mark");
    if (edge === "start") spot[9] = spot[12] = 0;
    else spot[13] = 0;
  }

  it.each([
    [1, 299_999, true],
    [2, 299_999, false],
    [300_000, 0, true],
    [99_999, 1, true],
    [99_998, 1, false],
    [99_999, 0, false],
  ] as const)(
    "checks the measured split (%i µs before and %i µs after) even when the next callback is late",
    async (tail, head, allowed) => {
      const { deck, video, frame, error } = mapped((part) => {
        const rows = tracked(part);
        return rows.filter((row, i) => {
          row[5] =
            part === 4
              ? 2_000_000 - tail - (rows.length - 1 - i) * 200_000
              : head + i * 200_000;
          return row[5] >= 0 && row[5] < 2_000_000;
        });
      });
      try {
        deck.play();
        await flush();
        const a = video(0),
          b = video(1);
        a.metadata();
        a.present(2 - tail / 1e6);
        a.end();
        b.metadata();
        b.present(0);
        const first = frame.mock.lastCall;
        if (!first) throw new Error("Missing split picture");
        expect(beforeSample(first[0], first[2])).toBe(allowed && head > 0);
        if (head > 0) {
          expect(first[2]?.[4]).toBeNull();
          b.present(head / 1e6 + 1 / 30);
        }
        expect(error).not.toHaveBeenCalled();
        // An unauthorized leading picture already cleared the selection.
        // With no leading picture, the first measurement must carry a stop.
        expect(frame.mock.lastCall?.[4]?.map((t) => t[4])).toEqual(
          !allowed && !head ? [null] : undefined,
        );
      } finally {
        deck.dispose();
      }
    },
  );

  it.each(["primed", "delayed"])(
    "keeps the outgoing samples until the first measured picture of a timed part (%s)",
    async (mode) => {
      const { deck, video, frame } = mapped(timed);
      const prefix: boolean[] = [];
      frame.mockImplementation((v, _, tick) => {
        prefix.push(beforeSample(v, tick));
      });
      deck.play();
      await flush();
      const a = video(0),
        b = video(1);
      a.metadata();
      a.present(1.75);
      if (mode === "primed") {
        b.metadata();
        b.present(0);
      }
      a.end();
      if (mode === "delayed") {
        b.metadata();
        b.present(0);
      }
      b.present(0.05);
      for (const call of frame.mock.calls.slice(1)) {
        expect(call[2]?.[4]).toBeNull();
        expect(call[4]).toBeUndefined();
      }
      b.present(0.1);
      expect(prefix).toEqual([false, true, true, false]);
      expect(frame.mock.lastCall?.[4]).toEqual([timed(4)[9]]);
      expect(measuredAt(frame.mock.calls[0]?.[2])).toBe(11_950_000);
      expect(measuredAt(frame.mock.lastCall?.[4]?.[0])).toBe(12_150_000);
      b.present(0.12);
      expect(frame.mock.lastCall?.[4]).toBeUndefined();
      expect(measuredAt(frame.mock.lastCall?.[2])).toBe(12_350_000);
      expect(frame.mock.calls.filter((c) => c[3])).toHaveLength(1);
      deck.dispose();
    },
  );

  it.each([
    "pause",
    "seek",
    "stalled",
    "seeking",
    "dispose",
    "null",
    "long gap",
    "cue end",
  ])("cancels a leading camera picture on %s", async (reason) => {
    const { deck, video, frame } = mapped((part) => {
      const rows = timed(part);
      const first = rows[0];
      if (part === 5 && first && reason === "null") {
        first[4] = null;
        endpoint(rows[1], "start");
      }
      if (part === 4 && reason === "long gap")
        for (const [i, row] of rows.entries()) row[5] = 200_000 * i;
      if (part === 5 && first && reason === "long gap") first[5] = 100_001;
      return rows;
    });
    if (reason === "cue end") deck.cue(10.25, 12.35);
    deck.play();
    await flush();
    const a = video(0),
      b = video(1);
    a.metadata();
    a.present(1.75);
    b.metadata();
    b.present(0);
    a.end();
    const first = frame.mock.lastCall;
    if (!first) throw new Error("Expected leading picture");
    expect(first[2]?.[4]).toBeNull();
    expect(beforeSample(first[0], first[2])).toBe(
      reason !== "null" && reason !== "long gap" && reason !== "cue end",
    );
    if (reason === "dispose") deck.dispose();
    else if (reason === "pause") {
      deck.pause();
      deck.play();
    } else if (reason === "seek") deck.seek(12.25);
    else if (reason === "stalled" || reason === "seeking") b.event(reason);
    expect(beforeSample(first[0], first[2])).toBe(false);
    if (reason !== "dispose") {
      b.present(0.1);
      b.present(0.3);
      expect(frame.mock.lastCall?.[4]).toBeUndefined();
    }
    deck.dispose();
  });

  it("sends just the skipped observations once and never draws intermediate pictures", async () => {
    const { deck, video, frame } = mapped();
    deck.play();
    await flush();
    const a = video(0);
    a.metadata();
    for (const at of [0, 0.15, 0.81, 0.88, 1.22, 1.4]) a.present(at);
    const ticks = tracked(4);
    expect(frame.mock.calls.map((call) => call.length)).toEqual([
      3, 3, 5, 3, 5, 3,
    ]);
    expect(frame.mock.calls[2]?.slice(3)).toEqual([
      undefined,
      ticks.slice(1, 4),
    ]);
    expect(frame.mock.calls[4]?.slice(3)).toEqual([
      undefined,
      ticks.slice(5, 6),
    ]);
    deck.dispose();
  });

  it.each(["pause", "stalled", "seeking"])(
    "keeps a skipped #0 color conflict on the same decoder after %s",
    async (interruption) => {
      const rows = tracked(4);
      for (const [i, row] of rows.entries()) {
        const mark = row[4]?.[0];
        if (mark?.length !== 15) throw new Error("Expected a tracked mark");
        mark[14] = 0;
        mark[8] = i === 2 ? 14 : 4;
      }
      const { deck, video, frame } = mapped(() => rows);
      deck.play();
      await flush();
      const a = video(0);
      a.metadata();
      a.present(0.366667);
      if (interruption === "pause") {
        deck.pause();
        deck.play();
      } else a.event(interruption);
      a.present(0.6);
      expect(frame.mock.lastCall?.slice(2)).toEqual([
        rows[3],
        undefined,
        [rows[2]],
      ]);
      a.present(0.65);
      expect(frame.mock.lastCall).toHaveLength(3);
      deck.dispose();
    },
  );

  it("uses the exposure and original timed map entries, even on a fractional seek", async () => {
    const stamps = [
      20_000, 210_000, 320_000, 540_000, 801_000, 988_000, 1_220_000, 1_440_000,
      1_600_000, 1_840_000,
    ];
    const { deck, video, frame } = mapped((part) =>
      tracked(part).map((t, i) => {
        t[5] = stamps[i];
        return t;
      }),
    );
    deck.seek(10.4605);
    deck.play();
    await flush();
    const a = video(0);
    a.metadata();
    a.present(0.209999);
    expect(frame.mock.lastCall?.[2]?.[4]?.[0]?.[1]).toBe(960);
    a.present(0.32);
    const skipped = frame.mock.lastCall?.[4];
    expect(skipped?.map((t) => t[5])).toEqual([210_000]);
    deck.redraw();
    expect(frame.mock.lastCall).toHaveLength(3);
    deck.seek(10.46);
    a.present(0.21);
    expect(frame.mock.lastCall).toHaveLength(3);
    expect(frame.mock.lastCall?.[2]).toBe(skipped?.[0]);
    deck.dispose();
  });

  it("reports the actual other marks during an absence on the animation fallback", async () => {
    const ticks = tracked(4);
    endpoint(ticks[1], "start");
    endpoint(ticks[2], "end");
    for (const [i, t] of ticks.entries()) {
      const s = t[4]?.[0];
      if (s?.length !== 15) throw new Error("Expected a tracked mark");
      if (i === 0) s[13] = 3;
      if (i === 1 || i === 2) s[0] = 9;
      if (i === 3) {
        s[9] = 0;
        s[12] = 3;
      }
    }
    const { deck, video, frame, paint } = mapped(() => ticks);
    deck.play();
    const a = video(0);
    Object.defineProperty(a, "requestVideoFrameCallback", { value: undefined });
    await flush();
    a.metadata();
    paint();
    paint();
    a.currentTime = 0.6;
    paint();
    expect(frame.mock.lastCall?.slice(2)).toEqual([
      ticks[3],
      undefined,
      ticks.slice(1, 3),
    ]);
    a.event("stalled");
    a.currentTime = 1.2;
    paint();
    expect(frame.mock.lastCall?.[4]).toEqual(ticks.slice(4, 6));
    deck.dispose();
  });

  it.each(["primed", "delayed"])(
    "combines both sides of a joined split in order (%s)",
    async (mode) => {
      const { deck, video, clear, frame } = mapped();
      deck.play();
      await flush();
      const a = video(0),
        b = video(1);
      a.metadata();
      a.present(1.45);
      if (mode === "primed") {
        b.metadata();
        b.present(0.2);
      }
      clear.mockClear();
      a.present(2);
      if (mode === "delayed") {
        expect(clear).toHaveBeenCalledExactlyOnceWith(true);
        b.metadata();
        b.present(0.2);
      }
      expect(frame).toHaveBeenCalledTimes(2);
      expect(frame.mock.lastCall?.slice(2)).toEqual([
        tracked(5)[1],
        true,
        [...tracked(4).slice(8), tracked(5)[0]],
      ]);
      b.present(0.65);
      expect(frame.mock.lastCall?.slice(3)).toEqual([
        undefined,
        [tracked(5)[2]],
      ]);
      deck.dispose();
    },
  );

  it.each([
    "four",
    "reverse",
    "blank",
    "mixed",
    "empty",
    "long join",
    "clock gap",
  ])("distinguishes measured arrays from a stop (%s)", async (mode) => {
    const { deck, video, frame } = mapped((part) =>
      tracked(part).map((t, i) => {
        if (mode === "clock gap" && part === 5) t[5] = 110_000 + i * 200_000;
        if (mode === "blank" || mode === "mixed" || mode === "empty") {
          if (i === 1) endpoint(t, "end");
          if (i === 3) endpoint(t, "start");
          if (i === 2)
            t[4] =
              mode === "blank"
                ? null
                : mode === "empty"
                  ? []
                  : [[3, 950, 740, 60, 150, null, null, 2, 0, 1, 0, 0]];
          if (i > 2 && t[4]?.[0]) t[4][0][0] = 8;
        }
        return t;
      }),
    );
    deck.play();
    await flush();
    const a = video(0);
    a.metadata();
    if (mode === "long join" || mode === "clock gap") {
      a.present(mode === "long join" ? 1.25 : 1.95);
      a.end();
      video(1).metadata();
      video(1).present(0.32);
      expect(frame.mock.lastCall?.[3]).toBe(true);
    } else {
      a.present(mode === "reverse" ? 0.85 : 0.25);
      a.present(mode === "four" ? 1.25 : 0.65);
    }
    expect(frame.mock.lastCall?.[4]?.map((t) => t[4])).toEqual([
      mode === "empty" ? [] : null,
    ]);
    deck.dispose();
  });

  it("clears the selection when a seek reuses an already presented exposure", async () => {
    const { deck, video, frame, clear } = mapped();
    deck.play();
    await flush();
    const a = video(0);
    a.metadata();
    a.present(0);
    clear.mockClear();
    deck.seek(10.25);
    expect(clear).toHaveBeenCalledExactlyOnceWith();
    expect(frame.mock.lastCall).toEqual([a, 10.25, tracked(4)[0]]);
    deck.dispose();
  });

  it("drops sample history on a seek in place, a cancelled handoff and a permission gap", async () => {
    const { deck, video, frame } = mapped();
    deck.play();
    await flush();
    const a = video(0),
      b = video(1);
    a.metadata();
    a.present(0);
    deck.seek(11.6);
    a.present(1.35);
    a.end();
    deck.seek(12.25);
    b.metadata();
    b.present(0.4);
    await flush();
    b.end();
    const c = video(2);
    c.metadata();
    c.present(0.4);
    expect(frame.mock.calls.map((call) => call.length)).toEqual([3, 3, 3, 3]);
    deck.dispose();
  });

  it("retains legacy and sparse map arity even over large jumps", async () => {
    const { deck, video, frame } = mapped((part) =>
      tracked(part).map((t) => {
        t[4] =
          part === 4 ? [[7, 990, 700, 40, 115, null, null, 2, 0, 1, 0, 0]] : [];
        return t;
      }),
    );
    deck.play();
    await flush();
    const a = video(0),
      b = video(1);
    a.metadata();
    a.present(0);
    a.present(1);
    a.end();
    b.metadata();
    b.present(0.8);
    b.present(1.8);
    expect(frame.mock.calls.map((call) => call.length)).toEqual([3, 3, 4, 3]);
    expect(frame.mock.calls[2]?.[3]).toBe(true);
    deck.dispose();
  });
});

describe("range replay autoplay", () => {
  function start(at = 10.25, first = "movie") {
    const map = pending<Response>();
    const replay = setup(async () => map.promise, index, movie);
    replay.deck.cue(10.25, 12.25, at);
    replay.deck.play();
    const v = replay.video(0);
    const seek = recordSeeks(v);
    if (first === "movie") v.buffered();
    replay.drain();
    expect(replay.last()).toMatchObject({
      playing: true,
      loading: true,
      seconds: at,
    });
    expect(v.play).not.toHaveBeenCalled();
    expect(seek).not.toHaveBeenCalled();
    expect(replay.frame).not.toHaveBeenCalled();
    async function admit() {
      map.resolve(response(4, true));
      await flush();
    }
    return { ...replay, map, v, seek, admit };
  }

  it("starts at the selected cue after authorization and keeps later paused seeks still", async () => {
    const r = start(11.5);
    await r.admit();
    expect(r.v).toMatchObject({
      muted: true,
      playsInline: true,
      paused: false,
    });
    expect(r.v.play).toHaveBeenCalledOnce();
    expect(r.seek).toHaveBeenCalledExactlyOnceWith(1.25 + 0.5e-6);
    r.paint();
    expect(r.frame).not.toHaveBeenCalled();
    r.v.seeked();
    r.drain();
    expect(r.frame).toHaveBeenCalledExactlyOnceWith(r.v, 11.5, [
      4,
      6,
      50,
      80,
      null,
    ]);
    expect(r.last()).toMatchObject({ playing: true, loading: false });
    const stale = r.v.draw;
    r.deck.pause();
    r.deck.seek(10.75);
    stale?.(1.4);
    expect(r.frame).toHaveBeenCalledOnce();
    r.v.seeked();
    r.drain();
    expect(r.frame).toHaveBeenLastCalledWith(r.v, 10.75, [4, 2, 50, 80, null]);
    expect(r.last()).toMatchObject({
      playing: false,
      loading: false,
      seconds: 10.75,
    });
    expect(r.v.paused).toBe(true);
    expect(r.v.play).toHaveBeenCalledOnce();
    expect(r.calls()).toEqual([[4, true]]);
    expect(r.error).not.toHaveBeenCalled();
    r.deck.dispose();
  });

  it.each([
    { first: "movie", callbacks: true },
    { first: "map", callbacks: true },
    { first: "movie", callbacks: false },
    { first: "map", callbacks: false },
  ])(
    "recovers blocked autoplay for manual Play ($first first, native callbacks $callbacks)",
    async ({ first, callbacks }) => {
      const r = start(10.25, first);
      if (!callbacks)
        Object.defineProperty(r.v, "requestVideoFrameCallback", {
          value: undefined,
        });
      r.v.play.mockRejectedValueOnce(
        new DOMException("Gesture required", "NotAllowedError"),
      );
      r.probe.getImageData.mockReturnValue({ data: [0, 0, 0, 0] });
      await r.admit();
      if (first === "map") r.v.buffered();
      r.drain(r.v);
      // WebKit's animation-only path must first find an opaque picture. A
      // native decoder already tried to play and fell back to paused loading.
      expect(r.v.play).toHaveBeenCalledTimes(callbacks ? 1 : 0);
      expect(r.last()).toMatchObject({ playing: !callbacks, loading: true });
      expect(r.seek).toHaveBeenCalledExactlyOnceWith(0);
      expect(r.frame).not.toHaveBeenCalled();
      r.probe.getImageData.mockReturnValue({ data: [0, 0, 0, 255] });
      r.v.seeked();
      r.paint();
      await flush();
      r.drain();
      expect(r.error).toHaveBeenCalledExactlyOnceWith("blocked");
      expect(r.frame).toHaveBeenCalledExactlyOnceWith(r.v, 10.25, [
        4,
        0,
        50,
        80,
        null,
      ]);
      expect(r.last()).toMatchObject({ playing: false, loading: false });
      expect(r.v.play).toHaveBeenCalledOnce();
      r.deck.play();
      r.v.playhead = 0.4;
      if (callbacks) r.v.present();
      else r.paint();
      expect(r.last()).toMatchObject({
        playing: true,
        loading: false,
        seconds: 10.65,
      });
      expect(r.frame).toHaveBeenCalledTimes(2);
      expect(r.frame).toHaveBeenLastCalledWith(r.v, 10.65, [
        4,
        2,
        50,
        80,
        null,
      ]);
      expect(r.seek).toHaveBeenCalledOnce();
      expect(r.v.paused).toBe(false);
      expect(r.v.play).toHaveBeenCalledTimes(2);
      expect(r.v.load).toHaveBeenCalledOnce();
      expect(r.calls()).toEqual([[4, true]]);
      expect(r.error).toHaveBeenCalledOnce();
      r.deck.dispose();
    },
  );

  it("wakes an idle metadata-only decoder for autoplay without native callbacks", async () => {
    const r = start(10.25, "map");
    Object.defineProperty(r.v, "requestVideoFrameCallback", {
      value: undefined,
    });
    await r.admit();
    r.v.metadataOnly();
    r.v.suspend();
    r.drain(r.v);
    expect(r.seek).toHaveBeenCalledExactlyOnceWith(0);
    expect(r.v.play).not.toHaveBeenCalled();
    expect(r.frame).not.toHaveBeenCalled();
    r.v.readyState = 4;
    r.v.seeked();
    r.paint();
    expect(r.v.play).not.toHaveBeenCalled();
    r.paint();
    expect(r.frame).toHaveBeenCalledOnce();
    expect(r.v.play).toHaveBeenCalledOnce();
    expect(r.last()).toMatchObject({
      playing: true,
      loading: false,
      seconds: 10.25,
    });
    r.deck.dispose();
    expect(r.frames.size).toBe(0);
  });

  it("recovers metadata-only suspension when the autoplay rejection arrives after the idle probe", async () => {
    const play = pending<void>();
    const { deck, video, drain, frame, last, error } = setup(
      undefined,
      index,
      movie,
    );
    deck.cue(10.25, 12.25);
    deck.play();
    const v = video(0);
    const seek = recordSeeks(v);
    v.play.mockReturnValueOnce(play.promise);
    v.metadataOnly();
    v.suspend();
    await flush();
    drain();
    expect(v.play).toHaveBeenCalledOnce();
    expect(seek).not.toHaveBeenCalled();
    play.reject(new DOMException("Gesture required", "NotAllowedError"));
    await flush();
    expect(error).toHaveBeenCalledExactlyOnceWith("blocked");
    drain(v);
    expect(seek).toHaveBeenCalledExactlyOnceWith(0);
    expect(frame).not.toHaveBeenCalled();
    v.readyState = 4;
    v.seeked();
    drain();
    expect(last()).toMatchObject({
      playing: false,
      loading: false,
      seconds: 10.25,
    });
    expect(frame).toHaveBeenCalledOnce();
    expect(v.play).toHaveBeenCalledOnce();
    deck.dispose();
  });

  it.each(["pause", "hide"])(
    "cancels pending autoplay on %s before the map arrives",
    async (action) => {
      const r = start();
      if (action === "pause") r.deck.pause();
      else {
        Object.assign(document, { hidden: true });
        document.dispatchEvent(new Event("visibilitychange"));
      }
      await r.admit();
      r.drain();
      expect(r.frame).toHaveBeenCalledOnce();
      expect(r.last()).toMatchObject({ playing: false, loading: false });
      expect(r.v.play).not.toHaveBeenCalled();
      expect(r.error).not.toHaveBeenCalled();
      r.deck.dispose();
    },
  );

  it("prevents autoplay and manual retry after the map denies access", async () => {
    const r = start(11.5);
    r.clear.mockClear();
    r.map.resolve(new Response(null, { status: 403 }));
    await flush();
    r.v.event("canplay");
    r.deck.play();
    r.v.present();
    r.drain();
    expect(r.error).toHaveBeenCalledExactlyOnceWith("revoked");
    expect(r.load.mock.calls[0]?.[2].aborted).toBe(true);
    expect(r.clear).toHaveBeenCalledOnce();
    expect(r.v.src).toBe("");
    expect(r.v.play).not.toHaveBeenCalled();
    expect(r.seek).not.toHaveBeenCalled();
    expect(r.frame).not.toHaveBeenCalled();
    expect(r.calls()).toEqual([[4, true]]);
    expect(r.created).not.toHaveBeenCalled();
    expect(r.last()).toMatchObject({ playing: false, loading: false });
  });
});

describe("cookie-authenticated range playback", () => {
  it("paints a paused range movie on canplay without loadeddata or a frame callback", async () => {
    const { deck, video, frame, last, drain, frames, calls, created } = setup(
      undefined,
      index,
      movie,
    );
    deck.seek(10.25);
    await flush();
    const v = video(0);
    const seek = recordSeeks(v);
    v.metadataOnly();
    const stale = v.draw;
    v.readyState = 3;
    v.event("canplay");
    // One transparent probe followed by opaque black needs no seek.
    drain();
    expect(frame).toHaveBeenCalledExactlyOnceWith(v, 10.25, [
      4,
      0,
      50,
      80,
      null,
    ]);
    stale?.(0);
    expect(frame).toHaveBeenCalledOnce();
    expect(seek).not.toHaveBeenCalled();
    expect(last()).toMatchObject({ loading: false, playing: false });
    expect(v.play).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
    expect(calls()).toEqual([[4, true]]);
    expect(created).not.toHaveBeenCalled();
    deck.dispose();
  });

  it.each(["before", "after"])(
    "recovers metadata-only suspension %s the map with a single paused seek",
    async (order) => {
      const { deck, video, frame, drain, last, calls, error } = setup(
        undefined,
        index,
        movie,
      );
      deck.seek(10.25);
      if (order === "after") await flush();
      const v = video(0);
      const seek = recordSeeks(v);
      v.metadataOnly();
      v.suspend();
      if (order === "before") {
        drain();
        expect(seek).not.toHaveBeenCalled();
        await flush();
      }
      drain(v);
      expect(seek).toHaveBeenCalledExactlyOnceWith(0);
      deck.redraw();
      expect(last()).toMatchObject({ loading: true, playing: false });
      expect(frame).not.toHaveBeenCalled();
      v.readyState = 4;
      v.seeked();
      drain();
      expect(frame).toHaveBeenCalledExactlyOnceWith(v, 10.25, [
        4,
        0,
        50,
        80,
        null,
      ]);
      expect(last()).toMatchObject({ playing: false, loading: false });
      expect(v.play).not.toHaveBeenCalled();
      expect(seek).toHaveBeenCalledOnce();
      expect(calls()).toEqual([[4, true]]);
      expect(error).not.toHaveBeenCalled();
      deck.dispose();
    },
  );

  it("ends a metadata-only stall when the decoder ignores the same-time seek", async () => {
    const { deck, video, frame, drain, error, last } = setup(
      undefined,
      index,
      movie,
    );
    deck.seek(10.25);
    await flush();
    const v = video(0);
    // Simulate a decoder that remains idle after a write to its current time.
    const seek = vi.spyOn(v, "currentTime", "set").mockImplementation(() => {});
    v.metadataOnly();
    v.suspend();
    drain();
    v.suspend();
    drain();
    expect(seek).toHaveBeenCalledExactlyOnceWith(0);
    expect(v.play).not.toHaveBeenCalled();
    expect(frame).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledExactlyOnceWith("unavailable");
    expect(last()).toMatchObject({ loading: false, playing: false });
    expect(v.src).toBe("");
  });

  it.each([
    "loading",
    "seeking",
    "playing",
    "other source",
    "bearer",
    "disposed",
  ])(
    "does not wake a suspended decoder when %s at paint time",
    async (mode) => {
      const { deck, video, paint, frame, frames } = setup(
        undefined,
        index,
        mode === "bearer" ? undefined : movie,
      );
      deck.cue(10.25, 12.25);
      await flush();
      const v = video(0);
      const seek = recordSeeks(v);
      v.metadataOnly();
      v.suspend();
      if (mode === "loading") v.networkState = 2;
      if (mode === "seeking") v.seeking = true;
      if (mode === "playing") deck.play();
      if (mode === "other source") v.currentSrc = movie(5).href;
      if (mode === "disposed") deck.dispose();
      paint();
      expect(seek).not.toHaveBeenCalled();
      expect(frame).not.toHaveBeenCalled();
      deck.dispose();
      expect(frames.size).toBe(0);
    },
  );

  it.each([
    { at: 10.25, end: 12.25, target: 0, tick: 0 },
    { at: 11.5, end: 12.25, target: 1.25 + 0.5e-6, tick: 6 },
    { at: 11.5, end: 11.50000025, target: 1.25, tick: 6 },
  ])(
    "recovers transparent pixels after a slow map at $at before $end without Play",
    async ({ at, end, target, tick }) => {
      const map = pending<Response>();
      const {
        deck,
        video,
        frame,
        drain,
        probe,
        calls,
        last,
        frames,
        error,
        created,
      } = setup(async () => map.promise, index, movie);
      deck.cue(10.25, end, at);
      const v = video(0);
      const seek = recordSeeks(v);
      // Chrome has already fired all readiness events at local zero. Until
      // the decoder seeks again, even HAVE_ENOUGH_DATA yields no pixels.
      let alpha = 0;
      probe.getImageData
        .mockReset()
        .mockImplementation(() => ({ data: [0, 0, 0, alpha] }));
      v.buffered();
      drain();
      expect(v).toMatchObject({
        paused: true,
        readyState: 4,
        currentTime: 0,
        src: movie(4).href,
      });
      expect(seek).not.toHaveBeenCalled();
      expect(probe.drawImage).not.toHaveBeenCalled();
      map.resolve(response(4, true));
      await flush();
      if (target) {
        expect(seek).toHaveBeenCalledExactlyOnceWith(target);
        seek.mockClear();
        v.seeked();
      }
      drain(v);
      expect(probe.drawImage).toHaveBeenCalled();
      expect(seek).toHaveBeenCalledExactlyOnceWith(target);
      expect(last()).toMatchObject({
        loading: true,
        playing: false,
        seconds: at,
      });
      expect(frame).not.toHaveBeenCalled();
      alpha = 255;
      v.seeked();
      drain();
      expect(frame).toHaveBeenCalledExactlyOnceWith(v, at, [
        4,
        tick,
        50,
        80,
        null,
      ]);
      expect(last()).toEqual({
        seconds: at,
        loading: false,
        playing: false,
        ended: false,
      });
      expect(frames.size).toBe(0);
      expect(seek).toHaveBeenCalledOnce();
      expect(v.play).not.toHaveBeenCalled();
      expect(v.load).toHaveBeenCalledOnce();
      expect(calls()).toEqual([[4, true]]);
      expect(created).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      deck.dispose();
    },
  );

  it("stops probing and releases a range movie that stays transparent after recovery", async () => {
    const {
      deck,
      video,
      frame,
      probe,
      error,
      drain,
      frames,
      last,
      load,
      clear,
    } = setup(undefined, index, movie);
    deck.seek(10.25);
    await flush();
    clear.mockClear();
    const v = video(0);
    const seek = recordSeeks(v);
    probe.getImageData.mockReturnValue({ data: [0, 0, 0, 0] });
    v.metadata();
    drain(v);
    expect(seek).toHaveBeenCalledExactlyOnceWith(0);
    v.seeked();
    drain();
    expect(error).toHaveBeenCalledExactlyOnceWith("unavailable");
    expect(last()).toMatchObject({ loading: false, playing: false });
    expect(clear).toHaveBeenCalledOnce();
    expect(load.mock.calls[0]?.[2].aborted).toBe(true);
    expect(v.src).toBe("");
    expect(v.draw).toBeUndefined();
    expect(frames.size).toBe(0);
    expect(frame).not.toHaveBeenCalled();
    expect(v.play).not.toHaveBeenCalled();
    expect(seek).toHaveBeenCalledOnce();
  });

  it("keeps the current movie playing while its paused successor has no pixels", async () => {
    const { deck, video, probe, drain, error, last, frame } = setup(
      undefined,
      index,
      movie,
    );
    deck.cue(10.25, 14.25);
    deck.play();
    await flush();
    const a = video(0),
      b = video(1);
    const seek = recordSeeks(b);
    a.metadata();
    a.present();
    // An idle, preloaded successor can be transparent until it starts.
    probe.getImageData.mockReturnValue({ data: [0, 0, 0, 0] });
    b.metadata();
    drain();
    expect(seek).not.toHaveBeenCalled();
    expect(b.play).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    a.present(1.5);
    expect(last()).toMatchObject({ playing: true, seconds: 11.75 });
    a.end();
    expect(b.play).toHaveBeenCalledOnce();
    probe.getImageData.mockReturnValue({ data: [0, 0, 0, 255] });
    b.present(0);
    drain();
    expect(frame.mock.lastCall?.slice(0, 3)).toEqual([
      b,
      12.25,
      [5, 0, 50, 80, null],
    ]);
    expect(error).not.toHaveBeenCalled();
    deck.dispose();
  });

  it("waits for the map and the selected mid-part picture when canplay arrives first", async () => {
    const map = pending<Response>();
    const { deck, video, frame, calls, last, paint, drain } = setup(
      async () => map.promise,
      index,
      movie,
    );
    deck.cue(10.25, 12.25);
    const v = video(0);
    v.metadataOnly();
    v.suspend();
    deck.seek(11.5);
    v.readyState = 3;
    v.event("canplay");
    paint();
    deck.redraw();
    expect(last()).toMatchObject({
      loading: true,
      playing: false,
      seconds: 11.5,
    });
    expect(v.play).not.toHaveBeenCalled();
    expect(frame).not.toHaveBeenCalled();
    // The available pixels are still the first picture of the part.
    const seek = recordSeeks(v);
    map.resolve(response(4, true));
    await flush();
    expect(seek).toHaveBeenCalledExactlyOnceWith(1.25 + 0.5e-6);
    paint();
    expect(frame).not.toHaveBeenCalled();
    v.seeked();
    drain();
    expect(seek).toHaveBeenCalledOnce();
    expect(frame).toHaveBeenCalledExactlyOnceWith(v, 11.5, [
      4,
      6,
      50,
      80,
      null,
    ]);
    expect(last()).toMatchObject({ loading: false, playing: false });
    expect(v.play).not.toHaveBeenCalled();
    expect(calls()).toEqual([[4, true]]);
    deck.dispose();
  });

  it.each(["denied", "dismissed"])(
    "discards a paused decoder and late media events when its map is %s",
    async (reason) => {
      const map = pending<Response>();
      const { deck, video, frame, load, error, paint, frames, clear } = setup(
        async () => map.promise,
        index,
        movie,
      );
      deck.seek(10.25);
      const v = video(0);
      const seek = recordSeeks(v);
      clear.mockClear();
      v.metadataOnly();
      v.suspend();
      v.readyState = 3;
      v.event("canplay");
      if (reason === "dismissed") deck.dispose();
      map.resolve(
        reason === "denied"
          ? new Response(null, { status: 403 })
          : response(4, true),
      );
      await flush();
      expect(load.mock.calls[0]?.[2].aborted).toBe(true);
      expect(v.src).toBe("");
      expect(v.draw).toBeUndefined();
      expect(clear).toHaveBeenCalledOnce();
      v.event("canplay");
      v.event("loadeddata");
      v.present();
      paint();
      deck.redraw();
      expect(frames.size).toBe(0);
      expect(v.play).not.toHaveBeenCalled();
      expect(seek).not.toHaveBeenCalled();
      expect(frame).not.toHaveBeenCalled();
      if (reason === "denied")
        expect(error).toHaveBeenCalledExactlyOnceWith("revoked");
      else expect(error).not.toHaveBeenCalled();
    },
  );

  it("authenticates the exact decoder and both URLs only for its lifetime", async () => {
    const { deck, video, frame } = setup(undefined, index, movie);
    deck.seek(10.25);
    await flush();
    const v = video(0);
    const url = v.src;
    const eligible = () => progressiveSource(v as unknown as HTMLVideoElement);
    expect(eligible()).toBe(false);
    v.currentSrc = url;
    v.metadata();
    v.present();
    expect(frame).toHaveBeenCalledOnce();
    expect(eligible()).toBe(true);
    const copy = Object.assign(document.createElement("video"), {
      src: url,
      currentSrc: url,
    });
    expect(progressiveSource(copy)).toBe(false);
    v.src = movie(5).href;
    expect(eligible()).toBe(false);
    v.currentSrc = v.src;
    expect(eligible()).toBe(false);
    v.src = url;
    expect(eligible()).toBe(false);
    v.currentSrc = url;
    expect(eligible()).toBe(true);
    deck.seek(101);
    v.src = url;
    expect(eligible()).toBe(false);
    const next = video(2);
    next.currentSrc = next.src;
    expect(progressiveSource(next as unknown as HTMLVideoElement)).toBe(true);
    deck.dispose();
    next.src = next.currentSrc;
    expect(progressiveSource(next as unknown as HTMLVideoElement)).toBe(false);
    await flush();
  });

  it("starts native media and the private map together, then waits for the map even on redraw and seek", async () => {
    const map = pending<Response>();
    const url = vi.fn(movie);
    const { deck, video, calls, created, revoked, frame, last, paint, error } =
      setup(async () => map.promise, index, url);
    expect(url).not.toHaveBeenCalled();
    deck.cue(10.25, 12.25);
    deck.play();
    expect(url).toHaveBeenCalledExactlyOnceWith(4);
    expect(calls()).toEqual([[4, true]]);
    const v = video(0);
    expect(v.src).toBe(movie(4).href);
    expect(v).not.toHaveProperty("crossOrigin");
    v.metadata();
    v.present();
    deck.seek(11.5);
    deck.redraw();
    paint();
    expect(v.play).not.toHaveBeenCalled();
    expect(frame).not.toHaveBeenCalled();
    expect(last()).toMatchObject({
      playing: true,
      loading: true,
      seconds: 11.5,
    });
    map.resolve(response(4, true));
    await flush();
    expect(v.currentTime).toBe(1.25 + 0.5e-6);
    expect(v.play).toHaveBeenCalledOnce();
    v.present();
    paint();
    paint();
    expect(frame).toHaveBeenCalledWith(v, 11.5, [4, 6, 50, 80, null]);
    deck.dispose();
    expect(v.src).toBe("");
    expect(v.load).toHaveBeenCalledTimes(2);
    expect(created).not.toHaveBeenCalled();
    expect(revoked).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("gates drawing on media after the map arrives, primes one successor and skips gaps", async () => {
    const url = vi.fn((part: number) => movie(part, "gameday"));
    const { deck, frame, video, videos, calls, load, last, revoked } = setup(
      undefined,
      index,
      url,
    );
    deck.play();
    await flush();
    const a = video(0),
      b = video(1);
    expect(a.src).toBe(movie(4, "gameday").href);
    expect(b.src).toBe(movie(5, "gameday").href);
    deck.redraw();
    expect(frame).not.toHaveBeenCalled();
    expect(videos).toHaveLength(2);
    expect(calls()).toEqual([
      [4, true],
      [5, true],
    ]);
    a.metadata();
    a.present();
    b.metadata();
    b.present();
    expect(frame).toHaveBeenCalledExactlyOnceWith(a, 10.25, [
      4,
      0,
      50,
      80,
      null,
    ]);
    expect(b.play).not.toHaveBeenCalled();
    a.end();
    expect(a.src).toBe("");
    expect(load.mock.calls[0]?.[2].aborted).toBe(true);
    expect(frame).toHaveBeenLastCalledWith(
      b,
      12.25,
      [5, 0, 50, 80, null],
      true,
    );
    await flush();
    const c = video(2);
    expect(c.src).toBe(movie(17, "gameday").href);
    expect(calls()).toEqual([
      [4, true],
      [5, true],
      [17, true],
    ]);
    b.end();
    c.metadata();
    c.present();
    expect(frame).toHaveBeenLastCalledWith(c, 101, [17, 0, 50, 80, null]);
    c.end();
    expect(last()).toEqual({
      seconds: 103,
      ended: true,
      playing: false,
      loading: false,
    });
    deck.dispose();
    expect(videos.every((v) => !v.src)).toBe(true);
    expect(revoked).not.toHaveBeenCalled();
  });

  it("uses no fetch for a flat range movie, with no Blob retry on a media error", async () => {
    const { deck, video, frame, calls, error, created, clear, videos } = setup(
      undefined,
      { ...index, lens: undefined },
      movie,
    );
    deck.play();
    await flush();
    const a = video(0);
    a.metadata();
    a.present();
    expect(frame).toHaveBeenCalledExactlyOnceWith(a, 10.25, null);
    clear.mockClear();
    video(1).event("error");
    deck.play();
    deck.seek(101);
    deck.redraw();
    expect(error).toHaveBeenCalledExactlyOnceWith("unavailable");
    expect(clear).toHaveBeenCalledOnce();
    expect(videos.every((v) => v.paused && !v.src)).toBe(true);
    expect(calls()).toEqual([]);
    expect(created).not.toHaveBeenCalled();
    expect(frame).toHaveBeenCalledOnce();
  });

  it("retains bearer-compatible Blob and map loading on explicit opt-out", async () => {
    const { deck, calls, video, created, revoked, frame } = setup(
      undefined,
      index,
      () => undefined,
    );
    deck.seek(12.5);
    await flush();
    const v = video(0);
    expect(calls()).toEqual([
      [5, false],
      [5, true],
    ]);
    expect(created).toHaveBeenCalledOnce();
    expect(v.src).toMatch(/^blob:/);
    v.currentSrc = v.src;
    expect(progressiveSource(v as unknown as HTMLVideoElement)).toBe(false);
    v.metadata();
    v.present();
    expect(frame).toHaveBeenCalledExactlyOnceWith(v, 12.5, [
      5,
      1,
      50,
      80,
      null,
    ]);
    deck.dispose();
    expect(revoked).toHaveBeenCalledOnce();
  });

  it.each([
    "foreign",
    "port",
    "scheme",
    "userinfo",
    "blob",
    "data",
    "token",
    "path",
    "wrong part",
    "duplicate part",
    "hash",
  ])("refuses an unsafe movie URL before setting src (%s)", async (kind) => {
    const { deck, video, error, calls, frame } = setup(
      undefined,
      index,
      (part) => {
        const url = movie(part);
        if (kind === "foreign") url.hostname = "elsewhere.test";
        if (kind === "port") url.port = "8443";
        if (kind === "scheme") url.protocol = "http:";
        if (kind === "userinfo") url.username = "user";
        if (kind === "blob") return new URL("blob:https://app.test/sample");
        if (kind === "data") return new URL("data:video/mp4,example");
        if (kind === "token") url.searchParams.set("token", "forbidden");
        if (kind === "path") url.pathname = "/public/file.mp4";
        if (kind === "wrong part") url.searchParams.set("part", "0");
        if (kind === "duplicate part") url.searchParams.append("part", "0");
        if (kind === "hash") url.hash = "t=2";
        return url;
      },
    );
    deck.play();
    await flush();
    expect(error).toHaveBeenCalledExactlyOnceWith("unavailable");
    expect(video(0).src).toBe("");
    expect(video(0).load).not.toHaveBeenCalled();
    expect(calls()).toEqual([]);
    expect(frame).not.toHaveBeenCalled();
  });

  it("aborts media and map as a pair across scrubbing and dismissal", async () => {
    const late = pending<Response>();
    const cancel = vi.fn();
    const { deck, video, load, frame, error } = setup(
      async (i) =>
        i === 4 ? late.promise : new Response(new ReadableStream({ cancel })),
      index,
      movie,
    );
    deck.play();
    const a = video(0);
    expect(a.src).toBe(movie(4).href);
    deck.seek(101.25);
    expect(a.src).toBe("");
    expect(load.mock.calls[0]?.[2].aborted).toBe(true);
    a.event("error");
    late.resolve(new Response(null, { status: 403 }));
    await flush();
    const b = video(1);
    expect(b.src).toBe(movie(17).href);
    b.metadata();
    b.present();
    deck.dispose();
    b.event("error");
    expect(b.src).toBe("");
    expect(cancel).toHaveBeenCalledOnce();
    expect(frame).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it.each(["denied", "invalid", "media"])(
    "tears down both native sources and forbids a retry on successor failure (%s)",
    async (reason) => {
      const map = pending<Response>();
      const { deck, video, load, frame, error, calls, clear } = setup(
        async (i) => (i === 5 ? map.promise : response(i, true)),
        index,
        movie,
      );
      deck.play();
      await flush();
      const a = video(0),
        b = video(1);
      a.metadata();
      a.present();
      b.metadata();
      b.present();
      clear.mockClear();
      const stale = a.draw;
      if (reason === "media") b.event("error");
      map.resolve(
        reason === "invalid"
          ? Response.json([])
          : new Response(null, { status: 403 }),
      );
      await flush();
      expect(error).toHaveBeenCalledExactlyOnceWith(
        reason === "denied" ? "revoked" : "unavailable",
      );
      expect(a.src).toBe("");
      expect(b.src).toBe("");
      expect(clear).toHaveBeenCalledOnce();
      expect(load.mock.calls.every(([, , signal]) => signal.aborted)).toBe(
        true,
      );
      stale?.(0.25);
      deck.redraw();
      deck.play();
      expect(calls()).toEqual([
        [4, true],
        [5, true],
      ]);
      expect(frame).toHaveBeenCalledOnce();
    },
  );
});

describe("authenticated replay lifetime", () => {
  it.each([401, 403, 404, 410])(
    "clears both decoders on a denied prefetched map (%i)",
    async (status) => {
      const next = pending<Response>();
      const { deck, video, frame, clear, error, last, load, live } = setup(
        async (i, map) => (i === 5 && map ? next.promise : response(i, map)),
      );
      deck.play();
      await flush();
      const a = video(0);
      a.metadata();
      a.present();
      clear.mockClear();
      const stale = a.draw;
      next.resolve(new Response(null, { status }));
      await flush();
      expect(error).toHaveBeenCalledExactlyOnceWith("revoked");
      expect(last()).toMatchObject({ playing: false, loading: false });
      expect(clear).toHaveBeenCalledOnce();
      expect(load.mock.calls.every(([, , signal]) => signal.aborted)).toBe(
        true,
      );
      expect(a.src).toBe("");
      expect(live.size).toBe(0);
      stale?.(0.3);
      deck.play();
      deck.redraw();
      expect(frame).toHaveBeenCalledOnce();
      expect(load).toHaveBeenCalledTimes(4);
    },
  );

  it("accepts a rejected authenticated request and cancels the other body after its headers", async () => {
    const permission = pending<Response>();
    const cancel = vi.fn();
    const { deck, created, error } = setup(async (_i, map) =>
      map ? new Response(new ReadableStream({ cancel })) : permission.promise,
    );
    deck.seek(13);
    await flush();
    permission.reject(Object.assign(new Error("missing"), { status: 404 }));
    await flush();
    expect(cancel).toHaveBeenCalledOnce();
    expect(created).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledExactlyOnceWith("revoked");
  });

  it.each([
    "missing",
    "length",
    "range",
    "movie",
    "oversize",
    "stream",
    "partial",
  ])("never attaches invalid media or pose data (%s)", async (mode) => {
    const { deck, created, error, last } = setup(async (i, map) => {
      if (map && mode === "length") return Response.json([]);
      if (map && mode === "range")
        return Response.json(Array(10).fill([90, 30, 180, 1, null]));
      if (map && mode === "missing") return new Response("");
      if (map && mode === "stream")
        return new Response(new Uint8Array(mapBytes + 1));
      if (!map && mode === "movie") return new Response(new Uint8Array());
      if (!map && mode === "oversize")
        return new Response("x", {
          headers: { "Content-Length": String(movieBytes + 1) },
        });
      if (!map && mode === "partial")
        return new Response("part", { status: 206 });
      return response(i, map);
    });
    deck.play();
    await flush();
    expect(created).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledExactlyOnceWith("unavailable");
    expect(last()).toMatchObject({ loading: false, playing: false });
  });

  it("keeps a blocked inline video paused for an explicit retry without reloading", async () => {
    const { deck, video, error, calls, last } = setup();
    deck.cue(11, 12);
    const a = video(0);
    a.play.mockRejectedValueOnce(
      new DOMException("Gesture required", "NotAllowedError"),
    );
    deck.play();
    await flush();
    expect(error).toHaveBeenCalledExactlyOnceWith("blocked");
    expect(last()?.playing).toBe(false);
    a.metadata();
    a.present();
    deck.play();
    expect(last()).toMatchObject({ playing: true, loading: false });
    expect(calls()).toEqual([
      [4, false],
      [4, true],
    ]);
    a.paused = true;
    a.event("pause");
    expect(last()?.playing).toBe(false);
    deck.dispose();
  });

  it("does not let a stale play promise cancel a later part", async () => {
    const old = pending<void>();
    const { deck, video, error, live, last } = setup();
    deck.play();
    const a = video(0);
    a.play.mockImplementationOnce(() => old.promise);
    await flush();
    deck.seek(101.75);
    await flush();
    const b = video(2);
    b.metadata();
    b.present();
    old.reject(new DOMException("Interrupted", "AbortError"));
    await flush();
    expect(last()).toEqual({
      seconds: 101.75,
      playing: true,
      loading: false,
      ended: false,
    });
    expect(error).not.toHaveBeenCalled();
    expect(live.size).toBe(1);
    b.event("error");
    expect(error).toHaveBeenCalledExactlyOnceWith("unavailable");
    expect(live.size).toBe(0);
  });
});

describe("authorized camera smoothing", () => {
  it.each(["connected", "cut", "seek", "short cue"] as const)(
    "carries only the camera between measured frames across a file split (%s)",
    async (kind) => {
      const { deck, frame, video } = setup(async (part, map) =>
        map
          ? Response.json(
              Array.from({ length: 10 }, (_, i) => [
                part === 4 ? 0 : 4,
                10,
                54,
                90,
                [
                  [
                    8,
                    i + 100,
                    300,
                    40,
                    85,
                    null,
                    null,
                    1,
                    0,
                    kind === "cut" ? 0 : 1,
                    0,
                    0,
                  ],
                ],
                100_000 + i * 200_000,
              ]),
            )
          : response(part, false),
      );
      if (kind === "short cue") deck.cue(10.25, 12.35);
      deck.play();
      await flush();
      const a = video(0),
        b = video(1);
      b.metadata();
      b.present();
      a.metadata();
      a.present(0);
      a.present(1.95);
      const eligible = kind !== "cut" && kind !== "short cue";
      expect(frame.mock.lastCall?.[2]?.[0]).toBe(eligible ? 1 : 0);
      if (kind === "seek") deck.seek(12.25);
      else a.end();
      expect(frame.mock.lastCall?.[2]).toEqual([
        kind === "connected" ? 2 : 4,
        10,
        54,
        0,
        null,
      ]);
      b.present(0.05);
      expect(frame.mock.lastCall?.[2]).toEqual([
        kind === "connected" ? 3 : 4,
        10,
        54,
        0,
        null,
      ]);
      if (kind !== "short cue") {
        b.present(0.1);
        expect(frame.mock.lastCall?.[2]?.[4]?.[0]?.[1]).toBe(100);
      }
      deck.dispose();
    },
  );

  it("uses the displayed exposure after a precise seek and a paused redraw", async () => {
    const { deck, frame, video, error } = setup(async (i, map) =>
      map
        ? Response.json(
            Array.from({ length: 10 }, (_, j) => [
              j,
              10,
              54,
              90,
              [[8, j + 100, 300, 40, 85, null, null, 1, 0, 1, 0, 0]],
              10_000 + j * 200_000,
            ]),
          )
        : response(i, false),
    );
    deck.seek(10.465);
    await flush();
    const v = video(0);
    v.metadata();
    v.present(0.209999);
    expect(frame.mock.lastCall?.[2]?.[4]?.[0]?.[1]).toBe(100);
    deck.redraw();
    expect(frame.mock.lastCall?.[2]?.[4]?.[0]?.[1]).toBe(100);
    deck.play();
    v.present(0.21);
    expect(frame.mock.lastCall?.[2]?.[4]?.[0]?.[1]).toBe(101);
    expect(error).not.toHaveBeenCalled();
    deck.dispose();
  });

  it.each(["connected", "gap", "skipped", "limit", "unlinked"] as const)(
    "eases on continuous tracks in authorized, adjacent footage only (%s)",
    async (kind) => {
      const source: ReplayIndex = {
        ...index,
        parts: [
          { index: 4, start: 10.25, seconds: 2 },
          {
            index: kind === "skipped" ? 7 : 5,
            start: kind === "gap" ? 12.26 : 12.25,
            seconds: 2,
          },
        ],
      };
      const { deck, frame, video, calls } = setup(async (i, map) => {
        if (!map) return response(i, false);
        const first = i === 4;
        return Response.json(
          Array.from({ length: 10 }, () => [
            first ? 5 : 9,
            10,
            56,
            first ? 95 : 85,
            [
              [
                3,
                first ? 1200 : 1220,
                642,
                55,
                170,
                null,
                null,
                2,
                0,
                kind === "unlinked" ? 0 : 1,
                10,
                0,
              ],
            ],
          ]),
        );
      }, source);
      if (kind === "limit") deck.cue(10.25, 12.25);
      deck.play();
      await flush();
      const v = video(0);
      v.metadata();
      v.present(0);
      v.present(1.9);
      const tick = frame.mock.lastCall?.[2];
      expect(tick?.[0]).toBeCloseTo(kind === "connected" ? 7 : 5);
      expect(tick?.[3]).toBe(95);
      expect(tick?.[4]?.[0]?.[1]).toBe(1200);
      expect(calls()).toHaveLength(kind === "limit" ? 2 : 4);
      deck.dispose();
    },
  );
});
