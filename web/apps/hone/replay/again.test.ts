import { expect, it } from "vitest";
import { againFrom, againLeft, isAgain } from "./again";

it("goes back five seconds, and never before the film or the shift begins", () => {
  expect(againFrom(60, 0)).toEqual({ start: 55, end: 60 });
  expect(againFrom(32, 30)).toEqual({ start: 30, end: 32 });
  expect(againFrom(30.4, 30)).toBeUndefined();
});

it("ends where it was asked for, by a pause and by going elsewhere", () => {
  const again = { start: 55, end: 60 };
  const at = (seconds: number, playing = true) =>
    isAgain(again, { seconds, playing });
  // The picture that stands at a second may begin a little before it.
  expect(at(54.97)).toBe(true);
  expect(at(59.9)).toBe(true);
  expect(at(60)).toBe(false);
  expect(at(57, false)).toBe(false);
  expect(at(52)).toBe(false);
  expect(againLeft(again, 57.5)).toBe(0.5);
});
