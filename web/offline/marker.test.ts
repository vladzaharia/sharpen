import { expect, it } from "vitest";
import { markerIn } from "./marker";

const value = "AbCdEfGhIjKlMnOpQrSt_-";
it("reads one whole marker, or none", () => {
  expect(markerIn(`theme=x; sharpen_marker=${value}; a=b`)).toBe(value);
  for (const cookies of [
    "",
    "sharpen_marker=",
    "sharpen_marker=short",
    `other_sharpen_marker=${value}`,
    `sharpen_marker=${value}; sharpen_marker=${value}`,
  ])
    expect(markerIn(cookies)).toBeUndefined();
});
