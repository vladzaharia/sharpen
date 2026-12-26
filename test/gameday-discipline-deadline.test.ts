import { describe, expect, it } from "vitest";
import { appealDeadlineStatus } from "../src/copy";
import { todayIn } from "../src/team/discipline";
import { DEFAULT_TIMEZONE } from "../src/zones";

// 2026-12-09 12:00 in Los Angeles is 20:00 UTC.
const noon = Date.UTC(2026, 11, 9, 20) / 1000;
const status = (date: string, now: number, zone = DEFAULT_TIMEZONE) =>
  appealDeadlineStatus(date, todayIn(now, zone).toString());

describe("an appeal deadline against today", () => {
  it("is not past on its own day", () => {
    expect(status("2026-12-09", noon)).toMatchObject({
      label: "Appeal by Wed Dec 9",
      passed: false,
    });
  });
  it("is not past the day before it", () => {
    expect(status("2026-12-10", noon).passed).toBe(false);
  });
  it("is past the day after it", () => {
    expect(status("2026-12-08", noon)).toMatchObject({
      label: "Appeal deadline passed Tue Dec 8",
      passed: true,
    });
  });
  it("counts the day in the default zone, not UTC", () => {
    // 2026-12-10 03:00 UTC is still Dec 9 in Los Angeles.
    const late = Date.UTC(2026, 11, 10, 3) / 1000;
    expect(status("2026-12-09", late).passed).toBe(false);
    expect(status("2026-12-09", late + 6 * 3600).passed).toBe(true);
  });
  it("passes at the club's midnight after a short daylight saving day", () => {
    const midnight = Date.parse("2026-03-09T04:00:00Z") / 1000;
    const date = "2026-03-08";
    expect(status(date, midnight - 1, "America/New_York").passed).toBe(false);
    expect(status(date, midnight, "America/New_York").passed).toBe(true);
    expect(status(date, midnight, "America/Los_Angeles").passed).toBe(false);
  });
});
