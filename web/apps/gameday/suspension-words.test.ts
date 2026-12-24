import { describe, expect, it } from "vitest";
import {
  appealLine,
  halves,
  seating,
  sitsOut,
  tally,
  ticks,
} from "./suspension-words";

const ruling = {
  games: 3,
  openEnded: false,
  served: 1,
  appealSentOn: null,
  appealDeadline: null,
};

describe("a suspension in words", () => {
  it("counts the served games of a known length only", () => {
    expect(tally(ruling)).toBe("1 of 3 served");
    expect(ticks(ruling)).toEqual([true, false, false]);
    const open = { ...ruling, games: null, openEnded: true };
    expect(tally(open)).toBe("1 served");
    expect(ticks(open)).toEqual([]);
  });
  it("marks an appeal while there is time for it", () => {
    const due = { ...ruling, appealDeadline: "2026-12-18" };
    expect(appealLine(due, "2026-12-17")?.soon).toBe(true);
    expect(appealLine(due, "2026-12-19")?.soon).toBe(false);
    expect(
      appealLine({ ...due, appealSentOn: "2026-12-15" }, "2026-12-17")?.soon,
    ).toBe(false);
    expect(appealLine(ruling, "2026-12-17")).toBeNull();
  });
  it("names the games that are left and no practice", () => {
    const games = ["practice", "game", "playoff", "game"].map((kind) => ({
      kind,
    }));
    expect(sitsOut(games, 1)).toEqual([{ kind: "game" }]);
    expect(sitsOut(games, null)).toHaveLength(2);
    expect(sitsOut(games, 0)).toEqual([]);
  });
});

describe("a team event", () => {
  it("breaks its title into two lines", () => {
    expect(halves("Wings upstairs")).toEqual(["Wings", "upstairs"]);
    expect(halves("End of season team dinner")).toEqual([
      "End of season",
      "team dinner",
    ]);
    expect(halves("Dinner")).toEqual(["Dinner"]);
  });
  it("seats who is in before who may come, and nobody who is out", () => {
    const answers = (["maybe", "in", "out", "in"] as const).map(
      (answer, id) => ({ id, answer }),
    );
    const { seats, far, near } = seating(answers);
    expect(seats).toBe(5);
    expect(far.map(({ id }) => id)).toEqual([1, 3]);
    expect(near.map(({ id }) => id)).toEqual([0]);
  });
});
