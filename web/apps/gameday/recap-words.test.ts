import { describe, expect, it } from "vitest";
import { NOBODY_NAMED } from "../../../src/copy";
import { goalsOf, recapText, sheetLine } from "./recap-words";

const goalRows = [
  {
    period: 1,
    time: "04:12",
    scorer: "Hollander",
    numeral: "9",
    assists: ["Sam Fox", "Moe Day"],
  },
  { period: 2, time: null, scorer: "Unknown", assists: [] },
  { period: 3, time: "11:40", scorer: "Hollander", numeral: "9", assists: [] },
];
const against = [{ period: 1, time: "10:05", after: 1 }];
const score = { home: 3, away: 1 };

describe("the recap", () => {
  it("matches the saved score and goals", () => {
    expect(
      recapText({
        us: "Owls",
        them: "Rink Rats",
        day: "Sat Dec 26",
        score,
        decidedIn: "REG",
        steps: goalsOf({ goalRows, against }, score),
        mvp: "Hollander",
      }),
    ).toBe(
      [
        "Owls 3–1 Rink Rats",
        "Sat Dec 26",
        "1–0 Hollander from Sam and Moe, 1st 4:12",
        "1–1 Rink Rats, 1st 10:05",
        "2–1 Owls, 2nd",
        "3–1 Hollander, 3rd 11:40",
        "MVP: Hollander",
      ].join("\n"),
    );
  });
  it("is the score alone without goals or an MVP", () => {
    expect(
      recapText({
        us: "Owls",
        them: "Rink Rats",
        day: "Sat Dec 26",
        score: { home: 2, away: 3 },
        decidedIn: "SO",
        steps: [],
      }),
    ).toBe("Owls 2–3 Rink Rats SO\nSat Dec 26");
  });
  it("leaves out goals that do not reach the score", () => {
    expect(goalsOf({ goalRows, against }, { home: 4, away: 1 })).toEqual([]);
    expect(goalsOf({ goalRows, against }, { home: 3, away: 2 })).toEqual([]);
    expect(goalsOf({ goalRows }, { home: 3, away: 1 })).toEqual([]);
  });
  it("keeps the goals of a shootout, whose deciding one is not on the sheet", () => {
    const steps = (home: number, away: number) =>
      goalsOf({ goalRows, against }, { home, away }, "SO").length;
    expect(steps(4, 1)).toBe(4);
    expect(steps(3, 2)).toBe(0);
    expect(steps(3, 1)).toBe(4);
    expect(steps(5, 1)).toBe(0);
    expect(
      goalsOf(
        { goalRows: goalRows.slice(0, 1), against },
        { home: 1, away: 2 },
        "SO",
      ),
    ).toHaveLength(2);
  });
  it("leaves out goals that another score does not hold", () => {
    expect(goalsOf({ goalRows, against }, { home: 2, away: 1 })).toEqual([]);
    expect(goalsOf({ goalRows, against }, { home: 3, away: 0 })).toEqual([]);
    expect(goalsOf({ goalRows, against }, null)).toEqual([]);
  });
});

describe("a player's line on the sheet", () => {
  // Two of one name and one number: only the person tells them apart.
  const rows = [
    {
      ...goalRows[0]!,
      scorerId: "kim",
      assists: ["Hollander", "Moe Day"],
      assistIds: ["other-kim", null],
    },
    { ...goalRows[2]!, scorerId: "kim" },
  ];
  it("counts by the person, never by name or number", () => {
    expect(sheetLine(rows, "kim")).toEqual(["2 goals"]);
    expect(sheetLine(rows, "other-kim")).toEqual(["1 assist"]);
    expect(sheetLine(rows, "moe")).toEqual([]);
    expect(sheetLine(goalRows, "kim")).toEqual([]);
  });
  describe("with the goals entered on the night", () => {
    const night = {
      nightGoals: { from: "night" } as never,
      goalRows: [
        {
          period: null,
          time: null,
          scorer: "Hollander",
          numeral: "9",
          assists: ["Sam Fox"],
        },
        { period: null, time: null, scorer: NOBODY_NAMED, assists: [] },
      ],
    };
    const said = (home: number, away: number) =>
      recapText({
        us: "Owls",
        them: "Rink Rats",
        day: "Sat Dec 26",
        score: { home, away },
        steps: goalsOf(night, { home, away }),
      });
    it("says no running score while the other team's goals are not in it", () => {
      expect(said(2, 1)).toBe(
        "Owls 2–1 Rink Rats\nSat Dec 26\nHollander from Sam",
      );
      expect(said(4, 0)).toBe(
        "Owls 4–0 Rink Rats\nSat Dec 26\nHollander from Sam",
      );
    });
    it("says it when only we scored and all of ours are named", () => {
      expect(said(2, 0)).toBe(
        "Owls 2–0 Rink Rats\nSat Dec 26\n1–0 Hollander from Sam\n2–0 Owls",
      );
    });
  });
});
