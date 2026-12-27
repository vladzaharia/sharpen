import { describe, expect, it } from "vitest";
import type { ReplayTick } from "../../../../src/team/coaching/replay-format";
import {
  advanceCamera,
  camera,
  drawPerspective,
  focusCamera,
  type Lens,
  mesh,
  type Point,
  type Pose,
  replayTickAt,
} from "./lens";

const lens: Lens = [-1.099375, 19.887729, 0.726473];
function shot(pose: Pose, source = lens) {
  const view = camera(source, pose);
  if (!view) throw Error("Expected a covered field of view");
  return view;
}

describe("Pano optics", () => {
  it("matches independent left, centre and right ray samples at integer pixel centres", () => {
    const samples: [Pose, Point, Point][] = [
      [
        [-57, 8.5, 46],
        [0, 0],
        [199.681414, 799.850912],
      ],
      [
        [0, 17, 60],
        [639.5, 359.5],
        [1941.174375, 897.68864],
      ],
      [
        [55, 11, 50],
        [1279, 719],
        [3520.316942, 1357.680044],
      ],
    ];
    for (const [pose, [x, y], [u, v]] of samples) {
      const view = shot(pose);
      const [a, b] = view.uv((x + 0.5) / 1280, (y + 0.5) / 720);
      expect(a * 3840 - 0.5).toBeCloseTo(u, 3);
      expect(b * 1920 - 0.5).toBeCloseTo(v, 3);
      const output = view.project(u, v);
      expect(output?.[0]).toBeCloseTo((x + 0.5) / 1280, 6);
      expect(output?.[1]).toBeCloseTo((y + 0.5) / 720, 6);
    }
  });

  it("checks edge extrema between the corners and clamps the entire aperture", () => {
    // Each corner fits this requested pose. Its lower edge crosses the raster.
    expect(shot([0, 49, 56]).pose[1]).toBeLessThan(49);
    let margin = Infinity;
    for (const yaw of [-90, -63, 0, 62, 90])
      for (const pitch of [-10, 9, 49, 75])
        for (const fov of [23, 46, 56, 94]) {
          const view = shot([yaw, pitch, fov]);
          for (let i = 0; i <= 80; i++)
            for (const edge of [0, 1]) {
              for (const [u, v] of [
                view.uv(i / 80, edge),
                view.uv(edge, i / 80),
              ]) {
                margin = Math.min(
                  margin,
                  u * 3840,
                  (1 - u) * 3840,
                  v * 1920,
                  (1 - v) * 1920,
                );
              }
            }
        }
    expect(margin).toBeGreaterThanOrEqual(2.5 - 1e-7);
    expect(camera([0, 0, 0], [0, NaN, 55])).toBeNull();
    expect(camera([0, 0, Infinity], [0, 0, 55])).toBeNull();
    expect(camera([0, 0, 90], [0, 0, 94])).toBeNull();
  });

  it("keeps the same observed point under a drag, tap or pinch", () => {
    const view = shot([10, 17, 52]);
    const from: Point = [0.33, 0.44];
    const [u, v] = view.uv(...from);
    for (const to of [
      [0.5, 0.5],
      [0.63, 0.3],
    ] as Point[]) {
      for (const scale of [0.75, 1, 2]) {
        const next = shot(view.reframe(from, to, scale));
        const [x, y] = next.uv(...to);
        expect(x).toBeCloseTo(u, 9);
        expect(y).toBeCloseTo(v, 9);
      }
    }
    expect(view.reframe(from, from, 10)[2]).toBe(23);
    expect(view.reframe(from, from, 0.1)[2]).toBe(94);
  });

  it("covers a paused step, retains a fitting view and falls back to Pano for distant marks", () => {
    const view = shot([0, 17, 60]);
    expect(focusCamera(view, [{ x: 1950, y: 910 }])).toBe(view);
    const left = [
      { x: 512, y: 1051 },
      { x: 997, y: 844 },
    ];
    const selected = focusCamera(view, left);
    expect(selected?.pose[0]).toBeLessThan(-40);
    for (const { x, y } of left)
      expect(selected?.project(x, y)?.every((n) => n > 0.07 && n < 0.93)).toBe(
        true,
      );
    expect(focusCamera(view, [...left, { x: 3370, y: 1038 }])).toBeNull();
    expect(focusCamera(view, [{ x: NaN, y: 0 }])).toBe(view);
  });

  it("shows a marked net in close-up at either end of the rink", () => {
    const ends = [
      [
        { x: 598, y: 899 },
        { x: 658, y: 876 },
      ],
      [
        { x: 3225, y: 869 },
        { x: 3285, y: 892 },
      ],
    ];
    for (const [end, points] of ends.entries()) {
      const wide = shot([end ? 62 : -62, 10, 45]);
      expect(focusCamera(wide, points)).toBe(wide);
      const view = focusCamera(wide, points, "net");
      expect(view?.pose[2]).toBe(23);
      expect(view?.pose).toEqual(
        focusCamera(shot([0, 18, 56]), [...points].reverse(), "net")?.pose,
      );
      for (const { x, y } of points) {
        const pin = view?.project(x, y);
        expect(pin?.[0]).toBeGreaterThan(0.41);
        expect(pin?.[0]).toBeLessThan(0.59);
        expect(pin?.[1]).toBeGreaterThan(0.33);
        expect(pin?.[1]).toBeLessThan(0.44);
      }
      expect(wide.pose[2]).toBe(45);
    }
  });

  it("keeps context for duplicate pins, single targets and spread-out teaching marks", () => {
    const view = shot([0, 17, 60]);
    const single = { x: 1950, y: 910 };
    expect(focusCamera(view, [single, single])).toBe(view);
    expect(focusCamera(view, [single, { x: -1, y: 900 }])).toBe(view);
    expect(focusCamera(view, [single, { x: 2100, y: 910 }])).toBe(view);
    expect(
      focusCamera(view, [single, { x: 2000, y: 910 }, { x: 2120, y: 850 }]),
    ).toBe(view);
  });

  it("reuses buffers and invalidates the projection on a lens change", () => {
    const pose: Pose = [0, 14, 56];
    const grid = mesh(80, 45);
    expect(grid.update(shot(pose))).toBe(true);
    const { uv, indices, positions } = grid;
    const old = uv.slice();
    expect(grid.update(shot(pose))).toBe(false);
    const view = shot(pose, [3, 18, -1]);
    expect(grid.update(view)).toBe(true);
    expect(grid.uv).toBe(uv);
    expect(uv[0]).not.toBe(old[0]);
    expect(indices.length).toBe(80 * 45 * 6);
    // Probe both triangle orientations at their centroids.
    let error = 0;
    for (let k = 0; k < indices.length; k += 3) {
      let x = 0,
        y = 0,
        u = 0,
        v = 0;
      for (const id of indices.subarray(k, k + 3)) {
        x += positions[2 * id] ?? NaN;
        y += positions[2 * id + 1] ?? NaN;
        u += uv[2 * id] ?? NaN;
        v += uv[2 * id + 1] ?? NaN;
      }
      const [a, b] = view.uv(0.5 + x / 6, 0.5 - y / 6);
      error = Math.max(
        error,
        Math.hypot((a - u / 3) * 3840, (b - v / 3) * 1920),
      );
    }
    expect(error).toBeLessThan(0.06);
  });

  it("draws each fallback triangle in the correct orientation without reading pixels", () => {
    let cells = 0;
    const ctx = {
      canvas: { width: 1280, height: 720 },
      save() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      clip() {},
      restore() {},
      setTransform(a: number, b: number, c: number, d: number) {
        if (!(a * d - b * c > 0)) throw Error("Reflected or empty triangle");
      },
      drawImage() {
        cells++;
      },
    } as unknown as CanvasRenderingContext2D;
    drawPerspective(
      ctx,
      { width: 3840, height: 1920 } as HTMLCanvasElement,
      shot([-54, 8, 46]),
    );
    expect(cells).toBe(16 * 9 * 2);
  });
});

