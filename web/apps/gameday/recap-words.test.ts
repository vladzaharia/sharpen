import { describe, expect, it } from "vitest";
import { goalsOf, recapText, sheetLine } from "./recap-words";

const goalRows = [
  {
    period: 1,
    time: "04:12",
    scorer: "Kim Lee",
    numeral: "9",
    assists: ["Sam Fox", "Moe Day"],
  },
  { period: 2, time: null, scorer: "Unknown", assists: [] },
  { period: 3, time: "11:40", scorer: "Kim Lee", numeral: "9", assists: [] },
];
const against = [{ period: 1, time: "10:05", after: 1 }];
const score = { home: 3, away: 1 };

describe("the recap", () => {
  it("matches the saved score and goals", () => {
    expect(
      recapText({
        us: "Owls",
        them: "Rink Rats",
        score,
        decidedIn: "REG",
        steps: goalsOf({ goalRows, against }, score),
        mvp: "Kim Lee",
      }),
    ).toBe(
      [
        "Owls 3–1 Rink Rats",
        "1–0 Kim from Sam and Moe, 1st 4:12",
        "1–1 Rink Rats, 1st 10:05",
        "2–1 Owls, 2nd",
        "3–1 Kim, 3rd 11:40",
        "MVP: Kim",
      ].join("\n"),
    );
  });
  it("is the score alone without goals or an MVP", () => {
    expect(
      recapText({
        us: "Owls",
        them: "Rink Rats",
        score: { home: 2, away: 3 },
        decidedIn: "SO",
        steps: [],
      }),
    ).toBe("Owls 2–3 Rink Rats in a shootout");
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
  it("counts goals and assists", () => {
    expect(sheetLine(goalRows, { name: "Kim Lee", number: "9" })).toEqual([
      "2 goals",
    ]);
    expect(sheetLine(goalRows, { name: "Sam Fox", number: "4" })).toEqual([
      "1 assist",
    ]);
    expect(sheetLine(goalRows, { name: "Dee Roy", number: "31" })).toEqual([]);
  });
  it("keeps two of one name apart by their numbers", () => {
    expect(sheetLine(goalRows, { name: "Kim Lee", number: "77" })).toEqual([]);
    const assisted = [{ ...goalRows[0]!, assistNumerals: ["4", ""] }];
    expect(sheetLine(assisted, { name: "Sam Fox", number: "4" })).toEqual([
      "1 assist",
    ]);
    expect(sheetLine(assisted, { name: "Sam Fox", number: "12" })).toEqual([]);
  });
});
