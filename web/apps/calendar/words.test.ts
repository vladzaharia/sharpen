import { describe, expect, it } from "vitest";
import {
  dayAnd,
  dayKept,
  hereTime,
  openAddress,
  openKey,
  rangeWords,
  weekWords,
} from "./words";

const range = (
  day: string,
  view: "agenda" | "month",
  today = "2026-12-16",
) => ({
  from: day,
  to: day,
  day,
  today,
  view,
});

describe("the name over the calendar", () => {
  it("is the month for this week and for a month", () => {
    expect(rangeWords(range("2026-12-16", "agenda"))).toBe("December");
    expect(rangeWords(range("2026-12-01", "month"))).toBe("December");
  });
  it("says the year when it is another one", () => {
    expect(rangeWords(range("2027-01-01", "month"))).toBe("January 2027");
  });
  it("is the days of another week", () => {
    expect(rangeWords(range("2026-12-10", "agenda"))).toBe("Dec 10 to Dec 16");
    expect(weekWords("2026-12-14", "2026-12-14")).toBe("Dec 14 to Dec 20");
  });
});

describe("the open plan in the address", () => {
  it("is found again from what it wrote", () => {
    const address = openAddress("ice-drop-in-7");
    expect(address).toEqual({ field: "iceTime", id: "drop-in-7" });
    expect(openKey({ iceTime: "drop-in-7" })).toBe("ice-drop-in-7");
  });
  it("is nothing for a booked sharpening", () => {
    expect(openAddress("sharpening-4-2")).toBeNull();
    expect(openKey({ day: "2026-12-16" })).toBeNull();
  });
});

it("says the day of a plan with what I answered", () => {
  expect(dayAnd("Tomorrow", "You’re in")).toBe("Tomorrow, you’re in");
  expect(dayAnd("Wed 23")).toBe("Wed 23");
});

describe("the time where the reader is", () => {
  const at = Date.parse("2026-12-18T05:30:00Z") / 1000;
  it("is said when it differs", () => {
    expect(hereTime(at, "America/Los_Angeles", "America/New_York")).toBe(
      "12:30\u00a0AM ET",
    );
  });
  it("is left out when it is the same", () => {
    expect(hereTime(at, "America/Los_Angeles", "America/Tijuana")).toBeNull();
  });
});

it("lets the chosen day go when a plan of another day is opened", () => {
  expect(dayKept("2026-12-23", "2026-12-23")).toBe("2026-12-23");
  expect(dayKept("2026-12-23", "2026-12-24")).toBe("");
  expect(dayKept("", "2026-12-24")).toBe("");
});
