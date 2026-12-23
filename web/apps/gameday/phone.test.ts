import { describe, expect, it, vi } from "vitest";

// Only the words are tried here, not the row around them.
vi.mock("../../ui", () => ({}));
const { showPhone } = await import("../../profile-phone");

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
      expect(showPhone(typed)).toBe("(206) 555-0108");
  });
  it("from elsewhere stays as it was given", () => {
    for (const typed of ["+442079460958", "555-0108", "+33 1 99 00 12 34"])
      expect(showPhone(typed)).toBe(typed);
  });
});
