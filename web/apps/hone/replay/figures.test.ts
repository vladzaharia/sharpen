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
    expect(shifts?.text).toBe("1");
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
    expect([dots?.text, dots?.counts]).toEqual(["3", [1, 2]]);
    expect([late?.value, late?.text]).toEqual([null, "Not enough seen"]);
  });

  it("takes six for a skater and leaves out what a position never shows", () => {
    const { six, rest } = pickSix({
      about: "player",
      figures: [
        "top",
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
    expect(ids(rest)).toEqual(["top", "ice"]);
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
      figures: [row("lines", 30), row("ready", 0.5)],
    });
    expect(ids(team.six)).toEqual(["ready", "lines"]);
    expect(pickSix({ about: "team", figures: [] })).toEqual({
      six: [],
      rest: [],
    });
  });

  it("writes a ratio of speeds as the difference", () => {
    const say = (value: number, low: number, high: number) => {
      const [figure] = readFigures([row("late", value, { low, high })]);
      return [figure?.text, figure?.range];
    };
    expect(say(0.88, 0.82, 0.94)).toEqual(["12% slower", "6 to 18% slower"]);
    expect(say(1.03, 1.01, 1.05)).toEqual(["3% faster", "1 to 5% faster"]);
    expect(say(0.995, 0.96, 1.02)).toEqual([
      "Same speed",
      "4% slower to 2% faster",
    ]);
    expect(say(1.005, 0.9, 1)).toEqual([
      "Same speed",
      "10% slower to same speed",
    ]);
    expect(say(0.99, 0.99, 0.99)).toEqual(["1% slower", undefined]);
  });

  it("says no word the name already says", () => {
    const all = readFigures([
      row("shifts", 14, { low: 12, high: 15 }),
      row("double", 1),
      row("faceoffs", 43),
      row("sprints", 2.4, { low: 1.9, high: 3.1 }),
    ]);
    expect(all.map((figure) => figure.text)).toEqual(["14", "1", "43", "2.4"]);
    expect([all[0]?.range, all[3]?.range]).toEqual(["12 to 15", "1.9 to 3.1"]);
  });

  it("names the five teammates with the longest time together", () => {
    const rows = [200, 360, 100, 240, 300, 130].map((seconds, i) =>
      row("together", seconds, {
        with: i + 4,
        name: i === 1 ? "Sam Reed" : undefined,
      }),
    );
    const [together, ...others] = readFigures(rows);
    expect(others).toEqual([]);
    expect(together?.name).toBe("Time together");
    expect(together?.mates?.map((m) => [m.number, m.name, m.time])).toEqual([
      ["5", "Sam Reed", "6 min"],
      ["8", undefined, "5 min"],
      ["7", undefined, "4 min"],
      ["4", undefined, "3 min"],
      ["9", undefined, "2 min"],
    ]);
    expect(readFigures([row("together", null, { why: "few" })])).toEqual([]);
  });
});
