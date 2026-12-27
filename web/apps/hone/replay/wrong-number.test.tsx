import { describe, expect, it } from "vitest";
import { printKey } from "../../../../src/team/coaching/replay-print";
import { ApiError } from "../../../client";
import { refusal, shownNumber, typedNumber } from "./wrong-number";

const ours = new Map([[printKey(17, 3), []]]) as Parameters<
  typeof shownNumber
>[1];

describe("a wrong number put right", () => {
  it("offers the path followed, whatever else wears its number", () => {
    // Two 17s in the picture share a print; the path says which was looked at.
    const followed = { path: 4, print: printKey(17, 3) };
    expect(shownNumber(followed, ours)).toBe(17);
  });
  it("offers nothing without a number, an opponent or nobody", () => {
    expect(shownNumber({ path: 4, print: null }, ours)).toBeUndefined();
    expect(
      shownNumber({ path: 4, print: printKey(17, 5) }, ours),
    ).toBeUndefined();
    expect(shownNumber(undefined, ours)).toBeUndefined();
  });
  it("takes one or two digits and no leading zero", () => {
    expect(["0", "7", "19", "99"].map(typedNumber)).toEqual([0, 7, 19, 99]);
    for (const text of ["", "100", "-1", "1.5", "07"])
      expect(typedNumber(text)).toBeUndefined();
  });
  it("says a refusal, a changed film or no answer", () => {
    expect(refusal(new ApiError("Not yours", 403))).toBe(
      "That number can't be changed here.",
    );
    expect(refusal(new ApiError("Film changed. Try again.", 409))).toBe(
      "Film changed. Try again.",
    );
    expect(refusal(new TypeError("offline"))).toBe("No answer. Try again.");
    expect(refusal(new ApiError("Wait", 429, 2_400_000))).toBe(
      "Try again in 40 min.",
    );
    expect(refusal(new ApiError("Busy", 429, 2_000))).toBe(
      "Try again in a moment.",
    );
  });
});
