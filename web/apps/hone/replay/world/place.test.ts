import { describe, expect, it } from "vitest";
import type { GameRecord } from "../../../../../src/team/coaching/record/judge";
import { placeAt } from "./place";

// Ten moments a second: a foot each, seen up to 0.2 s, then worked out.
const record = {
  show(_: number, at: number) {
    const m = Math.floor(at * 10 + 0.5);
    if (m > 5) return null;
    return { x: 10 + m, y: 20, off: 0, as: m <= 2 ? "seen" : "worked" };
  },
} as unknown as GameRecord;

describe("where somebody is", () => {
  it("lies between two moments, known as the nearer one", () => {
    expect(placeAt(record, 1, 0.1)).toEqual({ at: [11, 20], as: "seen" });
    const between = placeAt(record, 1, 0.225);
    expect(between?.at[0]).toBeCloseTo(12.25, 6);
    expect(between?.as).toBe("seen");
    expect(placeAt(record, 1, 0.275)?.as).toBe("worked");
  });

  it("stays put at the end and is nowhere after it", () => {
    expect(placeAt(record, 1, 0.52)?.at).toEqual([15, 20]);
    expect(placeAt(record, 1, 0.6)).toBeNull();
  });
});
