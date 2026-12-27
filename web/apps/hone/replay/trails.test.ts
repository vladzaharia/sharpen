import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  keepTrails,
  type Layers,
  lineOf,
  readTrails,
  type Shape,
  shownBy,
  trailsOf,
  wordOf,
} from "./trails";
import type { As, Point } from "./world/layers";

const both = { me: true, puck: true };
/** One shift skated straight up the ice at 10 feet a second, and a puck ahead. */
function film({
  me = () => "there" as As,
  puck = () => "there" as As,
  held = () => true,
  shifts = [{ shift: 1, from: 0, to: 100 }],
}: {
  me?(at: number): As;
  puck?(at: number): As;
  held?(from: number, to: number): boolean;
  shifts?: { shift: number; from: number; to: number }[];
} = {}): Layers {
  return {
    trail(who, from, to) {
      const points: Point[] = [];
      for (let m = Math.ceil(from * 10 - 1e-6); m <= to * 10 + 1e-6; m++) {
        const at = m / 10;
        const as = who === "puck" ? puck(at) : me(at);
        const ice: Point["ice"] =
          as === "none" ? null : [at * 10 + (who === "puck" ? 20 : 0), 40];
        points.push({ at, as, ice, film: ice, speed: null });
      }
      return points;
    },
    myShifts: () => shifts,
    held,
    on: () => [],
    puck: null,
  };
}
const lay = (layers: Layers, at: number, more: object = {}) =>
  trailsOf(layers).lay({
    at,
    shown: both,
    fine: () => 0.05,
    still: false,
    ...more,
  });
/** From where to where something lies, up the ice. */
const reach = (shapes: Shape[], paint: Shape["paint"]) => {
  const x = shapes
    .filter((shape) => shape.paint === paint)
    .flatMap((shape) => shape.outline.map(([at]) => at));
  return x.length ? [Math.min(...x), Math.max(...x)] : undefined;
};

describe("the word this device keeps", () => {
  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  test("one of four, and anything else is nobody's choice", () => {
    expect(readTrails()).toBeUndefined();
    for (const word of ["me", "puck", "both", "off"] as const) {
      keepTrails(word);
      expect(readTrails()).toBe(word);
      expect(wordOf(shownBy(word, false))).toBe(word);
    }
    localStorage.setItem("hone:trails", '{"me":true}');
    expect(readTrails()).toBeUndefined();
  });
  test("unasked it is me, and the puck only where it is steady", () => {
    expect(shownBy(undefined, false)).toEqual({ me: true, puck: false });
    expect(shownBy(undefined, true)).toEqual({ me: true, puck: true });
  });
});

describe("the lines", () => {
  test("mine is four seconds in four steps up to the ring, the puck's one", () => {
    const shapes = lay(film(), 10);
    const mine = shapes.filter(({ paint }) => paint === "me");
    // Four steps and the ring.
    expect(mine.map(({ alpha }) => alpha)).toEqual([0.28, 0.5, 0.74, 1, 0.9]);
    expect(reach(mine.slice(0, 4), "me")?.[0]).toBeCloseTo(60);
    expect(reach(mine.slice(0, 4), "me")?.[1]).toBeCloseTo(97);
    const [from, to] = reach(shapes, "puck") ?? [];
    expect(from).toBeCloseTo(110);
    expect(to).toBeCloseTo(119.5);
    // The puck's lies on top.
    expect(shapes.at(-1)?.paint).toBe("puck");
    expect(reach(lay(film(), 10, { above: 3.4 }), "puck")?.[0]).toBeCloseTo(
      100,
    );
  });
  test("between two known places it goes on without a jump", () => {
    expect(reach(lay(film(), 10.05), "puck")?.[1]).toBeCloseTo(120);
  });
  test("a hole is not bridged, and the older end stays where it was", () => {
    const hole = film({
      me: (at) => (at > 7.95 && at < 9.05 ? "none" : "there"),
    });
    const steps = lay(hole, 10).filter(({ paint }) => paint === "me");
    for (const { outline } of steps.slice(0, -1))
      for (const [x] of outline) expect(x <= 79.01 || x >= 90.99).toBe(true);
    // Still in it there is no ring, and the line ends where I was seen last.
    const inside = lay(hole, 8.5);
    expect(inside.some(({ alpha }) => alpha === 0.9)).toBe(false);
    expect(reach(inside, "me")?.[1]).toBeCloseTo(79);
  });
  test("a hole is dashes from above and nothing on the film", () => {
    const guessed = film({
      me: (at) => (at > 7.95 && at < 9.05 ? "faint" : "there"),
    });
    expect(reach(lay(guessed, 10), "guess")).toBeUndefined();
    expect(
      reach(lay(guessed, 10, { above: 3.4 }), "guess")?.[0],
    ).toBeGreaterThan(79);
  });
  test("a puck seen for a moment does not blink", () => {
    const blink = film({
      puck: (at) => (at > 9.75 && at < 10.05 ? "there" : "none"),
    });
    expect(reach(lay(blink, 10), "puck")).toBeUndefined();
  });
  test("a minute that is not held yet is waited for", () => {
    const waiting = film({ held: (from) => from >= 9.5 });
    expect(lay(waiting, 10)).toEqual([]);
    expect(reach(lay(waiting, 10.6), "puck")).toBeDefined();
    expect(reach(lay(waiting, 13.6), "me")).toBeDefined();
  });
  test("somebody else's line is read by their key, and ends with it", () => {
    const layers = film({ shifts: [] });
    const asked: unknown[] = [];
    const { trail } = layers;
    layers.trail = (who, from, to) => {
      if (who !== "puck") asked.push(who);
      return trail(who, from, to).map((point) =>
        who === "a 18 p5" && point.at > 8
          ? { ...point, as: "none", ice: null, film: null }
          : point,
      );
    };
    const line = trailsOf(layers, lineOf(layers, "a 18 p5"));
    const at = (at: number) =>
      line.lay({ at, shown: both, fine: () => 0.05, still: false });
    expect(line.mine).toBe(true);
    expect(reach(at(6), "me")?.[0]).toBeCloseTo(20);
    // Four seconds after the end nothing of it is left, and nobody else's.
    expect(reach(at(12.2), "me")).toBeUndefined();
    expect(new Set(asked)).toEqual(new Set(["a 18 p5"]));
  });
  test("less motion is one tone", () => {
    const tones = lay(film(), 10, {
      still: true,
      shown: { me: true, puck: false },
    })
      .filter(({ paint }) => paint === "me")
      .map(({ alpha }) => alpha);
    expect(tones).toEqual([0.85, 0.9]);
  });
  test("a record without my path has the puck alone", () => {
    const laid = trailsOf(film({ shifts: [] }));
    expect(laid.mine).toBe(false);
    expect(laid.me(10, true)).toBeUndefined();
    const shapes = lay(film({ shifts: [] }), 10);
    expect(new Set(shapes.map(({ paint }) => paint))).toEqual(
      new Set(["puck-edge", "puck"]),
    );
  });
});
