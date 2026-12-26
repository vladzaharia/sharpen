import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it } from "vitest";
import { comingThursday, withHomeWeek } from "../src/home-week.ts";
import page from "../web/generated/site.html?raw";

const at = (time: string) =>
  Temporal.ZonedDateTime.from(`${time}[America/Los_Angeles]`);

describe("the dates on the home page", () => {
  it("shows a game that is still to come, at any hour of any day", () => {
    let now = at("2026-10-25T00:00");
    const end = at("2027-04-01T00:00");
    while (Temporal.ZonedDateTime.compare(now, end) < 0) {
      const thursday = comingThursday(now);
      expect(thursday.dayOfWeek).toBe(4);
      const start = thursday.toZonedDateTime({
        timeZone: now.timeZoneId,
        plainTime: "21:30",
      });
      const wait = now.until(start, { largestUnit: "hours" }).total("hours");
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(7 * 24 + 1);
      now = now.add({ hours: 1 });
    }
  });

  it("moves on when the puck drops", () => {
    expect(String(comingThursday(at("2026-12-31T21:29")))).toBe("2026-12-31");
    expect(String(comingThursday(at("2026-12-31T21:30")))).toBe("2027-01-07");
  });

  it("writes the week around the game in our one form", () => {
    const now = at("2026-12-25T12:00");
    expect(
      withHomeWeek("{{day-7}} {{date-7}}, {{day+0}}, {{day+6}}", now),
    ).toBe("Thu Dec 24 24, Thu Dec 31, Wed Jan 6, 2027");
    const shown = withHomeWeek(page, now);
    expect(shown).not.toMatch(/\{\{(day|date)/);
    expect(shown).toContain("Thu Dec 31, 9:30\u00a0PM");
    expect(page).not.toMatch(/\b(Sun|Mon|Tue|Wed|Thu|Fri|Sat) Dec \d/);
  });
});
