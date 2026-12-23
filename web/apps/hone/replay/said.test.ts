import { describe, expect, it } from "vitest";
import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import { printKey } from "../../../../src/team/coaching/replay-print";
import { goalWords } from "./game-log";
import { onlyPrint, tagText } from "./shirts";
import { endNames } from "./sides";

const spot = (number: number, color: number) =>
  [0, 100, 100, 20, 40, 0, 0, 2, color, 0, 0, 0, 0, 0, number] as ReplaySpot;

describe("what the replay says", () => {
  it("names the ends by whose they are", () => {
    expect(endNames("left")).toEqual(["Our end", "Middle", "Their end"]);
    expect(endNames("right")).toEqual(["Their end", "Middle", "Our end"]);
    expect(endNames().join()).not.toMatch(/left|right/i);
  });

  it("rings one player, or none when two could be meant", () => {
    const white = spot(2, 1);
    const black = spot(2, 2);
    expect(onlyPrint([white, black], printKey(2, 1))).toBe(white);
    expect(onlyPrint([white, spot(2, 1)], printKey(2, 1))).toBeUndefined();
  });

  it("tells two players with one number apart", () => {
    const spots = [spot(2, 1), spot(2, 2), spot(7, 1)];
    expect(spots.map((s) => tagText(s, spots))).toEqual([
      "#2 White",
      "#2 Black",
      "#7",
    ]);
  });

  it("says what a count counts", () => {
    expect(goalWords(4, 2)).toBe("4 goals for, 2 against");
    expect(goalWords(1, 0)).toBe("1 goal for");
    expect(goalWords(0, 1)).toBe("1 goal against");
    expect(goalWords(0, 0)).toBe(false);
  });
});
