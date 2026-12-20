import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ReplayLens,
  ReplaySpot,
  ReplayTick,
} from "../../../../src/team/coaching/replay-format";
import { mountSurface } from "./surface";

vi.mock("./lens", async (original) => ({
  ...(await original<typeof import("./lens")>()),
  videoMesh: () => ({
    upload: () => true,
    draw() {},
    clear() {},
    dispose() {},
  }),
}));

const times = new WeakMap<ReplaySpot[], number>();
vi.mock("./deck", async (original) => ({
  ...(await original<typeof import("./deck")>()),
  observationUs: (spots: ReplaySpot[]) => times.get(spots),
}));

function tick(
  i: number,
  { id = 7, quality = 2, previous = 1, next = 1, at = i * 200_000 } = {},
): ReplayTick {
  const spots: ReplaySpot[] = [
    [
      id,
      1920 + i * 35,
      960,
      60,
      120,
      null,
      null,
      quality,
      0,
      previous === 1 ? 1 : 0,
      0,
      0,
      previous,
      next,
      null,
    ],
  ];
  times.set(spots, at);
  return [0, 18, 56, 80, spots];
}

function decoder(src = "blob:replay") {
  return Object.assign(new EventTarget(), {
    videoWidth: 3840,
    videoHeight: 1920,
    readyState: 4,
    currentTime: 0,
    paused: true,
    seeking: false,
    src,
    currentSrc: src,
  }) as HTMLVideoElement;
}

function start(skateLine?: boolean, first = tick(0)) {
  vi.stubGlobal("window", {
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: true }),
  });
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
  const ctx = {
    canvas: { width: 960, height: 540 },
    clip: vi.fn(),
    clearRect: vi.fn(),
    lineTo() {},
    globalAlpha: 1,
    keyline: vi.fn(),
    restore() {
      this.globalAlpha = 1;
    },
    stroke() {
      if (this.globalAlpha < 1) this.keyline();
    },
    ellipse: vi.fn(),
    moveTo() {},
    rect() {},
    translate() {},
    save() {},
    beginPath() {},
  };
  const canvas = () =>
    Object.assign(new EventTarget(), {
      clientWidth: 960,
      clientHeight: 540,
      getContext: () => ctx,
    }) as unknown as HTMLCanvasElement;
  const surface = mountSurface(canvas(), canvas(), vi.fn());
  if (!surface) throw new Error("Missing test canvas");
  const lens: ReplayLens = [0, 18, 0];
  const onFollowChange = vi.fn();
  const settings = { lens, overlay: true, skateLine, onFollowChange };
  const video = decoder();
  surface.configure(settings);
  surface.frame(video, 0, first);
  surface.key("f");
  expect(onFollowChange).toHaveBeenCalledWith(true);
  const reset = () => {
    ctx.clearRect.mockClear();
    ctx.keyline.mockClear();
    ctx.ellipse.mockClear();
    ctx.clip.mockClear();
  };
  reset();
  return { surface, ctx, video, settings, reset };
}

