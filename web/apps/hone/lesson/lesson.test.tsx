import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { motion, type Pair, variants } from "../../../../src/training/motion";
import { ratingFor } from "../../../../src/training/practice";
import { resources } from "../../../../src/training/resources";
import { at, layout, type Route, trace, validScene } from "./geometry";
import { DrillStats, Lesson, References, VideoShortcut } from "./index";
import { phaseAt } from "./playback";

// Vitest replaces CSS with an empty module. Supply the stylesheet URL
// that Vite provides to React on a browser build.
vi.mock("./lesson.css?url", () => ({ default: "/lesson.css" }));

function example(key: string): Pair {
  const pair = motion[key];
  if (!pair) throw new Error(`Missing example ${key}`);
  return pair;
}

describe("teaching rink", () => {
  it("clips the trace at both scrub positions without cutting across a turn", () => {
    const route: Route = [
      [0, 10, 10],
      [25, 30, 10],
      [100, 30, 55],
    ];
    expect(trace(route, 10, 50, 0.2)).toBe("18,10 30,10 30,25");
    expect(at(route, 0)).toEqual([10, 10]);
    expect(at(route, 100)).toEqual([30, 55]);
    expect(trace([[0, 20, 30]], 0, 100, 0.2)).toBeUndefined();
  });

  it("shows the wing on the correct side of the line as the same puck crosses", () => {
    const { show, avoid } = example("d0");
    const crossing = (scene: Pair["show"]) => {
      const { skaters, puck } = layout(scene);
      const wing = skaters.find(({ id }) => id === scene.focus);
      if (!puck || !wing) throw new Error("Missing entry");
      const instant = Array.from({ length: 101 }, (_, time) => time).find(
        (time) => at(puck, time)[0] > 125.5,
      );
      if (instant === undefined) throw new Error("No crossing");
      return { instant, x: at(wing.frames, instant)[0] };
    };
    const repeat = crossing(show);
    const mistake = crossing(avoid);
    expect(repeat.instant).toEqual(mistake.instant);
    expect(repeat.x).toBeLessThan(125.5);
    expect(mistake.x).toBeGreaterThan(125.5);
  });

  it("keeps the passing label clear of the puck without changing its path", () => {
    const { show } = example("d6");
    const { places, puck } = layout(show);
    expect(places.has("B")).toBe(true);
    expect(puck).toEqual(show.tracks.p);
  });

  it("keeps the same retrieval and shows who controls the puck after each pass", () => {
    const { show, avoid } = example("retrieval");
    const repeat = layout(show);
    const late = layout(avoid);
    expect(show.focus).toBe("A");
    expect(late.skaters).toEqual(repeat.skaters);
    if (!repeat.puck || !late.puck) throw new Error("Missing loose puck");
    const distance = (id: string, puck: Route, time: number) => {
      const player = repeat.skaters.find((actor) => actor.id === id);
      if (!player) throw new Error(id);
      const [x, y] = at(player.frames, time);
      const [px, py] = at(puck, time);
      return Math.hypot(x - px, y - py);
    };
    expect(distance("A", repeat.puck, 0)).toBeGreaterThan(10);
    expect(at(repeat.puck, 26)).toEqual(at(repeat.puck, 0));
    expect(distance("A", repeat.puck, 26)).toBeLessThan(3);
    expect(at(repeat.puck, 44)).toEqual(at(late.puck, 44));
    expect(avoid.decision).toBe(show.decision);
    expect(distance("A", repeat.puck, show.decision)).toBeGreaterThan(6);
    expect(distance("A", late.puck, avoid.decision)).toBeLessThan(3);
    for (const t of [62, 75, 100]) {
      expect(distance("B", repeat.puck, t)).toBeLessThan(3);
      expect(distance("B", late.puck, t)).toBeGreaterThan(6);
    }
    for (const t of [72, 85, 100]) {
      expect(distance("-F", late.puck, t)).toBeLessThan(3);
    }
  });

  it("waits for the receiver’s release before announcing the goalie read", () => {
    for (const [key, release] of [
      ["goalieSet", 76],
      ["reset", 75],
    ] as const) {
      const { show, avoid } = example(key);
      for (const scene of [show, avoid]) {
        const { puck } = layout(scene);
        if (!puck) throw new Error(scene.asset);
        expect(puck.some(([t]) => t === release)).toBe(true);
        expect(phaseAt(scene, release - 0.1)).toBe(0);
        expect(phaseAt(scene, release)).toBe(1);
        expect(phaseAt(scene, 90)).toBe(1);
        expect(phaseAt(scene, 91)).toBe(2);
      }
    }
  });

  it("pauses the bank pass on the first push, before the bounce", () => {
    const { show, avoid } = example("d15");
    const early = layout(show);
    const late = layout(avoid);
    const mover = early.skaters[0];
    const waiter = late.skaters[0];
    if (!mover || !waiter || !early.puck) throw new Error("Missing bank pass");
    const t = show.decision;
    expect(avoid.decision).toBe(t);
    expect(t).toBeGreaterThan(11);
    expect(t).toBeLessThan(42);
    expect(at(early.puck, t)[1]).toBeLessThan(85);
    expect(at(mover.frames, t)[0]).toBeLessThan(at(mover.frames, 0)[0]);
    expect(at(waiter.frames, t)).toEqual(at(waiter.frames, 0));
    for (const scene of [show, avoid]) {
      expect(phaseAt(scene, 11)).toBe(1);
      expect(phaseAt(scene, 81)).toBe(1);
      expect(phaseAt(scene, 82)).toBe(2);
    }
  });

  it("seeks each authored cue on both sides of every comparison", () => {
    for (const pair of [...Object.values(motion), ...Object.values(variants)]) {
      for (const scene of [pair.show, pair.avoid]) {
        expect(validScene(scene), scene.asset).toBe(true);
        expect(
          [0, scene.decision, 100].map((time) => phaseAt(scene, time)),
          scene.asset,
        ).toEqual([0, 1, 2]);
      }
    }
  });

  it("uses a controlled counterexample and no media or executable markup", () => {
    const pair = example("scout0");
    const avoid = { ...pair.avoid, title: "<script>bad()</script>" };
    const html = renderToStaticMarkup(
      <Lesson
        pair={{ ...pair, avoid }}
        labels={["Counter", "Avoid"]}
        remember={1}
      />,
    );
    expect(html).toContain(">Counter</button>");
    expect(html).toMatch(/aria-pressed="true"[^>]*>Avoid<\/button>/);
    expect(renderToStaticMarkup(<Lesson pair={pair} />)).toContain(
      ">Counter</button>",
    );
    expect(renderToStaticMarkup(<Lesson pair={example("d0")} />)).toContain(
      ">Repeat</button>",
    );
    expect(html).toContain("&lt;script&gt;bad()&lt;/script&gt;");
    expect(html).toContain('aria-label="Rink replay"');
    expect(html).toContain('aria-label="Half speed · 1× to 0.5×"');
    expect(html).not.toMatch(/<script|<video|<iframe|<image/);
    const invalid = {
      ...pair.show,
      tracks: { [pair.show.focus]: [[0, NaN, 0]] },
    } satisfies Pair["show"];
    expect(
      renderToStaticMarkup(<Lesson pair={{ ...pair, show: invalid }} />),
    ).not.toContain("<svg");
  });

  it("matches both video links and the ratings to the chosen setup", () => {
    for (const idKey of ["d6", "s6", "g6"]) {
      const x = { idKey };
      const { intensity, difficulty } = ratingFor(x);
      const video = resources(6, idKey)[0].url.replaceAll("&", "&amp;");
      for (const link of [
        <References key="all" i={6} x={x} />,
        <VideoShortcut key="shortcut" i={6} x={x} />,
      ]) {
        const html = renderToStaticMarkup(link);
        expect(html).toContain(`href="${video}"`);
        expect(html).toContain('rel="noopener noreferrer"');
        expect(html).not.toMatch(/<iframe|<video|<img/);
      }
      const stats = renderToStaticMarkup(<DrillStats i={6} x={x} detail />);
      expect(
        Array.from(stats.matchAll(/data-rank="(\d)"/g), (m) => Number(m[1])),
      ).toEqual([intensity, difficulty]);
    }
    expect(renderToStaticMarkup(<References i={-1} />)).toBe("");
    expect(
      renderToStaticMarkup(<VideoShortcut i={6} x={{ idKey: "s7" }} />),
    ).toBe("");
  });
});
