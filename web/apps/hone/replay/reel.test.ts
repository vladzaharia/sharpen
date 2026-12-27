import { expect, it } from "vitest";
import { allShifts, endToEnd, iceTime, shiftAt, shiftFilm } from "./reel";

it("has nothing to play for somebody who did not play", () => {
  expect(shiftFilm([], 3600)).toEqual([]);
  // A shift that lies after the film is none either.
  expect(shiftFilm([{ from: 90, to: 120 }], 80)).toEqual([]);
});

it("keeps a shift whole over the change of a minute, and ends with the film", () => {
  const shifts = shiftFilm(
    [
      { from: 52, to: 66 },
      { from: 118, to: 130 },
    ],
    124,
  );
  expect(shifts).toEqual([
    { start: 52, end: 66 },
    { start: 118, end: 124 },
  ]);
  expect(iceTime(shifts)).toBe(20);
  expect(allShifts(shifts.length)).toBe("All 2 shifts");
  expect(allShifts(1)).toBe("1 shift");
});

it("lays the shifts end to end, each as wide as it is long", () => {
  const shifts = [
    { start: 10, end: 40 },
    { start: 100, end: 110 },
  ];
  expect(endToEnd(shifts)).toEqual([
    { start: 0, width: 0.75 },
    { start: 0.75, width: 0.25 },
  ]);
  expect([0, 0.74, 0.75, 1].map((part) => shiftAt(shifts, part))).toEqual([
    0, 0, 1, 1,
  ]);
});