it("smooths a held tick on the video clock without extrapolating across a seek or smoothing twice", () => {
  const a: ReplayTick = [-30, 10, 46, 80, null],
    b: ReplayTick = [-20, 12, 50, 90, []];
  const first = advanceCamera(a, 1);
  const held = advanceCamera(a, 1.15, first);
  const changed = advanceCamera(b, 1.2, held);
  expect(changed.pose[0]).toBeCloseTo(-27.5);
  expect(changed.tick).toBe(b);
  expect(advanceCamera(b, 1.35, changed).pose).toEqual([-20, 12, 50]);
  expect(advanceCamera(b, 2, held).pose).toEqual([-20, 12, 50]);
  expect(advanceCamera(b, 0.3, held).pose).toEqual([-20, 12, 50]);
  expect(advanceCamera(b, 1.05, first).pose).toEqual([-20, 12, 50]);
});

it("interpolates only the camera within the current part and preserves missing observations", () => {
  const map: ReplayTick[] = [
    [1, 9, 40, 0, null],
    [3, 11, 46, 75, [[1, 100, 200, 10, 20, null, null, 2, 1, 0, 0, 0]]],
    [4, 12, 47, 60, []],
  ];
  expect(replayTickAt(map, 0.1)).toEqual([2, 10, 43, 0, null]);
  expect(replayTickAt(map, 0.2)).toBe(map[1]);
  expect(replayTickAt(map, 0.3)?.[4]).toBe(map[1]?.[4]);
  expect(replayTickAt(map, 0.5999)).toBe(map[2]);
  for (const seconds of [-1, NaN, Infinity, 0.6])
    expect(replayTickAt(map, seconds)).toBeNull();
});

