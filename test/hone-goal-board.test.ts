import { describe, expect, it } from "vitest";
import {
  type AgreedGoal,
  agree,
  type BoardGoal,
  boardGoals,
  byFinal,
  type SheetGoal,
} from "../src/team/coaching/record/board";
import type { Scoreboard } from "../src/team/coaching/record/form";
import { type Change, change, type Line, part } from "./fixtures/record/board";
import { head } from "./fixtures/record/readings";
import scoreboard from "./fixtures/record/scoreboard.json";

const [, right] = head.rink.goals as [[number, number], [number, number]];
const [left] = head.rink.goals as [[number, number], [number, number]];
/** The puck at a net at these seconds. Play goes on until `rest`. */
function around(
  end: number,
  puck: [at: number, net: readonly [number, number]][] = [],
  rest = end,
) {
  const none = () => new Float32Array(end * 10 + 1).fill(Number.NaN);
  const way = { x: none(), y: none() };
  for (const [at, [x, y]] of puck) {
    way.x[at * 10] = x;
    way.y[at * 10] = y;
  }
  return [
    { puck: way, rink: head.rink },
    Float64Array.from({ length: end * 5 }, (_, k) => (k < rest * 5 ? 12 : 2)),
  ] as const;
}
const goal = (
  period: number,
  left: number | null,
  side: SheetGoal["side"] = "ours",
): SheetGoal => ({ period, left, side });
/** Period 1 from second 0, 2 from 1200, 3 from 2400. */
const running: Line[] = [
  { at: 0, period: 1, left: 1080, runs: true },
  { at: 1080, left: 0 },
  { at: 1200, period: 2, left: 1080, runs: true },
  { at: 2280, left: 0 },
  { at: 2400, period: 3, left: 1080, runs: true },
];
const seconds = (goals: AgreedGoal[]) => goals.map((g) => g.at);

describe("the moment of a goal", () => {
  const one = [change("home", 0, 1, 200), change("guest", 0, 1, 1500)];
  const sheet = [goal(1, 900), goal(2, 800, "theirs")];

  it("is when the puck was last at the net they shoot at", () => {
    // At 186 the puck is at the other end. In period 2 the guests shoot where the home team did.
    const board = boardGoals(
      part(running, 2000, [...one, change("guest", 1, 2, 1700)]),
      ...around(2000, [
        [175, right],
        [180, right],
        [186, left],
        [197, right],
        [1485, right],
        [1488, right],
        [1690, right],
      ]),
    );
    expect(
      seconds(agree(board, [...sheet, goal(2, 600, "theirs")], "left").goals),
    ).toEqual([180, 1488, 1690]);
  });

  it("is the end of play without the puck, and the last old number without either", () => {
    const at = (rest: number) =>
      seconds(
        agree(
          boardGoals(part(running, 2000, one), ...around(2000, [], rest)),
          sheet,
          "left",
        ).goals,
      );
    expect(at(185)[0]).toBeCloseTo(184.8);
    expect(at(100)).toEqual([198, 1498]);
  });

  it("is the board's stop where the clock stood", () => {
    // It stops at 9:41, between two pictures.
    const lines: Line[] = [
      { at: 0, period: 1, left: 1080, runs: true },
      { at: 500, left: 581 },
      { at: 540, left: 581, runs: true },
    ];
    const board = boardGoals(
      part(lines, 700, [change("home", 0, 1, 512)]),
      ...around(700, [[480, right]]),
    );
    const { goals, late } = agree(board, [goal(1, 581)], "left");
    expect(goals).toEqual([{ side: "ours", at: 499, score: "1–0" }]);
    expect(late).toBe(0);
  });
});

/** The goals agreed on, by what the board said alone. */
const ties = (
  lines: Line[],
  changes: Change[],
  sheet: SheetGoal[],
  clock: "left" | null = "left",
  end = 3480,
) => agree(boardGoals(part(lines, end, changes), ...around(end)), sheet, clock);

