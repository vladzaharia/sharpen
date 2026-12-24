import { describe, expect, it } from "vitest";
import { seasonDates } from "../web/apps/office/season-lanes";

describe("a season's dates", () => {
  it("shows one day for a season that ends before it begins", () => {
    const first = Date.UTC(2030, 2, 9, 20) / 1000;
    expect(seasonDates(first, first - 40 * 86_400, "America/Los_Angeles")).toBe(
      "Mar 9, 2030",
    );
  });
});
