import { describe, expect, it } from "vitest";
import {
  countOf,
  type Facts,
  goalWords,
  inLines,
  nightWords,
  pagesOf,
  scoreWord,
  seasonWords,
  sharedOf,
} from "./cards";
import type { GoalStep } from "./goals";

const step = (
  score: [number, number],
  ours?: { scorer: string; assists: string[] },
): GoalStep => ({ period: 1, time: "0:37", score, ours }) as GoalStep;
const mine = step([1, 0], { scorer: "Bo", assists: ["Rae"] });
const theirs = step([1, 1]);
const facts: Facts = {
  us: { name: "Ice Owls" },
  them: { name: "Wolves" },
  score: { home: 2, away: 1 },
  date: "Sun Dec 13",
  steps: [mine, theirs, step([2, 1], { scorer: "Tay", assists: [] })],
  scorers: ["Bo", "Tay"],
  me: { first: "Bo", numeral: "8" },
};
const line = {
  goalie: false,
  goals: 0,
  assists: 0,
  points: 0,
  pim: 0,
  saves: 0,
  goalsAgainst: 0,
};
const season: NonNullable<Facts["season"]> = {
  goalie: false,
  line: {
    games: 1,
    goals: 1,
    assists: 2,
    points: 3,
    goalieGames: 0,
    shotsAgainst: 0,
    goalsAgainst: 0,
    savePct: null,
    shutouts: 0,
    saves: 0,
  },
  games: [{ goals: 1, assists: 3, saves: 0 }],
};

describe("the words of a picture", () => {
  it("says who won", () => {
    expect(scoreWord(facts).word).toBe("Beat Wolves");
    expect(scoreWord({ ...facts, score: { home: 1, away: 3 } }).word).toBe(
      "Lost to Wolves",
    );
    expect(scoreWord({ ...facts, score: { home: 2, away: 2 } }).word).toBe(
      "Tied Wolves",
    );
  });

  it("names the assists of a goal only with names on", () => {
    expect(goalWords(mine, "Bo")).toMatchObject({
      word: "Bo scores",
      before: "0–0",
      after: "1–0",
      line: "From Rae, 1st 0:37",
    });
    expect(goalWords(mine, "Bo", false).line).toBe("1st 0:37");
    expect(goalWords(mine).word).toBe("Goal");
  });

  it("counts a night and never prints a nought", () => {
    expect(
      nightWords({ mvp: true, line: { ...line, goals: 1, assists: 1 } }),
    ).toMatchObject({ word: "MVP", line: "1 goal, 1 assist" });
    expect(
      nightWords({ mvp: false, line: { ...line, goals: 2 } }),
    ).toMatchObject({ word: "2 points", line: "2 goals" });
    expect(nightWords({ mvp: false, line })).toMatchObject({
      word: "Full effort",
      line: "",
    });
    expect(
      nightWords({
        mvp: false,
        line: { ...line, goalie: true, saves: 23, goalsAgainst: 1 },
        savePct: ".958",
      }),
    ).toMatchObject({ word: "23 saves", line: ".958, 1 goal against" });
  });

  it("keeps every bar of a season under the slope", () => {
    const { number, of, line, runs } = seasonWords(season);
    expect([number, of, line]).toEqual([
      "3",
      "points",
      "1 game, 1 goal, 2 assists",
    ]);
    expect(runs).toEqual([[0.5, 1.5]]);
  });

  it("breaks names between lines, never inside one", () => {
    const width = (text: string) => text.length;
    expect(inLines(["Bo", "Tay", "Kim"], 8, width)).toEqual([
      "Bo, Tay,",
      "Kim",
    ]);
    expect(inLines(["Bartholomew"], 4, width)).toEqual(["Bartholomew"]);
    expect(inLines([], 4, width)).toEqual([]);
  });
});

describe("the pages of a story", () => {
  const night = { mvp: false, line: { ...line, goals: 1 } };

  it("leaves out what nobody recorded", () => {
    expect(pagesOf({ ...facts, steps: [] }).map(({ kind }) => kind)).toEqual([
      "score",
    ]);
    expect(
      pagesOf({ ...facts, goal: mine, night, season }).map(({ kind }) => kind),
    ).toEqual(["score", "steps", "goal", "night", "season"]);
  });

  it("shares only the pictures there are facts for", () => {
    expect(sharedOf(facts).map(({ kind }) => kind)).toEqual(["score"]);
    expect(
      sharedOf({ ...facts, goal: mine, night }).map(({ kind }) => kind),
    ).toEqual(["score", "goal", "night"]);
  });

  it("counts up in the order of the goals and ends on the final", () => {
    const counts = [0, 1, 2, 3, 9].map((goals) => countOf(facts, goals));
    expect(counts).toEqual([
      { home: 0, away: 0 },
      { home: 1, away: 0 },
      { home: 1, away: 1 },
      { home: 2, away: 1 },
      { home: 2, away: 1 },
    ]);
    const unknown = { score: { home: 1, away: 3 }, steps: [] };
    for (const goals of [1, 2, 3]) {
      const { home, away } = countOf(unknown, goals);
      expect(home + away).toBe(goals);
      expect(home).toBeLessThanOrEqual(1);
      expect(away).toBeLessThanOrEqual(3);
    }
  });
});
