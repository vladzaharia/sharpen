import { describe, expect, it } from "vitest";
import { minutes } from "../../../src/mobile/planner";
import {
  customPeriod,
  defaultHours,
  initialPeriod,
  localMinute,
  periodBounds,
} from "./ice-window";

const zone = "America/Los_Angeles";
const at = Date.parse("2026-12-18T07:50:23Z"); // Dec 17, 11:50 PM at the club
const to = at + 45 * 86400000;
describe("Find ice shortcuts", () => {
  it("opens the selected club day and starts at the next minute for custom input", () => {
    expect(initialPeriod(at, to, zone)).toBe("week");
    expect(initialPeriod(at, to, zone, "2026-12-17")).toBe("today");
    expect(initialPeriod(at, to, zone, "2026-12-18")).toBe("tomorrow");
    expect(initialPeriod(at, to, zone, "2026-12-24")).toEqual({
      start: Date.parse("2026-12-24T08:00Z"),
      end: Date.parse("2026-12-25T08:00Z"),
    });
    for (const day of ["2026-12-15", "2027-06-01"])
      expect(initialPeriod(at, to, zone, day)).toBe("week");
    expect(periodBounds("today", at, to, zone)).toEqual({
      start: at,
      end: Date.parse("2026-12-18T08:00Z"),
    });
    const { start, end } = defaultHours(at, to, zone);
    expect(localMinute(start, zone)).toBe("2026-12-17T23:51");
    expect(localMinute(end, zone)).toBe("2026-12-17T23:59");
    const midnight = defaultHours(Date.parse("2026-12-18T07:59:35Z"), to, zone);
    expect(localMinute(midnight.start, zone)).toBe("2026-12-18T00:00");
    expect(localMinute(midnight.end, zone)).toBe("2026-12-18T23:59");
    const tomorrow = periodBounds("tomorrow", at, to, zone);
    const hours = defaultHours(tomorrow.start, to, zone);
    expect(localMinute(hours.start, zone)).toBe("2026-12-18T00:00");
    expect(localMinute(hours.end, zone)).toBe("2026-12-18T23:59");
  });
  it("includes exactly seven local days, clamped to the schedule horizon", () => {
    expect(localMinute(periodBounds("week", at, to, zone).end, zone)).toBe(
      "2026-12-24T00:00",
    );
    expect(periodBounds("week", at, at + minutes, zone).end).toBe(at + minutes);
    const before = Date.parse("2026-10-31T22:00Z");
    const autumn = periodBounds("tomorrow", before, to, zone);
    expect(autumn.end - autumn.start).toBe(25 * 60 * minutes);
    const spring = periodBounds(
      "tomorrow",
      Date.parse("2026-03-07T22:00Z"),
      to,
      zone,
    );
    expect(spring.end - spring.start).toBe(23 * 60 * minutes);
  });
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