describe("skate line on the replay surface", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("toggles over the paused picture without resetting follow or advancing a sample", () => {
    const { surface, ctx, video, settings, reset } = start();
    const second = tick(1);
    surface.frame(video, 0.2, second);
    expect(ctx.keyline).not.toHaveBeenCalled();
    reset();
    surface.configure({ ...settings, skateLine: true });
    expect(ctx.clip).toHaveBeenCalledWith("evenodd");
    expect(ctx.keyline).toHaveBeenCalledTimes(2);
    expect(ctx.clearRect).toHaveBeenCalledBefore(ctx.keyline);
    reset();
    surface.frame(video, 0.25, second);
    expect(ctx.keyline).toHaveBeenCalledTimes(2);
    reset();
    surface.configure(settings);
    expect(ctx.clearRect).toHaveBeenCalledOnce();
    expect(ctx.keyline).not.toHaveBeenCalled();
    expect(settings.onFollowChange.mock.calls).toEqual([[true]]);
    surface.dispose();
  });

  it.each([false, true])(
    "keeps only continuous measured steps across a joined part, delayed=%s",
    (delayed) => {
      const { surface, ctx, video, reset } = start(true);
      surface.frame(video, 0.2, tick(1));
      expect(ctx.keyline).toHaveBeenCalledTimes(2);
      reset();
      if (delayed) {
        surface.clear(true);
        expect(ctx.clearRect).toHaveBeenCalledOnce();
        expect(ctx.keyline).not.toHaveBeenCalled();
      }
      surface.frame(decoder("blob:next"), 0.809, tick(4), false, true, [
        tick(2),
        tick(3),
      ]);
      expect(ctx.keyline).toHaveBeenCalledTimes(8);
      // Only the clip mask and the two current rings. No ghost markers.
      expect(ctx.ellipse).toHaveBeenCalledTimes(3);
      surface.dispose();
    },
  );

  it("drops the line during a declared absence and starts a fresh path only on new direct measurements", () => {
    const { surface, ctx, video, reset, settings } = start(true);
    surface.frame(video, 0.2, tick(1, { next: 2 }));
    expect(ctx.keyline).toHaveBeenCalledTimes(2);
    reset();
    surface.frame(video, 0.4, tick(2, { id: 8 }));
    surface.frame(video, 0.6, tick(3, { previous: 2 }));
    surface.frame(video, 0.8, tick(4));
    expect(ctx.keyline).not.toHaveBeenCalled();
    surface.frame(video, 1, tick(5));
    expect(ctx.keyline).toHaveBeenCalledTimes(2);
    expect(settings.onFollowChange.mock.calls).toEqual([[true]]);
    surface.dispose();
  });

  it("does not reuse the path on a new selection of the same mark", () => {
    const { surface, ctx, video, reset } = start(true);
    surface.frame(video, 0.2, tick(1));
    expect(ctx.keyline).toHaveBeenCalledTimes(2);
    reset();
    surface.key("f");
    surface.key("f");
    expect(ctx.keyline).not.toHaveBeenCalled();
    surface.frame(video, 0.4, tick(2));
    expect(ctx.keyline).toHaveBeenCalledTimes(2);
    surface.dispose();
  });

  it("never derives time from the display when Deck lacks a measurement clock", () => {
    const unstamped = (i: number) => {
      const row = tick(i);
      if (row[4]) times.delete(row[4]);
      return row;
    };
    const { surface, ctx, video, settings } = start(true, unstamped(0));
    surface.frame(video, 0.2, unstamped(1));
    surface.frame(video, 0.4, unstamped(2));
    expect(settings.onFollowChange.mock.calls).toEqual([[true]]);
    expect(ctx.keyline).not.toHaveBeenCalled();
    surface.dispose();
  });

  it("starts again after a visible weak measurement, even with the same ID", () => {
    const { surface, ctx, video, reset, settings } = start(true);
    surface.frame(video, 0.2, tick(1));
    expect(ctx.keyline).toHaveBeenCalledTimes(2);
    reset();
    surface.frame(video, 0.4, tick(2, { quality: 1 }));
    expect(ctx.clearRect).toHaveBeenCalled();
    surface.frame(video, 0.6, tick(3));
    expect(ctx.keyline).not.toHaveBeenCalled();
    surface.frame(video, 0.8, tick(4));
    expect(ctx.keyline).toHaveBeenCalledTimes(2);
    expect(settings.onFollowChange.mock.calls).toEqual([[true]]);
    surface.dispose();
  });

  it.each(["weak", "missing", "wrong clock", "wrong track", "unknown"])(
    "never bridges a skipped %s observation",
    (kind) => {
      const { surface, ctx, video, reset } = start(true);
      surface.frame(video, 0.2, tick(1, { next: kind === "missing" ? 2 : 1 }));
      reset();
      const sample = tick(2, {
        quality: kind === "weak" ? 1 : 2,
        id: kind === "missing" || kind === "wrong track" ? 8 : 7,
        at: kind === "wrong clock" ? 200_000 : 400_000,
      });
      if (kind === "unknown") sample[4] = null;
      surface.frame(
        video,
        0.6,
        tick(3, { previous: kind === "missing" ? 2 : 1 }),
        false,
        false,
        [sample],
      );
      expect(ctx.clearRect).toHaveBeenCalled();
      expect(ctx.keyline).not.toHaveBeenCalled();
      surface.dispose();
    },
  );

  it.each([
    "seek",
    "denied",
    "pano",
    "plain",
    "unmarked",
    "unjoined",
    "reset",
    "decoder",
    "zoom",
    "dispose",
  ])("erases the last path on %s", (kind) => {
    const { surface, ctx, video, reset, settings } = start(true);
    surface.frame(video, 0.2, tick(1));
    expect(ctx.keyline).toHaveBeenCalledTimes(2);
    reset();
    switch (kind) {
      case "seek":
        surface.clear();
        break;
      case "denied":
        surface.clear(true);
        surface.clear();
        break;
      case "pano":
        surface.configure({ ...settings, pano: true });
        break;
      case "plain":
        surface.frame(video, 0.4, null, true);
        break;
      case "unmarked":
        surface.configure({ ...settings, overlay: false });
        break;
      case "unjoined":
        surface.frame(decoder("blob:other"), 0.4, tick(2));
        break;
      case "reset":
        surface.reset();
        break;
      case "decoder":
        Object.assign(video, { error: {} });
        surface.frame(video, 0.4, tick(2));
        break;
      case "zoom":
        surface.zoom(1);
        break;
      case "dispose":
        surface.dispose();
        break;
    }
    expect(ctx.clearRect).toHaveBeenCalled();
    expect(ctx.keyline).not.toHaveBeenCalled();
    if (kind !== "dispose") {
      surface.configure(settings);
      const next = decoder("blob:fresh");
      surface.frame(next, 0.4, tick(2), false, true);
      expect(ctx.keyline).not.toHaveBeenCalled();
      surface.frame(next, 0.6, tick(3));
      expect(ctx.keyline).not.toHaveBeenCalled();
      surface.dispose();
    }
  });
});
