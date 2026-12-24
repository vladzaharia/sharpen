import { expect, it } from "vitest";
import { clubDates, clubDay, setClubZone } from "./club-zone";

it("names a late game by the club's day", () => {
  // Dec 10 at 1:00 in Toronto, still Dec 9 in Los Angeles.
  const at = Date.parse("2026-12-10T06:00:00Z") / 1000;
  setClubZone("America/Toronto");
  expect(clubDay(at)).toContain("10");
  expect(clubDates([at])(at)).toBe(clubDay(at));
  setClubZone(undefined);
  expect(clubDay(at)).toContain("9");
});
