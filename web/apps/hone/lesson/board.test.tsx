import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { motion, variants } from "../../../../src/training/motion";
import { layout, trace } from "./geometry";
import { Lesson } from "./lesson";

vi.mock("./lesson.css?url", () => ({ default: "/lesson.css" }));

it("opens each comparison on its own routes with playback stopped", () => {
  for (const pair of [...Object.values(motion), ...Object.values(variants)]) {
    for (const [side, scene] of [pair.show, pair.avoid].entries()) {
      const html = renderToStaticMarkup(<Lesson pair={pair} remember={side} />);
      expect(html, scene.asset).toContain('aria-label="Play"');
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
  const html = renderToStaticMarkup(<Lesson pair={pair} />);
  expect(html).toContain(">A</i>Receiver");
  expect(html).not.toContain("Teammate");
  expect(html).toContain("rotate(90)");
});
