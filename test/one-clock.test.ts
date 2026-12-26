import { describe, expect, it } from "vitest";
import {
  awayZone,
  clock,
  clockOfDay,
  clockParts,
  dateLabel,
  dateRange,
  dayAndTime,
  dayLabel,
  dayOfDate,
  dayWord,
  gameDay,
  length,
  moment,
  range,
  until,
  weekStart,
} from "../src/core/game-clock";

const LA = "America/Los_Angeles";
const NY = "America/New_York";
const at = (words: string) => Date.parse(words) / 1000;
/** A screen's times hold together with a space that never breaks. */
const plain = (words: string) => words.replaceAll("\u00a0", " ");
// 7:15 PM in Los Angeles on Saturday, 10:15 PM in New York.
const game = at("2026-12-26T19:15:00-08:00");

describe("the one form of dates and times", () => {
  it("writes minutes and PM always", () => {
    expect(clock(game, LA)).toBe("7:15\u00a0PM");
    expect(clock(at("2026-12-26T12:00:00-08:00"), LA, "context")).toBe(
      "12:00 PM",
    );
    expect(plain(clockOfDay(0))).toBe("12:00 AM");
    expect(plain(clockOfDay(18 * 60))).toBe("6:00 PM");
    expect(clockParts(game, NY)).toEqual({ time: "10:15", suffix: "PM" });
  });
  it("names the day in its own zone, on both sides of midnight", () => {
    expect(dayLabel(game, null, LA)).toBe("Sat Dec 26");
    const late = at("2026-12-26T23:59:59-08:00");
    expect(dayLabel(late, null, LA)).toBe("Sat Dec 26");
    expect(dayLabel(late, null, NY)).toBe("Sun Dec 27");
    expect(dayLabel(at("2026-12-27T00:00:00-08:00"), null, LA)).toBe(
      "Sun Dec 27",
    );
  });
  it("leaves the year out on both sides of New Year", () => {
    expect(dayLabel(game, at("2027-01-02T12:00:00-08:00"), LA)).toBe(
      "Sat Dec 26",
    );
    expect(dayOfDate("2027-01-02", "2026-12-26")).toBe("Sat Jan 2");
    expect(dateLabel("2027-10-21", "2026-12-26")).toBe("Oct 21");
    expect(dateLabel("2027-10-22", "2026-12-26")).toBe("Oct 22, 2027");
    expect(dateLabel("2026-03-01", "2026-12-26")).toBe("Mar 1, 2026");
  });
  it("adds the year only when the date is far off", () => {
    const now = at("2027-11-02T12:00:00-08:00");
    expect(dayLabel(game, now, LA)).toBe("Sat Dec 26, 2026");
    expect(plain(dayAndTime(game, game, LA))).toBe("Sat Dec 26, 7:15 PM");
    expect(plain(dayAndTime(game, now, LA))).toBe("Sat Dec 26, 2026, 7:15 PM");
    expect(dateLabel("2026-12-26", null)).toBe("Dec 26");
    expect(dayOfDate("2026-12-26", "2027-01-01")).toBe("Sat Dec 26");
    // It is already 2027 in New York.
    const eve = at("2026-12-31T22:00:00-08:00");
    expect(dayLabel(eve, eve, LA)).toBe("Thu Dec 31");
    expect(dayLabel(game, eve, NY)).toBe("Sat Dec 26");
  });
  it("writes nothing for a broken date", () => {
    for (const broken of ["", "2026-13-40", "soon"]) {
      expect(dateLabel(broken, "2026-12-01")).toBe("");
      expect(dayOfDate(broken, null)).toBe("");
      expect(dateRange(broken, "2026-12-01", null)).toBe("");
    }
    expect(dateLabel("2026-12-26", "")).toBe("Dec 26");
  });
  it("joins two dates", () => {
    expect(dateRange("2026-12-14", "2026-12-20", "2026-12-01")).toBe(
      "Dec 14 to Dec 20",
    );
    expect(dateRange("2026-12-14", "2027-01-03", "2026-12-01")).toBe(
      "Dec 14 to Jan 3",
    );
    expect(dateRange("2026-12-14", "2028-01-03", "2026-12-01")).toBe(
      "Dec 14, 2026 to Jan 3, 2028",
    );
    expect(dateRange("2026-12-14", "2026-12-14", "2027-12-01")).toBe(
      "Dec 14, 2026",
    );
  });
  it("says tonight from 5 PM, today, tomorrow, then the day", () => {
    const now = at("2026-12-26T00:00:00-08:00");
    expect(gameDay(game, now, LA)).toBe("Tonight");
    expect(gameDay(at("2026-12-26T16:59:00-08:00"), now, LA)).toBe("Today");
    expect(gameDay(at("2026-12-26T17:00:00-08:00"), now, LA)).toBe("Tonight");
    expect(gameDay(game, now - 1, LA)).toBe("Tomorrow");
    expect(gameDay(game, now - 86_401, LA)).toBe("Sat Dec 26");
    expect(dayWord(game, now - 86_401, LA)).toBe("Sat");
    expect(dayWord(game, now - 6 * 86_400, LA)).toBe("Sat");
    expect(dayWord(game, now - 7 * 86_400, LA)).toBe("Dec 26");
    expect(dayWord(game, now + 3 * 86_400, LA)).toBe("Sat 26");
  });
  it("counts the small hours to the night before", () => {
    const late = at("2026-12-27T00:19:00-08:00");
    const seen = (now: string) => dayWord(late, at(now), LA);
    expect(seen("2026-12-26T23:40:00-08:00")).toBe("Tonight");
    expect(seen("2026-12-26T09:00:00-08:00")).toBe("Tonight");
    expect(seen("2026-12-27T00:05:00-08:00")).toBe("Tonight");
    expect(seen("2026-12-27T09:00:00-08:00")).toBe("Today");
    expect(seen("2026-12-25T21:00:00-08:00")).toBe("Sun");
    // Seen in the small hours a day before, it is the next night.
    expect(seen("2026-12-26T00:19:00-08:00")).toBe("Tomorrow");
    expect(
      dayWord(
        at("2026-12-27T05:00:00-08:00"),
        at("2026-12-26T23:40:00-08:00"),
        LA,
      ),
    ).toBe("Tomorrow");
  });
  it("names the month from the seventh day on, and across a month", () => {
    const now = at("2026-12-23T12:00:00-08:00");
    const away = (days: number) => dayWord(now + days * 86_400, now, LA);
    expect([6, 7, 26, 40].map(away)).toEqual([
      "Tue",
      "Dec 30",
      "Jan 18",
      "Feb 1",
    ]);
    expect([-6, -7, -40].map(away)).toEqual(["Thu 17", "Dec 16", "Nov 13"]);
    const early = at("2027-03-02T12:00:00-08:00");
    expect(dayWord(early - 3 * 86_400, early, LA)).toBe("Feb 27");
  });
  it("says from when, and until when", () => {
    expect(plain(range(game, game + 4500, LA))).toBe("7:15–8:30 PM");
    expect(plain(range(at("2026-12-26T11:00:00-08:00"), game, LA))).toBe(
      "11:00 AM–7:15 PM",
    );
    expect(plain(until(game, game - 60, LA))).toBe("Until 7:15 PM");
    expect(plain(until(game + 6 * 3600, game, LA))).toBe("Until Sun 1:15 AM");
    expect(plain(until(game + 7 * 86_400, game, LA))).toBe(
      "Until Jan 2, 7:15 PM",
    );
    expect(plain(range(game, game + 86_400, LA))).toBe("7:15 PM–7:15 PM");
  });
  it("says when a thing was done", () => {
    expect(plain(moment(game, game + 60, LA))).toBe("Today 7:15 PM");
    expect(plain(moment(game, at("2026-12-27T00:00:00-08:00"), LA))).toBe(
      "Sat 7:15 PM",
    );
    expect(plain(moment(game, game + 6 * 86_400, LA))).toBe("Sat 7:15 PM");
    expect(
      plain(moment(game, at("2026-12-30T19:15:00-08:00") + 3 * 86_400, LA)),
    ).toBe("Dec 26, 7:15 PM");
  });
  it("says that a planned time is tomorrow", () => {
    expect(plain(moment(game, game - 86_400, LA))).toBe("Tomorrow 7:15 PM");
  });
  it("writes a length in hours and minutes", () => {
    expect([19, 75, 120, 0].map(length)).toEqual([
      "19 min",
      "1 h 15 min",
      "2 h",
      "0 min",
    ]);
    expect(length(-65)).toBe("0 min");
  });
  it("names the zone only when it is not the reader's", () => {
    expect(awayZone(game, LA, LA)).toBeNull();
    expect(awayZone(game, LA, NY)).toBe("PT");
    // Phoenix keeps the clock of Denver in the winter.
    expect(awayZone(game, "America/Denver", "America/Phoenix")).toBeNull();
  });
  it("begins the week on Sunday", () => {
    expect(weekStart("2026-12-26").toString()).toBe("2026-12-20");
    expect(weekStart("2026-12-27").toString()).toBe("2026-12-27");
  });
});
