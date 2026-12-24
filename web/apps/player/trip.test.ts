import { describe, expect, it } from "vitest";
import type { PlayerGameRow } from "./api";
import { delayed, lateBy } from "./trip";

const mine = (status: "in" | "out", minutes: number | null) =>
  ({
    mine: { status, runningLate: { at: 0, minutes } },
  }) as unknown as PlayerGameRow;

describe("a trip when I run late", () => {
  const trip = { leave: 1000, arrive: 4000, dress: 4300, back: 20000 };

  it("moves leaving, arriving and dressing by the minutes, not getting home", () => {
    expect(delayed(trip, 10)).toEqual({
      leave: 1600,
      arrive: 4600,
      dress: 4900,
      back: 20000,
    });
    expect(delayed(trip, 0)).toEqual(trip);
  });

  it("counts only the minutes of someone who is in and said how many", () => {
    expect(lateBy(mine("in", 15))).toBe(15);
    expect(lateBy(mine("in", null))).toBe(0);
    expect(lateBy(mine("out", 15))).toBe(0);
    expect(lateBy({ mine: null } as unknown as PlayerGameRow)).toBe(0);
  });
});
