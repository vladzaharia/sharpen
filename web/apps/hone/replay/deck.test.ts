import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  mapBytes,
  movieBytes,
  type ReplayIndex,
} from "../../../../src/team/coaching/replay-format";
import {
  Deck,
  type DeckOptions,
  type DeckState,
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
  currentTime = 0;
  playbackRate = 1;
  readyState = 0;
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
  metadata() {
    this.readyState = 1;
    this.event("loadedmetadata");
    this.readyState = 4;
    this.event("loadeddata");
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
  const createElement = vi.fn((name) => {
    if (name === "canvas") return { getContext: () => probe };
    expect(name).toBe("video");
    const video = new Video();
    videos.push(video);
    return video;
  });
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), { createElement, hidden: false }),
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
  const deck = new Deck({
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
    deck,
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
    frames,
    paint,
  };
}

describe("private replay deck", () => {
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
    expect(frame).toHaveBeenLastCalledWith(b, 12.25, [5, 0, 50, 80, null]);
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
    expect(frame).toHaveBeenLastCalledWith(b, 12.25, [5, 0, 50, 80, null]);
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

describe("cookie-authenticated range playback", () => {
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
    expect(frame).toHaveBeenLastCalledWith(b, 12.25, [5, 0, 50, 80, null]);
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
