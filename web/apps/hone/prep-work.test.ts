import { describe, expect, it } from "vitest";
import type { HoneData } from "../../../src/team/coaching/view";
import type { Read } from "./prep-words";
import { toWorkOn, workWords } from "./prep-work";

const read = (key: string, hits: number, kind = "team") =>
  ({ finding: { key, hits, seen: 5 }, subject: { kind } }) as unknown as Read;

describe("Work on it", () => {
  const items = [
    read("press1", 5),
    read("press2", 1),
    read("offside", 2),
    read("hold", 0, "scout"),
  ];
  it("takes the first cue that did not come off, or the chosen one", () => {
    expect(toWorkOn(items)).toBe(items[1]);
    expect(toWorkOn(items, "offside")).toBe(items[2]);
    expect(toWorkOn(items, "press1")).toBeUndefined();
    expect(toWorkOn(items, "hold")).toBeUndefined();
    expect(toWorkOn([read("offside", 0)])).toBeUndefined();
  });
  it("names the day only when a practice is next", () => {
    const at = (kind: string) =>
      ({
        timeZone: "America/Los_Angeles",
        // Tuesday evening there, Wednesday in UTC.
        next: { kind, startsAt: Date.UTC(2026, 11, 30, 4) / 1000 },
      }) as unknown as HoneData;
    expect(workWords(at("practice"))).toBe("Work on it Tuesday");
    expect(workWords(at("game"))).toBe("Work on it");
  });
});
