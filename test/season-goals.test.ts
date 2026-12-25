import { describe, expect, it } from "vitest";
import {
  countGoal,
  type GoalGame,
  isGoalNumber,
} from "../src/team/season-goals";

const game = (id: string, over: Partial<GoalGame> = {}): GoalGame => ({
  id,
  startsAt: Number(id.slice(1)),
  opponent: "Pucks",
  played: true,
  forfeit: false,
  result: "W",
  goalsFor: 4,
  goalsAgainst: 2,
  ppFor: null,
  ppAgainst: null,
  penalties: null,
  inCount: null,
  ...over,
});
const toCome = (id: string) =>
  game(id, {
    played: false,
    result: null,
    goalsFor: null,
    goalsAgainst: null,
  });
const going = { schedule: true, over: false };

describe("counting a season goal", () => {
  it("reaches a total at the game that did it, and a corrected result takes it back", () => {
    const games = [game("g1"), game("g2"), game("g3"), toCome("g4")];
    expect(countGoal({ kind: "wins", number: 2 }, games, going)).toMatchObject({
      now: 3,
      played: 3,
      left: 1,
      rate: 4,
      state: "reached",
      reachedGame: "g2",
    });
    const corrected = games.map((g) =>
      g.id === "g2" || g.id === "g3" ? { ...g, result: "L" } : g,
    );
    expect(
      countGoal({ kind: "wins", number: 2 }, corrected, going),
    ).toMatchObject({ now: 1, state: "going", reachedGame: null });
    expect(countGoal({ kind: "wins", number: 3 }, corrected, going).state).toBe(
      "out",
    );
  });

  it("has no games left, no rate and nothing out of reach without a schedule", () => {
    const games = [game("g1", { result: "L", goalsAgainst: 9 })];
    const open = { schedule: false, over: false };
    for (const kind of ["wins", "ga", "pk"] as const)
      expect(countGoal({ kind, number: 1 }, games, open)).toMatchObject({
        left: null,
        rate: null,
        state: "going",
      });
  });

  it("settles an average only at the last game", () => {
    const games = [game("g1", { goalsFor: 6 }), toCome("g2")];
    expect(countGoal({ kind: "gf", number: 5 }, games, going)).toMatchObject({
      now: 6,
      rate: null,
      state: "going",
    });
    const done = [game("g1", { goalsFor: 6 }), game("g2", { goalsFor: 3 })];
    const ended = { schedule: true, over: true };
    expect(countGoal({ kind: "gf", number: 4.5 }, done, ended)).toMatchObject({
      now: 4.5,
      state: "reached",
      reachedGame: "g2",
    });
    expect(countGoal({ kind: "gf", number: 4.6 }, done, ended).state).toBe(
      "settled",
    );
  });

  it("calls an at-most goal out of reach only by arithmetic", () => {
    const games = [game("g1", { goalsAgainst: 9 }), toCome("g2")];
    expect(countGoal({ kind: "ga", number: 5 }, games, going).state).toBe(
      "going",
    );
    expect(countGoal({ kind: "ga", number: 4 }, games, going).state).toBe(
      "out",
    );
    const killed = [game("g1", { ppAgainst: 3 }), toCome("g2")];
    expect(countGoal({ kind: "pk", number: 3 }, killed, going).state).toBe(
      "going",
    );
    expect(countGoal({ kind: "pk", number: 2 }, killed, going).state).toBe(
      "out",
    );
  });

  it("gives a forfeit its wins and points and leaves it out of what needs play", () => {
    const games = [
      game("g1", { forfeit: true, goalsFor: 1, goalsAgainst: 0 }),
      game("g2", { goalsFor: 5, goalsAgainst: 5, result: "T" }),
      game("g3", { result: "OTL" }),
    ];
    expect(countGoal({ kind: "wins", number: 9 }, games, going).now).toBe(1);
    expect(countGoal({ kind: "points", number: 9 }, games, going).now).toBe(4);
    const scored = countGoal({ kind: "gf", number: 9 }, games, going);
    expect(scored).toMatchObject({ now: 4.5, played: 3 });
    expect(scored.games.map((g) => g.id)).toEqual(["g2", "g3"]);
  });

  it("counts In only from games that have a count, never as zero", () => {
    const games = [game("g1"), game("g2", { inCount: 11 })];
    expect(countGoal({ kind: "in", number: 12 }, games, going).now).toBe(11);
    expect(
      countGoal({ kind: "in", number: 12 }, [game("g1")], going).now,
    ).toBeNull();
  });

  it("takes whole numbers or one decimal as the kind says", () => {
    expect(isGoalNumber("wins", 12)).toBe(true);
    expect(isGoalNumber("ga", 2.5)).toBe(true);
    for (const [kind, value] of [
      ["wins", 1.5],
      ["wins", 0],
      ["ga", 2.55],
      ["in", 41],
      ["gf", "4"],
      ["points", Number.NaN],
    ] as const)
      expect(isGoalNumber(kind, value)).toBe(false);
  });
});
