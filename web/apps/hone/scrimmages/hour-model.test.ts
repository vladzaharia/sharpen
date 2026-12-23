import { describe, expect, it } from "vitest";
import { scrimmageFixture } from "../../../../test/scrimmage-fixture";
import {
  goalAt,
  goalsOf,
  scoreAt,
  shiftAt,
  shiftsOf,
  spread,
  stepsOf,
  stopsOf,
} from "./hour-model";

const base = scrimmageFixture("2026-11-29");
const session = {
  ...base,
  endsAt: base.startsAt + 3600,
  goals: [
    { at: 600, watchAt: 580, forTeam: true },
    { at: 1200, forTeam: false },
    { at: 1800, forTeam: false },
  ],
};

describe("the hour of a scrimmage", () => {
  it("counts the lead goal by goal", () => {
    const goals = goalsOf(session);
    expect(goals.map(({ lead }) => lead)).toEqual([1, 0, -1]);
    expect(goals.map(({ from }) => from)).toEqual([580, 1200, 1800]);
    expect(scoreAt(goals, 599)).toBe("0–0");
    expect(scoreAt(goals, 1200)).toBe("1–1");
  });

  it("shows a goal from where its film starts", () => {
    const goals = goalsOf(session);
    expect(goalAt(goals, 579)).toBeUndefined();
    expect(goalAt(goals, 580)?.at).toBe(600);
    expect(goalAt(goals, 603)).toBeUndefined();
  });

  it("draws the steps around the even line", () => {
    const { even, steps } = stepsOf(goalsOf(session), 3600);
    expect(even).toBe(0.5);
    expect(steps.map(({ y }) => y)).toEqual([0.5, 0, 0.5, 1]);
    expect(steps.at(-1)?.to).toBe(1);
  });

  it("keeps shifts inside the film and leaves out those without a length", () => {
    const skater = {
      ...session.skaters[0],
      shiftStarts: [-5, 100, 3590],
      shiftSeconds: [20, 0, 60],
    } as (typeof session.skaters)[number];
    const shifts = shiftsOf(session, skater);
    expect(shifts).toEqual([
      { index: 0, from: 0, to: 15 },
      { index: 2, from: 3590, to: 3600 },
    ]);
    expect(shiftAt(shifts, 3595)?.index).toBe(2);
    expect(stopsOf(goalsOf(session), shifts)).toEqual([0, 3590]);
    expect(stopsOf(goalsOf(session), [])).toEqual([580, 1200, 1800]);
  });

  it("moves tabs apart and keeps them inside", () => {
    expect(spread([10, 12, 295], 40, 300)).toEqual([20, 60, 280]);
    expect(spread([290, 295], 40, 300)).toEqual([240, 280]);
  });
});
