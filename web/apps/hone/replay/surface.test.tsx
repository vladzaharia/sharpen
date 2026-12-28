import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ReplayLens,
  ReplaySpot,
  ReplayTick,
} from "../../../../src/team/coaching/replay-format";
import * as deck from "./deck";
import { camera, focusCamera, type Lens, videoMesh } from "./lens";
import {
  contact,
  type JerseyList,
  labels,
  mountSurface,
  onPresented,
  pausedMarks,
  ReplaySurface,
  replayFrameAllowed,
} from "./surface";
import { freezeStep, olderFraming } from "./use-desk";

vi.mock("./surface.css?url", () => ({ default: "/surface.css" }));
vi.mock("./lens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lens")>()),
  videoMesh: vi.fn(() => ({
    upload: vi.fn(() => true),
    draw: vi.fn(),
    clear: vi.fn(),
    dispose: vi.fn(),
  })),
}));

const lens: ReplayLens = [0, 18, 0];
const spot: ReplaySpot = [
  142,
  1919.5,
  959.5,
  80,
  105,
  null,
  null,
  2,
  -1,
  1,
  96,
  12,
];
const tick: ReplayTick = [0, 18, 56, 80, [spot]];
function sighting(side: number): ReplayTick {
  const mark: ReplaySpot = [...spot];
  mark[8] = side;
  Object.freeze(mark);
  return [0, 18, 56, 80, [mark]];
}
const focus = { seconds: 104.25, marks: [{ x: spot[1], y: spot[2] }] };
const source = "blob:local-replay";
function frame(overrides: Partial<HTMLVideoElement> = {}) {
  return {
    videoWidth: 3840,
    videoHeight: 1920,
    paused: true,
    currentTime: 4.25,
    readyState: 2,
    seeking: false,
    src: source,
    currentSrc: source,
    ...overrides,
  } as HTMLVideoElement;
}

