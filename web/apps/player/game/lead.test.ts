import { describe, expect, it } from "vitest";
import type { GoalStep } from "./goals";
import { clockAt, isWhole, leadOf, moodOf } from "./lead";

const step = (
  score: [number, number],
  period: number | null = 1,
  time: string | null = null,
  more: Partial<GoalStep> = {},
): GoalStep => ({ key: score.join(), score, period, time, ...more });

describe("the lead as steps", () => {
  it("draws a step up and a step down", () => {
    const lead = leadOf([step([1, 0]), step([2, 0], 2), step([2, 1], 3)]);
    expect(lead).toMatchObject({ height: 2, under: 0, level: [1, 2, 1] });
    expect(lead.edge).toBe("M0 100H14.67V50H44.00V0H73.33V50H100");
    expect(lead.area.endsWith("V100H0Z")).toBe(true);
  });
  it("goes under a tied score", () => {
    const lead = leadOf([step([0, 1]), step([0, 2])]);
    expect(lead).toMatchObject({ height: 3, under: 2, level: [1, 0] });
  });
});

describe("goals that are missing", () => {
  const ours = [step([1, 0]), step([2, 0])];
  it("knows whether the goals add up to the final", () => {
    expect(isWhole(ours, { home: 2, away: 0 })).toBe(true);
    expect(isWhole(ours, { home: 2, away: 1 })).toBe(false);
    expect(isWhole([], { home: 0, away: 0 })).toBe(false);
  });
  it("lets a shootout add the last one", () => {
    expect(isWhole(ours, { home: 2, away: 1 }, true)).toBe(true);
    expect(isWhole(ours, { home: 3, away: 1 }, true)).toBe(false);
  });
  it("draws no lead", () => {
    expect(leadOf(ours, false).level).toEqual([0, 0]);
  });
});

describe("the clock of the replay", () => {
  const steps = [
    step([1, 0], 1, "2:00"),
    step([2, 0], 1, "6:00"),
    step([2, 1], 3),
    step([3, 1], null, "1:15", { overtime: true }),
  ];
  const at = [10, 20, 70, 86];
  it("runs between the goals of a period and stands on the last", () => {
    expect(clockAt(steps, at, 5)).toBe("1st");
    expect(clockAt(steps, at, 10)).toBe("1st 2:00");
    expect(clockAt(steps, at, 15)).toBe("1st 4:00");
    expect(clockAt(steps, at, 25)).toBe("1st 6:00");
  });
  it("shows only the period where no time is known", () => {
    expect(clockAt(steps, at, 40)).toBe("2nd");
    expect(clockAt(steps, at, 72)).toBe("3rd");
    expect(clockAt(steps, at, 95)).toBe("OT 1:15");
  });
});

describe("how the night went", () => {
  const night = (...scores: [number, number][]) =>
    moodOf(scores.map((score) => step(score)));
  it("says it from the lead alone", () => {
    expect(night([1, 0], [2, 0], [2, 1])).toBe("Led all night");
    expect(night([0, 1], [1, 1], [2, 1])).toBe("Came back");
    expect(night([1, 0], [1, 1], [1, 2])).toBe("Got away");
    expect(night([0, 1], [0, 2])).toBe("Chased all night");
    expect(night([1, 0], [1, 1], [2, 1])).toBe("Back and forth");
  });
});
