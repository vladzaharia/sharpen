import { describe, expect, it } from "vitest";
import { printKey } from "../../../../src/team/coaching/replay-print";
import { rowJersey } from "./row-jersey";

const [white, black] = [1, 2];
const jerseys = [
  printKey(24, white),
  printKey(24, black),
  printKey(9, white),
  printKey(44),
];

describe("the jersey of the row", () => {
  it("is the one of that number", () => {
    expect(rowJersey(jerseys, { number: 9 })).toBe(printKey(9, white));
  });
  it("tells two of one number apart by my team's color", () => {
    const me = { number: 9, color: white };
    expect(rowJersey(jerseys, { number: 24, ours: true }, me)).toBe(
      printKey(24, white),
    );
    expect(rowJersey(jerseys, { number: 24, ours: false }, me)).toBe(
      printKey(24, black),
    );
  });
  it("is nobody's while it is not known whose", () => {
    expect(rowJersey(jerseys, { number: 24, ours: true })).toBeUndefined();
    expect(rowJersey(jerseys, { number: 44 })).toBeUndefined();
    expect(rowJersey(jerseys, { number: null })).toBeUndefined();
    expect(
      rowJersey(
        jerseys,
        { number: 9, ours: false },
        { number: 7, color: white },
      ),
    ).toBeUndefined();
  });
});
