import { describe, expect, it } from "vitest";
import { paintColors } from "../../../packages/ui/src/paint";
import { contrast } from "../../../packages/ui/src/palette";
import { paintOf } from "./prep-paint";

describe("a club's field", () => {
  it.each([
    "#0b6b46",
    "#0a1f44",
    "#c8102e",
    "#111111",
    "#000000",
    "#808080",
    "#ffca46",
    "#ffffff",
  ])("is %s itself with words that are read on it", (club) => {
    expect(paintOf(club)).toEqual({ team: club });
    const { paint, ink, dim } = paintColors(club);
    expect(contrast(ink, paint)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dim, paint)).toBeGreaterThanOrEqual(4.5);
  });

  it("is steel without a color", () => {
    expect(paintOf()).toBe("steel");
    expect(paintOf("green")).toBe("steel");
  });
});
