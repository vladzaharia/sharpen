import { describe, expect, it } from "vitest";
import { minutes } from "../../../src/mobile/planner";
import { customPeriod } from "./ice-window";

const zone = "America/Los_Angeles";
const at = Date.parse("2026-12-18T07:50:23Z"); // Dec 17, 11:50 PM at the club
const to = at + 45 * 86400000;
describe("The hours of a trip", () => {
  it("allows a fall-back week while rejecting skipped, repeated, reversed or unavailable times", () => {
    const from = Date.parse("2026-01-01T08:00Z");
    const pick = (a: string, b: string) => customPeriod(a, b, from, to, zone);
    const full = pick("2026-10-28 12:00", "2026-11-04 12:00");
    expect(full.end - full.start).toBe(169 * 60 * minutes);
    expect(() => pick("2026-10-28 12:00", "2026-11-04 12:01")).toThrow(
      /seven days/,
    );
    for (const hour of ["2026-11-01 01:30", "2026-03-08 02:30"])
      expect(() => pick(hour, "2026-12-18 01:00")).toThrow(/ambiguous/);
    expect(() => pick("2026-12-18 11:00", "2026-12-18 10:00")).toThrow(/later/);
    expect(() => pick("2025-12-31 11:00", "2025-12-31 14:00")).toThrow(
      /future/,
    );
    expect(() => pick("2027-03-18 11:00", "2027-03-18 14:00")).toThrow(
      /earlier/,
    );
  });
});
