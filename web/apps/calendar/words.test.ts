import { describe, expect, it } from "vitest";
import {
  hereTime,
  openAddress,
  openKey,
  rangeWords,
  shortPlace,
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
    expect(rangeWords(range("2026-12-10", "agenda"))).toBe("Dec 10 to 16");
    expect(weekWords("2026-12-28")).toBe("Dec 28 to Jan 3");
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

describe("the rink on a line", () => {
  it("drops the venue while all rinks are of one", () => {
    const place = shortPlace(["Iceplex Rink 2", "Iceplex Rink 1", "Upstairs"]);
    expect(place("Iceplex Rink 2")).toBe("Rink 2");
    expect(place("Upstairs")).toBe("Upstairs");
  });
  it("keeps the venue once there are two", () => {
    const place = shortPlace(["Iceplex Rink 2", "Northgate Rink 2"]);
    expect(place("Iceplex Rink 2")).toBe("Iceplex Rink 2");
  });
});

describe("the time where the reader is", () => {
  const at = Date.parse("2026-12-18T05:30:00Z") / 1000;
  it("is said when it differs", () => {
    expect(hereTime(at, "America/Los_Angeles", "America/New_York")).toBe(
      "12:30 AM ET",
    );
  });
  it("is left out when it is the same", () => {
    expect(hereTime(at, "America/Los_Angeles", "America/Tijuana")).toBeNull();
  });
});
