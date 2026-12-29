import { describe, expect, it } from "vitest";
import { scrimmageFixture } from "../../../../test/scrimmage-fixture";
import { goalsOf, shiftsOf, spread } from "./hour-model";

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
  it("shows each goal from where its film starts, in order and with its side", () => {
    const goals = goalsOf({ ...session, goals: session.goals.toReversed() });
    expect(goals.map(({ at, from }) => [at, from])).toEqual([
      [600, 580],
      [1200, 1200],
      [1800, 1800],
    ]);
    expect(goals.map(({ by }) => by)).toEqual([
      "Ours",
      session.opponent,
      session.opponent,
    ]);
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
  });

  it("moves tabs apart and keeps them inside", () => {
    expect(spread([10, 12, 295], 40, 300)).toEqual([20, 60, 280]);
    expect(spread([290, 295], 40, 300)).toEqual([240, 280]);
  });
});
