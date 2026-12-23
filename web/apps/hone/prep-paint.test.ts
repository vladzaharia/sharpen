import { describe, expect, it } from "vitest";
import { paintColors } from "../../../packages/ui/src/paint";
import { contrast } from "../../../packages/ui/src/palette";
import { bright, paintOf } from "./prep-paint";

const clubs = [
  "#0b6b46",
  "#0a1f44",
  "#c8102e",
  "#4b2e83",
  "#111111",
  "#000000",
];

describe("a club's field", () => {
  it.each(clubs)("carries black words on %s", (club) => {
    const { paint, ink, dim } = paintColors(bright(club));
    expect(ink).toBe("#000000");
    expect(contrast(ink, paint)).toBeGreaterThanOrEqual(6);
    expect(contrast(dim, paint)).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps a color that is bright enough", () => {
    expect(bright("#ffca46")).toBe("#ffca46");
  });

  it("keeps the hue", () => {
    const green = bright("#0b6b46");
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) =>
      Number.parseInt(green.slice(at, at + 2), 16),
    );
    expect(b / g).toBeCloseTo(0x46 / 0x6b, 1);
    expect(r / g).toBeCloseTo(0x0b / 0x6b, 1);
  });

  it("is steel without a color", () => {
    expect(paintOf()).toBe("steel");
    expect(paintOf("green")).toBe("steel");
  });
});
