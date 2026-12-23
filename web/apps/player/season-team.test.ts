import { describe, expect, it } from "vitest";
import { bySweater } from "./season-team";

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
});
