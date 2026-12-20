import { describe, expect, it, vi } from "vitest";
import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import { camera, type Point } from "./lens";
import { extendTrail, paintTrail, type SkateTrail } from "./trail";

type Spot = Extract<ReplaySpot, { length: 15 }>;
function mark(x = 1920, jersey: number | null = null, color = 0): Spot {
  return [7, x, 960, 52, 126, null, null, 2, color, 1, 0, 0, 1, 1, jersey];
}

describe("skate measurements", () => {
  it("keeps at most six measured seconds including a repeated frame", () => {
    let trail: SkateTrail = [];
    for (let i = 0; i <= 350; i++) {
      const spot = mark(1920 + i);
      const at = i * 100_000;
      trail = extendTrail(trail, spot, at, at / 1e6);
      expect(extendTrail(trail, spot, at, at / 1e6 + 0.03)).toBe(trail);
      expect(trail.length).toBeLessThanOrEqual(61);
    }
    expect(trail[0]?.at).toBe(29_000_000);
    expect(trail.at(-1)?.at).toBe(35_000_000);
    expect(extendTrail(trail, mark(), 35_300_000)[0]?.at).toBe(29_300_000);
  });

  it("requires a measured game clock and rejects stale or conflicting exposures", () => {
    const first = mark();
    const trail = extendTrail([], first, 1_000_000);
    for (const at of [
      undefined,
      NaN,
      Infinity,
      0,
      1_000_000,
      1_099_999,
      1_300_001,
      1_200_000.1,
    ])
      expect(extendTrail(trail, mark(), at)).toEqual([]);
    expect(extendTrail(trail, first, 1_200_000)).toEqual([]);
    for (const seconds of [1.199999, 1.500001, NaN])
      expect(extendTrail(trail, mark(), 1_200_000, seconds)).toEqual([]);
    expect(extendTrail(trail, mark(), 1_200_000, 1.5)).toHaveLength(2);
  });

  it("uses only a reciprocal direct link and refuses weak or absent marks", () => {
    const first = mark();
    const trail = extendTrail([], first, 0);
    const legacy: ReplaySpot = [
      7,
      1920,
      960,
      52,
      126,
      null,
      null,
      2,
      0,
      1,
      0,
      0,
    ];
    const back = mark();
    back[12] = 2;
    const weak = mark();
    weak[7] = 1;
    const stopped = mark();
    stopped[9] = 0;
    for (const invalid of [undefined, legacy, back, weak, stopped])
      expect(extendTrail(trail, invalid, 200_000)).toEqual([]);
    for (const next of [0, 2, 12]) {
      const outgoing = mark();
      outgoing[13] = next;
      expect(
        extendTrail(extendTrail([], outgoing, 0), mark(), 200_000),
      ).toHaveLength(1);
    }
  });

  it("never joins a different local track, sweater or print, including zero", () => {
    const other = mark(1940, 0, 14);
    other[0] = 8;
    const first = extendTrail([], mark(1910, 0, 14), 0);
    for (const changed of [
      other,
      mark(1940, null, 14),
      mark(1940, 9, 14),
      mark(1940, 0, 0),
      mark(1940, 0, 9),
    ]) {
      const restart = extendTrail(first, changed, 200_000);
      expect(restart).toEqual([{ spot: changed, at: 200_000 }]);
      expect(extendTrail(restart, [...changed], 400_000)).toHaveLength(2);
    }
    expect(extendTrail(first, mark(1940, 0, 14), 200_000)).toHaveLength(2);
  });
});

function pen() {
  const segments: { ink: string; weight: number; start: Point; end: Point }[] =
    [];
  let start: Point = [0, 0],
    end: Point = [0, 0];
  const ctx = {
    strokeStyle: "",
    lineWidth: 0,
    save: vi.fn(),
    restore: vi.fn(),
    clip: vi.fn(),
    beginPath() {},
    rect() {},
    ellipse() {},
    moveTo(x: number, y: number) {
      start = [x, y];
    },
    lineTo(x: number, y: number) {
      end = [x, y];
    },
    stroke() {
      segments.push({
        ink: ctx.strokeStyle,
        weight: ctx.lineWidth,
        start,
        end,
      });
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, segments };
}

describe("camera-relative skate line", () => {
  const trail = [1810, 1850, 1920, 1990].map((x, i) => ({
    at: i * 200_000,
    spot: mark(x),
  }));
  const accent = "#12e8ca";
  it.each([-4, 0, 5])(
    "reprojects every contact at yaw %i with a tapered keyline below the rings",
    (yaw) => {
      const view = camera([0, 18, 0], [yaw, 18, 46]);
      if (!view) throw new Error("Test camera unavailable");
      const { ctx, segments } = pen();
      paintTrail(ctx, trail, view, 960, 540, 1, accent);
      expect(segments.map((s) => s.ink)).toEqual([
        "black",
        "black",
        "black",
        accent,
        accent,
        accent,
      ]);
      const strokes = segments.slice(3);
      const projected = trail.map(({ spot }) => {
        const p = view.project(spot[1], spot[2]);
        if (!p) throw new Error("Expected visible mark");
        return [960 * p[0], 540 * p[1]];
      });
      expect(strokes.map((s) => s.start)).toEqual(projected.slice(0, -1));
      expect(strokes.map((s) => s.end)).toEqual(projected.slice(1));
      expect(strokes[0]?.weight).toBeLessThan(strokes.at(-1)?.weight ?? 0);
      expect(ctx.clip).toHaveBeenCalledTimes(2);
      expect(ctx.clip).toHaveBeenCalledWith("evenodd");
      expect(ctx.restore).toHaveBeenCalledOnce();
    },
  );

  it("never rejoins earlier visible runs across the edge or camera horizon", () => {
    const view = camera([0, 18, 0], [0, 18, 46]);
    if (!view) throw new Error("Test camera unavailable");
    for (const edge of [null, [-0.01, 0.5], [Infinity, 0.5]] as const) {
      const { ctx, segments } = pen();
      paintTrail(
        ctx,
        trail,
        {
          ...view,
          project: (x, y) =>
            x === 1920 ? edge && [...edge] : view.project(x, y),
        },
        960,
        540,
        1,
        accent,
      );
      expect(segments).toHaveLength(edge?.[0] === -0.01 ? 2 : 0);
    }
  });
});
