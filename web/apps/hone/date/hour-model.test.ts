import { describe, expect, it } from "vitest";
import { scrimmageFixture } from "../../../../test/scrimmage-fixture";
import { goalsOf, hang, shiftsOf, ticksOf } from "./hour-model";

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

  it("hangs a goal that would cover another one row lower", () => {
    const goals = [
      { at: 0.1, ours: true },
      { at: 0.12, ours: false },
      { at: 0.15, ours: true },
      { at: 0.6, ours: true },
      { at: 0.97, ours: false },
    ];
    expect(hang(goals, 0.1)).toEqual([
      { at: 0.1, row: 0 },
      { at: 0.12, row: 1 },
      { at: 0.15, row: 2 },
      { at: 0.6, row: 0 },
      { at: 0.9, row: 1 },
    ]);
  });

  it("covers no goal and stays inside, however large the words are", () => {
    const goals = Array.from({ length: 9 }, (_, n) => ({
      at: n / 9,
      ours: n % 3 > 0,
    }));
    for (const wide of [0.05, 0.15, 0.3, 0.45]) {
      const hung = hang(goals, wide);
      for (const [n, one] of hung.entries()) {
        expect(one.at + wide).toBeLessThanOrEqual(1.0001);
        for (const other of hung.slice(0, n))
          expect(other.at + wide <= one.at + 1e-9 || other.row < one.row).toBe(
            true,
          );
      }
    }
  });

  it("writes as many times as have room", () => {
    const words = (most: number) => ticksOf(480, most).map((t) => t.words);
    expect(words(8)).toEqual(["0:00", "2:00", "4:00", "6:00"]);
    expect(words(2)).toEqual(["0:00", "5:00"]);
  });
});