describe("the moment of a goal by the sheet's clock", () => {
  it("is near that clock where the board was dark for long", () => {
    const dark: Line[] = [
      { at: 0, period: 1, left: 1080, runs: true },
      { at: 202, left: 0, dark: true },
      { at: 400, left: 680, runs: true },
    ];
    const board = boardGoals(
      part(dark, 600, [change("home", 0, 1, 400, 200)]),
      ...around(600, [
        [238, right],
        [300, right],
        [388, right],
      ]),
    );
    expect(seconds(agree(board, [goal(1, 840)], "left").goals)).toEqual([238]);
  });

  it("is the stop that ended shortly before the number", () => {
    const lines: Line[] = [
      { at: 0, period: 1, left: 1080, runs: true },
      { at: 500, left: 580 },
      { at: 550, left: 580, runs: true },
    ];
    const board = boardGoals(
      part(lines, 700, [change("home", 0, 1, 558)]),
      ...around(700, [[546, right]]),
    );
    expect(seconds(agree(board, [goal(1, 580)], "left").goals)).toEqual([500]);
  });

  it("is never the same for two goals", () => {
    const board = boardGoals(
      part(running, 600, [
        change("home", 0, 1, 300),
        change("home", 1, 2, 316),
      ]),
      ...around(600, [[290, right]], 291),
    );
    const { goals } = agree(board, [goal(1, 790), goal(1, 774)], "left");
    const [a, b] = seconds(goals) as [number, number];
    expect(a).toBe(290);
    expect(b).toBeGreaterThan(a);
  });
});