describe("camera at a movie seam", () => {
  const now: ReplayTick = [
    0,
    9,
    55,
    95,
    [[7, 1444, 640, 55, 170, null, null, 2, 0, 1, 0, 0]],
  ];
  const next: ReplayTick = [
    4,
    10,
    57,
    90,
    [[7, 1454, 640, 55, 170, null, null, 2, 0, 1, 10, 0]],
  ];

  it("never brings a later skater into an earlier frame when exposures share a bin", () => {
    const map: ReplayTick[] = [
      [0, 9, 55, 95, now[4], 10_000],
      [4, 10, 57, 90, next[4], 193_000],
      [6, 11, 59, 95, null, 393_000],
    ];
    expect(replayTickAt(map, 0.009999)).toEqual([0, 9, 55, 0, null]);
    expect(replayTickAt(map, 0.01)).toBe(map[0]);
    expect(replayTickAt(map, 0.1015)).toEqual([2, 9.5, 56, 95, now[4]]);
    expect(replayTickAt(map, 0.192999)?.[4]).toBe(now[4]);
    expect(replayTickAt(map, 0.193)).toBe(map[1]);
    expect(replayTickAt(map, 0.3)).toBe(map[1]);
    expect(replayTickAt(map, 0.393)).toBe(map[2]);
    expect(replayTickAt(map, 0.031)?.[4]).toBe(now[4]);
  });

  it("accounts for a delayed first measurement on the next movie", () => {
    const a: ReplayTick = [0, 9, 55, 95, now[4], 140_000];
    const b: ReplayTick = [4, 10, 57, 90, next[4], 40_000];
    expect(replayTickAt([a], 0.24, { end: 0.3, tick: b })).toEqual([
      2,
      9.5,
      56,
      95,
      now[4],
    ]);
    expect(replayTickAt([b], 0.039999)?.[4]).toBeNull();
    expect(replayTickAt([b], 0.04)).toBe(b);
  });

  it("eases to the next pose over a shortened tick without moving a skater early", () => {
    const frame = replayTickAt([now], 0.05, { end: 0.1, tick: next });
    expect(frame?.slice(0, 4)).toEqual([2, 9.5, 56, 95]);
    expect(frame?.[4]).toBe(now[4]);
    expect(replayTickAt([now], 0.05)).toBe(now);
    expect(replayTickAt([now], 0)).toBe(now);
  });

  it("holds the last pose over missing tracks, resets, and impossible motion", () => {
    for (const tick of [
      [4, 10, 57, 90, null],
      [4, 10, 57, 90, []],
      [10, 10, 57, 90, next[4]],
      [4, 22, 57, 90, next[4]],
      [4, 10, 68, 90, next[4]],
      [4, 10, 57, 90, [[7, 1454, 640, 55, 170, null, null, 2, 0, 0, 10, 0]]],
      [4, 10, 57, 90, [[9, 1454, 640, 55, 170, null, null, 2, 0, 1, 10, 0]]],
    ] satisfies ReplayTick[]) {
      expect(replayTickAt([now], 0.1, { end: 0.2, tick })).toBe(now);
    }
    expect(replayTickAt([now], 0.025, { end: 0.05, tick: next })).toBe(now);
    expect(replayTickAt([now], 0.19, { end: 0.18, tick: next })).toBe(now);
  });
});

