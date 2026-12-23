import { describe, expect, it } from "vitest";
import type { WhosIn } from "../../../../src/team/whos-in";
import {
  benchWords,
  dayLine,
  positionWords,
  replyGroups,
  shifts,
  startWords,
  threat,
  unitName,
  untilLine,
} from "./words";

const zone = "America/Los_Angeles";
const at = (iso: string) => Date.parse(iso) / 1000;
const seat = (personId: string, mine = false) => ({
  personId,
  name: personId,
  numeral: "8",
  position: "C",
  mine,
});

describe("the page of a game", () => {
  it("names the day and what is left until the puck drops", () => {
    const startsAt = at("2026-12-17T21:30:00-08:00");
    const now = at("2026-12-17T17:45:00-08:00");
    expect(dayLine({ startsAt, timeZone: zone }, now)).toBe(
      "Tonight, Thu Dec 17",
    );
    expect(dayLine({ startsAt, timeZone: zone }, now - 4 * 86400)).toBe(
      "Thu Dec 17",
    );
    expect(untilLine(startsAt, now)).toBe("in 3 h 45 min");
    expect(untilLine(startsAt, startsAt)).toBe("On now");
  });
  it("says a full bench only when every skater's seat is taken", () => {
    const counts = (skaters: number, max: number | null) => ({
      skaters: { in: skaters, max },
      goalies: { in: 1, max: 2 },
      waitlist: { skaters: 0, goalies: 0 },
    });
    expect(benchWords(counts(12, 12))).toBe("Full bench, 1 goalie");
    expect(benchWords(counts(11, 12))).toBe("11 skaters, 1 goalie");
    expect(benchWords(counts(11, null))).toBe("11 skaters, 1 goalie");
  });
  it("puts each pair with the line of the same place", () => {
    const seen = shifts({
      goalies: [],
      lines: [
        { label: "L1", slots: [seat("a")] },
        { label: "L2", slots: [seat("b", true)] },
        { label: "D1", slots: [seat("c")] },
        { label: "D2", slots: [] },
      ],
    });
    expect(seen.map(({ place, mine }) => [place, mine])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(seen[0]?.pair?.[0]?.personId).toBe("c");
    expect(seen[1]?.pair).toBeUndefined();
    expect([unitName("L2"), unitName("D1")]).toEqual(["Line 2", "Pair 1"]);
  });
  it("writes a position short, reads it out in full, and names the starter", () => {
    expect(positionWords("RW")).toEqual({ short: "RW", full: "Right wing" });
    expect(positionWords("S")).toBeUndefined();
    expect(["G1", "G2", undefined].map(startWords)).toEqual([
      "Starter",
      "Backup",
      undefined,
    ]);
  });
  it("groups the replies by position and leaves out what is empty", () => {
    const group = (key: string, ...names: string[]) => ({
      key,
      rows: names.map((name) => ({ personId: name, name })),
    });
    const who = {
      groups: [
        group("goalies"),
        group("C", "Kim"),
        group("waitlist", "Jo"),
        group("goalieWaitlist", "Dee"),
      ],
    } as unknown as WhosIn;
    expect(
      replyGroups(who).map(({ name, rows }) => [name, rows.map((r) => r.name)]),
    ).toEqual([
      ["Centers", ["Kim"]],
      ["Waitlist", ["Jo", "Dee"]],
    ]);
  });
  it("watches whoever scores most, and nobody without a goal", () => {
    const skater = (name: string, goals: number, points: number) => ({
      name,
      games: 10,
      goals,
      assists: points - goals,
      points,
    });
    expect(threat([skater("Gia", 3, 9), skater("Cal", 9, 13)])?.name).toBe(
      "Cal",
    );
    expect(threat([skater("Gia", 0, 4)])).toBeUndefined();
    expect(threat([])).toBeUndefined();
  });
});
