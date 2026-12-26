import { describe, expect, it } from "vitest";
import { lean } from "./seen";
import { keep, whole } from "./visible";

const frames = [
  ["phone", { w: 390, h: 300 }, { x: 0, y: 34 }],
  ["tablet", { w: 820, h: 540 }, { x: 0, y: 72 }],
  ["desktop", { w: 693, h: 520 }, { x: 46, y: 60 }],
] as const;

describe.each(frames)("what is seen on a %s", (_, stage, safe) => {
  const box = (x: number, y: number) => ({ x, y, w: 30, h: 30 });

  it("ends at the slants and the side column", () => {
    const { w, h } = stage;
    // Under the top slant on the left, clear of it on the right.
    expect(whole(box(2, safe.y / 2), stage, safe)).toBe(false);
    expect(whole(box(w - safe.x - 31, safe.y / 2), stage, safe)).toBe(true);
    // The other way round at the bottom.
    const low = h - safe.y / 2 - 30;
    expect(whole(box(2, low), stage, safe)).toBe(true);
    expect(whole(box(w - safe.x - 31, low), stage, safe)).toBe(false);
    expect(whole(box(w - safe.x - 10, h / 2), stage, safe)).toBe(false);
  });

  it("leaves alone what is already whole", () => {
    expect(keep([box(stage.w / 2, stage.h / 2)], stage, safe)).toEqual({
      k: 1,
      dx: 0,
      dy: 0,
    });
  });

  it("brings everything in, drawing together only when it must", () => {
    const { w, h } = stage;
    for (const boxes of [
      [box(4, 4)],
      [box(w - 30, h - 30)],
      [box(-40, -20), box(w + 20, h - 4)],
    ]) {
      const { k, dx, dy } = keep(boxes, stage, safe);
      expect(k).toBeGreaterThan(0.5);
      for (const one of boxes)
        expect(
          whole(
            {
              ...one,
              x: w / 2 + (one.x + 15 - w / 2) * k - 15 + dx,
              y: h / 2 + (one.y + 15 - h / 2) * k - 15 + dy,
            },
            stage,
            safe,
          ),
        ).toBe(true);
      if (boxes.length === 1) expect(k).toBe(1);
    }
  });
});

describe("leaning toward everybody else", () => {
  it("goes toward the wish as far as both held places stay in", () => {
    // 100 ft seen, places at 80 and 120, 10 ft clear of each edge.
    expect(lean(20, [80, 120], 100, 10, 10)).toBe(80);
    expect(lean(95, [80, 120], 100, 10, 10)).toBe(95);
    expect(lean(190, [80, 120], 100, 10, 10)).toBe(120);
  });

  it("keeps more clear where the page covers an edge", () => {
    expect(lean(20, [80, 120], 100, 10, 30)).toBe(100);
  });

  it("stands between places too far apart to hold", () => {
    expect(lean(0, [20, 180], 100, 10, 10)).toBe(100);
  });
});
