import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ReplayLens,
  ReplayTick,
} from "../../../../src/team/coaching/replay-format";
import type {
  ReplayPuckPath,
  ReplayPuckPoint,
} from "../../../../src/team/coaching/replay-puck";
import { Deck } from "./deck";
import { type Camera, camera } from "./lens";
import { measuredPuck } from "./puck-layer";
import { mountSurface } from "./surface";

const picture = vi.hoisted(() => vi.fn<(view: Camera | null) => void>());
vi.mock("./lens", async (original) => ({
  ...(await original<typeof import("./lens")>()),
  videoMesh: () => ({
    upload: () => true,
    draw: picture,
    clear() {},
    dispose() {},
  }),
}));

const lens: ReplayLens = [0, 18, 0];
const accent = "#12e8ca";
const start = 3600.123456;
const at = start + 0.8;
const path = (first = start, length = 5): ReplayPuckPath =>
  Array.from(
    { length },
    (_, i): ReplayPuckPoint => [
      Math.round(first * 1e6) + 200_000 * i,
      1660 + 96 * i,
      950 + i * 6,
      i * 40,
      -i * 8,
    ],
  );
const puckPaths = [path()];
const target = (x = 3020): ReplayPuckPath[] => [
  path(at).map(
    ([us, , , rx, ry], i): ReplayPuckPoint => [us, x - 40 * i, 960, rx, ry],
  ),
];
const pose = () => picture.mock.calls.at(-1)?.[0]?.pose;
/** The picture has this place of the film in its middle. */
function centred(x: number) {
  const middle = picture.mock.calls.at(-1)?.[0]?.project(x, 960);
  expect(middle?.[0]).toBeCloseTo(0.5, 8);
  expect(middle?.[1]).toBeCloseTo(0.5, 8);
}

describe("measured puck spots", () => {
  it("selects a single measured run, with no future or interpolated samples", () => {
    const paths = [path(0, 8), path(1.5)];
    const dots = (time: number, us: number) => measuredPuck(paths, time, us);
    expect(dots(0, 0)).toEqual(path(0, 1));
    expect(dots(0.199999, 0)).toEqual(dots(0, 0));
    expect(dots(1.2, 1_200_000)).toHaveLength(7);
    expect(dots(1.200001, 1_200_000)).toHaveLength(6);
    expect(dots(1.5, 1_500_000)).toEqual(path(1.5, 1));
    expect(dots(2.499999, 2_300_000)).toHaveLength(5);
    expect(dots(2.5, 2_300_000)).toEqual([]);
  });

  it("keeps the spot until the next look at 3.75 looks a second", () => {
    const slow = [
      path(0).map(([, ...dot], i): ReplayPuckPoint => [266_933 * i, ...dot]),
    ];
    const newest = (time: number) => measuredPuck(slow, time, 266_933);
    expect(newest(0.533865)).toHaveLength(2);
    expect(measuredPuck(slow, 1.33, 1_067_732)).toHaveLength(4);
    expect(measuredPuck(slow, 1.338, 1_067_732)).toEqual([]);
  });

  it("refuses missing, stale or contradictory picture clocks before projection", () => {
    const us = Math.round(at * 1e6);
    for (const observed of [undefined, us - 1, us + 1, us - 200_000, NaN])
      expect(measuredPuck(puckPaths, at, observed)).toEqual([]);
    for (const time of [start - 0.000001, at + 0.2, NaN])
      expect(measuredPuck(puckPaths, time, us)).toEqual([]);
  });
});

