import { expect, it } from "vitest";
import { filmAway } from "./keys";

const step = (isIntersecting: boolean, bottom: number) => ({
  isIntersecting,
  boundingClientRect: { bottom } as DOMRectReadOnly,
});
const out = step(false, -40);
const back = step(true, 300);

it("goes by the newest of the steps a busy page tells at once", () => {
  expect(filmAway([out])).toBe(true);
  expect(filmAway([out, back])).toBe(false);
  expect(filmAway([back, out])).toBe(true);
  // Below the window it is still to come.
  expect(filmAway([step(false, 1200)])).toBe(false);
  expect(filmAway([])).toBe(false);
});
