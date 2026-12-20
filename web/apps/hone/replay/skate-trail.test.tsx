import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ReplayLens,
  ReplaySpot,
  ReplayTick,
} from "../../../../src/team/coaching/replay-format";
import { mountSurface } from "./surface";

const { draw } = vi.hoisted(() => ({ draw: vi.fn() }));
vi.mock("./lens", async (original) => ({
  ...(await original<typeof import("./lens")>()),
  videoMesh: () => ({
    upload: () => true,
    draw,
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

function start(skateLine?: boolean, first = tick(0), own = false) {
  draw.mockClear();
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
    arc() {},
    arcTo() {},
    scale() {},
    fill() {},
    fillText() {},
    closePath() {},
    measureText() {
      return { width: 24 };
    },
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
  const settings = {
    lens,
    overlay: true,
    skateLine,
    onFollowChange,
    onSearching: vi.fn(),
    onJerseyPick: own ? vi.fn() : undefined,
  };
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

function skater(
  i: number,
  id = 7,
  color = 14,
  number = 85,
  previous = 1,
  next = 1,
) {
  const t = tick(i, { id, previous, next });
  const spot = t[4]?.[0];
  if (spot?.length !== 15) throw Error("Missing measurement");
  spot[8] = color;
  spot[14] = number;
  return t;
}
describe("following a sweater beyond one local track", () => {
  afterEach(() => vi.unstubAllGlobals());
  const pose = () => draw.mock.calls.at(-1)?.[0]?.pose;
  it("holds the close camera across an unlinked restart and draws only the new line after the same print is confirmed", () => {
    const { surface, ctx, video, settings, reset } = start(
      true,
      skater(0),
      true,
    );
    surface.frame(video, 0.2, skater(1, 7, 14, 85, 1, 0));
    const close = pose();
    expect(close[2]).toBeLessThan(40);
    reset();
    surface.frame(video, 0.4, skater(2, 19, 14, 85, 0));
    expect(pose()).toEqual(close);
    expect(settings.onSearching).toHaveBeenCalledWith(1485);
    expect(ctx.keyline).not.toHaveBeenCalled();
    const first = skater(3, 19);
    surface.frame(video, 0.6, first);
    surface.frame(video, 0.65, first);
    surface.frame(video, 0.8, skater(4, 19));
    expect(pose()).toEqual(close);
    expect(ctx.keyline).not.toHaveBeenCalled();
    surface.frame(video, 1, skater(5, 19));
    expect(pose()).not.toEqual(close);
    expect(pose()[2]).toBeLessThan(40);
    expect(settings.onFollowChange.mock.calls).toEqual([[true]]);
    expect(settings.onSearching.mock.calls).toEqual([[1485], [undefined]]);
    expect(ctx.keyline).toHaveBeenCalledTimes(4);
    expect(settings.onJerseyPick).toHaveBeenLastCalledWith(1485, 19);
    surface.dispose();
  });
  it("keeps Blue #85 past eight seconds with Light blue and Purple #85 in between", () => {
    const { surface, settings, video } = start(
      true,
      skater(0, 7, 9, 85, 1, 0),
      true,
    );
    const close = pose();
    for (let i = 1; i <= 63; i++) {
      const row =
        i <= 60
          ? skater(i, i <= 30 ? 3 : 6, i <= 30 ? 14 : 11)
          : skater(i, 21, 9);
      const spot = row[4]?.[0];
      if (!spot) throw Error("Missing mark");
      spot[1] = 2200;
      surface.frame(video, i / 5, row);
      if (i < 63) expect(pose()).toEqual(close);
    }
    expect(pose()).not.toEqual(close);
    expect(settings.onFollowChange.mock.calls).toEqual([[true]]);
    expect(settings.onSearching.mock.calls).toEqual([[985], [undefined]]);
    expect(settings.onJerseyPick?.mock.calls).toEqual([
      [985, 7],
      [985, 21],
    ]);
    surface.dispose();
  });
  it("does not report a recovered jersey if the new frame cannot be drawn", () => {
    const { surface, settings, video } = start(
      true,
      skater(0, 7, 14, 85, 1, 0),
      true,
    );
    surface.frame(video, 0.2, skater(1, 18));
    surface.frame(video, 0.4, skater(2, 18));
    draw.mockImplementationOnce(() => {
      throw Error("Display lost");
    });
    surface.frame(video, 0.6, skater(3, 18));
    expect(settings.onJerseyPick).toHaveBeenCalledTimes(1);
    expect(settings.onFollowChange).toHaveBeenLastCalledWith(false);
    surface.dispose();
  });
  it.each([
    "Purple",
    "Blue",
    "colorless",
    "other number",
    "same print twice",
    "unknown rival",
    "weak",
    "different IDs",
    "no links",
  ])("does not chase %s after losing Light blue #85", (kind) => {
    const { surface, settings, video, ctx, reset } = start(
      true,
      skater(0, 7, 14, 85, 1, 0),
      true,
    );
    const close = pose();
    reset();
    for (let i = 1; i < 9; i++) {
      const color =
        kind === "Purple"
          ? 11
          : kind === "Blue"
            ? 9
            : kind === "colorless"
              ? 0
              : 14;
      const t = skater(
        i,
        kind === "different IDs" ? 100 + i : 21,
        color,
        kind === "other number" ? 0 : 85,
        kind === "no links" ? 0 : 1,
      );
      const spot = t[4]?.[0];
      if (spot?.length !== 15) throw Error("No spot");
      if (kind === "weak") spot[7] = 1;
      if (kind === "same print twice" || kind === "unknown rival") {
        const twin: ReplaySpot = [...spot];
        twin[0] = 45;
        twin[1] += 300;
        if (kind === "unknown rival") twin[8] = 0;
        t[4]?.push(twin);
      }
      surface.frame(video, i / 5, t);
      expect(pose()).toEqual(close);
    }
    expect(settings.onSearching.mock.calls).toEqual([[1485]]);
    expect(settings.onJerseyPick).toHaveBeenCalledTimes(1);
    expect(ctx.keyline).not.toHaveBeenCalled();
    surface.dispose();
  });

  it.each([
    "seek",
    "unmapped",
    "disable",
    "pano",
    "source",
    "stop",
    "rewind",
    "manual",
    "plain",
    "mistimed",
    "cut",
  ])("cancels a pending return on %s", (kind) => {
    const { surface, settings, video, ctx, reset } = start(
      true,
      skater(0, 7, 14, 85, 1, 0),
      true,
    );
    surface.frame(video, 0.2, skater(1, 21));
    surface.frame(video, 0.4, skater(2, 21));
    expect(settings.onSearching).toHaveBeenCalledWith(1485);
    reset();
    if (kind === "seek") surface.clear();
    if (kind === "unmapped") surface.frame(video, 0.5, [0, 18, 56, 80, null]);
    if (kind === "disable") surface.configure({ ...settings, overlay: false });
    if (kind === "pano") surface.configure({ ...settings, pano: true });
    if (kind === "source")
      surface.frame(decoder("blob:new"), 0.5, skater(2, 21));
    if (kind === "stop") surface.reset();
    if (kind === "rewind") surface.frame(video, 0.2, skater(1, 21));
    if (kind === "manual") surface.zoom(1);
    if (kind === "plain") surface.frame(video, 0.5, null, true);
    if (kind === "mistimed") surface.frame(video, 0.5, skater(3, 21));
    if (kind === "cut")
      surface.frame(video, 0.5, skater(2, 21), false, false, [
        [0, 18, 56, 0, null],
      ]);
    surface.configure(settings);
    for (let i = 3; i <= 7; i++) surface.frame(video, i / 5, skater(i, 21));
    expect(settings.onSearching.mock.calls).toEqual([[1485], [undefined]]);
    expect(settings.onFollowChange.mock.calls).toEqual([[true], [false]]);
    expect(ctx.keyline).not.toHaveBeenCalled();
    surface.dispose();
  });
  it("holds a tapped anonymous player without adopting a later jersey", () => {
    const { surface, settings, video, ctx, reset } = start(
      true,
      tick(0, { next: 0 }),
      true,
    );
    const close = pose();
    reset();
    for (let i = 1; i <= 5; i++) surface.frame(video, i / 5, skater(i, 88));
    expect(pose()).toEqual(close);
    expect(settings.onSearching.mock.calls).toEqual([[null]]);
    expect(settings.onJerseyPick).toHaveBeenCalledTimes(1);
    expect(ctx.keyline).not.toHaveBeenCalled();
    surface.dispose();
  });
  it.each([false, true])(
    "keeps #0 selected across a natural part change, delayed=%s",
    (delayed) => {
      const { surface, settings, video, ctx, reset } = start(
        true,
        skater(0, 7, 9, 0, 1, 0),
        true,
      );
      const next = decoder("blob:next");
      surface.frame(video, 0.2, skater(1, 18, 11, 0));
      if (delayed) surface.clear(true);
      reset();
      for (let i = 2; i <= 4; i++)
        surface.frame(next, i / 5, skater(i, 32, 9, 0), false, i === 2);
      expect(settings.onJerseyPick).toHaveBeenLastCalledWith(900, 32);
      expect(ctx.keyline).toHaveBeenCalledTimes(4);
      surface.dispose();
    },
  );
});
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