describe("decoded frames", () => {
  it("takes a calibrated frame of its own span in the film's shape", () => {
    for (const [videoWidth, videoHeight, wide, high] of [
      [3840, 960, 180, 45],
      [3840, 1536, 180, 72],
      [1920, 1080, 106, 56],
    ] as const) {
      const spanned: Lens = [...lens, wide, high];
      const video = frame({ videoWidth, videoHeight });
      expect(replayFrameAllowed(video, 0, spanned, tick)).toBe(true);
      expect(replayFrameAllowed(video, 0, lens, tick)).toBe(false);
      expect(replayFrameAllowed(video, 0, spanned, null)).toBe(false);
    }
  });

  it("requires a ready blob, a current timestamp, and a matched map for a calibrated frame", () => {
    expect(replayFrameAllowed(frame(), 0, lens, tick)).toBe(true);
    expect(
      replayFrameAllowed(
        frame({ videoWidth: 640, videoHeight: 320 }),
        0,
        lens,
        tick,
      ),
    ).toBe(true);
    expect(
      replayFrameAllowed(
        frame({ videoWidth: 1280, videoHeight: 720 }),
        0,
        undefined,
        null,
      ),
    ).toBe(true);
    expect(replayFrameAllowed(frame(), 0, lens, null)).toBe(false);
    for (const seconds of [-1, NaN, Infinity])
      expect(replayFrameAllowed(frame(), seconds, lens, tick)).toBe(false);
    for (const invalid of [
      { readyState: 1 },
      { seeking: true },
      { videoWidth: 0 },
      { videoHeight: 1080 },
      { error: {} as MediaError },
      { src: "" },
      { currentSrc: "blob:replacement" },
      { src: "/clip", currentSrc: "/clip" },
    ])
      expect(replayFrameAllowed(frame(invalid), 1, lens, tick)).toBe(false);
  });

  it("recaptures a late first frame only once without starting playback", () => {
    const draw = vi.fn();
    const callbacks: VideoFrameRequestCallback[] = [];
    const request = vi.fn((cb: VideoFrameRequestCallback) =>
      callbacks.push(cb),
    );
    const video = frame({ requestVideoFrameCallback: request });
    onPresented(video, draw);
    expect(draw).not.toHaveBeenCalled();
    const present = () => callbacks[0]?.(0, {} as VideoFrameCallbackMetadata);
    present();
    present();
    expect(draw).toHaveBeenCalledTimes(1);
    onPresented(
      frame({ paused: false, requestVideoFrameCallback: request }),
      draw,
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("never restores a cleared, replaced, moving or superseded frame", () => {
    for (const changes of [
      null,
      { src: "" },
      { currentSrc: "blob:replacement" },
      { currentTime: 4.26 },
      { seeking: true },
      { paused: false },
    ]) {
      const draw = vi.fn();
      const cancel = vi.fn();
      const callbacks: VideoFrameRequestCallback[] = [];
      const video = frame({
        requestVideoFrameCallback: (cb) => callbacks.push(cb),
        cancelVideoFrameCallback: cancel,
      });
      const stop = onPresented(video, draw);
      if (changes) Object.assign(video, changes);
      else {
        stop?.();
        expect(cancel).toHaveBeenCalledWith(1);
      }
      callbacks[0]?.(0, {} as VideoFrameCallbackMetadata);
      expect(draw).not.toHaveBeenCalled();
    }
  });
});

describe("visible observations", () => {
  const view = camera(lens, [0, 18, 56]);
  it("uses measured contacts, regardless of track history, motion, side or rink fit", () => {
    expect(view).not.toBeNull();
    for (const selected of [null, view]) {
      const p = contact(spot, selected);
      expect(p?.[0]).toBeCloseTo(0.5);
      expect(p?.[1]).toBeCloseTo(0.5);
      const changed: ReplaySpot = [
        78,
        spot[1],
        spot[2],
        50,
        96,
        200,
        100,
        1,
        1,
        0,
        0,
        0,
      ];
      expect(contact(changed, selected)).toEqual(p);
      const unclear: ReplaySpot = [...spot];
      unclear[7] = 0;
      expect(contact(unclear, selected)).toBeNull();
    }
    const edge: ReplaySpot = [...spot];
    edge[1] = 12;
    expect(contact(edge, view)).toBeNull();
    expect(contact(edge, null)).not.toBeNull();
    edge[1] = -1;
    expect(contact(edge, null)).toBeNull();
  });

  it("limits the selected markers to paused frames within one twenty-fourth of a second", () => {
    for (const sign of [-1, 1]) {
      expect(pausedMarks(focus, focus.seconds + sign / 24, true)).toBe(
        focus.marks,
      );
      expect(
        pausedMarks(focus, focus.seconds + sign * (1 / 24 + 0.0001), true),
      ).toEqual([]);
    }
    expect(pausedMarks(focus, focus.seconds, false)).toEqual([]);
    expect(pausedMarks(undefined, focus.seconds, true)).toEqual([]);
  });

  it.each([284, 354, 718, 1024])(
    "keeps net labels above the crossbar at %i px without hiding skaters",
    (width) => {
      const h = (width * 9) / 16;
      const marks = [
        { x: 3225, y: 869 },
        { x: 3285, y: 892 },
      ];
      const manual = camera([-1.099, 19.888, 0.726], [62, 10, 23]);
      if (!manual) throw Error("Expected a covered angle");
      // A manual pan can put the bar near the top. Labels must still fit.
      const moved = labels(marks, manual, width, h, 11, [], undefined, true);
      expect(moved).toHaveLength(2);
      for (const pin of moved) expect(pin.label[1]).toBeGreaterThan(13);
      const angle = focusCamera(manual, marks, "net");
      expect(angle).not.toBeNull();
      const pins = labels(marks, angle, width, h, 11, [], undefined, true);
      expect(pins).toHaveLength(2);
      for (const pin of pins) {
        expect(pin.label[1]).toBeGreaterThan(13);
        expect(pin.at[1] - pin.label[1]).toBeGreaterThan(27);
        expect(Math.abs(pin.at[0] - pin.label[0])).toBeLessThan(24);
      }
      expect(pins[0]?.label[0]).toBeLessThan(pins[1]?.label[0] ?? 0);
      const wide = labels(
        marks,
        null,
        width,
        width / 2,
        11,
        [],
        undefined,
        true,
      );
      expect(wide).toHaveLength(2);
      expect(wide[0]?.label[0]).toBeLessThan(wide[1]?.label[0] ?? 0);
      for (const pin of wide) expect(pin.label[1]).toBeCloseTo(pin.at[1]);
    },
  );

  it("keeps one-based list positions while skipping hidden marks and separating nearby labels", () => {
    const marks = [
      { x: 2, y: 3 },
      ...focus.marks,
      ...focus.marks,
      ...focus.marks,
      { x: 4321, y: 8 },
    ];
    const pins = labels(marks, view, 320, 180, 11, [[160, 90]]);
    expect(pins.map((p) => p.number)).toEqual([2, 3, 4]);
    // The skater's body is above the ice contact. Offset the pin to
    // the side, leaving the contact and jersey visible.
    expect(pins[0]?.label[1]).toBeCloseTo(90);
    expect(Math.abs((pins[0]?.label[0] ?? 160) - 160)).toBeGreaterThan(22);
    for (const pin of pins) {
      const {
        label: [x, y],
      } = pin;
      expect(pin.at[0]).toBeCloseTo(160);
      expect(pin.at[1]).toBeCloseTo(90);
      for (const other of pins)
        if (other !== pin)
          expect(
            Math.hypot(x - other.label[0], y - other.label[1]),
          ).toBeGreaterThan(22);
    }
    expect(labels(marks, null, 320, 160, 11, []).map((p) => p.number)).toEqual([
      1, 2, 3, 4,
    ]);
    const [moved] = labels(focus.marks, null, 320, 160, 11, [[160, 58]]);
    expect(moved?.label).not.toEqual([160, 58]);
  });
});

it("offers keyboard camera controls only on a calibrated view and exposes no source URLs or observation data", () => {
  const auto = renderToStaticMarkup(
    <ReplaySurface lens={lens} focus={focus} overlay />,
  );
  expect(auto).toContain('aria-label="Pan and zoom video"');
  expect(auto).toContain("ArrowLeft ArrowRight ArrowUp ArrowDown");
  expect(auto).not.toContain("Home F");
  const selectable = renderToStaticMarkup(
    <ReplaySurface lens={lens} overlay />,
  );
  expect(selectable).toContain("Home F");
  expect(selectable).toContain('role="status"');
  expect(selectable).toContain("following the mark");
  expect(renderToStaticMarkup(<ReplaySurface lens={lens} />)).not.toContain(
    "Home F",
  );
  expect(auto).not.toMatch(/1919\.5|104\.25|<video|\ssrc=|blob:|https?:/);
  for (const surface of [
    <ReplaySurface key="pano" lens={lens} pano />,
    <ReplaySurface key="raw" />,
  ]) {
    const html = renderToStaticMarkup(surface);
    expect(html).toContain('aria-label="Game video"');
    expect(html).not.toContain("<button");
  }
});

function controls() {
  vi.stubGlobal("window", { devicePixelRatio: 2 });
  vi.stubGlobal("getComputedStyle", () => ({
    color: "#12e8ca",
    fontFamily: "sans-serif",
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const box = { left: 8, top: 12, width: 640, height: 360 };
  const ctx = {
    canvas: { width: 1280, height: 720 },
    ellipse: vi.fn(),
    fillText: vi.fn(),
    clearRect: vi.fn(),
    save() {},
    scale() {},
    measureText: (text: string) => ({ width: 8 * text.length }),
    arcTo() {},
    closePath() {},
    beginPath() {},
    rect() {},
    clip() {},
    translate() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    restore() {},
    arc() {},
    fill() {},
  };
  const canvas = () =>
    Object.assign(new EventTarget(), {
      clientWidth: box.width,
      clientHeight: box.height,
      getBoundingClientRect: () => box,
      getContext: () => ctx,
    }) as unknown as HTMLCanvasElement;
  const video = Object.assign(new EventTarget(), frame());
  const onManualChange = vi.fn(),
    onFollowChange = vi.fn(),
    announce = vi.fn();
  const settings = { lens, overlay: true, onManualChange, onFollowChange };
  const present = vi.fn<NonNullable<Parameters<typeof mountSurface>[3]>>();
  const surface = mountSurface(canvas(), canvas(), announce, present);
  if (!surface) throw new Error("Missing test surface");
  surface.configure(settings);
  surface.frame(video, focus.seconds, tick);
  function pointer(type: string, x = 320, pointerId = 1, y = 180) {
    return {
      type,
      clientX: x + box.left,
      clientY: y + box.top,
      button: 0,
      pointerId,
    } as PointerEvent;
  }
  const tap = (x = 320) => {
    surface.down(pointer("pointerdown", x));
    surface.up(pointer("pointerup", x));
  };
  return {
    surface,
    ctx,
    video,
    settings,
    present,
    onManualChange,
    onFollowChange,
    announce,
    pointer,
    tap,
  };
}

function linked({
  id = spot[0],
  x = spot[1],
  quality = 2,
  side = -1,
  previous = 1,
  next = 1,
  jersey = null,
}: {
  id?: number;
  x?: number;
  quality?: number;
  side?: number;
  previous?: number;
  next?: number;
  jersey?: number | null;
} = {}): ReplayTick {
  const mark: ReplaySpot = [
    id,
    x,
    spot[2],
    80,
    105,
    null,
    null,
    quality,
    side,
    previous === 1 ? 1 : 0,
    0,
    0,
    previous,
    next,
    jersey,
  ];
  return [0, 18, 56, 80, [mark]];
}

const outgoing = 19.8;
function selected(first = linked({ jersey: 85 })) {
  const panel = controls();
  Object.assign(panel.video, { currentTime: outgoing, paused: false });
  panel.surface.frame(panel.video, outgoing, first);
  const result = vi.mocked(videoMesh).mock.results.at(-1);
  if (result?.type !== "return" || !result.value)
    throw new Error("Missing test texture");
  const gpu = vi.mocked(result.value, { deep: true });
  const clearCalls = () => {
    gpu.clear.mockClear();
    gpu.upload.mockClear();
    gpu.draw.mockClear();
    panel.ctx.clearRect.mockClear();
    panel.ctx.ellipse.mockClear();
    panel.ctx.fillText.mockClear();
  };
  clearCalls();
  panel.tap();
  expect(panel.onFollowChange.mock.calls).toEqual([[true]]);
  const src = "blob:next-replay";
  const next = Object.assign(
    new EventTarget(),
    frame({
      currentTime: 0,
      paused: false,
      src,
      currentSrc: src,
    }),
  );
  return { ...panel, next, gpu, clearCalls };
}

function nativeDecoder() {
  let callback: VideoFrameRequestCallback | undefined;
  const video = Object.assign(
    new EventTarget(),
    frame({ readyState: 0, currentTime: 0 }),
    {
      load() {},
      removeAttribute() {},
      async play() {
        Object.assign(this, { paused: false });
      },
      pause() {
        Object.assign(this, { paused: true });
      },
      requestVideoFrameCallback(fn: VideoFrameRequestCallback) {
        callback = fn;
        return 1;
      },
      cancelVideoFrameCallback() {
        callback = undefined;
      },
    },
  );
  const present = (mediaTime: number) => {
    const draw = callback;
    if (!draw) throw new Error("Missing frame callback");
    callback = undefined;
    Object.assign(video, { readyState: 4, currentTime: mediaTime });
    draw(0, { mediaTime } as VideoFrameCallbackMetadata);
  };
  return { video, present };
}

describe("Auto camera continuity on the mounted surface", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps who stood there while the next picture comes, and forgets it with the pause", () => {
    const { surface, settings } = controls();
    const pause = {
      lay: vi.fn(() => []),
      hits: vi.fn(() => false),
      seen: vi.fn(),
      waits: vi.fn(),
    };
    surface.configure({ ...settings, pause });
    pause.seen.mockClear();
    surface.clear();
    expect(pause.waits).toHaveBeenCalled();
    expect(pause.seen).not.toHaveBeenCalled();
    surface.configure(settings);
    expect(pause.seen).toHaveBeenCalledExactlyOnceWith();
  });

  it("draws the puck inside the letterbox of a wide panorama", () => {
    const panel = controls();
    Object.assign(panel.video, { videoHeight: 960 });
    panel.surface.configure({
      ...panel.settings,
      lens: [...lens, 180, 45] satisfies Lens,
      pano: true,
      recordPuck: () => ({ at: { x: 1919.5, y: 959.5 }, solid: 1 }),
    });
    panel.ctx.ellipse.mockClear();
    panel.surface.frame(panel.video, focus.seconds, tick);
    // The middle of the film is the middle of the 16:9 canvas.
    const [x, y] = panel.ctx.ellipse.mock.lastCall ?? [];
    expect(x / y).toBeCloseTo(16 / 9);
  });

  // The director and group stay put. Only the confidence in the extra
  // crop changes, one observation before the 20-second movie boundary.
  function group(tight: boolean, numbered = false): ReplayTick {
    const spots = [1800, 1920, 2040, 2160, 2280, 2400].flatMap(
      (x, i) =>
        linked({
          id: i + 1,
          x,
          side: 9,
          jersey: numbered && i === 1 ? 0 : null,
        })[4] ?? [],
    );
    return [0, 18, 72, tight ? 90 : 10, spots];
  }

  function shot(
    path: "single" | "ready" | "delayed" | "seek" | "cut" | "fresh" | "paths",
    tight: boolean,
    overlay: boolean,
  ) {
    const { surface, video, ctx, settings } = controls();
    const result = vi.mocked(videoMesh).mock.results.at(-1);
    if (result?.type !== "return" || !result.value)
      throw new Error("Missing test texture");
    const gpu = vi.mocked(result.value, { deep: true });
    try {
      surface.clear();
      surface.configure({ ...settings, overlay });
      Object.assign(video, { paused: false });
      if (path !== "fresh") {
        const opening = group(!tight);
        const changing = group(tight, true);
        for (const t of [19.6, 19.8, 19.9, 19.966667]) {
          video.currentTime = t;
          surface.frame(video, t, t < 19.8 ? opening : changing);
        }
      }
      gpu.clear.mockClear();
      gpu.draw.mockClear();
      ctx.clearRect.mockClear();
      ctx.ellipse.mockClear();
      ctx.fillText.mockClear();
      if (path === "delayed" || path === "seek") {
        surface.clear(path === "delayed");
        video.dispatchEvent(new Event("pause"));
        expect(gpu.clear).toHaveBeenCalledTimes(1);
        expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 1280, 720);
        expect(gpu.draw).not.toHaveBeenCalled();
        expect(ctx.ellipse).not.toHaveBeenCalled();
        expect(ctx.fillText).not.toHaveBeenCalled();
      }
      const join = path === "ready" || path === "delayed";
      let decoder = video;
      if (join || path === "cut") {
        const src = "blob:second-part";
        // Deck paints a primed decoder synchronously before calling play().
        decoder = Object.assign(
          new EventTarget(),
          frame({
            currentTime: 0,
            paused: path === "ready",
            src,
            currentSrc: src,
          }),
        );
      } else video.currentTime = 20;
      surface.frame(decoder, 20, group(tight), false, join);
      if (path !== "fresh" && overlay)
        expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 1280, 720);
      // Nobody is asked for, so nobody is marked.
      expect(ctx.ellipse).not.toHaveBeenCalled();
      expect(ctx.fillText).not.toHaveBeenCalled();
      expect(gpu.draw).toHaveBeenCalledTimes(1);
      if (path === "paths") {
        surface.configure({ ...settings, overlay, puckPaths: [] });
        expect(gpu.draw).toHaveBeenCalledTimes(2);
      }
      const view = gpu.draw.mock.lastCall?.[0];
      if (!view) throw new Error("Missing Auto crop");
      return { center: view.uv(0.5, 0.5)[0] * 3840, field: view.pose[2] };
    } finally {
      surface.dispose();
    }
  }

  it("preserves a playing crop when the puck data arrives", () => {
    expect(shot("paths", false, true)).toEqual(shot("single", false, true));
  });

  it.each([
    ["ready", true, true],
    ["ready", false, false],
    ["delayed", true, false],
    ["delayed", false, true],
  ] as const)(
    "matches uninterrupted play on a %s handoff (tightening %s, marks %s)",
    (path, tight, overlay) => {
      const continuous = shot("single", tight, overlay);
      const fresh = shot("fresh", tight, overlay);
      expect(Math.abs(continuous.field - fresh.field)).toBeGreaterThan(1);
      expect(Math.abs(continuous.center - fresh.center)).toBeGreaterThan(1);
      expect(shot(path, tight, overlay)).toEqual(continuous);
    },
  );

  it.each(["seek", "cut"] as const)(
    "starts a fresh crop on a %s even one frame from the previous picture",
    (path) => {
      expect(shot(path, true, true)).toEqual(shot("fresh", true, true));
    },
  );
});

describe("measured follow on the mounted surface", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["aligned", 0.333333, true],
    ["aligned", 0.4, true],
    ["timed", 0.566667, true],
    ["timed", 0.766667, true],
    ["split", 0.333333, true],
    ["split", 0.766667, true],
    ["conflict", 0.766667, false],
    ["cut", 0.766667, false],
  ] as const)(
    "checks each %s observation when the native callback jumps from 3600 by %s seconds",
    async (kind, late, keep) => {
      const { surface, onFollowChange, tap, ctx } = controls();
      const split = kind === "split";
      const a = nativeDecoder(),
        b = nativeDecoder();
      const decoders = [a, b];
      const rows = Array.from({ length: 5 }, (_, i) => {
        const row = linked({
          side: kind === "conflict" && i === 1 ? 4 : 14,
          jersey: 0,
          id: kind === "cut" && i >= 2 ? 8 : 7,
          previous: kind === "cut" && i === 2 ? 0 : 1,
          next: kind === "cut" && i === 0 ? 0 : 1,
        });
        if (kind !== "aligned")
          row[5] = [0, 300_000, 600_000, 800_000, 900_000][i];
        if (split && row[5]) row[5] -= 50_000;
        if (kind === "cut" && i === 1) row[4] = null;
        return row;
      });
      vi.useFakeTimers();
      vi.stubGlobal(
        "document",
        Object.assign(new EventTarget(), {
          createElement: () => decoders.shift()?.video,
        }),
      );
      vi.stubGlobal("URL", {
        createObjectURL: () => source,
        revokeObjectURL() {},
      });
      const maps = split ? [rows.slice(0, 1), rows.slice(1)] : [rows];
      const player = new deck.Deck({
        index: {
          version: 1,
          lens,
          seconds: 3601,
          parts: split
            ? [
                { index: 0, start: 3600, seconds: 0.05 },
                { index: 1, start: 3600.05, seconds: 0.95 },
              ]
            : [{ index: 0, start: 3600, seconds: 1 }],
        },
        load: async (part, map) =>
          map ? Response.json(maps[part]) : new Response("movie"),
        frame: (v, t, tick, join, skipped) =>
          surface.frame(v, t, tick, false, join, skipped),
        clear: surface.clear,
        state() {},
        error: vi.fn(),
      });
      try {
        player.play();
        await vi.advanceTimersByTimeAsync(0);
        a.present(0);
        tap();
        expect(onFollowChange.mock.calls).toEqual([[true]]);
        ctx.ellipse.mockClear();
        if (split) {
          a.present(0.05);
          b.present(0);
          b.present(0.24);
          expect(ctx.ellipse).not.toHaveBeenCalled();
          expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
          b.present(late - 0.05);
        } else a.present(late);
        expect(onFollowChange.mock.calls).toEqual(
          split
            ? [[true], [false], [true]]
            : keep
              ? [[true]]
              : [[true], [false]],
        );
        expect(ctx.ellipse).toHaveBeenCalledTimes(keep ? 2 : 0);
      } finally {
        player.dispose();
        surface.dispose();
        vi.useRealTimers();
      }
    },
  );

  it.each([85, 0, null])(
    "announces only the selected reading (%s)",
    (jersey) => {
      const { surface, video, announce, ctx, clearCalls } = selected(
        linked({ jersey }),
      );
      expect(announce).toHaveBeenLastCalledWith(
        jersey === null
          ? "Following mark"
          : `Following #${jersey}, color unclear`,
      );
      expect(ctx.fillText.mock.calls.map(([label]) => label)).toEqual(
        jersey === null ? [] : [`#${jersey}`],
      );
      clearCalls();
      surface.frame(video, 20, linked());
      expect(ctx.fillText).not.toHaveBeenCalled();
      expect(ctx.ellipse).toHaveBeenCalledTimes(2);
      surface.dispose();
    },
  );

  it("promotes a primed successor without dropping the selection or forgetting the jersey", () => {
    const { surface, video, next, gpu, ctx, clearCalls, onFollowChange } =
      selected();
    clearCalls();
    Object.assign(video, { paused: true, ended: true });
    video.dispatchEvent(new Event("pause"));
    surface.frame(next, 20, linked({ quality: 1, side: 0 }), false, true);
    expect(gpu.clear).not.toHaveBeenCalled();
    expect(gpu.upload).toHaveBeenCalledExactlyOnceWith(next);
    expect(ctx.ellipse).toHaveBeenCalledTimes(2);
    expect(ctx.fillText).not.toHaveBeenCalled();
    expect(onFollowChange.mock.calls).toEqual([[true]]);
    surface.frame(next, 20.2, linked({ jersey: 58 }));
    expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
    surface.dispose();
  });

  it("updates the spoken shirt on a direct switch and drops a suppressed reading", () => {
    const { surface, video, ctx, tap, pointer, onFollowChange, announce } =
      controls();
    const first = linked({ jersey: 85 });
    const second = { id: 2, x: spot[1] + 180, jersey: 0 };
    first[4]?.push(...(linked(second)[4] ?? []));
    surface.frame(video, 1, first);
    ctx.ellipse.mockClear();
    tap();
    expect(announce).toHaveBeenLastCalledWith("Following #85, color unclear");
    // Only the followed player is ringed; this is where the camera puts the
    // other one.
    const [x, y] = [971.34, 448.24];
    surface.down(pointer("pointerdown", x / 2, 1, y / 2));
    surface.up(pointer("pointerup", x / 2, 1, y / 2));
    expect(announce).toHaveBeenLastCalledWith("Following #0, color unclear");
    surface.frame(video, 1.2, linked(second));
    surface.frame(video, 1.4, linked({ ...second, jersey: null }));
    surface.frame(video, 1.6, linked({ ...second, quality: 1 }));
    surface.frame(video, 1.8, linked(second));
    expect(announce.mock.calls).toEqual([
      ["Following #85, color unclear"],
      ["Following #0, color unclear"],
      ["Following mark"],
      ["Following #0, color unclear"],
    ]);
    expect(onFollowChange.mock.calls).toEqual([[true]]);
    surface.dispose();
  });

  it.each([
    "primed",
    "delayed",
    "blank",
    "restart",
    "skipped blank",
    "reset",
    "interrupted",
    "reversed",
  ])(
    "shows no mark before the first measured picture and rechecks the link (%s)",
    (mode) => {
      const { surface, next, clearCalls, ctx, onFollowChange, announce } =
        selected();
      const lead: ReplayTick = [0, 18, 56, 0, null];
      const proof = vi
        .spyOn(deck, "beforeSample")
        .mockImplementation((v, tick) => v === next && tick === lead);
      try {
        if (mode === "delayed") surface.clear(true);
        clearCalls();
        surface.frame(next, 20, lead, false, true);
        surface.frame(next, 20.05, lead);
        expect(ctx.ellipse).not.toHaveBeenCalled();
        expect(ctx.fillText).not.toHaveBeenCalled();
        if (mode === "blank")
          surface.frame(next, 20.06, [0, 18, 56, 0, null, 60_000]);
        if (mode === "reset") surface.reset();
        if (mode === "interrupted") proof.mockReturnValue(false);
        if (mode === "reversed") surface.frame(next, 20.01, lead);
        const tick = linked({
          jersey: 85,
          previous: mode === "restart" ? 0 : 1,
        });
        surface.frame(
          next,
          20.1,
          tick,
          false,
          false,
          mode === "skipped blank" ? [[0, 18, 56, 0, null]] : undefined,
        );
        const resume = mode === "primed" || mode === "delayed";
        expect(ctx.ellipse).toHaveBeenCalledTimes(resume ? 2 : 0);
        expect(onFollowChange.mock.calls).toEqual(
          mode === "delayed"
            ? [[true], [false], [true]]
            : resume
              ? [[true]]
              : [[true], [false]],
        );
        expect(announce).toHaveBeenLastCalledWith(
          resume ? "Following #85, color unclear" : "Stopped following",
        );
        surface.frame(next, 20.3, linked({ jersey: 85 }));
        expect(onFollowChange.mock.lastCall?.[0]).toBe(resume);
      } finally {
        proof.mockRestore();
        surface.dispose();
      }
    },
  );

  it("erases both layers and disables selection until the delayed picture validates", () => {
    const {
      surface,
      video,
      next,
      gpu,
      ctx,
      clearCalls,
      announce,
      onFollowChange,
    } = selected();
    clearCalls();
    surface.clear(true);
    expect(gpu.clear).toHaveBeenCalledTimes(1);
    expect(ctx.clearRect).toHaveBeenCalledExactlyOnceWith(0, 0, 1280, 720);
    expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
    expect(surface.key("F")).toBe(false);
    video.dispatchEvent(new Event("pause"));
    expect(gpu.draw).not.toHaveBeenCalled();
    expect(ctx.fillText).not.toHaveBeenCalled();
    expect(ctx.ellipse).not.toHaveBeenCalled();
    surface.frame(next, 20.006, linked(), false, true);
    expect(gpu.upload).toHaveBeenCalledExactlyOnceWith(next);
    expect(onFollowChange.mock.calls).toEqual([[true], [false], [true]]);
    expect(announce).toHaveBeenLastCalledWith("Following mark");
    expect(ctx.ellipse).toHaveBeenCalledTimes(2);
    expect(ctx.fillText).not.toHaveBeenCalled();
    surface.dispose();
  });

  it("never announces or restores a delayed follow when the new texture cannot draw", () => {
    const { surface, next, ctx, clearCalls, gpu, announce, onFollowChange } =
      selected();
    surface.clear(true);
    clearCalls();
    announce.mockClear();
    gpu.draw.mockImplementationOnce(() => {
      throw new Error("Decoder texture lost");
    });
    surface.frame(next, 20, linked({ jersey: 85 }), false, true);
    expect(gpu.clear).toHaveBeenCalledTimes(1);
    expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 1280, 720);
    expect(ctx.ellipse).not.toHaveBeenCalled();
    expect(ctx.fillText).not.toHaveBeenCalled();
    surface.frame(next, 20.1, linked(), false, true);
    expect(ctx.ellipse).not.toHaveBeenCalled();
    expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
    expect(announce).not.toHaveBeenCalledWith("Following #85, color unclear");
    surface.dispose();
  });

  it.each([
    "clear",
    "reset",
    "overlay",
    "lens",
    "pano",
    "focus",
    "error",
    "unjoined",
  ])(
    "forgets the pending follow on %s even after playback recovers",
    (reason) => {
      const { surface, next, settings, onFollowChange, clearCalls, ctx } =
        selected();
      surface.clear(true);
      switch (reason) {
        case "clear":
          surface.clear();
          break;
        case "reset":
          surface.reset();
          break;
        case "overlay":
          surface.configure({ ...settings, overlay: false });
          break;
        case "pano":
          surface.configure({ ...settings, pano: true });
          break;
        case "lens":
          surface.configure({ ...settings, lens: [1, 20, 0] });
          break;
        case "focus":
          surface.configure({ ...settings, focus });
          break;
        case "error":
          Object.assign(next, { error: {} });
          surface.frame(next, 20, linked(), false, true);
          Object.assign(next, { error: null });
          break;
        case "unjoined":
          surface.frame(next, 20, linked());
          break;
      }
      surface.configure(settings);
      clearCalls();
      surface.frame(next, 20.01, linked(), false, true);
      expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
      expect(ctx.ellipse).not.toHaveBeenCalled();
      surface.dispose();
    },
  );

  it.each([false, true])(
    "rejects invalid boundaries, including a recycled local ID (delayed %s)",
    (delayed) => {
      const cuts: [string, ReplayTick, ReplayTick | null, number?, boolean?][] =
        [
          ["legacy", tick, tick],
          ["downgrade", linked(), tick],
          ["upgrade", tick, linked()],
          ["plain", linked(), null, 20, true],
          ["no map", linked(), null],
          ["unmeasured", linked(), [0, 18, 56, 0, null]],
          ["timed blank", linked(), [0, 18, 56, 0, null, 0]],
          ["reversed", linked(), linked(), 19.7],
          ["same clock", linked(), linked(), outgoing],
          ["long gap", linked(), linked(), 20.4],
          ["finished", linked({ next: 0 }), linked()],
          ["restart", linked(), linked({ previous: 0 })],
          ["late", linked(), linked({ previous: 2 })],
          ["early", linked({ next: 2 }), linked()],
          ["side", linked(), linked({ side: 1 })],
          ["jersey", linked({ jersey: 85 }), linked({ jersey: 58 })],
          [
            "replacement",
            linked({ jersey: 85 }),
            linked({ jersey: 85, id: 99 }),
          ],
          ["no contact", linked(), linked({ quality: 0 })],
        ];
      for (const [reason, first, last, seconds = 20, plain = false] of cuts) {
        const { surface, next, onFollowChange } = selected(first);
        if (delayed) surface.clear(true);
        surface.frame(next, seconds, last, plain, true);
        expect(onFollowChange.mock.calls, reason).toEqual([[true], [false]]);
        surface.dispose();
      }
    },
  );

  it.each([false, true])(
    "hides the missing mark through a join and draws only the exact return (delayed %s)",
    (delayed) => {
      const { surface, next, ctx, clearCalls, announce, onFollowChange } =
        selected(linked({ jersey: 85, next: 3 }));
      if (delayed) surface.clear(true);
      const other = linked({ id: 99, x: 2070, jersey: 22 });
      const expected = delayed ? [[true], [false], [true]] : [[true]];
      for (const [at, sample] of [
        [20, other],
        [20.1, [...other] as ReplayTick],
        [20.2, linked({ id: 99, x: 2080, jersey: 22 })],
      ] as const) {
        clearCalls();
        surface.frame(next, at, sample, false, at === 20);
        expect(onFollowChange.mock.calls).toEqual(expected);
        if (delayed)
          expect(announce).toHaveBeenLastCalledWith("Following mark");
        expect(ctx.ellipse).not.toHaveBeenCalled();
        expect(ctx.fillText).not.toHaveBeenCalled();
      }
      clearCalls();
      surface.frame(next, 20.4, linked({ previous: 3, quality: 1 }));
      expect(onFollowChange.mock.calls).toEqual(expected);
      expect(ctx.ellipse).toHaveBeenCalledTimes(2);
      expect(ctx.fillText).not.toHaveBeenCalled();
      surface.dispose();
    },
  );

  it("keeps a gap already in progress through a delayed boundary without picking up the other mark", () => {
    const { surface, video, next, ctx, clearCalls, announce, onFollowChange } =
      selected(linked({ next: 3, jersey: 85 }));
    surface.frame(video, 20, linked({ id: 99, x: 2070, jersey: 22 }));
    expect(onFollowChange.mock.calls).toEqual([[true]]);
    surface.clear(true);
    clearCalls();
    surface.frame(
      next,
      20.4,
      linked({ previous: 3, jersey: 85 }),
      false,
      true,
      [linked({ id: 99, x: 2090, jersey: 22 })],
    );
    expect(onFollowChange.mock.calls).toEqual([[true], [false], [true]]);
    expect(announce).toHaveBeenLastCalledWith("Following #85, color unclear");
    expect(ctx.ellipse).toHaveBeenCalledTimes(2);
    expect(ctx.fillText.mock.calls.map(([label]) => label)).toEqual(["#85"]);
    surface.dispose();
  });

  it.each([1, 2, 3])(
    "walks %i skipped measurements but paints only the decoded picture",
    (count) => {
      const { surface, video, next, ctx, gpu, clearCalls, onFollowChange } =
        selected(linked({ next: count + 1, jersey: 85 }));
      const skipped = Array.from({ length: count }, (_, i) =>
        linked({ id: 99, x: 2010 + i, jersey: 22 }),
      );
      const joined = count > 1;
      const delayed = count === 3;
      if (delayed) surface.clear(true);
      clearCalls();
      surface.frame(
        joined ? next : video,
        outgoing + (count + 1) / 5,
        linked({ previous: count + 1, jersey: 85 }),
        false,
        joined,
        skipped,
      );
      expect(onFollowChange.mock.calls).toEqual(
        delayed ? [[true], [false], [true]] : [[true]],
      );
      expect(gpu.upload).toHaveBeenCalledTimes(1);
      expect(gpu.draw).toHaveBeenCalledTimes(1);
      expect(ctx.ellipse).toHaveBeenCalledTimes(2);
      expect(ctx.fillText.mock.calls.map(([label]) => label)).toEqual(["#85"]);
      surface.dispose();
    },
  );

  it("remembers a skipped reading only for conflict checks and never draws or announces it", () => {
    const { surface, next, ctx, announce, onFollowChange, clearCalls } =
      selected(linked());
    surface.clear(true);
    clearCalls();
    announce.mockClear();
    surface.frame(next, 20.2, linked(), false, true, [linked({ jersey: 0 })]);
    expect(ctx.ellipse).toHaveBeenCalledTimes(2);
    expect(ctx.fillText).not.toHaveBeenCalled();
    expect(announce).toHaveBeenCalledExactlyOnceWith("Following mark");
    expect(onFollowChange.mock.calls).toEqual([[true], [false], [true]]);
    surface.frame(next, 20.4, linked({ jersey: 85 }));
    expect(onFollowChange.mock.calls).toEqual([
      [true],
      [false],
      [true],
      [false],
    ]);
    surface.dispose();
  });

  it("refuses skipped contradictions and a stop sentinel even if both displayed marks agree", () => {
    const cases: [string, ReplayTick[]][] = [
      ["clock break", [[0, 18, 56, 0, null]]],
      ["empty", [[0, 18, 56, 0, []]]],
      ["legacy", [tick]],
      ["jersey", [linked({ jersey: 0 })]],
      ["side", [linked({ side: 1 })]],
      ["restarted", [linked({ previous: 0 })]],
      ["over limit", Array.from({ length: 4 }, () => linked())],
    ];
    for (const [reason, skipped] of cases) {
      const { surface, next, onFollowChange, ctx, clearCalls } = selected();
      clearCalls();
      surface.frame(next, 20.08, linked({ jersey: 85 }), false, true, skipped);
      expect(onFollowChange.mock.calls, reason).toEqual([[true], [false]]);
      expect(ctx.ellipse, reason).not.toHaveBeenCalled();
      expect(ctx.fillText, reason).not.toHaveBeenCalled();
      surface.dispose();
    }
  });

  it.each([false, true])(
    "cancels a press on a measured absence even if the picture is skipped (%s)",
    (skipped) => {
      const { surface, video, pointer, onFollowChange, onManualChange } =
        controls();
      Object.assign(video, { paused: false });
      surface.frame(video, 1, linked({ next: 2 }));
      surface.down(pointer("pointerdown"));
      const missing = linked({ id: 99 });
      const back = linked({ previous: 2 });
      if (!skipped) {
        surface.frame(video, 1.2, missing);
        surface.frame(video, 1.4, back);
      }
      surface.frame(
        video,
        1.6,
        linked(),
        false,
        false,
        skipped ? [missing, back] : undefined,
      );
      surface.up(pointer("pointerup"));
      expect(onFollowChange).not.toHaveBeenCalled();
      expect(onManualChange).not.toHaveBeenCalled();
      surface.dispose();
    },
  );
});

