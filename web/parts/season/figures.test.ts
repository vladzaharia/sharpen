import { describe, expect, it } from "vitest";
import list from "../../../src/team/coaching/record/stats.json";
import { inSide, pickSix, readFigures, type Shown } from "./figures";

// As the server answers: each row with its name and unit.
const row = (
  id: string,
  value: Shown["value"],
  more: Partial<Shown> = {},
): Shown => {
  const { name = "", unit = "" } = list.stats.find((s) => s.id === id) ?? {};
  return { id, name, unit, value, low: null, high: null, ...more };
};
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

  it("rounds a time first and then takes its unit, by one rule", () => {
    const text = (id: string, value: number, more?: Partial<Shown>) =>
      readFigures([row(id, value, more)])[0]?.text;
    // A shift or a rest: seconds up to a minute and a half.
    expect([text("shift", 90), text("rest", 60)]).toEqual(["90 s", "60 s"]);
    expect([text("shift", 90.6), text("rest", 128)]).toEqual([
      "2 min",
      "2 min",
    ]);
    // Time added up: minutes from the first one.
    expect([text("ice", 594), text("ice", 596), text("change", 900)]).toEqual([
      "59 s",
      "1 min",
      "2 min",
    ]);
    const mates = readFigures([row("together", 59.6, { with: 9 })])[0]?.mates;
    expect(mates?.[0]?.time).toBe("1 min");
    // The range is in the unit of the value.
    const range = (value: number, low: number, high: number) =>
      readFigures([row("shift", value, { low, high })])[0]?.range;
    expect(range(80, 70, 100)).toBe("70 to 100 s");
    expect(range(200, 150, 250)).toBe("3 to 4 min");
    // Both ends the same in that unit: no range.
    expect(range(128, 110, 140)).toBeUndefined();
  });

  it("writes the name, the unit and the speeds that the answer carries", () => {
    const [pace] = readFigures([
      row("pace", [0.7, 0.1, 0.11, 0.09], {
        name: "Speeds",
        bounds: [1, 2, 3],
      }),
    ]);
    expect([pace?.name, pace?.bands]).toEqual([
      "Speeds",
      [
        ["Under 1 mph", "70%"],
        ["1 to 2 mph", "10%"],
        ["2 to 3 mph", "11%"],
        ["Over 3 mph", "9%"],
      ],
    ]);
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

  it("says a length and a width as one number with one unit", () => {
    const [shape] = readFigures([row("long_wide", [62.2, 33.8])]);
    expect(shape?.text).toBe("62 by 34 ft");
    expect(shape?.range).toBeUndefined();
  });

  it("names the five teammates with the longest time together", () => {
    const rows = [200, 360, 100, 240, 300, 130].map((seconds, i) =>
      row("together", seconds, {
        with: i + 4,
        mate: i === 1 ? "Sam Reed" : undefined,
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

it("lists the single figures ahead of the groups", () => {
  const { six, rest } = pickSix({
    about: "player",
    figures: [
      ...["shift", "rest", "late", "still", "crowd", "sprints"].map((id) =>
        row(id, 1),
      ),
      row("together", 600, { unit: "seconds", with: 9 }),
      ...[0.4, 0.3, 0.2, 0.1].map((value) =>
        row("pace", value, { bounds: [5, 10, 15] }),
      ),
      row("top", 1),
    ],
  });
  expect(ids(inSide({ six, rest }))).toEqual(["top", "together", "pace"]);
});

it("keeps a figure without a number only where the next one does not take its place", () => {
  const answer = {
    about: "player" as const,
    figures: [
      "shift",
      "rest",
      "late",
      "still",
      "crowd",
      "sprints",
      "double",
    ].map((id) =>
      row(id, 1, id === "rest" ? { value: null, why: "few" } : undefined),
    ),
  };
  const ids = (figures: { id: string }[]) => figures.map((figure) => figure.id);
  expect(ids(pickSix(answer).six)).toContain("rest");
  const seen = pickSix(answer, true);
  expect(ids(seen.six)).toEqual([
    "shift",
    "late",
    "still",
    "crowd",
    "sprints",
    "double",
  ]);
  // "All figures" still has it.
  expect(ids(inSide(seen))).toContain("rest");
});
