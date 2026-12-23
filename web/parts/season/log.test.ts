import { expect, it } from "vitest";
import type { PlayerMe } from "../../apps/player/api";
import {
  barsOf,
  bestAt,
  inGoal,
  keptOf,
  lastGamesOf,
  lineFrom,
  lineOf,
  type SeasonGame,
  streakOf,
  thisSeason,
} from "./log";

const game = (
  startsAt: number,
  goals: number,
  assists: number,
  more: Partial<SeasonGame> = {},
): SeasonGame => ({
  id: `g${startsAt}`,
  teamId: "a",
  startsAt,
  zone: "America/Los_Angeles",
  opponent: { name: "Wolves", logoUrl: null },
  goalie: false,
  goals,
  assists,
  points: goals + assists,
  saves: 0,
  goalsAgainst: 0,
  score: null,
  mvp: false,
  ...more,
});
const net = (startsAt: number, saves: number, goalsAgainst: number) =>
  game(startsAt, 0, 0, { goalie: true, saves, goalsAgainst });
const entry = (teamId: string, games: number, points = 0) =>
  ({
    teamId,
    teamName: teamId,
    line: {
      games,
      goals: points,
      assists: 0,
      points,
      goalieGames: 0,
      saves: 0,
      shotsAgainst: 0,
      goalsAgainst: 0,
      savePct: null,
      shutouts: 0,
      pim: 2,
    },
    reliability: { answered: 3, of: 4, noShows: 0, played: games },
  }) satisfies PlayerMe["stats"][number];

it("keeps only the newest games each team counts this season", () => {
  const games = [
    game(1, 1, 0),
    game(2, 0, 0, { teamId: "b" }),
    game(3, 0, 1),
    game(4, 2, 0),
    game(5, 0, 0, { teamId: "gone" }),
  ];
  expect(
    thisSeason(games, [entry("a", 2), entry("b", 1)]).map(({ id }) => id),
  ).toEqual(["g2", "g3", "g4"]);
});

it("takes the best night, and the later of two alike", () => {
  expect(bestAt([game(1, 1, 1), game(2, 0, 2), game(3, 0, 1)])).toBe(1);
  expect(
    bestAt([game(1, 1, 1, { mvp: true }), game(2, 0, 2), game(3, 0, 1)]),
  ).toBe(0);
  expect(bestAt([net(1, 24, 2), net(2, 19, 0)])).toBe(0);
  expect(bestAt([])).toBe(-1);
});

it("names a streak from three games on", () => {
  expect(streakOf([game(1, 1, 0), game(2, 1, 0)])).toBeNull();
  expect(streakOf([game(1, 1, 0), game(2, 1, 0), game(3, 0, 1)])?.words).toBe(
    "Points in every game",
  );
  expect(
    streakOf([game(0, 0, 0), game(1, 1, 0), game(2, 1, 0), game(3, 0, 1)]),
  ).toEqual({ count: 3, words: "3 straight" });
  expect(
    streakOf([game(1, 1, 0), game(2, 1, 0), game(3, 0, 1), game(4, 0, 0)]),
  ).toBeNull();
});

it("draws a season of single points at half height", () => {
  expect(barsOf([game(1, 1, 0)], false)).toEqual({
    max: 2,
    bars: [{ goals: 1, assists: 0 }],
  });
  expect(
    barsOf([net(1, 30, 1), net(2, 15, 0)], true).bars.map(({ goals }) => goals),
  ).toEqual([1, 0.5]);
});

it("adds up a season from its games", () => {
  expect(lineFrom([game(1, 1, 1), game(2, 0, 2)])).toMatchObject({
    games: 2,
    goals: 1,
    assists: 3,
    points: 4,
    savePct: null,
  });
  expect(lineFrom([net(1, 9, 1), net(2, 10, 0)])).toMatchObject({
    goalieGames: 2,
    saves: 19,
    savePct: ".950",
    shutouts: 1,
  });
  expect(lineFrom([])).toBeNull();
});

it("reads the line of one team, or of all", () => {
  const stats = [entry("a", 2, 3), entry("b", 1, 1), entry("c", 0)];
  expect(lineOf(stats)?.points).toBe(4);
  expect(lineOf(stats, "b")?.points).toBe(1);
  expect(lineOf(stats, "c")).toBeNull();
  expect(keptOf(stats)).toMatchObject({ answered: 9, of: 12, pim: 6 });
  expect(keptOf([])).toBeNull();
});

it("knows a goalie by the word or by the games", () => {
  expect(inGoal("goalie", { games: 3, goalieGames: 0 })).toBe(true);
  expect(inGoal("skater", { games: 0, goalieGames: 3 })).toBe(false);
  expect(inGoal(null, { games: 1, goalieGames: 3 })).toBe(true);
});

it("puts the last games of a person in order", () => {
  const last = (gameId: string, startsAt: number) => ({
    gameId,
    teamId: "a",
    startsAt,
    opponent: "Wolves",
    goalie: false,
    goals: 0,
    assists: 0,
    points: 0,
    saves: 0,
    goalsAgainst: 0,
  });
  expect(
    lastGamesOf([last("new", 2), last("old", 1)], "UTC").map(({ id }) => id),
  ).toEqual(["old", "new"]);
});

it("says every game only when it saw every game played", () => {
  const five = [1, 2, 3, 4, 5].map((at) => game(at, 1, 0));
  expect(streakOf(five, 12)?.words).toBe("5 straight");
  expect(streakOf(five, 5)?.words).toBe("Points in every game");
});