describe("jersey selection on a paused picture", () => {
  afterEach(() => vi.unstubAllGlobals());

  function picker(pano = false) {
    const panel = controls();
    const onJerseys = vi.fn<(list: JerseyList | undefined) => void>();
    const onViewChange = vi.fn();
    const options = {
      ...panel.settings,
      pano,
      onViewChange,
      onJerseys,
      onJerseyPick: vi.fn(),
    };
    panel.surface.configure(options);
    const show = (sample = linked({ jersey: 22 }), seconds = 1) => {
      panel.surface.frame(panel.video, seconds, sample);
    };
    const latest = () => {
      const list = onJerseys.mock.lastCall?.[0];
      if (!list) throw new Error("Missing jersey list");
      return list;
    };
    return { ...panel, options, show, latest, onJerseys, onViewChange };
  }

  function readings(...rows: Parameters<typeof linked>[0][]): ReplayTick {
    return [0, 18, 56, 80, rows.flatMap((row) => linked(row)[4] ?? [])];
  }

  it.each([0, null])(
    "keeps the light-blue #0 history on a neutral release with reading %s",
    (jersey) => {
      const { surface, show, pointer, video, options, announce } = picker();
      Object.assign(video, { paused: false });
      show(linked({ side: 14, jersey: 0 }), 0.766667);
      surface.down(pointer("pointerdown"));
      show(linked({ side: 0, jersey }), 0.8);
      surface.up(pointer("pointerup"));
      expect(options.onJerseyPick).toHaveBeenCalledExactlyOnceWith(
        1400,
        spot[0],
      );
      expect(announce).toHaveBeenLastCalledWith(
        jersey === null ? "Following mark" : "Following #0, color unclear",
      );
      show(linked({ side: 4, jersey: 0 }), 1);
      expect(announce).toHaveBeenLastCalledWith("Stopped following");
      surface.dispose();
    },
  );

  it("uses an unseen color only to veto a switch during a tap", () => {
    const { surface, show, pointer, video, options, announce } = picker();
    Object.assign(video, { paused: false });
    show(linked({ side: 0, jersey: 0 }), 0.766667);
    surface.down(pointer("pointerdown"));
    surface.frame(video, 1, linked({ side: 0, jersey: 0 }), false, false, [
      linked({ side: 14, jersey: 0 }),
    ]);
    surface.up(pointer("pointerup"));
    expect(options.onJerseyPick).toHaveBeenCalledExactlyOnceWith(
      undefined,
      spot[0],
    );
    expect(announce).toHaveBeenLastCalledWith("Following #0, color unclear");
    show(linked({ side: 4, jersey: 0 }), 1.2);
    expect(announce).toHaveBeenLastCalledWith("Stopped following");
    surface.dispose();
  });

  it("keeps the original color veto when reselecting the same unclassified #0", () => {
    const { surface, show, latest, options, onFollowChange } = picker();
    show(linked({ side: 14, jersey: 0 }));
    expect(surface.selectJersey(latest(), 1400)).toBe(true);
    show(linked({ side: 0, jersey: 0 }), 1.2);
    expect(surface.selectJersey(latest(), 0)).toBe(true);
    expect(options.onJerseyPick.mock.lastCall?.[0]).toBe(1400);
    show(linked({ side: 4, jersey: 0 }), 1.4);
    expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
    surface.dispose();
  });

  it.each([0, 14])(
    "requires a fresh choice when another skater wears #0 at the next sighting (color %i)",
    (side) => {
      const { surface, show, latest, onFollowChange } = picker();
      const key = 100 * side;
      show(linked({ id: 7, side, jersey: 0 }));
      expect(surface.selectJersey(latest(), key)).toBe(true);
      surface.clear();
      show(linked({ id: 8, side, jersey: 0 }), 21);
      expect(surface.selectJersey(latest(), key, 7)).toBe(false);
      expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
      expect(surface.selectJersey(latest(), key)).toBe(true);
      surface.clear();
      show(linked({ id: 8, side, jersey: 0 }), 41);
      expect(surface.selectJersey(latest(), key, 8)).toBe(side === 14);
      surface.dispose();
    },
  );

  it.each([false, true])(
    "binds a selection to the pause clock between decoded pictures (Pano %s)",
    (pano) => {
      for (const changed of [false, true]) {
        const {
          surface,
          video,
          show,
          present,
          latest,
          options,
          onFollowChange,
        } = picker(pano);
        surface.configure({ ...options, onViewChange: undefined });
        Object.assign(video, { paused: false });
        show();
        // The media clock advanced after the final presentation callback.
        video.currentTime += 0.008;
        Object.assign(video, { paused: true });
        surface.configure(options);
        video.dispatchEvent(new Event("pause"));
        const list = latest();
        const target = present.mock.lastCall?.[0]?.targets[0];
        if (changed) {
          video.currentTime += 0.001;
          video.dispatchEvent(new Event("pause"));
        }
        const accepted = pano
          ? !!target && surface.selectPano(target)
          : surface.selectJersey(list, 22);
        expect(accepted).toBe(!changed);
        expect(onFollowChange.mock.calls).toEqual(changed ? [] : [[true]]);
        surface.dispose();
      }
    },
  );

  it.each([false, true])(
    "offers the full rink and follows an explicit #0 choice in Auto (Pano %s)",
    (pano) => {
      const panel = picker(pano);
      const { surface, video, ctx, show, latest } = panel;
      expect(panel.onJerseys).not.toHaveBeenCalled(); // Legacy map
      const sample = readings(
        { jersey: 85 },
        { id: 2, x: 870, jersey: 0 },
        { id: 3, x: 3000, jersey: 8 },
      );
      show(sample);
      const list = latest();
      expect(list).toEqual({
        revision: expect.any(Number),
        numbers: [0, 8, 85],
      });
      expect(ctx.fillText).not.toHaveBeenCalled();
      expect(surface.selectJersey({ ...list }, 0)).toBe(false);
      expect(surface.selectJersey(list, 7)).toBe(false);
      expect(panel.onViewChange).not.toHaveBeenCalled();
      expect(panel.onFollowChange).not.toHaveBeenCalled();
      ctx.fillText.mockClear();
      expect(surface.selectJersey(list, 0)).toBe(true);
      expect(panel.onViewChange).toHaveBeenCalledExactlyOnceWith("auto");
      expect(panel.onFollowChange).toHaveBeenCalledExactlyOnceWith(true);
      expect(panel.announce).toHaveBeenLastCalledWith(
        "Following #0, color unclear",
      );
      expect(ctx.fillText.mock.calls.map(([text]) => text)).toEqual(["#0"]);
      expect(video.paused).toBe(true);
      expect(video.currentTime).toBe(4.25);
      show(linked({ id: 4, x: 870, jersey: 0 }), 1.2);
      expect(panel.onFollowChange.mock.calls).toEqual([[true], [false]]);
      surface.dispose();
    },
  );

  it.each([false, true])(
    "binds history to explicit selections only (Pano %s)",
    (pano) => {
      const { surface, show, present, latest, options } = picker(pano);
      show(linked({ jersey: 0 }));
      expect(options.onJerseyPick).not.toHaveBeenCalled();
      const target = present.mock.lastCall?.[0]?.targets[0];
      const accepted = pano
        ? !!target && surface.selectPano(target)
        : surface.selectJersey(latest(), 0);
      expect(accepted).toBe(true);
      expect(options.onJerseyPick.mock.calls).toEqual([[0, spot[0]]]);
      show(linked(), 1.2);
      surface.reset();
      expect(options.onJerseyPick.mock.calls).toEqual([[0, spot[0]]]);
      surface.dispose();
    },
  );

  it("filters weak, clipped, overlapping, indirect and duplicate marks across both sides", () => {
    const { surface, show, latest, onJerseys, onFollowChange } = picker();
    const sample = readings(
      { jersey: 12 },
      { id: 2, x: 870, jersey: 12, side: 1 },
      { id: 3, x: 1200, jersey: 31, quality: 1 },
      { id: 4, x: 1450, jersey: 32, previous: 2 },
      { id: 5, x: 2200, jersey: 33, previous: 0 },
      { id: 6, x: 2500, jersey: 34 },
      { id: 7, x: 2540, quality: 0 },
      { id: 8, x: 35, jersey: 35 },
      { id: 9, x: 3000, jersey: 99 },
    );
    show(sample);
    const list = latest();
    expect(list.numbers).toEqual([99]);
    expect(surface.selectJersey(list, 12)).toBe(false);
    show(linked(), 1.2);
    expect(onJerseys).toHaveBeenLastCalledWith(undefined);
    expect(surface.selectJersey(list, 99)).toBe(false);
    // Entirely inside the source but too tall to frame in any corrected view.
    const tall: ReplaySpot = [
      1,
      1920,
      1800,
      80,
      1700,
      null,
      null,
      2,
      1,
      1,
      0,
      0,
      1,
      1,
      99,
    ];
    show([0, 18, 56, 80, [tall]], 1.4);
    expect(onJerseys).toHaveBeenLastCalledWith(undefined);
    expect(onFollowChange).not.toHaveBeenCalled();
    surface.dispose();
  });

  it("withdraws the old selector before re-enabling markings or changing views", () => {
    const { surface, show, latest, options, onJerseys, onFollowChange } =
      picker();
    show();
    for (const change of [
      { overlay: false },
      { focus },
      { onJerseys: undefined },
      { onViewChange: undefined },
    ]) {
      const old = latest();
      surface.configure({ ...options, ...change });
      expect(onJerseys).toHaveBeenLastCalledWith(undefined);
      surface.configure(options);
      expect(latest()).not.toBe(old);
      expect(surface.selectJersey(old, 22)).toBe(false);
    }
    const old = latest();
    surface.configure({ ...options, pano: true });
    expect(latest()).not.toBe(old);
    expect(surface.selectJersey(old, 22)).toBe(false);
    expect(onFollowChange).not.toHaveBeenCalled();
    surface.dispose();
    expect(onJerseys).toHaveBeenLastCalledWith(undefined);
  });

  it("expires each list across pictures and playback even for identical readings", () => {
    const { surface, video, latest, onJerseys, onFollowChange } = picker();
    const sample = linked({ jersey: 22 });
    surface.frame(video, 1, sample);
    const first = latest();
    surface.frame(video, 1.03, sample);
    const second = latest();
    expect(second.revision).not.toBe(first.revision);
    expect(surface.selectJersey(first, 22)).toBe(false);
    Object.assign(video, { paused: false });
    video.dispatchEvent(new Event("play"));
    expect(onJerseys).toHaveBeenLastCalledWith(undefined);
    surface.frame(video, 1.1, sample);
    expect(onJerseys).toHaveBeenLastCalledWith(undefined);
    Object.assign(video, { paused: true });
    video.dispatchEvent(new Event("pause"));
    const paused = latest();
    expect(surface.selectJersey(second, 22)).toBe(false);
    Object.assign(video, { ended: true });
    video.dispatchEvent(new Event("pause"));
    expect(onJerseys).toHaveBeenLastCalledWith(undefined);
    expect(surface.selectJersey(paused, 22)).toBe(false);
    expect(onFollowChange).not.toHaveBeenCalled();
    surface.dispose();
  });

  it("cannot restore a revoked list from a late decoder callback", () => {
    const panel = picker(true);
    const { surface, video, show, latest, onJerseys } = panel;
    const callbacks: VideoFrameRequestCallback[] = [];
    video.requestVideoFrameCallback = (cb) => callbacks.push(cb);
    video.cancelVideoFrameCallback = vi.fn();
    show();
    const list = latest();
    surface.clear();
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(1);
    callbacks[0]?.(0, {} as VideoFrameCallbackMetadata);
    video.dispatchEvent(new Event("pause"));
    expect(onJerseys.mock.calls).toEqual([[list], [undefined]]);
    expect(surface.selectJersey(list, 22)).toBe(false);
    expect(panel.onViewChange).not.toHaveBeenCalled();
    expect(panel.onFollowChange).not.toHaveBeenCalled();
    surface.dispose();
  });

  it("rechecks the decoder and access when a choice arrives", () => {
    for (const change of [
      { currentTime: 4.26 },
      { src: "blob:replacement", currentSrc: "blob:replacement" },
      { seeking: true },
      { readyState: 1 },
    ]) {
      const panel = picker();
      panel.show();
      const list = panel.latest();
      Object.assign(panel.video, change);
      panel.ctx.clearRect.mockClear();
      expect(panel.surface.selectJersey(list, 22)).toBe(false);
      // A moved clock alone withdraws the choices and keeps the picture.
      if ("currentTime" in change)
        expect(panel.ctx.clearRect).not.toHaveBeenCalled();
      expect(panel.onJerseys).toHaveBeenLastCalledWith(undefined);
      expect(panel.onViewChange).not.toHaveBeenCalled();
      expect(panel.onFollowChange).not.toHaveBeenCalled();
      panel.surface.dispose();
    }
  });

  it.each(["missing", "ambiguous", "reassigned", "moved"])(
    "rejects a %s number while the picker is open",
    (change) => {
      const { surface, show, latest, onViewChange, onFollowChange } = picker();
      const sample = linked({ jersey: 22 });
      const original = sample[4]?.[0];
      if (!original) throw new Error("Missing test mark");
      show(sample);
      const list = latest();
      if (change === "missing") sample[4] = [];
      if (change === "ambiguous")
        sample[4] = readings(
          { jersey: 22 },
          { id: 2, x: 870, side: 1, jersey: 22 },
        )[4];
      if (change === "reassigned") sample[4] = linked({ id: 2, jersey: 22 })[4];
      if (change === "moved") original[1] += 40;
      expect(surface.selectJersey(list, 22)).toBe(false);
      expect(onViewChange).not.toHaveBeenCalled();
      expect(onFollowChange).not.toHaveBeenCalled();
      surface.dispose();
    },
  );
});

