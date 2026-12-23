import { describe, expect, it } from "vitest";
import { ApiError } from "../../../client";
import { rejoin } from "./deck";
import { refused } from "./route-load";
import { firstWay } from "./way";

describe("film that comes back with the signal", () => {
  const lost = { seconds: 40 };
  const shift = { start: 30, end: 60 };
  it("holds its second only for the same range", () => {
    expect(rejoin(lost, shift, { ...shift })).toBe(40);
    expect(rejoin(lost, undefined, undefined)).toBe(40);
    expect(rejoin(lost, shift, { start: 100, end: 130 })).toBe(100);
  });
  it("goes where the game line was moved to meanwhile", () => {
    expect(rejoin({ seconds: 40, asked: 500 }, shift, undefined)).toBe(500);
  });
});

describe("a request that fails beside the film", () => {
  it("closes the replay only on a refusal", () => {
    expect(refused(new ApiError("no", 403))).toBe(true);
    expect(refused(Error())).toBe(true);
    expect(refused(new TypeError("Failed to fetch"))).toBe(false);
    expect(refused(new SyntaxError("cut off"))).toBe(false);
    expect(refused(new ApiError("later", 503))).toBe(false);
    expect(refused(new ApiError("later", 429))).toBe(false);
  });
});

describe("the ways", () => {
  it("comes back from a drill the way it was left", () => {
    expect(firstWay(undefined, false, "events")).toBe("events");
    expect(firstWay(undefined, true, "events")).toBe("question");
  });
});