describe("sheet and board", () => {
  it("agree from 30 seconds before the new number to the number, with 2 to spare", () => {
    const at = (left: number) =>
      ties(running, [change("home", 0, 1, 300)], [goal(1, left)]);
    // The board shows 13:00 with the new number.
    expect(at(778).goals).toHaveLength(1);
    expect(at(777).goals).toHaveLength(0);
    expect(at(812).goals).toHaveLength(1);
    expect(at(813).goals).toHaveLength(0);
    // Whether the sheet's clock was over before the last old number.
    expect([at(782), at(783)].map((a) => a.late)).toEqual([0, 1]);
  });

  it("agree on nothing of another period or another side", () => {
    const changes = [change("home", 0, 1, 300), change("guest", 0, 1, 1500)];
    expect(
      ties(
        running,
        [...changes, change("home", 1, 2, 700)],
        [goal(1, 780), goal(1, 380), goal(3, 780, "theirs")],
      ).goals.map((g) => g.score),
    ).toEqual(["1–0", "2–0"]);
    // Both ours by the sheet: either way round one fits.
    expect(ties(running, changes, [goal(1, 780), goal(2, 780)])).toEqual({
      ...{ goals: [], late: 0, board: 2 },
    });
    expect(ties(running, changes, [goal(1, 780, null)]).goals).toEqual([]);
  });

  it("agree on two goals that fell while the board was dark", () => {
    const lines: Line[] = [
      ...running.slice(0, 1),
      { at: 300, left: 0, dark: true },
      { at: 400, left: 680, runs: true },
    ];
    const changes = [change("guest", 0, 2, 400, 298)];
    const both = [goal(1, 760), goal(1, 720)];
    const board = boardGoals(
      part(lines, 600, changes),
      ...around(600, [
        [318, left],
        [357, left],
        [390, left],
      ]),
    );
    expect(agree(board, both, "left").goals).toEqual([
      { side: "ours", at: 318, score: "1–0" },
      { side: "ours", at: 357, score: "2–0" },
    ]);
    // Three on the sheet: nobody knows which two the board counted.
    expect(agree(board, [...both, goal(1, 700)], "left").goals).toEqual([]);
  });

  it("agree on an empty-net goal seconds after another", () => {
    const changes = [
      change("home", 1, 2, 300),
      change("home", 2, 3, 3400),
      change("home", 3, 4, 3412),
      change("guest", 0, 1, 3420),
    ];
    const late = [goal(3, 84), goal(3, 70, "theirs")];
    const sheet = [goal(1, 785), goal(3, 95), ...late];
    const { goals } = ties(running, changes, sheet);
    expect(goals.map((g) => g.score)).toEqual(["1–0", "2–0", "3–0", "3–1"]);
    // With one of the two on the sheet it could be either.
    expect(
      ties(running, changes, [goal(1, 785), ...late]).goals.map((g) => g.side),
    ).toEqual(["ours", "theirs"]);
  });

  it("show no goal that was taken back on the board", () => {
    // Nothing is known of the scores after a number fell.
    const { goals, board } = ties(
      running,
      [
        change("guest", 0, 1, 200),
        change("home", 0, 1, 300),
        change("home", 1, 2, 900),
      ],
      [goal(1, 885, "theirs"), goal(1, 785), goal(2, 500)],
    );
    expect(goals).toHaveLength(2);
    expect(board).toBe(3);
  });

  it("say themselves whether the sheet counts down or up", () => {
    const changes = [
      change("home", 0, 1, 300),
      change("guest", 0, 1, 1500),
      change("home", 1, 2, 2700),
    ];
    const down = [goal(1, 785), goal(2, 790, "theirs"), goal(3, 790)];
    const up = down.map((g) => ({ ...g, left: 1080 - (g.left as number) }));
    const { goals } = ties(running, changes, down);
    expect(goals).toHaveLength(3);
    expect(ties(running, changes, down, null).goals).toEqual(goals);
    expect(ties(running, changes, up, null).goals).toEqual(goals);
    expect(ties(running, changes, up).goals).toEqual([]);
  });

  it("agree where the board's period starts were seen late", () => {
    // Pictures of period 1 say nothing until 10:00 are left.
    const lines: Line[] = [
      { at: 0, period: 1, left: 0, dark: true },
      { at: 480, left: 600, runs: true },
      ...running.slice(1),
    ];
    const changes = [change("home", 1, 2, 600), change("guest", 0, 1, 1500)];
    const sheet = [goal(1, 900), goal(1, 490), goal(2, 790, "theirs")];
    expect(ties(lines, changes, sheet).goals.map((g) => g.score)).toEqual([
      "2–0",
      "2–1",
    ]);
  });

  it("show no goal whose number came up while the clock counted the break", () => {
    const lines: Line[] = [
      ...running.slice(0, 2),
      { at: 1090, left: 60, runs: true },
      ...running.slice(2),
    ];
    const board = boardGoals(
      part(lines, 3000, [
        change("home", 0, 1, 500),
        change("home", 1, 2, 1110),
        change("home", 2, 3, 1400),
      ]),
      ...around(3000),
    );
    // The break's clock shows 0:40. The goal was at 0:50 of the period.
    const sheet = [goal(1, 590), goal(1, 50), goal(2, 885)];
    expect(seconds(agree(board, sheet, "left").goals)).toEqual([494, 1394]);
  });

  /** What is shown of a goal at 8:20 and one more, on a board that goes on like this. */
  const shown = (lines: Line[], by: number, second: number) =>
    seconds(
      agree(
        boardGoals(
          part([running[0] as Line, ...lines], 1300, [
            change("home", 0, 1, 500),
            change("home", 1, 2, by),
            change("home", 2, 3, 1290),
          ]),
          ...around(1300),
        ),
        [goal(1, 590), goal(1, second), goal(2, 995)],
        "left",
      ).goals,
    );
  const next = running[2] as Line;

  it("show no goal by a break that began in the dark", () => {
    // The last reading is 0:14.
    const lines: Line[] = [
      { at: 1068, left: 12, dark: true },
      { at: 1090, left: 60, runs: true },
      { at: 1150, left: 0 },
      next,
    ];
    expect(shown(lines, 1110, 50)).toEqual([494, 1284]);
  });

  it("show no goal by a clock that was dark for longer than was left", () => {
    // The last reading is 0:50, the next one 0:49: of the break.
    const lines: Line[] = [
      { at: 1032, left: 48, dark: true },
      { at: 1092, left: 49, runs: true },
      { at: 1141, left: 0 },
      next,
    ];
    expect(shown(lines, 1100, 45)).toEqual([494, 1284]);
  });

  it("agree on a goal after the clock was put back by hand", () => {
    // From 1:20 to 1:40.
    const lines: Line[] = [
      { at: 1002, left: 100, runs: true },
      { at: 1102, left: 0 },
      next,
    ];
    expect(shown(lines, 1042, 65)).toEqual([494, 1036, 1284]);
  });

  it("agree on a goal after a short dark in a period", () => {
    // Dark from 2:00 for 20 seconds.
    const goals = (dark: boolean) =>
      shown(
        [
          { at: 962, left: 118, runs: true, dark },
          { at: 982, left: 98, runs: true },
          { at: 1080, left: 0 },
          next,
        ],
        1020,
        65,
      );
    expect(goals(true)).toEqual([494, 1014, 1284]);
    expect(goals(true)).toEqual(goals(false));
  });

  it("agree on a goal of overtime, which starts from less than a break may have", () => {
    const lines: Line[] = [
      ...running,
      { at: 3480, left: 0 },
      { at: 3500, period: 4, left: 300, runs: true },
    ];
    const board = boardGoals(
      part(lines, 3800, [
        change("home", 0, 1, 500),
        change("home", 1, 2, 3600),
      ]),
      ...around(3800),
    );
    const sheet = [goal(1, 590), goal(4, 205)];
    expect(seconds(agree(board, sheet, "left").goals)).toEqual([494, 3594]);
  });

  it("leave the board of another game out", () => {
    const next: Line[] = [
      ...running,
      { at: 3500, period: 1, left: 1080, runs: true },
    ];
    const own = [
      change("home", 0, 1, 300),
      change("guest", 0, 1, 1500),
      change("home", 1, 2, 1700),
    ];
    const other = [change("home", 0, 1, 3800)];
    const sheet = [goal(1, 785), goal(2, 790, "theirs"), goal(2, 590)];
    const found = ties(next, [...own, ...other], sheet, "left", 4000);
    expect(seconds(found.goals).every((at) => at < 3500)).toBe(true);
    expect(found).toMatchObject({ goals: { length: 3 }, board: 3 });
  });

  it("agree on nothing where both ways round fit", () => {
    const changes = [change("home", 0, 1, 300), change("guest", 0, 1, 304)];
    const sheet = [goal(1, 785), goal(1, 783, "theirs")];
    expect(ties(running, changes, sheet).goals).toEqual([]);
    // One more goal says it.
    expect(
      ties(
        running,
        [...changes, change("guest", 1, 2, 700)],
        [...sheet, goal(1, 385)],
      ).goals,
    ).toHaveLength(3);
  });

  it("agree in overtime, and show none of a shootout", () => {
    const over: Line[] = [
      ...running,
      { at: 3480, left: 0 },
      { at: 3540, period: 4, left: 300, runs: true },
      { at: 3840, left: 0 },
    ];
    const tied = [change("home", 0, 1, 300), change("guest", 0, 1, 1500)];
    const sheet = [goal(1, 785), goal(2, 790, "theirs")];
    const won = ties(
      over,
      [...tied, change("home", 1, 2, 3700)],
      [...sheet, goal(4, 145)],
      ...(["left", 3900] as const),
    );
    expect(won.goals.at(-1)?.score).toBe("2–1");
    const shot = [...tied, change("home", 1, 2, 3880)];
    expect(ties(over, shot, sheet, "left", 3900)).toMatchObject({
      ...{ goals: { length: 2 }, board: 3 },
    });
  });

  it("tell no score where a goal of the sheet has no usable clock", () => {
    const { goals } = ties(
      running,
      [change("home", 0, 1, 300), change("home", 1, 2, 700)],
      [goal(1, 785), goal(1, 385), goal(1, null)],
    );
    expect(goals).toHaveLength(2);
    expect(goals[0]).not.toHaveProperty("score");
  });
});

