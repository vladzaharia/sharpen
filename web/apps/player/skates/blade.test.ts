import { describe, expect, test } from "vitest";
import {
  arch,
  byDepth,
  edgeLine,
  hollowSize,
  hollowWords,
  inches,
  rim,
  sense,
} from "./blade";

describe("the hollow on the blade", () => {
  test("reads the radius of every way a ring is named", () => {
    expect(inches('5/8"')).toBe(0.625);
    expect(inches('1-1/8"')).toBe(1.125);
    expect(inches('1"')).toBe(1);
    expect(inches('1/2" FIRE')).toBe(0.5);
    expect(inches("flat")).toBeNull();
  });

  test("keeps the real ratio between two depths", () => {
    expect(arch('1/2"', 0) / arch('5/8"', 0)).toBeCloseTo(1.25);
    expect(arch('5/8"', 1)).toBeCloseTo(0);
    expect(arch("flat", 0)).toBe(0);
  });

  test("a FIRE ring leaves the middle flat", () => {
    expect(arch('1/2" FIRE', 0.4)).toBe(arch('1/2" FIRE', 0));
    expect(arch('1/2"', 0.4)).toBeLessThan(arch('1/2"', 0));
  });

  test("writes the size with an inch mark", () => {
    expect(hollowWords('1-1/8"')).toBe("1 1/8″");
    expect(hollowWords('1/2" FIRE')).toBe("1/2″ FIRE");
    expect(hollowSize('1/2" FIRE')).toBe("1/2″");
  });

  test("says what a change does", () => {
    expect(sense(undefined, '1/2"')).toBe("New");
    expect(sense('5/8"', '5/8"')).toBe("Same as now");
    expect(sense('5/8"', '1/2"')).toBe("Deeper");
    expect(sense('1/2"', '5/8"')).toBe("Shallower");
    expect(sense('1/2"', '1/2" FIRE')).toBe("Flat in the middle");
    expect(sense('1/2" FIRE', '1/2"')).toBe("Round again");
  });

  test("sorts the deepest first and knows each rim", () => {
    expect(['5/8"', '1/2" FIRE', '1-1/4"', '1/2"'].sort(byDepth)).toEqual([
      '1/2"',
      '1/2" FIRE',
      '5/8"',
      '1-1/4"',
    ]);
    expect(rim('1/2" FIRE')).toBe("#f2ab26");
    expect(rim('1-1/4"')).toBe("#eef2f4");
    expect(edgeLine('5/8"').startsWith("0.0 30.0L")).toBe(true);
  });
});