// Real deck, map clock, camera and surface. The only pixels are recorded
// canvas operations and the decoder never opens a movie or a network URL.
async function setup(pano = false, exposure = 0.8, driftUs = 0) {
  vi.useFakeTimers();
  vi.stubGlobal("window", { devicePixelRatio: 1 });
  vi.stubGlobal("getComputedStyle", () => ({ color: accent }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const ctx = {
    canvas: { width: 960, height: 540 },
    globalAlpha: 1,
    fillStyle: "",
    strokeStyle: "",
    clearRect() {},
    translate: vi.fn(),
    ellipse: vi.fn(),
    lineTo: vi.fn(),
    fillText: vi.fn(),
    save() {},
    restore() {},
    clip() {},
    rect() {},
    moveTo() {},
    beginPath() {},
    arc() {},
    fill() {},
    stroke() {},
  };
  const canvas = () =>
    Object.assign(new EventTarget(), {
      clientWidth: 960,
      clientHeight: 540,
      getContext: () => ctx,
    }) as unknown as HTMLCanvasElement;
  const surface = mountSurface(canvas(), canvas(), vi.fn());
  if (!surface) throw new Error("Missing surface");
  const settings = { lens, pano, puckPaths, onFollowChange: vi.fn() };
  surface.configure(settings);

  const decoder: { draw?: VideoFrameRequestCallback } = {};
  const video = Object.assign(new EventTarget(), {
    currentSrc: "blob:replay",
    currentTime: 0.8,
    paused: true,
    readyState: 0,
    videoWidth: 1920,
    videoHeight: 960,
    load() {},
    pause() {},
    removeAttribute() {},
    requestVideoFrameCallback(fn: VideoFrameRequestCallback) {
      decoder.draw = fn;
      return 1;
    },
    cancelVideoFrameCallback() {
      decoder.draw = undefined;
    },
  }) as unknown as HTMLVideoElement;
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), { createElement: () => video }),
  );
  vi.stubGlobal("URL", {
    createObjectURL: () => video.currentSrc,
    revokeObjectURL() {},
  });
  const rows = Array.from(
    { length: 10 },
    (_, i): ReplayTick => [
      0,
      18,
      56,
      80,
      [
        [
          1,
          1920,
          960,
          60,
          120,
          0,
          0,
          2,
          0,
          i ? 1 : 0,
          0,
          0,
          i ? 1 : 0,
          i < 9 ? 1 : 0,
          null,
        ],
      ],
    ],
  );
  if (driftUs)
    for (const [i, row] of rows.entries())
      row[5] = 200_000 * i + (i === 4 ? driftUs : 0);
  const frame = vi.fn(
    (v: HTMLVideoElement, t: number, tick: ReplayTick | null) =>
      surface.frame(v, t, tick),
  );
  const deck = new Deck({
    index: {
      version: 1,
      lens,
      seconds: start + 2,
      parts: [{ index: 0, start, seconds: 2 }],
    },
    load: async (_, map) =>
      map ? Response.json(rows) : new Response("fixture"),
    clear: surface.clear,
    frame,
    state() {},
    error(reason) {
      throw new Error(reason);
    },
  });
  deck.seek(at);
  await vi.advanceTimersByTimeAsync(0);
  Object.assign(video, { readyState: 4 });
  if (!decoder.draw) throw new Error("Missing decoded picture");
  decoder.draw(0, { mediaTime: exposure } as VideoFrameCallbackMetadata);
  const tick = frame.mock.calls[0]?.[2];
  if (!tick) throw new Error("Missing decoded map");
  return { surface, settings, video, deck, tick };
}