describe("follow on the displayed texture", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("hands a paused Pano selection to Auto without touching playback and stops at an uncertain link", () => {
    const {
      surface,
      video,
      present,
      settings,
      onFollowChange,
      onManualChange,
    } = controls();
    const onViewChange = vi.fn();
    const other: ReplaySpot = [...spot];
    other[1] = 870;
    surface.frame(video, 1.4, [60, 16, 50, 88, [other]]);
    surface.zoom(1);
    surface.configure({ ...settings, pano: true, onViewChange });
    const target = present.mock.calls.at(-1)?.[0]?.targets[0];
    if (!target) throw new Error("No off-camera control");
    expect(surface.selectPano(target)).toBe(true);
    expect(surface.selectPano(target)).toBe(false);
    expect(onViewChange.mock.calls).toEqual([["auto"]]);
    expect(onManualChange.mock.calls).toEqual([[true], [false]]);
    expect(present.mock.calls.at(-1)?.[0]).toBeUndefined();
    surface.configure({ ...settings, pano: false, onViewChange });
    expect(video.currentTime).toBe(4.25);
    expect(video.paused).toBe(true);
    Object.assign(video, { paused: false });
    surface.configure({ ...settings, pano: false });
    video.dispatchEvent(new Event("play"));
    surface.frame(video, 1.6, [60, 16, 50, 88, [other]]);
    expect(onFollowChange.mock.calls).toEqual([[true]]);
    const next: ReplaySpot = [...other];
    next[9] = 0;
    surface.frame(video, 1.8, [60, 16, 50, 88, [next]]);
    expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
    surface.dispose();
  });

  it("only offers a paused, mapped, current mark and never accepts a stale control", () => {
    for (const reason of [
      "playing",
      "ended",
      "new-frame",
      "clear",
      "unmount",
      "lens",
      "source",
      "raw",
      "off",
      "focus",
      "disabled",
    ]) {
      const { surface, video, present, settings, onFollowChange } = controls();
      const onViewChange = vi.fn();
      const options = { ...settings, pano: true, onViewChange };
      surface.configure(options);
      const target = present.mock.calls.at(-1)?.[0]?.targets[0];
      if (!target) throw new Error("Missing control");
      switch (reason) {
        case "playing":
          Object.assign(video, { paused: false });
          video.dispatchEvent(new Event("play"));
          break;
        case "ended":
          Object.assign(video, { ended: true });
          break;
        case "new-frame":
          surface.frame(video, focus.seconds + 1, tick);
          break;
        case "clear":
          surface.clear();
          break;
        case "unmount":
          surface.dispose();
          break;
        case "lens":
          surface.configure({ ...options, lens: [1, 22, 1] });
          break;
        case "source":
          video.src = "blob:another";
          break;
        case "raw":
          surface.frame(video, focus.seconds, null, true);
          break;
        case "off":
          surface.configure({ ...options, overlay: false });
          break;
        case "focus":
          surface.configure({ ...options, focus });
          break;
        case "disabled":
          surface.configure({ ...options, onViewChange: undefined });
          break;
      }
      expect(surface.selectPano(target), reason).toBe(false);
      expect(onViewChange).not.toHaveBeenCalled();
      expect(onFollowChange).not.toHaveBeenCalled();
      if (reason !== "unmount") surface.dispose();
    }
  });

  it("selects a visible uncalibrated box, marks only that contact and resets on demand", () => {
    const {
      surface,
      ctx,
      video,
      onFollowChange,
      onManualChange,
      announce,
      tap,
    } = controls();
    ctx.ellipse.mockClear();
    tap();
    expect(onFollowChange.mock.calls).toEqual([[true]]);
    expect(announce).toHaveBeenLastCalledWith("Following mark");
    expect(ctx.ellipse).toHaveBeenCalledTimes(2);
    expect(onManualChange).not.toHaveBeenCalled();
    const next: ReplaySpot = [...spot];
    next[1] += 15;
    surface.frame(video, focus.seconds + 0.2, [0, 18, 56, 0, [next]]);
    expect(onFollowChange).toHaveBeenCalledTimes(1);
    surface.reset();
    expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
    expect(announce).toHaveBeenLastCalledWith("Stopped following");
    surface.dispose();
    expect(onFollowChange).toHaveBeenCalledTimes(2);
  });

  it("keeps keyboard follow, zoom, drag, blank taps and Home independent", () => {
    const { surface, onManualChange, onFollowChange, tap, pointer } =
      controls();
    expect(surface.key("f")).toBe(true);
    surface.key("f", true);
    expect(onFollowChange.mock.calls).toEqual([[true]]);
    surface.key("F");
    tap(100);
    expect(onManualChange.mock.calls).toEqual([[true]]);
    surface.key("Home");
    surface.zoom(1);
    tap();
    expect(onManualChange.mock.calls).toEqual([
      [true],
      [false],
      [true],
      [false],
    ]);
    surface.zoom(-1);
    surface.reset();
    tap();
    surface.down(pointer("pointerdown"));
    surface.move(pointer("pointermove", 235));
    surface.up(pointer("pointerup", 235));
    expect(onManualChange).toHaveBeenLastCalledWith(true);
    expect(onFollowChange.mock.calls).toEqual([
      [true],
      [false],
      [true],
      [false],
      [true],
      [false],
    ]);
    surface.dispose();
  });

  it("leaves one finger to the page until two have taken hold of the picture", () => {
    const { surface, onManualChange, pointer } = controls();
    const finger = (type: string, x: number, id = 1) =>
      ({ ...pointer(type, x, id), pointerType: "touch" }) as PointerEvent;
    surface.down(finger("pointerdown", 100));
    surface.move(finger("pointermove", 40));
    surface.up(finger("pointerup", 40));
    surface.down(finger("pointerdown", 100));
    surface.up(finger("pointerup", 100));
    expect(onManualChange).not.toHaveBeenCalled();
    surface.down(finger("pointerdown", 280));
    surface.down(finger("pointerdown", 360, 2));
    surface.move(finger("pointermove", 440, 2));
    surface.up(finger("pointerup", 280));
    surface.up(finger("pointerup", 440, 2));
    expect(onManualChange.mock.calls).toEqual([[true]]);
    const held = surface.held();
    surface.down(finger("pointerdown", 320));
    surface.move(finger("pointermove", 235));
    surface.up(finger("pointerup", 235));
    expect(surface.held()).not.toEqual(held);
    surface.reset();
    expect(surface.held()).toBeUndefined();
    surface.dispose();
  });

  /** A picture as an older visit left it, wired as the desk wires it. */
  function olderVisit() {
    const { surface, onManualChange } = controls();
    const framing = olderFraming(() => surface.reset());
    onManualChange.mockImplementation(framing.aimed);
    surface.zoom(1);
    const pose = surface.held();
    if (!pose) throw new Error("not held");
    surface.reset();
    surface.hold(pose);
    framing.kept();
    return { surface, framing, pose };
  }

  it("puts an older visit's framing away at the next play, once", () => {
    const { surface, framing } = olderVisit();
    framing.unhold();
    expect(surface.held()).toBeUndefined();
    surface.zoom(1);
    framing.unhold();
    expect(surface.held()).toBeDefined();
    surface.dispose();
  });

  it("keeps a pinch made after the older framing was put back", () => {
    const { surface, framing } = olderVisit();
    surface.reset();
    surface.zoom(1);
    framing.unhold();
    expect(surface.held()).toBeDefined();
    surface.dispose();
  });

  it("keeps a framing brought back within the same play", () => {
    const { surface, framing, pose } = olderVisit();
    surface.reset();
    surface.hold(pose);
    framing.unhold();
    expect(surface.held()).toBeDefined();
    surface.dispose();
  });

  it.each([1, -1])(
    "retains side %i across neutral marks and stops on the first contradiction",
    (side) => {
      const { surface, video, ctx, onFollowChange } = controls();
      surface.frame(video, 0, sighting(side));
      surface.key("F");
      Object.assign(video, { paused: false });
      ctx.ellipse.mockClear();
      surface.frame(video, 0.2, sighting(0));
      expect(ctx.ellipse).toHaveBeenCalledTimes(2);
      expect(onFollowChange.mock.calls).toEqual([[true]]);
      surface.frame(video, 0.4, sighting(-side));
      expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
      surface.frame(video, 0.6, sighting(side));
      expect(onFollowChange).toHaveBeenCalledTimes(2);
      surface.dispose();
    },
  );

  it("rejects a side exchange under a finger, even when the original side returns", () => {
    for (const side of [1, -1]) {
      const { surface, video, pointer, onFollowChange, onManualChange } =
        controls();
      surface.frame(video, 0, sighting(side));
      surface.down(pointer("pointerdown"));
      surface.frame(video, 0.2, sighting(0));
      surface.frame(video, 0.4, sighting(0));
      surface.frame(video, 0.6, sighting(-side));
      surface.frame(video, 0.8, sighting(0));
      surface.frame(video, 1, sighting(side));
      surface.up(pointer("pointerup"));
      expect(onFollowChange).not.toHaveBeenCalled();
      expect(onManualChange).not.toHaveBeenCalled();
      surface.dispose();
    }
  });

  it("hands the side learned during a press to the active follow on a neutral release", () => {
    const { surface, video, pointer, onFollowChange, ctx } = controls();
    surface.frame(video, 0, sighting(0));
    surface.down(pointer("pointerdown"));
    surface.frame(video, 0.2, sighting(-1));
    surface.frame(video, 0.4, sighting(0));
    surface.up(pointer("pointerup"));
    for (let i = 3; i <= 25; i++) {
      ctx.ellipse.mockClear();
      surface.frame(video, i / 5, sighting(0));
      expect(ctx.ellipse).toHaveBeenCalledTimes(2);
    }
    expect(onFollowChange.mock.calls).toEqual([[true]]);
    surface.frame(video, 5.2, sighting(1));
    expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
    surface.dispose();
  });

  it("cannot restart a contradicted follow by pressing its mark while the side is neutral", () => {
    const { surface, video, pointer, onFollowChange, tap } = controls();
    surface.frame(video, 0, sighting(-1));
    Object.assign(video, { paused: false });
    tap();
    surface.frame(video, 0.1, sighting(0));
    surface.down(pointer("pointerdown"));
    surface.frame(video, 0.2, sighting(1));
    expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
    surface.up(pointer("pointerup"));
    expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
    tap();
    expect(onFollowChange.mock.calls).toEqual([[true], [false], [true]]);
    surface.dispose();
  });

  it("keeps separate sides while switching to another skater under a finger", () => {
    const { surface, video, ctx, pointer, tap, onFollowChange } = controls();
    const show = (at: number, side: number) => {
      const other: ReplaySpot = [...spot];
      other[0]++;
      other[1] += 180;
      other[8] = side;
      ctx.ellipse.mockClear();
      surface.frame(video, at, [0, 18, 56, 80, [spot, other]]);
    };
    show(0, 1);
    tap();
    show(0.2, 1);
    // Only the followed player is ringed; this is where the camera puts the
    // other one.
    const [x, y] = [971.34, 448.24];
    surface.down(pointer("pointerdown", x / 2, 1, y / 2));
    show(0.4, 0);
    surface.up(pointer("pointerup", x / 2, 1, y / 2));
    show(0.6, 1);
    expect(onFollowChange.mock.calls).toEqual([[true]]);
    show(0.8, 0);
    show(1, -1);
    expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
    surface.dispose();
  });

  it("never selects after a cancellation, pinch, lost sighting or ambiguous replacement during a tap", () => {
    const { surface, video, onManualChange, onFollowChange, pointer, tap } =
      controls();
    surface.down(pointer("pointerdown"));
    surface.up(pointer("pointercancel"));
    surface.down(pointer("pointerdown"));
    surface.down(pointer("pointerdown", 360, 2));
    surface.up(pointer("pointerup", 360, 2));
    surface.up(pointer("pointerup"));
    surface.down(pointer("pointerdown"));
    surface.frame(video, focus.seconds + 0.1, [0, 18, 56, 90, null]);
    surface.frame(video, focus.seconds + 0.2, tick);
    surface.up(pointer("pointerup"));
    const rival: ReplaySpot = [...spot];
    rival[0]++;
    surface.frame(video, focus.seconds + 0.3, [0, 18, 56, 90, [spot, rival]]);
    tap();
    expect(onFollowChange).not.toHaveBeenCalled();
    expect(onManualChange).not.toHaveBeenCalled();
    surface.dispose();
  });

  it("does not start a follow if the displayed decoder changed sources under a finger", () => {
    const { surface, video, onFollowChange, pointer, ctx } = controls();
    surface.down(pointer("pointerdown"));
    video.src = "blob:replaced";
    ctx.clearRect.mockClear();
    surface.up(pointer("pointerup"));
    expect(onFollowChange).not.toHaveBeenCalled();
    expect(ctx.clearRect).toHaveBeenCalled();
    expect(surface.key("f")).toBe(false);
    surface.dispose();
  });

  it("expires once in game time even when every sample remains valid", () => {
    const { surface, video, tap, onFollowChange } = controls();
    Object.assign(video, { paused: false });
    tap();
    for (let i = 1; i < 40; i++)
      surface.frame(video, focus.seconds + i / 5, tick);
    expect(onFollowChange.mock.calls).toEqual([[true]]);
    surface.frame(video, focus.seconds + 8, tick);
    surface.frame(video, focus.seconds + 8.1, tick);
    expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
    surface.dispose();
  });

  it("keeps freeze-frame labels first and never follows in Pano or with markings off", () => {
    const { surface, settings, ctx, tap, onFollowChange } = controls();
    tap();
    surface.configure({ ...settings, focus });
    expect(ctx.fillText).toHaveBeenCalledWith(
      "1",
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
    );
    expect(surface.key("F")).toBe(false);
    tap();
    surface.configure({ ...settings, pano: true });
    expect(surface.key("F")).toBe(false);
    tap();
    surface.configure({ ...settings, overlay: false });
    expect(surface.key("F")).toBe(false);
    tap();
    expect(onFollowChange.mock.calls).toEqual([[true], [false]]);
    surface.dispose();
  });

  it("reframes a teaching step on every selection and leaves later gestures alone", () => {
    const { surface, video, ctx, settings, onManualChange } = controls();
    const right: ReplayTick = [45, 0, 48, 100, []];
    const left = { seconds: 12.5, marks: [{ x: 959.5, y: 959.5 }] };
    const options = {
      ...settings,
      lens: [0, 0, 0] as ReplayLens,
      onViewChange: vi.fn(),
    };
    surface.configure(options);
    surface.frame(video, 11, right);
    surface.key("ArrowRight");
    const deck = {
      pause: vi.fn(),
      seek: vi.fn((seconds: number) => surface.frame(video, seconds, right)),
    };
    const select = () => {
      ctx.fillText.mockClear();
      freezeStep(deck, surface, left.seconds);
      surface.configure({ ...options, focus: left });
      expect(ctx.fillText).toHaveBeenCalledWith(
        "1",
        expect.any(Number),
        expect.any(Number),
        expect.any(Number),
      );
      expect(onManualChange).toHaveBeenLastCalledWith(false);
    };
    select();
    for (let i = 0; i < 7; i++) surface.key("ArrowRight");
    ctx.fillText.mockClear();
    surface.configure({ ...options, focus: { ...left } });
    surface.frame(video, left.seconds, right);
    expect(ctx.fillText).not.toHaveBeenCalled();
    expect(onManualChange).toHaveBeenLastCalledWith(true);
    select();
    expect(deck.pause).toHaveBeenCalledTimes(2);
    expect(deck.seek.mock.calls).toEqual([[left.seconds], [left.seconds]]);
    expect(options.onViewChange).not.toHaveBeenCalled();
    expect(video.currentTime).toBe(4.25);
    surface.dispose();
  });

  it("forgets the track on cuts, clears, seeks, source changes, permission gaps and ambiguous joins", () => {
    for (const reason of [
      "clear",
      "seek",
      "source",
      "decoder",
      "gap",
      "cut",
      "missing",
      "overlap",
      "pano",
      "overlay",
      "unmount",
    ]) {
      const { surface, video, settings, onFollowChange, tap } = controls();
      tap();
      const at = focus.seconds + 0.1;
      const other: ReplaySpot = [...spot];
      other[0]++;
      const broken: ReplaySpot = [...spot];
      broken[9] = 0;
      switch (reason) {
        case "clear":
          surface.clear();
          break;
        case "seek":
          surface.frame(video, at - 0.2, tick);
          break;
        case "source":
          video.src = "blob:other";
          Object.assign(video, { currentSrc: video.src });
          surface.frame(video, at, tick);
          break;
        case "decoder":
          surface.frame(Object.assign(new EventTarget(), frame()), at, tick);
          break;
        case "gap":
          surface.frame(video, at + 0.4, tick);
          break;
        case "cut":
          surface.frame(video, at, [0, 18, 56, 100, [broken]]);
          break;
        case "missing":
          surface.frame(video, at, [0, 18, 56, 100, null]);
          break;
        case "overlap":
          surface.frame(video, at, [0, 18, 56, 100, [spot, other]]);
          break;
        case "pano":
          surface.configure({ ...settings, pano: true });
          break;
        case "overlay":
          surface.configure({ ...settings, overlay: false });
          break;
        case "unmount":
          surface.dispose();
          break;
      }
      expect(onFollowChange.mock.calls, reason).toEqual([[true], [false]]);
      if (reason !== "unmount") {
        surface.configure(settings);
        surface.frame(video, at + 0.5, tick);
        expect(onFollowChange, reason).toHaveBeenCalledTimes(2);
        surface.dispose();
      }
    }
  });
});
