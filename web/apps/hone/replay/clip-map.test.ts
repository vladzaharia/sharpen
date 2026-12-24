import { describe, expect, it } from "vitest";
import type {
  ReplaySpot,
  ReplayTick,
} from "../../../../src/team/coaching/replay-format";
import { clipMap, placeAt, view, windowOf } from "./clip-map";

type Seen = {
  id?: number;
  x: number | null;
  jersey?: number | null;
  color?: number;
  sure?: 0 | 1 | 2;
};
/** Feet from the middle of the rink, as a film keeps them: in tenths. */
const spot = (
  { id = 1, x, jersey = null, color = 2, sure = 2 }: Seen,
  first: boolean,
  last: boolean,
): ReplaySpot => [
  id,
  0,
  0,
  10,
  10,
  x === null ? null : x * 10,
  x === null ? null : 0,
  sure,
  color,
  first ? 0 : 1,
  0,
  0,
  first ? 0 : 1,
  last ? 0 : 1,
  jersey,
];
const part = (ticks: Seen[][], start = 0) => ({
  start,
  ticks: ticks.map(
    (seen, i): ReplayTick => [
      0,
      0,
      50,
      1,
      seen.map((one) => spot(one, i === 0, i === ticks.length - 1)),
      i * 200_000,
    ],
  ),
});
const clip = { start: 0, end: 10 };

describe("the play of a clip from above", () => {
  it("has no rink without a position", () => {
    expect(
      clipMap([part([[{ x: null, jersey: 19 }]])], clip, { number: 19 }),
    ).toBeUndefined();
    expect(clipMap([], clip)).toBeUndefined();
  });

  it("finds the reader, his side and the other one", () => {
    const seen = [
      { id: 1, x: 0, jersey: 19, color: 2 },
      { id: 2, x: 10, jersey: 4, color: 2 },
      { id: 3, x: 20, jersey: 19, color: 1 },
    ];
    const map = clipMap([part([seen, seen])], clip, { number: 19, color: 2 });
    expect(map?.focus?.id).toBe(1);
    expect(
      Object.fromEntries(map?.skaters.map(({ id, team }) => [id, team]) ?? []),
    ).toEqual({ 1: "focus", 2: "teammate", 3: "opponent" });
    // On top of the others.
    expect(map?.skaters.at(-1)?.id).toBe(1);
  });

  it("is one line for a skater who was lost and found again", () => {
    const seen = (id: number, x: number) => [{ id, x, jersey: 19 }];
    const map = clipMap(
      [part([seen(7, 30), seen(7, 32)], 4), part([seen(3, 0), seen(3, 2)])],
      clip,
      { number: 19 },
    );
    expect(map?.focus?.runs.map((run) => run[0]?.[0])).toEqual([0, 4]);
    expect(map?.skaters).toEqual([map?.focus]);
  });

  it("never numbers a sweater from an uncertain reading", () => {
    const map = clipMap([part([[{ x: 0, jersey: 19, sure: 1 }]])], clip, {
      number: 19,
    });
    expect(map?.skaters[0]?.number).toBeUndefined();
    expect(map?.focus).toBeUndefined();
  });

  it("glides between two sightings and is gone when out of sight", () => {
    const map = clipMap([part([[{ x: 0 }], [{ x: 2 }]], 4)], clip);
    const [skater] = map?.skaters ?? [];
    if (!skater) throw new Error("nobody");
    expect(placeAt(skater, 4.1)?.x).toBeCloseTo(101);
    expect(placeAt(skater, 4.1)?.y).toBeCloseTo(42.5);
    expect(placeAt(skater, 6)).toBeUndefined();
  });

  it("stands still over one end and goes along with a rush", () => {
    const at = (xs: number[]) => {
      const map = clipMap([part(xs.map((x) => [{ x }]))], clip);
      if (!map) throw new Error("nobody");
      return windowOf(map);
    };
    const end = at([70, 80, 90]);
    expect(end(0)).toBe(end(0.4));
    expect(end(0) + view.width).toBe(200 + view.edge);
    const rush = at(Array.from({ length: 41 }, (_, i) => i * 4 - 80));
    expect(rush(0)).toBe(-view.edge);
    expect(rush(4)).toBeGreaterThan(rush(0));
    expect(rush(8)).toBe(200 + view.edge - view.width);
  });
});
