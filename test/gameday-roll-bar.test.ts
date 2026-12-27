import { describe, expect, it } from "vitest";
import {
  changesSeen,
  eligibleAmong,
  inStartWindow,
  justChanged,
  MOMENT_MS,
  shortBy,
  suspendedOf,
  TOLD_MS,
  toldOf,
} from "../web/apps/gameday/roll-bar";

const kim = { id: "p1", issues: [] };
const lee = {
  id: "p2",
  issues: [{ kind: "suspended", hard: true }],
};
const jo = { id: "p3", issues: [{ kind: "not-on-roster", hard: false }] };

describe("roll call and suspended players", () => {
  it("names a suspended player among those one mark or everybody at once would mark here", () => {
    // One mark names one; everybody at once names every suspended player still missing.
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

describe("a press just after somebody else's change", () => {
  const row = (version: number, byId = "sam") => ({
    personId: "p1",
    version,
    byId,
  });

  it("is told apart from a press on what was already there", () => {
    const opened = changesSeen(null, [row(1)], "me", 5000);
    expect(justChanged(opened, "p1", 5000)).toBe(false);

    const changed = changesSeen(opened, [row(2)], "me", 6000);
    expect(justChanged(changed, "p1", 6000 + MOMENT_MS - 1)).toBe(true);
    expect(justChanged(changed, "p1", 6000 + MOMENT_MS)).toBe(false);
    expect(changesSeen(changed, [row(2)], "me", 9000)).toEqual(changed);
  });

  it("does not hold back this person's own marks", () => {
    const opened = changesSeen(null, [], "me", 5000);
    const own = changesSeen(opened, [row(1, "me")], "me", 6000);
    expect(justChanged(own, "p1", 6000)).toBe(false);
  });

  it("lets the next press through soon after the first one was told", () => {
    const opened = changesSeen(null, [row(1)], "me", 5000);
    const changed = changesSeen(opened, [row(2)], "me", 6000);
    const told = toldOf(changed, "p1", 6100);
    expect(justChanged(told, "p1", 6100)).toBe(true);
    expect(justChanged(told, "p1", 6100 + TOLD_MS)).toBe(false);
    // Telling again never holds a press longer than the change itself did.
    expect(toldOf(changed, "p1", 6000 + MOMENT_MS)).toEqual(changed);
    expect(toldOf(changed, "p9", 6100)).toBe(changed);
  });
});