describe("a board that has nothing to do with the sheet", () => {
  /** How many of 3,000 such games show a goal, the same games every time. */
  const shown = (size: (random: (n: number) => number) => [number, number]) => {
    let state = 20301213;
    const random = (n: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * n);
    };
    const clocks = (n: number) =>
      Array.from({ length: n }, () => random(3240))
        .sort((a, b) => a - b)
        .map((at) => ({
          ...{
            at,
            period: 1 + Math.floor(at / 1080),
            left: 1080 - (at % 1080),
          },
        }));
    let games = 0;
    for (let i = 0; i < 3000; i++) {
      const [ofSheet, ofBoard] = size(random);
      const sheet = clocks(ofSheet).map(({ period, left }) =>
        goal(period, left, random(2) ? "ours" : "theirs"),
      );
      const board = clocks(ofBoard).map(
        (mark): BoardGoal => ({
          ...{ side: random(2) ? "home" : "guest", count: 1, game: 0 },
          ...{ marks: [mark, mark], after: mark.at - 2, by: mark.at },
          ...{ stood: null, puck: [], rest: null },
        }),
      );
      if (agree(board, sheet, "left").goals.length) games++;
    }
    return games;
  };

  it("shows next to none by chance, however many each has", () => {
    // Under one in 200. One chance fit was enough in more than one in four.
    expect(shown((r) => [1 + r(8), 1 + r(8)])).toBeLessThan(15);
    expect(shown((r) => [3 + r(8), 3 + r(8)])).toBeLessThan(15);
    for (const n of [2, 3, 5, 8])
      for (const one of [
        [1, n],
        [n, 1],
      ] as [number, number][])
        expect(shown(() => one)).toBe(0);
  });
});

