import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ReplayLens,
  ReplaySpot,
  ReplayTick,
} from "../../../../src/team/coaching/replay-format";
import type { SkatingRead } from "../../../../src/team/coaching/study-skating";
import type { ReplayReturn } from "../data";
import { reviewedRoute } from "./route-open";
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

function setup(skateLine?: boolean, own = false, reduced = true) {
  draw.mockClear();
  vi.stubGlobal("window", {
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: reduced }),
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
  const reset = () => {
    ctx.clearRect.mockClear();
    ctx.keyline.mockClear();
    ctx.ellipse.mockClear();
    ctx.clip.mockClear();
  };
  return { surface, ctx, video, settings, reset };
}

function start(
  skateLine?: boolean,
  first = tick(0),
  own = false,
  reduced = true,
) {
  const panel = setup(skateLine, own, reduced);
  const { surface, settings, video, reset } = panel;
  surface.configure(settings);
  surface.frame(video, 0, first);
  surface.key("f");
  expect(settings.onFollowChange).toHaveBeenCalledWith(true);
  reset();
  return panel;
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
describe("opening a skating example from review", () => {
  afterEach(() => vi.unstubAllGlobals());
  const opening: SkatingRead = {
    number: 0,
    color: 14,
    shift: 1,
    move: "inside",
    at: 0,
    end: 2,
    line: Array.from({ length: 11 }, (_, i) => [10 + i, 310 - 20 * i]),
  };
  function sample(i: number, color = 14, number = 0) {
    const row = skater(i, 7, color, number);
    const spot = row[4]?.[0];
    if (!spot) throw Error("Missing mark");
    spot[5] = 10 + i;
    spot[6] = 310 - 20 * i;
    return row;
  }
  it("requires a fresh coaching link and a current, matching jersey, date and shift", () => {
    const game = "2030-01-06";
    const chart = {
      mode: "line",
      marks: true,
      trail: true,
      selection: 1400,
      followRoute: true,
    } as const;
    const bookmark = { game, at: 0, shift: 0, chart };
    const read = (
      change: Partial<ReplayReturn>,
      routes: SkatingRead[] = [opening],
    ) =>
      reviewedRoute(
        { date: game, routes },
        "0",
        { ...bookmark, ...change },
        0,
        0,
        { start: 0, end: 4 },
      );
    expect(read({})).toBe(opening);
    expect(read({}, [])).toBeUndefined();
    for (const change of [
      { game: "2030-01-07" },
      { paused: true },
      { at: 1 },
      { shift: 1 },
      { chart: null },
      { chart: { ...chart, followRoute: undefined } },
      { chart: { ...chart, selection: 900 } },
    ] as const)
      expect(read(change)).toBeUndefined();
    for (const change of [
      { number: 7 },
      { color: 9 },
      { shift: 2 },
      { end: 4 },
      { at: 1 },
    ])
      expect(read({}, [{ ...opening, ...change }])).toBeUndefined();
  });

  it("starts Follow and Trail, carries them across parts and honors Stop", () => {
    const { surface, settings, ctx, video } = setup(true, true);
    surface.configure({ ...settings, opening });
    surface.frame(video, 0, sample(0));
    expect(settings.onJerseyPick).toHaveBeenCalledWith(1400, 7);
    expect(settings.onFollowChange).toHaveBeenCalledWith(true);
    const next = decoder("blob:next");
    surface.clear(true);
    surface.frame(next, 0.2, sample(1), false, true);
    surface.frame(next, 0.4, sample(2));
    expect(ctx.keyline).toHaveBeenCalled();
    expect(settings.onFollowChange).toHaveBeenLastCalledWith(true);
    surface.reset();
    surface.frame(next, 0.6, sample(3));
    expect(settings.onJerseyPick).toHaveBeenCalledTimes(1);
    expect(settings.onFollowChange).toHaveBeenLastCalledWith(false);
    surface.dispose();
  });

  it("can wait for a clear mark but never picks by digits or proximity", () => {
    const { surface, settings, video } = setup(true, true);
    surface.configure({ ...settings, opening });
    const first = sample(0);
    const other = skater(0, 4, 14, 0)[4]?.[0];
    if (!other) throw Error("Missing duplicate");
    other[1] += 900;
    first[4]?.push(other);
    surface.frame(video, 0, first);
    surface.frame(video, 0.2, sample(1, 9));
    surface.frame(video, 0.4, sample(2, 14, 7));
    const off = sample(3);
    const spot = off[4]?.[0];
    if (spot) spot[5] = 80;
    surface.frame(video, 0.6, off);
    expect(settings.onJerseyPick).not.toHaveBeenCalled();
    surface.frame(video, 0.8, sample(4));
    expect(settings.onJerseyPick).toHaveBeenCalledWith(1400, 7);
    surface.dispose();
  });

  it.each([
    "late",
    "future",
    "stale",
    "unmeasured",
    "pan",
    "seek",
    "pano",
    "trail",
    "clip",
  ])("declines a %s picture without overriding the viewer", (kind) => {
    const { surface, settings, video } = setup(true, kind !== "clip");
    const config = { ...settings, opening };
    surface.configure(config);
    surface.frame(video, 0, sample(0, 9));
    if (kind === "pan") surface.zoom(1);
    if (kind === "seek") surface.clear();
    if (kind === "pano") surface.configure({ ...config, pano: true });
    if (kind === "trail") surface.configure({ ...config, skateLine: false });
    surface.configure(config);
    const row = sample(kind === "late" ? 6 : 1);
    if (kind === "unmeasured" && row[4]) times.delete(row[4]);
    surface.frame(
      video,
      kind === "late"
        ? 1.2
        : kind === "stale"
          ? 0.6
          : kind === "future"
            ? 0.1
            : 0.2,
      row,
    );
    if (settings.onJerseyPick)
      expect(settings.onJerseyPick).not.toHaveBeenCalled();
    expect(settings.onFollowChange).not.toHaveBeenCalledWith(true);
    surface.dispose();
  });
});

describe("following a sweater beyond one local track", () => {
  afterEach(() => vi.unstubAllGlobals());
  const pose = () => draw.mock.calls.at(-1)?.[0]?.pose;
  const preview =
    (ticks: ReplayTick[]) => (selected: ReplayTick, horizon: number) => {
      const index = ticks.indexOf(selected);
      return ticks
        .slice(index, index + Math.ceil(horizon * 5))
        .map((tick) => ({ tick, us: times.get(tick[4] ?? []) ?? -1 }));
    };

  it.each(["direct", "fresh"] as const)(
    "moves only the lens before a %s return of #0",
    (kind) => {
      const direct = kind === "direct";
      const rows = [
        skater(0, 7, 14, 0),
        skater(1, 7, 14, 0, 1, direct ? 4 : 0),
        skater(2, 6, 11, 0),
        skater(3, 19, 14, 0),
        skater(4, 19, 14, 0),
        skater(5, direct ? 7 : 19, 14, 0, direct ? 4 : 1),
        skater(6, direct ? 7 : 19, 14, 0),
      ];
      if (direct) for (const i of [3, 4]) rows[i] = skater(i, 6, 11, 0);
      const { surface, video, reset, settings, ctx } = start(
        true,
        rows[0],
        true,
        false,
      );
      const look = preview(rows);
      Object.assign(video, { paused: false });
      let yaw = pose()[0];
      const initial = yaw;
      for (let i = 1; i <= 30; i++) {
        const t = i / 30;
        const tick = rows[Math.floor(i / 6)];
        if (!tick) throw Error("Missing sample");
        reset();
        surface.frame(video, t, tick, false, false, undefined, look);
        const angle = pose()[0];
        expect(angle).toBeGreaterThanOrEqual(yaw - 0.0001);
        expect(angle - yaw).toBeLessThan(1);
        if (t >= 0.4 && t < 1) {
          expect(ctx.ellipse).toHaveBeenCalledTimes(1);
          expect(ctx.keyline).not.toHaveBeenCalled();
          expect(settings.onJerseyPick).toHaveBeenCalledTimes(1);
        }
        if (i === 28) expect(angle - initial).toBeGreaterThan(3);
        yaw = angle;
      }
      // Reacquisition has a separate clip ellipse around its new trail.
      expect(ctx.ellipse).toHaveBeenCalledTimes(direct ? 2 : 3);
      expect(settings.onJerseyPick).toHaveBeenCalledTimes(direct ? 1 : 2);
      expect(settings.onJerseyPick).toHaveBeenLastCalledWith(
        1400,
        direct ? 7 : 19,
      );
      expect(ctx.keyline).toHaveBeenCalledTimes(direct ? 0 : 4);
      surface.dispose();
    },
  );

  it.each([
    "wrong color",
    "wrong number",
    "early",
    "no link",
    "ambiguous",
    "skipped",
    "reduced motion",
    "paused",
  ] as const)("refuses a camera bridge on %s", (kind) => {
    const direct = ["wrong color", "wrong number", "early", "no link"].includes(
      kind,
    );
    const rows = [
      skater(0, 7, 14, 85, 1, direct ? 4 : 0),
      skater(1, 6, 11),
      skater(2, 19),
      skater(3, 19),
      skater(4, 19),
    ];
    if (direct) {
      rows[2] = kind === "early" ? skater(2, 7) : skater(2, 6, 11);
      rows[3] = skater(3, 6, 11);
      rows[4] = skater(
        4,
        7,
        kind === "wrong color" ? 11 : 14,
        kind === "wrong number" ? 35 : 85,
        kind === "no link" ? 1 : 4,
      );
    }
    if (kind === "ambiguous") {
      const rival = skater(3, 20)[4]?.[0];
      if (rival) rows[3]?.[4]?.push(rival);
    }
    const { surface, video, settings } = start(
      true,
      rows[0],
      true,
      kind === "reduced motion",
    );
    const before = pose();
    Object.assign(video, { paused: kind === "paused" });
    const tick = rows[1];
    if (!tick) throw Error("Missing reading");
    surface.frame(
      video,
      0.2,
      tick,
      false,
      false,
      kind === "skipped" ? [skater(1, 8, 11)] : undefined,
      preview(rows),
    );
    expect(pose()).toEqual(before);
    expect(settings.onJerseyPick).toHaveBeenCalledTimes(1);
    surface.dispose();
  });

  it("sweeps to a return outside the frame when the next map arrived late", () => {
    const rows = Array.from({ length: 51 }, (_, i) => {
      const row =
        i === 0
          ? skater(i, 7, 14, 85, 1, 0)
          : i < 29
            ? skater(i, 9, 11)
            : skater(i, 10);
      const s = row[4]?.[0];
      if (s) s[1] = i < 29 ? 1920 : 3000;
      return row;
    });
    const { surface, video, settings } = start(true, rows[0], true, false);
    Object.assign(video, { paused: false });
    let last = pose();
    for (let n = 1; n <= 300; n++) {
      const t = n / 30,
        tick = rows[Math.floor(n / 6)];
      if (!tick) throw Error("Missing sample");
      surface.frame(video, t, tick, false, false, undefined, () => []);
      const now = pose();
      for (const j of [0, 1, 2])
        expect(Math.abs(now[j] - last[j])).toBeLessThan(1.6);
      if (t < 6.2) expect(settings.onJerseyPick).toHaveBeenCalledTimes(1);
      last = now;
    }
    expect(last[0]).toBeGreaterThan(45);
    expect(last[2]).toBeLessThan(35);
    expect(settings.onJerseyPick).toHaveBeenCalledTimes(2);
    surface.dispose();
  });

  it("opens to the play during a long search and eases into the confirmed player", () => {
    const rows = Array.from({ length: 61 }, (_, i) =>
      i === 0
        ? skater(i, 7, 14, 85, 1, 0)
        : i < 39
          ? skater(i, 9, 11)
          : skater(i, 10),
    );
    for (const [i, row] of rows.entries()) {
      const s = row[4]?.[0];
      if (s) s[1] = i === 0 ? 1920 : i < 39 ? 900 : 2200;
    }
    const { surface, video, settings, ctx, reset } = start(
      true,
      rows[0],
      true,
      false,
    );
    const look = preview(rows);
    Object.assign(video, { paused: false });
    let last = pose();
    for (let n = 1; n <= 330; n++) {
      const t = n / 30;
      const tick = rows[Math.floor(n / 6)];
      if (!tick) throw Error("Missing reading");
      reset();
      surface.frame(video, t, tick, false, false, undefined, look);
      const current = pose();
      for (const j of [0, 1, 2])
        expect(Math.abs(current[j] - last[j])).toBeLessThan(1.1);
      if (t <= 2.6) expect(current[2]).toBe(32);
      if (t === 5) expect(current[2]).toBeGreaterThan(48);
      if (t < 8.2) {
        expect(ctx.keyline).not.toHaveBeenCalled();
        expect(settings.onJerseyPick).toHaveBeenCalledTimes(1);
      }
      last = current;
    }
    expect(last[2]).toBeLessThan(33);
    expect(settings.onJerseyPick?.mock.calls).toEqual([
      [1485, 7],
      [1485, 10],
    ]);
    expect(settings.onFollowChange.mock.calls).toEqual([[true]]);
    surface.dispose();
  });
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
