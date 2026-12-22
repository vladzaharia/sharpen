import { describe, expect, it } from "vitest";
import { pale } from "../packages/ui/src/celly";

describe("the colors of a win", () => {
  it("leaves out pale ones in long and short form", () => {
    for (const color of ["#fff", "#FFF", "#eef", "#ffffff", "#f8fbfc"])
      expect(pale(color), color).toBe(true);
    for (const color of ["#12355f", "#f00", "#0f6a4a", "#7fd6f7"])
      expect(pale(color), color).toBe(false);
  });
});