it("reads the board of a record", () => {
  const board = boardGoals(
    scoreboard.known as Scoreboard,
    ...around(scoreboard.seconds),
  );
  expect(board.map(({ side, count, marks }) => [side, count, marks])).toEqual([
    ["home", 1, [expect.objectContaining({ left: 840 }), expect.anything()]],
    ["guest", 1, [expect.objectContaining({ left: 780 }), expect.anything()]],
    ["home", 2, [expect.objectContaining({ left: 684 }), expect.anything()]],
    // The clock was not read with the new number: the next one is.
    [
      "guest",
      1,
      [
        { at: 760, period: 2, left: 1020 },
        { at: 768, period: 2, left: 1012 },
      ],
    ],
  ]);
  expect(board[0]?.stood).toEqual({ left: 840, at: 300 });
});

/** What a final proves of a board, with play going on to each new number. */
const final = (
  ours: number,
  theirs: number,
  changes: Change[],
  { shootout = false, lines = running, end = 3480 } = {},
) =>
  byFinal(boardGoals(part(lines, end, changes), ...around(end)), {
    ...{ ours, theirs, shootout },
  });
const told = (found: ReturnType<typeof byFinal>) =>
  found.goals.map((g) => `${g.side} ${Math.round(g.at)} ${g.score ?? "?"}`);

