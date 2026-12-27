import { describe, expect, it } from "vitest";
import {
  type SentHead,
  type Shift,
  validSentHead,
} from "../src/team/coaching/record/form";
import { openRecord } from "../src/team/coaching/record/judge";
import { layers } from "../web/apps/hone/replay/world/layers";
import type { Minutes, NumberRow } from "../web/apps/hone/replay/world/load";
import { onFilm } from "../web/apps/hone/replay/world/puck";
import drawn from "./fixtures/player-layers.json";

// The drawn game of video/tests/player_layers_made_up.py. Only its first minute
// is held: the second is the one the page waits for.
const head = drawn.head as unknown as SentHead;
const record = openRecord(head, {
  places: { 0: drawn.places["0"] },
  movement: { 0: drawn.movement["0"] },
  puck: { 0: drawn.puck["0"] },
});
const held: Minutes = new Map([
  [
    0,
    {
      places: drawn.places["0"],
      movement: drawn.movement["0"],
      numbers: drawn.numbers["0"] as NumberRow[],
      puck: drawn.puck["0"],
    },
  ],
]);
const shifts = drawn.shifts as unknown as Shift[];
const given = { record, head, held, mine: drawn.figures, shifts };
const of = layers(given);
const me = { shift: 1 };
const kinds = (from: number, to: number, who: typeof me | "puck" = me) =>
  [...new Set(of.trail(who, from, to).map((p) => p.as))].join();
const numbers = (at: number) => of.on(at).map((p) => p.number);

describe("a trail", () => {
  it("has ten points a second, all of them, oldest first", () => {
    const points = of.trail(me, 1, 3);
    expect(points.map((p) => p.at)).toEqual(
      Array.from({ length: 21 }, (_, i) => (10 + i) / 10),
    );
  });

  it("places a point on the ice and on the film, with its speed", () => {
    const [fast] = of.trail(me, 5, 5);
    expect(fast).toMatchObject({ as: "there", ice: [130, 20], speed: 20 });
    const mark = onFilm(head, [130, 20]);
    expect(fast?.film).toEqual([mark?.x, mark?.y]);
    expect(of.trail(me, 15, 15)[0]).toMatchObject({ as: "there", speed: 4 });
  });

  it("is there when seen or worked out and sure", () => {
    expect(kinds(10, 11.1)).toBe("there");
  });

  it("is faint while I am not seen, with no speed", () => {
    expect(kinds(18, 19.9)).toBe("faint");
    expect(of.trail(me, 19, 19)[0]?.speed).toBeNull();
    expect(kinds(20, 21)).toBe("there");
  });

  it("is faint over a filled gap between two paths, and joins them", () => {
    const points = of.trail(me, 24.9, 28);
    expect(points[0]?.as).toBe("there");
    expect(new Set(points.slice(1, -1).map((p) => p.as))).toEqual(
      new Set(["faint"]),
    );
    expect(points.at(-1)?.as).toBe("there");
    for (const [i, point] of points.slice(1).entries()) {
      const [x, y] = point.ice ?? [Number.NaN, Number.NaN];
      const [a, b] = points[i]?.ice ?? [Number.NaN, Number.NaN];
      expect(Math.hypot(x - a, y - b)).toBeLessThan(1);
    }
  });

  it("is none outside the shift, and for a shift it was not given", () => {
    expect(kinds(40.1, 41)).toBe("none");
    expect(kinds(1, 2, { shift: 99 })).toBe("none");
    expect(of.trail(me, 40.1, 40.1)[0]).toEqual({
      at: 40.1,
      as: "none",
      ice: null,
      film: null,
      speed: null,
    });
  });

  it("is none in a minute that is not held, and says so", () => {
    expect(kinds(60, 62, { shift: 20 })).toBe("none");
    expect(of.trail({ shift: 20 }, 59, 61)).toHaveLength(21);
    expect(of.held(0, 59.9)).toBe(true);
    expect(of.held(59, 61)).toBe(false);
    expect(of.held(62, 63)).toBe(false);
  });

  it("gives no speed where movement is not held", () => {
    const still = layers({
      ...given,
      record: openRecord(head, { places: { 0: drawn.places["0"] } }),
    });
    expect(still.trail(me, 5, 5)[0]).toMatchObject({
      as: "there",
      speed: null,
    });
  });
});

describe("the puck", () => {
  it("comes and goes several times within ten seconds", () => {
    const seen = of.trail("puck", 0, 9.9).map((p) => p.as === "there");
    const pieces = seen.filter((on, i) => on && !seen[i - 1]);
    expect(pieces).toHaveLength(4);
    expect(kinds(0, 0.9, "puck")).toBe("none");
  });

  it("is faint under 0.75 and there from it", () => {
    expect(kinds(12, 14.9, "puck")).toBe("faint");
    expect(kinds(16, 17.9, "puck")).toBe("there");
  });

  it("stays for eight seconds, with a place and no speed", () => {
    const points = of.trail("puck", 20, 28);
    expect(points.every((p) => p.as === "there" && p.ice && p.film)).toBe(true);
    expect(points.every((p) => p.speed === null)).toBe(true);
  });

  it("says from the head how much of play it is there, and if steady", () => {
    expect(validSentHead(head)).toBe(true);
    expect(of.puck).toEqual(drawn.head.puck);
    expect(of.puck?.steady).toBe(false);
    const { puck: _, ...old } = head;
    expect(validSentHead(old)).toBe(true);
    expect(layers({ ...given, head: old }).puck).toBeNull();
  });
});

describe("who is on", () => {
  it("lists our side by number, those without one last", () => {
    expect(numbers(5)).toEqual([9, 17, 23, 30, 44, null]);
  });

  it("changes five at the moment the shifts end and begin", () => {
    expect(numbers(40)).toEqual([9, 17, 23, 30, 44, null]);
    expect(numbers(40.1)).toEqual([2, 3, 4, 5, 8, 30]);
  });

  it("marks me and the goalie", () => {
    const on = of.on(5);
    expect(on.filter((p) => p.mine)).toEqual([
      { shift: 1, side: "a", kind: "skater", number: 17, mine: true },
    ]);
    expect(on.find((p) => p.kind === "goalie")?.number).toBe(30);
  });

  it("keeps my number through a filled gap", () => {
    expect(of.on(26).find((p) => p.mine)?.number).toBe(17);
  });

  it("never holds a coach or an official", () => {
    expect(of.on(5).map((p) => p.shift)).not.toContain(14);
    expect(of.on(5).map((p) => p.shift)).not.toContain(15);
  });

  it("gives no number for a minute whose numbers are not held", () => {
    expect(new Set(numbers(65))).toEqual(new Set([null]));
  });
});

describe("my shifts", () => {
  it("are in order, through gaps and minutes that are not held", () => {
    expect(of.myShifts()).toEqual([
      { shift: 1, from: 0, to: 40 },
      { shift: 20, from: 56, to: 69.9 },
    ]);
  });

  it("are nobody's where the figures name no paths", () => {
    const staff = layers({ ...given, mine: "all" });
    expect(staff.myShifts()).toEqual([]);
    expect(staff.on(5).some((p) => p.mine)).toBe(false);
  });
});

it("says nothing of the number of somebody left out", () => {
  const all = [0, 10, 26, 39, 45, 59].flatMap(numbers);
  expect(all).not.toContain(drawn.leftOut);
  expect(JSON.stringify([drawn.numbers, drawn.shifts])).not.toContain(
    `,${drawn.leftOut},`,
  );
});
