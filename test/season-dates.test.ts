import { afterEach, describe, expect, it, vi } from "vitest";
import { seasonDates } from "../web/apps/office/season-lanes";

const ZONE = "America/Los_Angeles";
const march9 = (year: number) => Date.UTC(year, 2, 9, 20) / 1000;
const backwards = (year: number) =>
  seasonDates(march9(year), march9(year) - 40 * 86_400, ZONE);

describe("a season's dates", () => {
  afterEach(() => vi.useRealTimers());

  it("shows one day for a season that ends before it begins", () => {
    vi.setSystemTime(Date.UTC(2030, 0, 1, 20));
    expect(backwards(2030)).toBe("Mar 9");
  });

  it("names the year of a season that stands in another one", () => {
    vi.setSystemTime(Date.UTC(2030, 0, 1, 20));
    expect(backwards(2031)).toBe("Mar 9, 2031");
  });
});