describe("a board without a sheet", () => {
  const three = [
    change("home", 0, 1, 200),
    change("home", 1, 2, 900),
    change("guest", 0, 1, 1500),
  ];

  it("shows its goals where it adds up to the final, which says which side is ours", () => {
    expect(told(final(2, 1, three))).toEqual([
      "ours 194 1–0",
      "ours 894 2–0",
      "theirs 1494 2–1",
    ]);
    expect(told(final(1, 2, three))).toEqual([
      "theirs 194 0–1",
      "theirs 894 0–2",
      "ours 1494 1–2",
    ]);
  });

  it("shows none for a goal missing or extra, or a final of equal numbers", () => {
    for (const [ours, theirs] of [
      [3, 1],
      [2, 0],
    ] as const)
      expect(final(ours, theirs, three)).toMatchObject({
        ...{ proven: false, goals: [], sums: [[2, 1]] },
      });
    const level = [change("home", 0, 1, 200), change("guest", 0, 1, 900)];
    expect(final(1, 1, level)).toMatchObject({ proven: false, goals: [] });
  });

  it("leaves a shootout's number out of the goals, whoever won it", () => {
    const won = [
      change("home", 0, 1, 200),
      change("guest", 0, 1, 900),
      change("home", 1, 2, 3300),
    ];
    expect(told(final(2, 1, won, { shootout: true }))).toEqual([
      "ours 194 1–0",
      "theirs 894 1–1",
    ]);
    expect(told(final(1, 2, won, { shootout: true }))).toEqual([
      "theirs 194 0–1",
      "ours 894 1–1",
    ]);
    // Without the added number the board is level, and level says no side.
    const level = won.slice(0, 2);
    expect(final(2, 1, level, { shootout: true }).proven).toBe(false);
    // The last number is the loser's: that is no shootout's.
    const late = [
      won[0],
      change("home", 1, 2, 900),
      change("guest", 0, 1, 3300),
    ];
    expect(final(2, 1, late as Change[], { shootout: true }).proven).toBe(
      false,
    );
    // Only a shootout may be one apart from what was scored.
    expect(final(2, 1, level).proven).toBe(false);
  });

  it("takes the one game of the film that fits, and none where two do", () => {
    const lines: Line[] = [
      ...running.slice(0, 3),
      { at: 2000, period: 1, left: 1080, runs: true },
    ];
    const next = change("guest", 0, 1, 2200);
    const one = [change("home", 0, 1, 200), change("home", 1, 2, 900)];
    expect(told(final(2, 0, [...one, next], { lines }))).toEqual([
      "ours 194 1–0",
      "ours 894 2–0",
    ]);
    expect(told(final(1, 0, [...one, next], { lines }))).toEqual([
      "ours 2194 1–0",
    ]);
    const twice = [change("home", 0, 1, 200), next];
    expect(final(1, 0, twice, { lines }).proven).toBe(false);
  });

  it("shows no goal of a change by two or in a long window, and counts both", () => {
    const two = [change("home", 0, 2, 200), change("guest", 0, 1, 900)];
    expect(told(final(2, 1, two))).toEqual(["theirs 894 2–1"]);
    const wide = [
      change("home", 0, 1, 200, 150),
      change("guest", 0, 1, 900, 870),
    ];
    expect(told(final(1, 2, [...wide, change("guest", 1, 2, 1500)]))).toEqual([
      "theirs 894 1–1",
      "theirs 1494 1–2",
    ]);
  });

  it("tells no score where either side may have scored first", () => {
    const close = [
      change("home", 0, 1, 210, 190),
      change("guest", 0, 1, 220, 200),
    ];
    const last = change("home", 1, 2, 900);
    expect(told(final(2, 1, [...close, last]))).toEqual([
      "ours 204 ?",
      "theirs 214 ?",
      "ours 894 2–1",
    ]);
  });

  it("says when by the stop only where the clock still reads it at the new number", () => {
    const lines: Line[] = [
      { at: 0, period: 1, left: 1080, runs: true },
      { at: 500, left: 581 },
      { at: 540, left: 581, runs: true },
    ];
    const at = (by: number) =>
      byFinal(
        boardGoals(
          part(lines, 700, [change("home", 0, 1, by)]),
          ...around(700, [[541, right]]),
        ),
        { ours: 1, theirs: 0, shootout: false },
      ).goals[0]?.at;
    expect(at(520)).toBe(499);
    // Put up 12 s after play went on: the stop may have been for anything.
    expect(at(552)).toBe(541);
  });

  it("shows the goals of a board whose period is never read, but none of a break", () => {
    // The break's own clock counts down from 1:30.
    const lines: Line[] = [
      ...running.slice(0, 2),
      { at: 1090, left: 90, runs: true },
      ...running.slice(2),
    ];
    const read = part(lines, 3480, [
      change("home", 0, 1, 200),
      change("guest", 0, 1, 1130),
      change("home", 1, 2, 1500),
    ]);
    const board = boardGoals(
      {
        ...read,
        period: [[read.at.length, "dark"]],
        changes: read.changes.map((c) => ({ ...c, period: null })),
      },
      ...around(3480),
    );
    expect(board.map((g) => g.marks?.[1].period)).toEqual([
      null,
      undefined,
      null,
    ]);
    expect(
      told(byFinal(board, { ours: 2, theirs: 1, shootout: false })),
    ).toEqual(["ours 194 1–0", "ours 1494 2–1"]);
    // A goal of the sheet fits only where the board has its period.
    expect(agree(board, [goal(1, 880), goal(2, 780)], "left").goals).toEqual(
      [],
    );
  });

  /** A side's number from each of these seconds on. */
  const numbers = (
    ...steps: [from: number, value: number][]
  ): Scoreboard["home"] =>
    steps.map(([from, value], i) => [
      ((steps[i + 1]?.[0] ?? 3482) - from) / 2,
      value,
    ]);
  const fallen = (changes: Change[], home: Scoreboard["home"]) =>
    boardGoals({ ...part(running, 3480, changes), home }, ...around(3480));
  const without = (board: BoardGoal[]) =>
    board.map(({ fell, unsure, ...goal }) => goal);

  it("shows no number put right as a goal, and no score while a wrong one stood", () => {
    // A guest goal goes up as the home's, is put right at 3212, and the next goal is 40 s later.
    const board = fallen(
      [
        change("guest", 0, 1, 500),
        change("guest", 1, 2, 3000),
        change("guest", 2, 3, 3214),
        change("guest", 3, 4, 3254),
      ],
      numbers([0, 0], [2956, 1], [3212, 0]),
    );
    expect(
      told(byFinal(board, { ours: 0, theirs: 4, shootout: false })),
    ).toEqual(["theirs 494 0–1", "theirs 2994 ?", "theirs 3248 0–4"]);
    const sheet = [goal(1, 900, "theirs"), goal(3, 640, "theirs")];
    expect(agree(board, sheet, "left")).toEqual(
      agree(without(board), sheet, "left"),
    );
  });

  it("shows no number read low for long as a goal when it is back", () => {
    // Home's 1 reads 0 for 90 s: its goal is where the number came back, and the guests scored in between.
    const board = fallen(
      [
        change("guest", 0, 1, 500),
        change("guest", 1, 2, 1550),
        change("guest", 2, 3, 1650),
        change("home", 0, 1, 1690),
        change("guest", 3, 4, 2500),
      ],
      numbers([0, 0], [1500, 1], [1600, 0], [1690, 1]),
    );
    expect(
      told(byFinal(board, { ours: 1, theirs: 4, shootout: false })),
    ).toEqual(["theirs 494 0–1", "theirs 1544 ?", "theirs 2494 1–4"]);
  });
});
