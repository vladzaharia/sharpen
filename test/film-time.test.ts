import { describe, expect, it } from "vitest";
import { filmClock } from "../src/team/film-facts";
import { filmSeconds } from "../web/apps/gameday/film-time";

describe("ice time as typed", () => {
  it("goes there and back", () => {
    for (const seconds of [1, 59, 60, 72, 888, 21600])
      expect(filmSeconds(filmClock(seconds))).toBe(seconds);
    expect(filmClock(filmSeconds("14:48"))).toBe("14:48");
  });
  it("reads bare minutes", () => {
    expect(filmSeconds("14")).toBe(840);
    expect(filmSeconds(" 14 ")).toBe(840);
  });
  it("refuses half-typed seconds and nonsense", () => {
    for (const text of ["14:5", "14:60", "14:", ":30", "", "abc", "1.5", "-3"])
      expect(filmSeconds(text)).toBeNaN();
  });
});
