import { describe, expect, it } from "vitest";
import { watchLine } from "../src/copy";

describe("watchLine", () => {
  it("writes goals, assists and games with real plurals", () => {
    expect(watchLine({ games: 9, goals: 8, assists: 5 })).toBe(
      "8 goals, 5 assists in 9 games",
    );
    expect(watchLine({ games: 3, goals: 1, assists: 1 })).toBe(
      "1 goal, 1 assist in 3 games",
    );
  });
  it("leaves a zero out", () => {
    expect(watchLine({ games: 9, goals: 0, assists: 3 })).toBe(
      "3 assists in 9 games",
    );
    expect(watchLine({ games: 4, goals: 2, assists: 0 })).toBe(
      "2 goals in 4 games",
    );
  });
  it("never says zero goals", () => {
    expect(watchLine({ games: 1, goals: 0, assists: 0 })).toBe(
      "No points in 1 game",
    );
  });
});
