import { describe, expect, it } from "vitest";
import {
  eligibleAmong,
  inStartWindow,
  shortBy,
  suspendedOf,
} from "../web/apps/gameday/roll-bar";

const kim = { id: "p1", issues: [] };
const lee = {
  id: "p2",
  issues: [{ kind: "suspended", hard: true }],
};
const jo = { id: "p3", issues: [{ kind: "not-on-roster", hard: false }] };

describe("roll call and suspended players", () => {
  it("names a suspended player among those one mark or All showed would mark here", () => {
    // One mark names one; All showed names every suspended player still missing.
    expect(suspendedOf([kim, lee, jo], ["p2"]).map((p) => p.id)).toEqual([
      "p2",
    ]);
    expect(
      suspendedOf([kim, lee, jo], ["p1", "p2", "p3"]).map((p) => p.id),
    ).toEqual(["p2"]);
    expect(suspendedOf([kim, lee, jo], ["p1", "p3"])).toEqual([]);
  });

  it("counts toward the start only those with no hard issue", () => {
    expect(eligibleAmong([kim, lee, jo], ["p1", "p2", "p3"])).toBe(2);
  });

  it("opens the start window 15 minutes before the start, in the server's time", () => {
    const starts = 10_000;
    expect(inStartWindow(starts, starts * 1000 - 16 * 60_000)).toBe(false);
    expect(inStartWindow(starts, starts * 1000 - 15 * 60_000)).toBe(true);
    expect(inStartWindow(starts, starts * 1000)).toBe(false);
  });

  it("names a shortfall only in the window and only below the minimum", () => {
    expect(shortBy(2, 6, true)).toBe(4);
    expect(shortBy(6, 6, true)).toBe(0);
    expect(shortBy(2, 6, false)).toBe(0);
    expect(shortBy(0, null, true)).toBe(0);
  });
});
