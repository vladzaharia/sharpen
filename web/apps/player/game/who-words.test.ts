import { describe, expect, it } from "vitest";
import { benchWords, goalieWords } from "./who-words";

const counts = (skaters: number, max: number | null, goalies = 1) => ({
  skaters: { in: skaters, max },
  goalies: { in: goalies },
});

describe("who is coming", () => {
  it("says a full bench only when every skater's seat is taken", () => {
    expect(benchWords(counts(12, 12))).toBe("Full bench, 1 goalie");
    expect(benchWords(counts(11, 12))).toBe("11 skaters, 1 goalie");
    expect(benchWords(counts(1, null, 2))).toBe("1 skater, 2 goalies");
    expect(benchWords(null)).toBeNull();
  });
  it("names the empty net where it is asked to", () => {
    expect(benchWords(counts(11, 12, 0))).toBe("11 skaters");
    expect(benchWords(counts(12, 12, 0), true)).toBe("Full bench, no goalie");
    expect(goalieWords()).toBe("No goalie yet");
    expect(goalieWords("Max Pell")).toBe("No goalie yet, maybe Max Pell");
  });
});
