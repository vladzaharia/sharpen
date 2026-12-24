import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  type Activity,
  activity,
  drills,
  groupFit,
} from "../../../../src/training/practice";
import { at, layout, round, trace } from "./geometry";
import { DrillPreview } from "./preview";

const draw = (x: Activity) =>
  renderToStaticMarkup(<DrillPreview x={x} className="thumbnail" />);

describe("drill previews", () => {
  it("uses the chosen repeat, including solo, group and full lesson setups", () => {
    const seen = new Set<string>();
    const drawings = new Set<string>();
    for (const [i, drill] of drills.entries()) {
      for (const goalie of [false, true]) {
        for (const count of [1, 2, 3]) {
          if (!groupFit(drill, i, count, goalie)) continue;
          for (const full of [false, true]) {
            const x = activity(i, count, goalie, full);
            const html = draw(x);
            const s = x.pair.show;
            const { box, actors } = layout(s);
            // The drill's box, and room for a sweater standing on its edge.
            const edge = box.unit * 24 * (s.markerScale ?? 1);
            expect(html, x.idKey).toContain(
              `viewBox="${box.x - edge} ${box.y - edge} ${box.width + 2 * edge} ${box.height + 2 * edge}"`,
            );
            for (const { id, frames } of actors) {
              const [a, b] = at(frames, s.decision);
              expect(html, x.idKey).toContain(
                `translate(${round(a)} ${round(b)})`,
              );
              if (id !== s.focus && id !== "p") continue;
              const path = trace(frames, 0, 100, box.unit);
              if (path) expect(html, x.idKey).toContain(`points="${path}"`);
            }
            for (const [a, b] of s.cones ?? [])
              expect(html, x.idKey).toContain(
                `translate(${round(a)} ${round(b)})`,
              );
            expect(html, x.idKey).not.toMatch(
              /NaN|Infinity|undefined|<image|<animate|<script|<foreignObject|\sid=|\shref=/,
            );
            seen.add(s.asset);
            drawings.add(html);
          }
        }
      }
    }
    expect(drawings.size).toBe(seen.size);
  });

  it("keeps the return arrow clear of the puck and goalie at the turn", () => {
    // Both routes retrace the same lane, coming back up the rink.
    expect(draw(activity(14, 1, false))).toContain("rotate(-90)");
    const shuffle = draw(activity(29, 1, true));
    expect(shuffle).toContain("rotate(-90)");
    expect(shuffle).toContain('points="11,42.5 26,48.5"');
    expect(shuffle).not.toContain('points="11,42.5 26,36.5"');
  });

  it("can be repeated inside list buttons without extra labels or controls", () => {
    const solo = draw(activity(6, 1, false));
    expect(solo).toContain('class="thumbnail"');
    expect(solo).toContain('aria-hidden="true"');
    expect(solo).toContain('data-jersey="focus"');
    expect(solo).not.toMatch(/tabindex|<button|<a\b|<title|<style|\sstyle=/i);
    expect(solo).not.toEqual(draw(activity(6, 2, false)));
    expect(solo).not.toEqual(draw(activity(6, 2, true)));
  });

  it("omits a damaged track instead of substituting another setup", () => {
    const x = activity(29, 1, true);
    expect(
      draw({
        ...x,
        pair: { ...x.pair, show: { ...x.pair.show, tracks: { G: [NaN, 0] } } },
      }),
    ).toBe("");
  });
});
