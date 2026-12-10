import { describe, expect, it } from "vitest";
import { defaultStep, isGameStep, stepStarts } from "../web/apps/gameday/steps";

const MINUTE = 60;
const start = 1_800_000_000;
const at = (seconds: number) => seconds * 1000;

describe("the default Game Day step", () => {
  const game = { startsAt: start, endsAt: start + 75 * MINUTE };

  it("is Lineup until 90 minutes before the start", () => {
    expect(defaultStep(game, at(start - 3 * 3600))).toBe("lineup");
    expect(defaultStep(game, at(start - 90 * MINUTE - 1))).toBe("lineup");
  });

  it("is Roll call from 90 minutes before the start until the game ends", () => {
    expect(defaultStep(game, at(start - 90 * MINUTE))).toBe("roll");
    expect(defaultStep(game, at(start))).toBe("roll");
    expect(defaultStep(game, at(start + 75 * MINUTE - 1))).toBe("roll");
  });

  it("is Wrap-up from the end of the game", () => {
    expect(defaultStep(game, at(start + 75 * MINUTE))).toBe("after");
    expect(defaultStep(game, at(start + 24 * 3600))).toBe("after");
  });

  it("gives a game with no end time 90 minutes", () => {
    const open = { startsAt: start };
    expect(defaultStep(open, at(start + 89 * MINUTE))).toBe("roll");
    expect(defaultStep(open, at(start + 90 * MINUTE))).toBe("after");
    expect(
      defaultStep({ startsAt: start, endsAt: null }, at(start + 91 * MINUTE)),
    ).toBe("after");
  });

  it("gives the track the same moments the default step switches at", () => {
    const { roll, after } = stepStarts(game);
    expect(defaultStep(game, at(roll) - 1)).toBe("lineup");
    expect(defaultStep(game, at(roll))).toBe("roll");
    expect(defaultStep(game, at(after) - 1)).toBe("roll");
    expect(defaultStep(game, at(after))).toBe("after");
  });
});

describe("a step in the address", () => {
  it("accepts only the three steps", () => {
    expect(["lineup", "roll", "after"].every(isGameStep)).toBe(true);
    expect(isGameStep("tab")).toBe(false);
    expect(isGameStep(undefined)).toBe(false);
  });
});
