import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { motion, type Pair, variants } from "../../../../src/training/motion";
import { at, layout, sizeOf, trace } from "./geometry";
import { DrillJerseys, markerNumber } from "./jersey";
import { Legend } from "./lesson";
import { Rink } from "./rink";

vi.mock("./lesson.css?url", () => ({ default: "/lesson.css" }));

const Board = ({ pair: { show } }: { pair: Pair }) => (
  <>
    <Rink scene={show} time={0} path calls />
    <Legend scene={show} />
  </>
);

it("draws the right way and the wrong one on their own routes, the wrong one crossed", () => {
  for (const pair of [...Object.values(motion), ...Object.values(variants)]) {
    for (const [side, scene] of [pair.show, pair.avoid].entries()) {
      const html = renderToStaticMarkup(
        <Rink scene={scene} time={0} path calls wrong={side === 1} />,
      );
      expect(html, scene.asset).toContain("<desc>");
      const { actors, box } = layout(scene);
      for (const { id, frames } of actors) {
        if (id !== scene.focus && id !== "p") continue;
        const path = trace(frames, 0, 100, box.unit);
        if (path) expect(html, scene.asset).toContain(`points="${path}"`);
      }
    }
  }
});

it("shows the receiver and the outbound leg of a return off the boards", () => {
  const pair = motion.d14;
  if (!pair) throw new Error("Missing bank pass");
  const html = renderToStaticMarkup(<Board pair={pair} />);
  expect(html).toContain('data-jersey="focus"');
  expect(html).toContain(">A</text>");
  expect(html).toContain("Receiver");
  expect(html).toContain(">Boards</text>");
  expect(html).not.toContain("Teammate");
  expect(html).toContain("rotate(90)");
});

it("uses the viewer's jersey including zero, with a letter on unassigned sweaters", () => {
  const pair = motion.d0;
  const net = motion.d40;
  if (!pair || !net) throw new Error("Missing drills");
  const view = (self: string) =>
    renderToStaticMarkup(
      <DrillJerseys.Provider value={{ self, you: true }}>
        <Board pair={pair} />
      </DrillJerseys.Provider>,
    );
  for (const self of ["0", "19", "00", "123"]) {
    const html = view(self);
    expect(html).toContain(`You wear number ${self}.`);
    expect(html).toContain(`>${self}</text>`);
    expect(html).toContain(">B</text>");
    expect(html).toContain(">C</text>");
    expect(html).toContain("data-rink-lines");
  }
  expect(view("unknown")).toContain(">A</text>");
  const html = renderToStaticMarkup(
    <DrillJerseys.Provider value={{ self: "35", you: true }}>
      <Board pair={net} />
    </DrillJerseys.Provider>,
  );
  expect(html).toContain("You wear number 35.");
  expect(html).toContain(">Crease</text>");
  expect(html).not.toContain(">Boards</text>");
});

it("follows actual roles through changes and never fills an opponent or a vacancy", () => {
  const scene = motion.d0?.show;
  if (!scene) throw new Error("Missing entry");
  const first = { self: "9", assigned: { A: "0", B: "77" } };
  const next = { self: "9", assigned: { A: "77", B: "0" } };
  expect(markerNumber(scene, "A", first)).toBe("0");
  expect(markerNumber(scene, "B", first)).toBe("77");
  expect(markerNumber(scene, "A", next)).toBe("77");
  expect(markerNumber(scene, "B", next)).toBe("0");
  expect(markerNumber(scene, "A", { self: "9", assigned: {} })).toBeUndefined();
  expect(
    markerNumber(scene, "-A", { assigned: { "-A": "19" } }),
  ).toBeUndefined();
});

it("keeps every number on the rink and clear of the puck during a full play", () => {
  for (const pair of [...Object.values(motion), ...Object.values(variants)]) {
    for (const scene of [pair.show, pair.avoid]) {
      const { skaters, box, places, puck } = layout(scene);
      const scale = scene.markerScale ?? 1;
      let margin = Infinity;
      for (let t = 0; t <= 100; t += 0.5) {
        const others: [number, number][] = [];
        for (const { id, frames } of skaters) {
          const [a, b] = at(frames, t);
          const [dx, dy] = places.get(id) ?? [0, 0];
          const x = (a - box.x) / box.unit + dx * scale,
            y = (b - box.y) / box.unit + dy * scale;
          const size = scale * sizeOf(scene, id);
          margin = Math.min(
            margin,
            x - 26 * size,
            500 - x - 26 * size,
            y - 20 * size,
            300 - y - (id === "G" ? 25 : 20) * size,
          );
          const gap = (u: number, v: number) =>
            Math.hypot(
              Math.max(0, Math.abs(x - u) - 12 * scale),
              Math.max(0, Math.abs(y - v) - 9 * scale),
            );
          if (puck) {
            const [px, py] = at(puck, t);
            margin = Math.min(
              margin,
              gap((px - box.x) / box.unit, (py - box.y) / box.unit) -
                (scene.focus === "p" ? 9 : 7),
            );
          }
          for (const [u, v] of others)
            margin = Math.min(margin, gap(u, v) - 20 * scale);
          others.push([x, y]);
        }
      }
      expect(margin, scene.asset).toBeGreaterThanOrEqual(0);
    }
  }
});

it("draws a drill close, with room for every mark of both its ways", () => {
  for (const { show, avoid } of [
    ...Object.values(motion),
    ...Object.values(variants),
  ]) {
    const { box } = layout(show, true, [avoid]);
    expect(box, show.asset).toEqual(layout(avoid, true, [show]).box);
    const margin = box.unit * 30;
    for (const scene of [show, avoid]) {
      const { actors } = layout(scene, false);
      for (const [, x, y] of actors.flatMap(({ frames }) => frames)) {
        expect(x - box.x, show.asset).toBeGreaterThan(margin);
        expect(box.x + box.width - x, show.asset).toBeGreaterThan(margin);
        expect(y - box.y, show.asset).toBeGreaterThan(margin);
        expect(box.y + box.height - y, show.asset).toBeGreaterThan(margin);
      }
    }
  }
});
