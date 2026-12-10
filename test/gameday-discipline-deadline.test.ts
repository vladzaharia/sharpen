import { describe, expect, it } from "vitest";
import { isPast } from "../web/team/format";

// 2026-12-09 12:00 in Los Angeles is 20:00 UTC.
const noon = Date.UTC(2026, 11, 9, 20) / 1000;

describe("an appeal deadline against today", () => {
  it("is not past on its own day", () => {
    expect(isPast("2026-12-09", noon)).toBe(false);
  });
  it("is not past the day before it", () => {
    expect(isPast("2026-12-10", noon)).toBe(false);
  });
  it("is past the day after it", () => {
    expect(isPast("2026-12-08", noon)).toBe(true);
  });
  it("counts the day in the default zone, not UTC", () => {
    // 2026-12-10 03:00 UTC is still Dec 9 in Los Angeles.
    const late = Date.UTC(2026, 11, 10, 3) / 1000;
    expect(isPast("2026-12-09", late)).toBe(false);
    expect(isPast("2026-12-09", late + 6 * 3600)).toBe(true);
  });
});
