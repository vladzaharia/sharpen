import { expect, it } from "vitest";
import { boardStep } from "./board-keys";

// Three days: a date and two plates, a date alone, a date and one plate.
const rows = [3, 1, 2];

it("walks a day's plates sideways and the days up and down, and stops at the edges", () => {
  expect(boardStep(rows, [0, 0], "ArrowRight")).toEqual([0, 1]);
  expect(boardStep(rows, [0, 2], "ArrowRight")).toBeNull();
  expect(boardStep(rows, [0, 2], "ArrowDown")).toEqual([1, 0]);
  expect(boardStep(rows, [2, 1], "ArrowUp")).toEqual([1, 0]);
  expect(boardStep(rows, [0, 0], "ArrowUp")).toBeNull();
  expect(boardStep(rows, [0, 1], "End")).toEqual([0, 2]);
  expect(boardStep(rows, [0, 1], "Home")).toEqual([0, 0]);
  expect(boardStep(rows, [0, 0], "Enter")).toBeNull();
});
