import { describe, expect, it } from "vitest";
import {
  anyHours,
  beyondWords,
  dayFits,
  fieldHour,
  hourField,
  hourOf,
  hoursWord,
  hourWord,
  inPeriod,
  keyHour,
  knowsDays,
  moveEnd,
  onBoard,
  searchPeriod,
  tripFits,
} from "./ice-board";
import { boardDays } from "./week-marks";

const zone = "America/Los_Angeles";
const evening = { ...anyHours, from: 17, to: 23 };

describe("the board of ice", () => {
  it("says an hour as a clock does", () => {
    expect([5, 12, 20.5, 24, 25].map(hourWord)).toEqual([
      "5 AM",
      "12 PM",
      "8:30 PM",
      "12 AM",
      "1 AM",
    ]);
  });
  it("counts past midnight from the day before", () => {
    const late = Date.parse("2026-12-18T08:30:00Z");
    expect(hourOf("2026-12-17", late, zone)).toBe(24.5);
    expect(hourOf("2026-12-18", late, zone)).toBe(0.5);
  });
  it("keeps the wall clock on the day that the clocks change", () => {
    const noon = Date.parse("2026-11-01T20:00:00Z");
    expect(hourOf("2026-11-01", noon, zone)).toBe(12);
  });
  it("reads and writes a time field", () => {
    expect([5, 17.25, 25].map(hourField)).toEqual(["05:00", "17:15", "01:00"]);
    expect(fieldHour("01:00", "to")).toBe(25);
    expect(fieldHour("01:00", "from")).toBe(1);
    expect(fieldHour("22:30", "to")).toBe(22.5);
  });
  it("moves an end by half hours, and never past the other", () => {
    expect(moveEnd(evening, "from", 18.3).from).toBe(18.5);
    expect(moveEnd(evening, "from", 24).from).toBe(21);
    expect(moveEnd(evening, "to", 3).to).toBe(19);
    expect(moveEnd(evening, "to", 40).to).toBe(25);
    expect(keyHour("End", 9)).toBeGreaterThan(25);
    expect(keyHour("Enter", 9)).toBeNull();
  });
  it("leaves an end on the edge open", () => {
    const dawn = { leave: 4.5, home: 7 };
    expect(tripFits("2026-12-17", dawn, anyHours)).toBe(true);
    expect(tripFits("2026-12-17", dawn, { ...anyHours, from: 6 })).toBe(false);
    expect(tripFits("2026-12-17", { leave: 17, home: 23 }, evening)).toBe(true);
    expect(tripFits("2026-12-17", { leave: 17, home: 23.5 }, evening)).toBe(
      false,
    );
  });
  it("tells a weeknight from a weekend", () => {
    expect(dayFits("2026-12-18", "weeknights")).toBe(true);
    expect(dayFits("2026-12-19", "weeknights")).toBe(false);
    expect(dayFits("2026-12-19", "weekend")).toBe(true);
  });
  it("names the hours", () => {
    expect(hoursWord(anyHours)).toBe("Any time");
    expect(hoursWord({ ...anyHours, from: 17 })).toBe("After 5 PM");
    expect(hoursWord({ ...anyHours, to: 21 })).toBe("Home by 9 PM");
    expect(hoursWord(evening)).toBe("5 PM to 11 PM");
    expect(hoursWord({ ...anyHours, days: "weekend" })).toBe("Weekend");
    expect(hoursWord({ from: 17, to: 25, days: "weeknights" })).toBe(
      "Weeknights, after 5 PM",
    );
  });
});

it("judges a skate of a week by its start, and of a trip by all of it", () => {
  const period = { start: 0, end: 100 };
  const range = { start: 80, end: 120 };
  expect(inPeriod(range, 90, period, false)).toBe(true);
  expect(inPeriod(range, 100, period, false)).toBe(false);
  expect(inPeriod(range, 90, period, true)).toBe(false);
});

describe("what is searched for a board's ice", () => {
  const days = boardDays("2026-12-21");
  const zone = "America/Los_Angeles";
  const at = (iso: string) => Date.parse(`${iso}-08:00`);
  const known = { at: at("2026-12-01T00:00"), to: at("2027-01-05T00:00") };

  it("takes in the way home from a late skate on the last day and the way there to an early one", () => {
    const period = searchPeriod(days, zone, known);
    expect(period.end).toBeGreaterThanOrEqual(at("2026-12-28T00:30"));
    expect(period.start).toBeLessThanOrEqual(at("2026-12-20T23:00"));
    expect(onBoard("2026-12-27", days)).toBe(true);
    expect(onBoard("2026-12-28", days)).toBe(false);
  });

  it("knows nothing of a week gone by or past the plans, and says how far it reaches", () => {
    expect(knowsDays(days, zone, known)).toBe(true);
    expect(knowsDays(boardDays("2026-11-20"), zone, known)).toBe(false);
    expect(knowsDays(boardDays("2027-01-05"), zone, known)).toBe(false);
    expect(beyondWords(known.to, zone)).toEqual([
      "Ice can be",
      "searched until",
      "Mon Jan 4",
    ]);
    expect(beyondWords(at("2027-01-05T12:00"), zone)[2]).toBe("Tue Jan 5");
  });

  it("never searches before the plans were read", () => {
    const read = at("2026-12-22T09:00");
    expect(searchPeriod(days, zone, { ...known, at: read }).start).toBe(read);
  });
});
