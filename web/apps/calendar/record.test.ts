import { describe, expect, it } from "vitest";
import type { PlayerGameRow } from "../player/api";
import { marginsOf, outcomeOf, recordOf, runWords } from "./record";

const game = (
  goalsFor: number | null,
  goalsAgainst: number | null,
  more: Partial<PlayerGameRow> & { decidedIn?: string } = {},
) => {
  const { decidedIn = "REG", ...row } = more;
  return {
    id: `${goalsFor}-${goalsAgainst}`,
    kind: "game",
    guest: null,
    result:
      goalsFor === null
        ? null
        : { goalsFor, goalsAgainst, decidedIn, score: "" },
    ...row,
  } as unknown as PlayerGameRow;
};

describe("outcomeOf", () => {
  it("counts a loss after sixty minutes on its own", () => {
    expect(outcomeOf(game(2, 3))).toBe("lost");
    expect(outcomeOf(game(2, 3, { decidedIn: "OT" }))).toBe("overtime");
    expect(outcomeOf(game(3, 2, { decidedIn: "SO" }))).toBe("won");
    expect(outcomeOf(game(3, 3))).toBe("tied");
  });

  it("leaves out what the team's record does not hold", () => {
    expect(outcomeOf(game(null, null))).toBeNull();
    expect(
      outcomeOf(game(4, 1, { guest: {} as PlayerGameRow["guest"] })),
    ).toBeNull();
    expect(outcomeOf(game(4, 1, { kind: "practice" }))).toBeNull();
  });
});

describe("recordOf", () => {
  it("names ties and overtime only when there are some", () => {
    expect(recordOf([game(4, 1), game(1, 2)])).toEqual({
      digits: "1–1",
      words: "Won 1, lost 1",
    });
    expect(
      recordOf([
        game(4, 1),
        game(1, 2),
        game(2, 2),
        game(1, 2, { decidedIn: "OT" }),
      ]),
    ).toEqual({
      digits: "1–1–1–1",
      words: "Won 1, lost 1, tied 1, lost 1 in overtime",
    });
  });

  it("is nothing before a game counts", () => {
    expect(recordOf([])).toBeNull();
    expect(recordOf([game(null, null)])).toBeNull();
  });
});

describe("runWords", () => {
  it("counts from the newest and passes over games without a score", () => {
    expect(
      runWords([game(4, 1), game(null, null), game(2, 1), game(1, 3)]),
    ).toBe("Won 2 in a row");
    expect(
      runWords([game(1, 2, { decidedIn: "OT" }), game(0, 2), game(4, 0)]),
    ).toBe("Lost 2 in a row");
  });

  it("does not call one game a run", () => {
    expect(runWords([game(4, 1), game(1, 3)])).toBeNull();
    expect(runWords([])).toBeNull();
  });
});

describe("marginsOf", () => {
  it("puts the oldest first and keeps room on both sides of the line", () => {
    const { bars, above, below } = marginsOf([game(2, 1), game(1, 4)]);
    expect(bars.map((bar) => bar.margin)).toEqual([-3, 1]);
    expect([above, below]).toEqual([1, 3]);
  });

  it("shows no more than eleven", () => {
    expect(
      marginsOf(Array.from({ length: 14 }, () => game(3, 1))).bars,
    ).toHaveLength(11);
  });
});
