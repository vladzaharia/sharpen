import { describe, expect, it } from "vitest";
import { pickSix, readFigures, type Shown } from "./figures";

const row = (
  id: string,
  value: Shown["value"],
  more: Partial<Shown> = {},
): Shown => ({ id, value, low: null, high: null, ...more });
const ids = (rows: { id: string }[]) => rows.map((figure) => figure.id);

describe("the film's numbers", () => {
  it("says units with real plurals and ranges", () => {
    const [shifts, shift, top, ice] = readFigures([
      row("shifts", 1),
      row("shift", 41, { low: 38, high: 44 }),
      row("top", 20),
      row("ice", 8400),
    ]);
    expect(shifts?.text).toBe("1 shift");
    expect([shift?.text, shift?.range]).toEqual(["41 s", "38 to 44 s"]);
    expect(top?.text).toBe("13.6 mph");
    expect(ice?.text).toBe("14 min");
  });

  it("takes entries of one number together and says when it saw too little", () => {
    const [dots, late] = readFigures([
      row("faceoffs", 1),
      row("faceoffs", 2),
      row("late", null, { why: "few" }),
    ]);
    expect([dots?.text, dots?.counts]).toEqual(["3 faceoffs", [1, 2]]);
    expect([late?.value, late?.text]).toEqual([null, "Not enough seen"]);
  });

  it("takes six for a skater and leaves out what a position never shows", () => {
    const { six, rest } = pickSix({
      about: "player",
      figures: [
        "live",
        "shifts",
        "ice",
        "rest",
        "shift",
        "double",
        "late",
        "still",
      ]
        .map((id) => row(id, 1))
        .concat(row("goalie", null, { why: "unseen" })),
    });
    expect(ids(six)).toEqual([
      "shift",
      "rest",
      "late",
      "still",
      "double",
      "shifts",
    ]);
    expect(ids(rest)).toEqual(["live", "ice"]);
  });

  it("knows a goalie and the team, with no gap for a group not counted", () => {
    const goalie = pickSix({
      about: "player",
      figures: [
        row("shift", 40),
        row("ice", 100),
        row("goalie", 100),
        row("rest", null, { why: "unseen" }),
      ],
    });
    expect(ids(goalie.six)).toEqual(["goalie", "ice"]);
    const team = pickSix({
      about: "team",
      figures: [row("live", 1), row("ready", 0.5)],
    });
    expect(ids(team.six)).toEqual(["ready", "live"]);
    expect(pickSix({ about: "team", figures: [] })).toEqual({
      six: [],
      rest: [],
    });
  });
});
