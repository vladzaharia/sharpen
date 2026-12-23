import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { printKey } from "../../../../src/team/coaching/replay-print";
import { byNumber, jerseyOptions, nearby, Sightings } from "./sightings";

describe("finding a jersey in one recording", () => {
  const catalog = byNumber([
    [0, 85],
    [3400, 0],
    [3400, 99],
    [41400, 85],
    [81500, 85],
  ]);

  it("prioritizes the viewer, including zero, without choosing a color or losing a shift hint", () => {
    const red = printKey(0, 4),
      blue = printKey(0, 9),
      other = printKey(32, 9);
    const frame = { numbers: [other, red, blue, 7], revision: 1 };
    const shift = { number: 32, shiftStarts: [0], shiftSeconds: [10] };
    const list = (color?: number) =>
      jerseyOptions(frame, new Map(), 1, shift, { number: 0, color }).map(
        (o) => o.number,
      );
    expect(list()).toEqual([red, blue, other, 7]);
    expect(list(9)).toEqual([blue, other, red, 7]);
    expect(frame.numbers).toEqual([other, red, blue, 7]);
  });
  it("offers both colors inside the selected shift before unrelated digits, without assuming a wearer", () => {
    const purple = printKey(0, 11);
    const lightBlue = printKey(0, 14);
    const other = printKey(4, 14);
    const list = byNumber([
      [0, 0, 11],
      [10000, 0, 11],
      [19900, 0, 14],
      [20100, 0, 11],
      [24999, 0, 14],
      [25000, 0, 11],
    ]);
    const shift = { number: 0, shiftStarts: [0, 20], shiftSeconds: [2, 5] };
    const frame = { numbers: [other, 0], revision: 8 };
    const options = jerseyOptions(frame, list, 23, shift);
    expect(options.map((o) => [o.number, o.at])).toEqual([
      [purple, 20.1],
      [lightBlue, 24.999],
      [0, undefined],
      [other, undefined],
    ]);
    expect(options.slice(0, 2).map((o) => o.name)).toEqual([
      "#0 · Purple · 0:20",
      "#0 · Light blue · 0:24",
    ]);
    expect(jerseyOptions(frame, list, 25, shift)).toEqual(
      jerseyOptions(frame, list, 25),
    );
    expect(jerseyOptions(frame, list, 23, { ...shift, number: 39 })).toEqual(
      jerseyOptions(frame, list, 23),
    );
    expect(
      jerseyOptions(frame, list, 23, { ...shift, shiftSeconds: [] }),
    ).toEqual(jerseyOptions(frame, list, 23));
    expect(
      jerseyOptions(
        { numbers: [other, lightBlue], revision: 9 },
        list,
        20,
        shift,
      ).map((o) => o.number),
    ).toEqual([lightBlue, other]);
  });

  it("uses an exact clock, including zero, and keeps simultaneous skaters separate", () => {
    expect(catalog.get(0)).toEqual([3.4]);
    expect(catalog.get(99)).toEqual([3.4]);
    expect(catalog.get(85)).toEqual([0, 41.4, 81.5]);
    expect(byNumber([]).size).toBe(0);
  });

  it("separates simultaneous #0 sweaters and keeps unknown color in its own history", () => {
    const purple = printKey(0, 11);
    const lightBlue = printKey(0, 14);
    const list = byNumber([
      [0, 0, 11],
      [0, 0, 14],
      [25000, 0],
      [45085, 0, 14],
      [66000, 0, 11],
    ]);
    expect(list.size).toBe(3);
    expect(list.get(purple)).toEqual([0, 66]);
    expect(list.get(lightBlue)).toEqual([0, 45.085]);
    expect(list.get(0)).toEqual([25]);
    expect(jerseyOptions(undefined, list, 0)).toEqual([
      { id: "jump-0-25", number: 0, name: "#0 · Color unclear · 0:25", at: 25 },
      {
        id: `jump-${purple}-66`,
        number: purple,
        name: "#0 · Purple · 1:06",
        at: 66,
      },
      {
        id: `jump-${lightBlue}-45.085`,
        number: lightBlue,
        name: "#0 · Light blue · 0:45",
        at: 45.085,
      },
    ]);
    const atStart = jerseyOptions(undefined, list, 70).filter(
      (c) => c.at === 0,
    );
    expect(atStart.map((c) => c.id)).toEqual([
      `jump-${purple}-0`,
      `jump-${lightBlue}-0`,
    ]);
  });

  it("sorts each group by jersey then color and suppresses only the exact current choice", () => {
    const purple = printKey(82, 11);
    const lightBlue = printKey(82, 14);
    const lime = printKey(0, 16);
    const white = printKey(0, 1);
    const numbers = [lightBlue, 99, purple, lime];
    const list = byNumber([
      [25000, 82, 14],
      [26000, 99],
      [27000, 82, 11],
      [28000, 82],
      [29000, 7],
      [30000, 0, 16],
      [31000, 0, 1],
    ]);
    const options = jerseyOptions({ numbers, revision: 8 }, list, 1);
    expect(numbers).toEqual([lightBlue, 99, purple, lime]);
    expect(options.map((c) => [c.id, c.number, c.name])).toEqual([
      [`frame-8-${lime}`, lime, "#0 · Lime"],
      [`frame-8-${purple}`, purple, "#82 · Purple"],
      [`frame-8-${lightBlue}`, lightBlue, "#82 · Light blue"],
      ["frame-8-99", 99, "#99 · Color unclear"],
      [`jump-${white}-31`, white, "#0 · White · 0:31"],
      ["jump-7-29", 7, "#7 · Color unclear · 0:29"],
      ["jump-82-28", 82, "#82 · Color unclear · 0:28"],
    ]);
  });

  it("keeps a current jersey first, bound to the paused picture instead of a later sighting", () => {
    const first = jerseyOptions({ numbers: [85], revision: 4 }, catalog, 1);
    expect(first).toEqual([
      { id: "frame-4-85", number: 85, name: "#85 · Color unclear" },
      {
        id: "jump-0-3.4",
        number: 0,
        name: "#0 · Color unclear · 0:03",
        at: 3.4,
      },
      {
        id: "jump-99-3.4",
        number: 99,
        name: "#99 · Color unclear · 0:03",
        at: 3.4,
      },
    ]);
    expect(
      jerseyOptions({ numbers: [85], revision: 5 }, catalog, 1)[0]?.id,
    ).not.toBe(first[0]?.id);
    expect(jerseyOptions({ numbers: [0], revision: 0 }, new Map(), 0)).toEqual([
      { id: "frame-0-0", name: "#0 · Color unclear", number: 0 },
    ]);
  });

  it("allows a return to the start and never offers a seek to the current sample", () => {
    expect(jerseyOptions(undefined, catalog, 3.45)).toEqual([
      {
        id: "jump-85-41.4",
        number: 85,
        name: "#85 · Color unclear · 0:41",
        at: 41.4,
      },
    ]);
    expect(
      jerseyOptions(undefined, catalog, 41.4).find((c) => c.number === 85)?.at,
    ).toBe(81.5);
    expect(
      jerseyOptions(undefined, catalog, 82).find((c) => c.number === 85)?.at,
    ).toBe(0);
    expect(jerseyOptions(undefined, new Map(), 1)).toEqual([]);
  });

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
