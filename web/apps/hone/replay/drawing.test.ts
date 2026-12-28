import { describe, expect, it, vi } from "vitest";
import type { Point, Shape } from "../../../../src/team/coaching/clip-drawing";
import { readDrawing } from "../../../../src/team/coaching/clip-drawing";
import {
  drawingOf,
  footOnRink,
  freeFoot,
  fromAbove,
  type IceView,
  inBoards,
  made,
  onFilm,
  outline,
  paintDrawing,
} from "./drawing";
import { camera, type Lens } from "./lens";

const rink = { length: 200, width: 85 };
const above = fromAbove(
  { cx: 100, cy: 42.5, scale: 4, width: 800, height: 340 },
  rink,
);
/** A camera over the middle of the near boards that looks a little down. */
const film = (view: Parameters<typeof onFilm>[1]) =>
  onFilm(
    ([x, y]) => {
      const [dx, depth, below] = [x - 100, y + 30, 32];
      return {
        x: (0.5 + Math.atan2(dx, depth) / Math.PI) * 3840 - 0.5,
        y:
          (0.5 +
            Math.asin(below / Math.hypot(dx, depth, below)) / (Math.PI / 2)) *
            1920 -
          0.5,
      };
    },
    view,
    800,
    450,
    rink,
  );
const framed = camera([0, 0, 0] as Lens, [10, 25, 70]);
const near = (a: Point | null, b: Point) => {
  expect(a?.[0]).toBeCloseTo(b[0], 0);
  expect(a?.[1]).toBeCloseTo(b[1], 0);
};

describe("shapes on the ice", () => {
  it("holds every place inside the boards", () => {
    expect(inBoards([-3, 90], rink)).toEqual([0, 85]);
    expect(inBoards([230, 12.34], { length: 215, width: 100 })).toEqual([
      205, 12.3,
    ]);
  });

  it("makes nothing of a line under 3 ft or a circle under 1.5 ft", () => {
    expect(made("line", [10, 10], [12.9, 10], rink)).toBeNull();
    expect(made("arrow", [10, 10], [13, 10], rink)).toEqual({
      kind: "arrow",
      from: [10, 10],
      to: [13, 10],
    });
    expect(made("circle", [10, 10], [11.4, 10], rink)).toBeNull();
    expect(made("circle", [10, 10], [11.5, 10], rink)).toMatchObject({
      r: 1.5,
    });
    expect(made("circle", [0, 0], [200, 85], rink)).toMatchObject({ r: 47.5 });
  });

  it("makes a drawing the server keeps as it is", () => {
    const shapes = [
      made("arrow", [-9, 40], [50, 100], rink),
      made("circle", [100, 42], [110, 42], rink),
    ] as Shape[];
    const drawing = drawingOf(34.04, shapes);
    expect(drawing.at).toBe(34);
    expect(readDrawing(drawing, { start: 30, end: 40 })).toEqual(drawing);
  });
});

describe("feet and the picture", () => {
  it("goes to the view from above and back", () => {
    expect(above.project([100, 42.5])).toEqual([400, 170]);
    expect(above.project([0, 85])).toEqual([0, 0]);
    expect(above.ice(0, 0)).toEqual([0, 85]);
    expect(above.ice(-40, 500)).toEqual([0, 0]);
  });

  it.each([
    ["the whole panorama", null],
    ["a framed view", framed],
  ])("goes to the film and back on %s", (_, view) => {
    const picture = film(view);
    for (const place of [
      [100, 42.5],
      [60, 20],
      [140, 70],
    ] as Point[]) {
      const at = picture.project(place) as Point;
      near(picture.ice(...at), place);
    }
  });

  it("takes the nearest ice below a finger that is above it", () => {
    const place = film(null).ice(400, 2);
    expect(place?.[1]).toBe(85);
  });
});

describe("painting", () => {
  const ctx = () => {
    const calls: [string, ...number[]][] = [];
    const log =
      (name: string) =>
      (...args: number[]) =>
        calls.push([name, ...args]);
    return {
      calls,
      ctx: {
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: log("begin"),
        moveTo: log("move"),
        lineTo: log("line"),
        closePath: log("close"),
        stroke: log("stroke"),
        fill: log("fill"),
      } as unknown as CanvasRenderingContext2D,
    };
  };
  const ink = { mark: "#ffd91a", edge: "#0b1216" };
  const line: Shape = { kind: "line", from: [50, 40], to: [150, 40] };

  it("edges then fills each shape, and draws only what has come", () => {
    const paint = ctx();
    paintDrawing(paint.ctx, [line, line], above, ink, (i) => (i ? 0 : 0.5));
    const names = paint.calls.map(([name]) => name);
    expect(names.filter((n) => n === "fill")).toHaveLength(1);
    expect(names.indexOf("stroke")).toBeLessThan(names.indexOf("fill"));
    const xs = paint.calls.flatMap(([, x]) => (x === undefined ? [] : [x]));
    expect(Math.max(...xs)).toBeCloseTo(above.project([100, 40])?.[0] ?? 0, 0);
  });

  it("cuts what stands behind the camera and keeps the rest", () => {
    const half: IceView = {
      ...above,
      project: (p) => (p[0] < 100 ? above.project(p) : null),
    };
    const paint = ctx();
    paintDrawing(paint.ctx, [line], half, ink);
    expect(paint.calls.some(([name]) => name === "fill")).toBe(true);
  });

  it("puts an arrow's head at its end", () => {
    const points = outline({ ...line, kind: "arrow" }, above);
    expect(points).toContainEqual([150, 40]);
  });
});

describe("the corner a drawing leaves free", () => {
  const flag = { y: 290, width: 140, height: 40 };
  const feet = { left: { x: 12, ...flag }, right: { x: 648, ...flag } };
  const at = (x: number, y: number): Shape => ({
    kind: "circle",
    at: [x, y],
    r: 6,
  });

  it("is the right one, until a shape reaches under it", () => {
    expect(freeFoot([], above, feet)).toBe("right");
    expect(freeFoot([at(100, 42)], above, feet)).toBe("right");
    expect(freeFoot([at(180, 8)], above, feet)).toBe("left");
  });

  it("is the one with less under it where both are taken", () => {
    expect(freeFoot([at(180, 8), at(20, 8)], above, feet)).toBe("right");
    expect(freeFoot([at(180, 8), at(175, 8), at(20, 8)], above, feet)).toBe(
      "left",
    );
  });

  it("is found on a whole rink too", () => {
    expect(footOnRink([at(152, 34)], rink)).toBe("left");
    expect(footOnRink([at(40, 20)], rink)).toBe("right");
    expect(footOnRink([at(152, 70)], rink)).toBe("right");
  });

  it("does not count what the picture cannot show", () => {
    const behind: IceView = { ...above, project: () => null };
    expect(freeFoot([at(180, 8)], behind, feet)).toBe("right");
  });
});
