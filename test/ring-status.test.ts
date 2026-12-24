import { describe, expect, it } from "vitest";
import { ringStatus } from "../src/ring-status";

describe("ring status", () => {
  it("is empty at none left, low at the threshold, healthy above it", () => {
    expect(ringStatus(0, 320, 20)).toBe("empty");
    expect(ringStatus(-5, 320, 20)).toBe("empty");
    expect(ringStatus(64, 320, 20)).toBe("low");
    expect(ringStatus(65, 320, 20)).toBeUndefined();
    expect(ringStatus(17, 320, 5)).toBeUndefined();
  });
  it("handles capacity 0 and thresholds 0 and 100", () => {
    expect(ringStatus(0, 0, 20)).toBe("empty");
    expect(ringStatus(1, 320, 0)).toBeUndefined();
    expect(ringStatus(0, 320, 0)).toBe("empty");
    expect(ringStatus(320, 320, 100)).toBe("low");
  });
});
