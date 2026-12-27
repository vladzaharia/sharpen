import { describe, expect, it } from "vitest";
import { daysAway } from "../../../../src/core/game-clock";
import type { PlayerGameRow } from "../api";
import {
  apart,
  dayWord,
  finalLine,
  finalWords,
  leaveWords,
  leftWords,
  timeParts,
} from "./words";

const zone = "America/Los_Angeles";
const at = (time: string) => Date.parse(`2026-12-17T${time}-08:00`) / 1000;
const NOW = at("12:00:00");
const game = (more: object) =>
  ({
    kind: "league",
    opponent: "Wolves",
    startsAt: NOW,
    timeZone: zone,
    ...more,
  }) as PlayerGameRow;
const result = (more: object) => ({
  result: { goalsFor: 4, goalsAgainst: 2, ...more },
});

it("tells the day the way people do", () => {
  expect(dayWord(at("21:30:00"), NOW, zone)).toBe("Tonight");
  expect(dayWord(at("13:00:00"), NOW, zone)).toBe("Today");
  expect(dayWord(at("21:30:00") + 86400, NOW, zone)).toBe("Tomorrow");
  expect(dayWord(at("21:30:00") + 6 * 86400, NOW, zone)).toBe("Wed");
  expect(timeParts(at("21:30:00"), zone)).toEqual({
    time: "9:30",
    suffix: "PM",
  });
});

it.each([
  [9900, "2 h 45 min"],
  [7200, "2 h"],
  [30, "1 min"],
  [3 * 86400, "3 days"],
])("counts %i seconds down as %s", (seconds, words) => {
  expect(leftWords(seconds, NOW, zone)).toBe(words);
});

it("counts days by the calendar of the rink", () => {
  // Tuesday at 7:45 PM seen on Saturday at 10 PM: 69 hours, three days.
  const saturday = at("22:00:00") + 2 * 86400;
  expect(leftWords(at("19:45:00") + 5 * 86400 - saturday, saturday, zone)).toBe(
    "3 days",
  );
  // A game at 1 AM tomorrow, seen at 11 PM, is one day away and two hours off.
  const late = at("23:00:00");
  expect(daysAway(late + 7200, late, zone)).toBe(1);
  expect(leftWords(7200, late, zone)).toBe("2 h");
});

describe("the end of a game", () => {
  it("speaks of the person's own line", () => {
    const row = game({
      ...result({}),
      myLine: { goals: 1, assists: 2, goalie: false },
    });
    expect(finalWords(row, NOW).lines).toEqual(["1 goal", "2 assists"]);
    expect(finalLine(row)).toBe("Beat Wolves 4–2");
  });
  it("says overtime with the score", () => {
    const row = game(result({ goalsFor: 2, goalsAgainst: 3, decidedIn: "OT" }));
    expect(finalLine(row)).toBe("Lost to Wolves 2–3 OT");
  });
  it("says nothing of points nobody has named yet", () => {
    const row = game({
      ...result({}),
      myLine: { goals: 0, assists: 0, goalie: false },
    });
    expect(finalWords(row, NOW).lines).toEqual(["Final"]);
  });
  it("never makes up a score", () => {
    const row = game({ result: null });
    expect(finalWords(row, NOW)).toMatchObject({
      lines: ["Final"],
      say: "No score reported",
    });
    expect(finalLine(row)).toBe("Wolves, final");
  });
  it("names who won by forfeit only when that is known", () => {
    const row = (more: object) => game(result({ forfeit: true, ...more }));
    expect(finalWords(row({}), NOW).lede).toBe("Won by");
    expect(finalWords(row({ goalsFor: 0 }), NOW).lede).toBe("Lost by");
    expect(finalWords(row({ goalsFor: null }), NOW).lede).toBeUndefined();
  });
});

it("parts two blocks of one paint", () => {
  expect(apart({ team: "#112233" }, { team: "#112233" })).toEqual({
    team: "#112233",
    deep: true,
  });
  expect(apart("steel", "steel")).toBe("snow");
  expect(apart("accent", "steel")).toBe("accent");
});

it("says when to set off, and now once it is time", () => {
  expect(leaveWords(3600, 600, zone)).toBe("Leave in 50 min");
  expect(leaveWords(600, 600, zone)).toBe("Leave now");
});
