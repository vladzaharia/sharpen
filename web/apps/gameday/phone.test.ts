import { describe, expect, it, vi } from "vitest";

// Only the words are tried here, not the row around them.
vi.mock("../../shell/account/block", () => ({}));
vi.mock("../../ui", () => ({}));
const { shownPhone } = await import("./phone");

describe("a phone number", () => {
  it("is written one way however it was typed", () => {
    for (const typed of [
      "+12065550108",
      "12065550108",
      "2065550108",
      "206-555-0108",
      "206.555.0108",
      "(206) 555-0108",
      "+1 206 555 0108",
    ])
      expect(shownPhone(typed)).toBe("(206) 555-0108");
  });
  it("from elsewhere stays as it was given", () => {
    for (const typed of ["+442079460958", "555-0108", "+33 1 99 00 12 34"])
      expect(shownPhone(typed)).toBe(typed);
  });
});
