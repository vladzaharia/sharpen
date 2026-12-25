import { describe, expect, it } from "vitest";
import { bySweater, racksOf } from "./season-team";

const mate = (numeral: string) => ({ numeral, name: numeral || "Unnumbered" });

describe("the sweaters on the rail", () => {
  it("run by number, 0 and 00 first and no number last", () => {
    expect(
      ["", "12", "00", "3", "0"]
        .map(mate)
        .sort(bySweater)
        .map(({ numeral }) => numeral),
    ).toEqual(["0", "00", "3", "12", ""]);
  });

  it("hang as evenly as they go", () => {
    const sizes = (count: number) =>
      racksOf(
        Array.from({ length: count }, (_, at) => at),
        7,
      ).map(({ length }) => length);
    expect(sizes(0)).toEqual([]);
    expect(sizes(7)).toEqual([7]);
    expect(sizes(8)).toEqual([4, 4]);
    expect(sizes(17)).toEqual([6, 6, 5]);
  });
});
