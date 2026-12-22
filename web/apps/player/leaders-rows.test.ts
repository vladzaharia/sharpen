import { expect, it } from "vitest";
import { type LeaderLine, leaderRows } from "./leaders-rows";

const line = (
  name: string,
  goals: number,
  assists: number,
  extra: Partial<LeaderLine> = {},
): LeaderLine => ({
  personId: name,
  name,
  games: 10,
  goals,
  assists,
  points: goals + assists,
  ...extra,
});
const team = [
  line("Ash", 1, 9),
  line("Bo", 6, 0),
  line("Cam", 5, 2),
  line("Dee", 5, 4),
  line("Eli", 4, 0),
  line("Fox", 3, 0),
  line("Gus", 0, 1, { mine: true }),
];
const names = (rows: LeaderLine[]) => rows.map(({ name }) => name);

it("orders by the chosen stat, then by points", () => {
  const { top, best, rows } = leaderRows(team, "goals", true);
  expect(top?.name).toBe("Bo");
  expect(best).toBe(6);
  expect(names(rows).slice(0, 4)).toEqual(["Bo", "Dee", "Cam", "Eli"]);
  expect(leaderRows(team, "assists", true).top?.name).toBe("Ash");
});

it("keeps my own row under the first five", () => {
  const { rows, more } = leaderRows(team, "goals", false);
  expect(names(rows)).toEqual(["Bo", "Dee", "Cam", "Eli", "Fox", "Gus"]);
  expect(more).toBe(true);
});

it("has no leader without skaters", () => {
  expect(leaderRows([], "points", false)).toMatchObject({ best: 0, rows: [] });
});