describe("puck layer on a decoded picture", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    picture.mockClear();
  });

  it("keeps a measured puck inside a tighter group", async () => {
    const { surface, settings, deck, video, tick } = await setup();
    const first = tick[4]?.[0];
    if (!first || !tick[4]) throw Error("No observation");
    for (const x of [1660, 1780, 1960, 2110, 2140])
      tick[4].push([1 + x, x, 980, 40, 70, 0, 0, 2, 0, 0, 0, 0]);
    surface.clear();
    surface.configure(settings);
    surface.frame(video, at, tick);
    const zoomed = pose();
    expect(zoomed?.[2]).toBeLessThan(50);
    // Path data can arrive after this exact paused exposure was painted.
    const far = { ...settings, puckPaths: target(2440) };
    surface.configure(far);
    const protectedPose = pose();
    expect(protectedPose?.[2]).toBeGreaterThan(zoomed?.[2] ?? 56);
    surface.configure({ ...far, puckPaths: undefined });
    expect(pose()).toEqual(zoomed);
    surface.configure({ ...far, pano: true });
    expect(pose()).toBeUndefined();
    surface.dispose();
    deck.dispose();
  });

  it("rejects a later requested sample over an earlier decoded exposure", async () => {
    const { surface, settings, deck } = await setup(false, 0.799999);
    surface.configure({ ...settings, puckPaths: target(), puckFocus: at });
    expect(pose()).toEqual([0, 18, 56]);
    deck.dispose();
    surface.dispose();
  });

  it("uses the exact game clock on a timed map instead of its ordinal slot", async () => {
    const { surface, settings, deck } = await setup(false, 0.801234, 1234);
    const us = Math.round(at * 1e6) + 1234;
    const timed = target().flat();
    timed[0] = [us, 3020, 960, 0, 0];
    surface.configure({ ...settings, puckPaths: [timed], puckFocus: us / 1e6 });
    centred(3020);
    deck.dispose();
    surface.dispose();
  });

  it.each([820, 2480, 3020])(
    "comfortably frames a requested edge or offscreen sample at x=%i once, without steering playback",
    async (x) => {
      const { surface, settings, deck, video, tick } = await setup();
      const enabled = { ...settings, puckPaths: target(x) };
      surface.configure(enabled);
      expect(pose()).toEqual([0, 18, 56]);
      surface.configure({ ...enabled, puckFocus: at });
      centred(x);
      const focused = pose();
      surface.frame(video, at, tick);
      expect(pose()).toEqual(focused);
      Object.assign(video, { paused: false });
      video.dispatchEvent(new Event("play"));
      expect(pose()).toEqual([0, 18, 56]);
      Object.assign(video, { paused: true });
      video.dispatchEvent(new Event("pause"));
      surface.frame(video, at, tick);
      expect(pose()).toEqual([0, 18, 56]);
      expect(settings.onFollowChange).not.toHaveBeenCalled();
      deck.dispose();
      surface.dispose();
    },
  );

  it("frames a seek with the request already supplied and drops it one microsecond later", async () => {
    const { surface, settings, video, tick, deck } = await setup();
    surface.clear();
    surface.configure({ ...settings, puckPaths: target(), puckFocus: at });
    surface.frame(video, at, tick);
    centred(3020);
    surface.frame(video, at + 0.000001, tick);
    expect(pose()).toEqual([0, 18, 56]);
    surface.frame(video, at, tick);
    expect(pose()).toEqual([0, 18, 56]);
    // A deliberate repeat of the same path resets the camera before seeking.
    surface.reset();
    surface.clear();
    surface.frame(video, at, tick);
    centred(3020);
    deck.dispose();
    surface.dispose();
  });

  it.each([
    "manual",
    "lesson",
    "follow",
    "pano",
    "playing",
    "early",
    "late",
    "held",
    "off",
    "unsafe",
    "comfortable",
  ])("keeps the existing camera on %s", async (kind) => {
    const { surface, settings, video, tick, deck } = await setup();
    const base = {
      ...settings,
      overlay: kind === "follow",
      pano: kind === "pano",
      focus:
        kind === "lesson"
          ? { seconds: at, marks: [{ x: 1900, y: 960 }] }
          : undefined,
    };
    surface.configure(base);
    if (kind === "manual") surface.zoom(1);
    if (kind === "follow") surface.key("f");
    if (kind === "playing") Object.assign(video, { paused: false });
    if (kind === "held") surface.frame(video, at + 0.1, tick);
    const before = pose();
    const offset =
      kind === "early"
        ? -1e-6
        : kind === "late"
          ? 1e-6
          : kind === "held"
            ? 0.1
            : 0;
    const x = kind === "unsafe" ? 3839 : kind === "comfortable" ? 2000 : 3020;
    surface.configure({
      ...base,
      puckPaths: kind === "off" ? undefined : target(x),
      puckFocus: at + offset,
    });
    expect(pose()).toEqual(before);
    if (kind === "follow")
      expect(settings.onFollowChange.mock.calls).toEqual([[true]]);
    deck.dispose();
    surface.dispose();
  });
});
