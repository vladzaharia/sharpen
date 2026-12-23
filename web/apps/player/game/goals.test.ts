import { describe, expect, it } from "vitest";
import { goalSteps, spread } from "./goals";

const goal = (period: number, time: string, scorer: string) => ({
  period,
  time,
  scorer,
  assists: [],
});
const played = {
  goalies: [],
  skaters: [],
  goals: [],
  goalRows: [goal(1, "0:37", "Bo"), goal(2, "7:10", "Kim")],
  against: [
    { period: 1, time: "9:00", after: 1 },
    { period: 3, time: "2:00", after: 2 },
  ],
};

describe("goal steps", () => {
  it("counts the score as the goals fell", () => {
    expect(goalSteps(played).map(({ score }) => score.join("–"))).toEqual([
      "1–0",
      "1–1",
      "2–1",
      "2–2",
    ]);
  });
  it("shows ours alone when an older answer leaves theirs out", () => {
    expect(goalSteps({ ...played, against: undefined })).toHaveLength(2);
  });
  it("keeps every step apart and on the ice", () => {
    const many = goalSteps({
      ...played,
      goalRows: Array.from({ length: 9 }, () => goal(3, "", "Bo")),
      against: [],
    });
    const at = spread(many);
    at.forEach((x, i) => {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(88);
      if (i) expect(x - (at[i - 1] ?? 0)).toBeGreaterThan(9);
    });
  });
});