describe.each([
  [180, 45, 3840, 960],
  [180, 72, 3840, 1536],
])("a picture of %i by %i degrees", (wide, high) => {
  const level: Lens = [0, 0, 0, wide, high];
  const real: Lens = [-1.099375, 19.887729, 0.726473, wide, high];
  const edges = [0, 1919.5, 3839].flatMap((x) =>
    [0, 959.5, 1919].map((y): Point => [x, y]),
  );

  it("takes a canvas pixel to its ray and back, at corners and edges", () => {
    const view = shot([0, 0, 60], level);
    const a = Math.tan(Math.PI / 6),
      b = a / (16 / 9);
    for (const [x, y] of edges) {
      const lon = (((x + 0.5) / 3840 - 0.5) * wide * Math.PI) / 180;
      const lat = (((y + 0.5) / 1920 - 0.5) * high * Math.PI) / 180;
      const [u, v] = view.project(x, y) ?? [Number.NaN, Number.NaN];
      // The ray of a level view onto a flat screen, worked out on its own.
      expect(u).toBeCloseTo(0.5 + Math.tan(lon) / (2 * a), 6);
      expect(v).toBeCloseTo(0.5 + Math.tan(lat) / Math.cos(lon) / (2 * b), 6);
      const [s, t] = view.uv(u, v);
      expect(s).toBeCloseTo((x + 0.5) / 3840, 9);
      expect(t).toBeCloseTo((y + 0.5) / 1920, 9);
    }
  });

  it("never shows anything outside its film", () => {
    const around = Array.from({ length: 41 }, (_, i) => i / 40).flatMap(
      (t): Point[] => [
        [t, 0],
        [t, 1],
        [0, t],
        [1, t],
      ],
    );
    for (const source of [level, real])
      for (const yaw of [-90, -60, -20, 0, 35, 70, 90])
        for (const pitch of [-10, 0, 20, 45, 75])
          for (const fov of [23, 46, 70, 94]) {
            const view = shot([yaw, pitch, fov], source);
            expect(view.pose[2]).toBeLessThanOrEqual(fov);
            for (const [u, v] of around)
              for (const n of view.uv(u, v)) {
                expect(n).toBeGreaterThan(0);
                expect(n).toBeLessThan(1);
              }
          }
  });

  it("keeps the turn when only the tilt cannot be reached", () => {
    const [yaw, pitch] = shot([50, 70, 30], real).pose;
    expect(yaw).toBeCloseTo(50, 3);
    expect(pitch).toBeLessThan(19.9 + high / 2);
  });
});

it("narrows the zoom, not the turn, when zooming out on a 4:1 film", () => {
  const film: Lens = [-1.099375, 19.887729, 0.726473, 180, 45];
  const [yaw, , fov] = shot([40, 16, 94], film).pose;
  expect(yaw).toBeCloseTo(40, 3);
  expect(fov).toBeGreaterThan(30);
  expect(fov).toBeLessThan(72);
});

it.each([
  ["4:1", [-1.099375, 19.887729, 0.726473, 180, 45] satisfies Lens],
  ["2:1", lens],
])("turns to a side of a %s film and back at the same zoom", (_, film) => {
  let pose: Pose = [30, 15, 46];
  for (const step of [8, -8])
    for (let i = 0; i < 10; i++) {
      pose = shot([pose[0] + step, pose[1], pose[2]], film).pose;
      expect(pose[2]).toBe(46);
    }
});

it("narrows a view too wide for a low picture", () => {
  const [, , fov] = shot([0, 0, 94], [0, 0, 0, 180, 45]).pose;
  expect(fov).toBeGreaterThan(65);
  expect(fov).toBeLessThan(75);
  expect(shot([0, 0, 94], [0, 0, 0, 180, 72]).pose[2]).toBe(94);
});
