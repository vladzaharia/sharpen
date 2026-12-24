import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pairPicture } from "../src/sharpening/words";

const ZONE = "America/Los_Angeles";
const at = (iso: string) => Date.parse(iso) / 1000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse("2026-12-10T12:00:00-08:00"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a date drawn for another year", () => {
  it("keeps the day of the month whole", () => {
    const { alt, data } = pairPicture(
      '1/2"',
      at("2027-01-03T19:00:00-08:00"),
      ZONE,
      "Sharpened",
    ) as { alt: string; data: { day: string; date: string } };
    expect([data.day, data.date]).toEqual(["Sun", "3"]);
    expect(alt).toContain("Sharpened, Sun 3, ");
  });
});
