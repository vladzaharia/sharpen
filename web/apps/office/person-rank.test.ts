import { describe, expect, it } from "vitest";
import { letterOf, rankWrite, showsUseRoles, waitWords } from "./person-rank";
import { movedRows } from "./players-list";

const team = (rank: string | null, inactive = false) => ({
  member: { rank, inactive },
});

describe("letters from the person pane", () => {
  it("says which team the letter is on", () => {
    expect(rankWrite("t1", "p1", "captain")).toEqual({
      action: "rank-set",
      teamId: "t1",
      personId: "p1",
      rank: "captain",
    });
    expect(rankWrite("t1", "p1")).toEqual({
      action: "rank-clear",
      teamId: "t1",
      personId: "p1",
    });
  });
  it("shows a letter held on a later team", () => {
    expect(letterOf([team(null), team("player"), team("captain")])).toBe("C");
    expect(letterOf([team("captain", true), team("alternate")])).toBe("A");
    expect(letterOf([team(null)])).toBeUndefined();
  });
  it("offers the roles only when the server says what they give", () => {
    expect(showsUseRoles({ override: true, fromRoles: "captain" })).toBe(true);
    expect(showsUseRoles({ override: true })).toBe(false);
    expect(showsUseRoles({ override: false, fromRoles: "player" })).toBe(false);
  });
});

describe("what a join moves", () => {
  it("says Moves for one thing and leaves out nothing", () => {
    expect(
      movedRows({
        teams: 1,
        stats: 0,
        answers: 2,
        lineupSpots: 0,
        penalties: 0,
        suspensions: 0,
        phone: true,
        leagueLink: false,
      }).map((row) => `${row.name} ${row.end}`),
    ).toEqual(["Teams 1", "Answers 2", "Phone number Moves"]);
  });
});

describe("a letter that is not in force", () => {
  it("says what it waits for, in the menu and on the page alike", () => {
    expect(waitWords({ waits: true })).toBe("waits for a manager");
    expect(waitWords({ waits: true, reason: "account" })).toBe(
      "once linked to Discord",
    );
    expect(waitWords({ waits: false, reason: "account" })).toBeUndefined();
  });
});
