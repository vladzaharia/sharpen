import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { printKey } from "../../../../src/team/coaching/replay-print";
import { nearby, Sightings } from "./sightings";

describe("finding a jersey in one recording", () => {
  it("preserves chronological controls through a seek and while skating between sightings", () => {
    expect(nearby([0, 20.2, 40], 0)).toEqual({
      previous: undefined,
      current: 0,
      next: 20.2,
    });
    expect(nearby([0, 20.2, 40], 20.1)).toEqual({
      previous: 0,
      current: 20.2,
      next: 40,
    });
    expect(nearby([0, 20.2, 40], 23.2)).toEqual({
      previous: 20.2,
      current: undefined,
      next: 40,
    });
    expect(nearby([0, 20.2, 40], 40)).toEqual({
      previous: 20.2,
      current: 40,
      next: undefined,
    });
  });

  it("names the jersey, times and disabled actions without claiming continuous presence", () => {
    const html = renderToStaticMarkup(
      <Sightings number={0} times={[0]} now={0} jump={() => {}} />,
    );
    expect(html).toContain("Sightings of #0 · Color unclear");
    expect(html).toContain(">#0 · Color unclear<");
    expect(html).toContain(">Sighting 1 of 1<");
    expect(html).toContain('aria-label="Jump to #0 · Color unclear"');
    expect(html).toContain("0:00");
    expect(html.match(/<button[^>]+disabled/g)).toHaveLength(2);
    const many = renderToStaticMarkup(
      <Sightings number={99} times={[0, 61.8]} now={20} jump={() => {}} />,
    );
    expect(many).toContain(">#99 · Color unclear<");
    expect(many).toContain(">2 sightings<");
  });

  it.each([
    [11, "#82 · Purple"],
    [14, "#82 · Light blue"],
  ] as const)(
    "uses the sweater label for color %i throughout the sighting controls",
    (color, label) => {
      const key = printKey(82, color);
      const html = renderToStaticMarkup(
        <Sightings number={key} times={[0, 25]} now={0} jump={() => {}} />,
      );
      expect(html).toContain(`aria-label="Sightings of ${label}"`);
      expect(html).toContain(`>${label}<`);
      expect(html).toContain(">Sighting 1 of 2<");
      expect(html).toContain(`aria-label="Jump to ${label}"`);
      expect(html).not.toContain(`#${key}`);
    },
  );
});
