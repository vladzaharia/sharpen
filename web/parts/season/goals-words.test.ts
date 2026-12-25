import { expect, it } from "vitest";
import {
  firstNumber,
  headOf,
  numberError,
  type SeasonGoal,
  stripPlaces,
} from "./goals-words";

const goal = (over: Partial<SeasonGoal> = {}): SeasonGoal => ({
  kind: "wins",
  number: 12,
  version: 1,
  now: 7,
  played: 11,
  left: 7,
  rate: 11,
  state: "going",
  reachedGame: null,
  games: [],
  ...over,
});
const words = (goals: SeasonGoal[], over = false) =>
  headOf({ goals, over }, "Winter 2026", "9–7–2");

it("says how far the season is while the goals are open", () => {
  expect(words([goal()])).toEqual({
    lede: "Game 11 of 18",
    lines: ["Pucks deep"],
  });
  expect(words([goal({ played: 0, left: 18 })]).lede).toBe("18 games");
  expect(words([goal({ left: null })]).lede).toBe("11 games");
});

it("says how far the season is before the first goal", () => {
  const counts = [{ kind: "wins", now: 7, played: 11, left: 7, rate: 11 }];
  expect(
    headOf({ goals: [], over: false, counts } as Parameters<typeof headOf>[0]),
  ).toEqual({ lede: "Game 11 of 18", lines: ["Nothing to", "shoot at"] });
});

it("names a goal out of reach before one that is reached", () => {
  const reached = goal({ kind: "pp", number: 6, state: "reached" });
  expect(words([goal(), reached])).toEqual({
    lede: "6 power play goals",
    lines: ["Top shelf"],
  });
  expect(words([reached, goal({ state: "out" })]).lede).toBe(
    "12 wins, out of reach",
  );
});

it("counts what was reached when the season is over", () => {
  const reached = goal({ state: "reached" });
  const missed = goal({ kind: "ga", state: "settled" });
  expect(words([reached, reached, missed], true)).toEqual({
    lede: "Winter 2026, 9–7–2",
    lines: ["Two of three"],
  });
  expect(words([reached], true).lines).toEqual(["Top shelf"]);
  expect(words([missed], true).lines).toEqual(["Shot wide"]);
});

it("refuses a number that is reached already", () => {
  expect(numberError("wins", "7", 7)).toBe("Already at 7");
  expect(numberError("wins", "8", 7)).toBeNull();
  expect(numberError("wins", "", 7)).toBe("Enter a number");
  // An average can still get worse.
  expect(numberError("ga", "2.5", 2.3)).toBeNull();
});

it("starts above what the team has", () => {
  expect(Number(firstNumber("wins", 14))).toBeGreaterThan(14);
});

it("keeps the pucks of the strip apart", () => {
  const places = stripPlaces([goal(), goal({ kind: "pp" }), goal()]).map(
    (place) => (typeof place === "number" ? place : Object.values(place)),
  );
  expect(new Set(places.map(String)).size).toBe(3);
});
