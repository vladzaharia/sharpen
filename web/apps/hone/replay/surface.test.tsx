import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ReplayLens,
  ReplaySpot,
  ReplayTick,
} from "../../../../src/team/coaching/replay-format";
import { camera, focusCamera } from "./lens";
import { freezeStep } from "./player";
import {
  contact,
  labels,
  mountSurface,
  onPresented,
  pausedMarks,
  ReplaySurface,
  replayFrameAllowed,
} from "./surface";

vi.mock("./surface.css?url", () => ({ default: "/surface.css" }));
vi.mock("./lens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lens")>()),
  videoMesh: () => ({
    upload: () => true,
    draw: vi.fn(),
    clear: vi.fn(),
    dispose: vi.fn(),
  }),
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
      const angle = focusCamera(manual, marks, true);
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
    // The single outline is drawn before the two rings of the active mark.
    const [x, y] = ctx.ellipse.mock.calls[0] ?? [];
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
