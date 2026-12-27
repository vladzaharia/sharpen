import { describe, expect, it } from "vitest";
import type { NumberRow as ReadRow } from "../src/team/coaching/record/carry";
import {
  type PathRow,
  type SentHead,
  type Shift,
  validSentHead,
} from "../src/team/coaching/record/form";
import {
  carriedRows,
  figuresOf,
  type RecordGrant,
} from "../src/team/coaching/record/grant";
import { openRecord } from "../src/team/coaching/record/judge";
import { layers } from "../web/apps/hone/replay/world/layers";
import type { Minutes, NumberRow } from "../web/apps/hone/replay/world/load";
import { onFilm } from "../web/apps/hone/replay/world/puck";
import drawn from "./fixtures/record/player-layers.json";

// The drawn game of video/tests/player_layers_made_up.py. Only its first minute
// is held: the second is the one the page waits for.
const head = drawn.head as unknown as SentHead;
const record = openRecord(head, {
  places: { 0: drawn.places["0"] },
  movement: { 0: drawn.movement["0"] },
  puck: { 0: drawn.puck["0"] },
});
const held: Minutes = new Map([
  [
    0,
    {
      places: drawn.places["0"],
      movement: drawn.movement["0"],
      numbers: drawn.numbers["0"] as NumberRow[],
      puck: drawn.puck["0"],
    },
  ],
]);
const shifts = drawn.shifts as unknown as Shift[];
const given = {
  record,
  head,
  paths: drawn.paths as unknown as PathRow[],
  held,
  mine: drawn.figures,
  shifts,
};
const of = layers(given);
const me = { shift: 1 };
/** Every sweater of our color. */
const ours = [
  { number: null, color: head.sides.a },
] as unknown as RecordGrant["ours"];
const kinds = (from: number, to: number, who: typeof me | "puck" = me) =>
  [...new Set(of.trail(who, from, to).map((p) => p.as))].join();
const numbers = (at: number) => of.on(at).map((p) => p.number);

const keys = (at: number, from = of) =>
  from.on(at).map((p) => `${p.key}:${p.number}`);
const key = (number: number) =>
  of.on(5).find((p) => p.number === number)?.key as string;

describe("a key", () => {
  it("follows anybody, also over two paths and somebody else's shifts", () => {
    expect(key(9)).toBe("a 9 p4");
    expect(of.trail(key(9), 1, 2).map((p) => p.as)).not.toContain("none");
    expect(of.trail(key(17), 1, 2)).toEqual(of.trail(me, 1, 2));
    expect(of.trail(key(17), 28, 29).at(-1)?.as).toBe("there");
    expect(new Set(of.on(5).map((p) => p.key)).size).toBe(of.on(5).length);
  });

  it("is the path's where no number is carried", () => {
    const [unnamed] = of.on(5).filter((p) => p.number === null);
    expect(unnamed?.key).toBe("p5");
    expect(of.trail("p5", 5, 6).at(-1)?.as).toBe("there");
    expect(of.trail("a 99 p99", 5, 6).at(-1)?.as).toBe("none");
  });

  it("joins two paths only where a shift holds them", () => {
    // Path 7 and, two seconds on, path 19, both read 23.
    expect(of.trail("a 23 p7", 13, 13)[0]?.as).toBe("there");
    const unread = layers({ ...given, shifts: [] });
    expect(keys(5, unread)).toContain("a 23 p7:23");
    expect(keys(13, unread)).toContain("a 23 p19:23");
    expect(unread.trail("a 23 p7", 13, 13)[0]?.as).toBe("none");
    // Listed through the two seconds all the same, and once.
    expect(unread.on(11).filter((p) => p.number === 23)).toHaveLength(1);
  });
});

describe("a player of a team with Hone+", () => {
  // The route gives a teammate's shift without sureness or mark, and no speeds.
  const sent = shifts.map((s) => (s.mine ? s : { ...s, sure: [] }));
  const player = layers({
    ...given,
    record: openRecord(head, { places: { 0: drawn.places["0"] } }),
    shifts: sent,
  });

  it("follows a teammate over a gap onto their next path, without speeds", () => {
    const line = player.trail("a 23 p7", 9, 14);
    expect(line).toEqual(
      of.trail("a 23 p7", 9, 14).map((p) => ({ ...p, speed: null })),
    );
    expect(line.map((p) => p.as)).not.toContain("none");
  });
});

describe("a trail", () => {
  it("has ten points a second, all of them, oldest first", () => {
    const points = of.trail(me, 1, 3);
    expect(points.map((p) => p.at)).toEqual(
      Array.from({ length: 21 }, (_, i) => (10 + i) / 10),
    );
  });

  it("places a point on the ice and on the film, with its speed", () => {
    const [fast] = of.trail(me, 5, 5);
    expect(fast).toMatchObject({ as: "there", ice: [130, 20], speed: 20 });
    const mark = onFilm(head, [130, 20]);
    expect(fast?.film).toEqual([mark?.x, mark?.y]);
    expect(of.trail(me, 15, 15)[0]).toMatchObject({ as: "there", speed: 4 });
  });

  it("is there when seen or worked out and sure", () => {
    expect(kinds(10, 11.1)).toBe("there");
  });

  it("is faint while I am not seen, with no speed", () => {
    expect(kinds(18, 19.9)).toBe("faint");
    expect(of.trail(me, 19, 19)[0]?.speed).toBeNull();
    expect(kinds(20, 21)).toBe("there");
  });

  it("is faint over a filled gap between two paths, and joins them", () => {
    const points = of.trail(me, 24.9, 28);
    expect(points[0]?.as).toBe("there");
    expect(new Set(points.slice(1, -1).map((p) => p.as))).toEqual(
      new Set(["faint"]),
    );
    expect(points.at(-1)?.as).toBe("there");
    for (const [i, point] of points.slice(1).entries()) {
      const [x, y] = point.ice ?? [Number.NaN, Number.NaN];
      const [a, b] = points[i]?.ice ?? [Number.NaN, Number.NaN];
      expect(Math.hypot(x - a, y - b)).toBeLessThan(1);
    }
  });

  it("is none outside the shift, and for a shift it was not given", () => {
    expect(kinds(40.1, 41)).toBe("none");
    expect(kinds(1, 2, { shift: 99 })).toBe("none");
    expect(of.trail(me, 40.1, 40.1)[0]).toEqual({
      at: 40.1,
      as: "none",
      ice: null,
      film: null,
      speed: null,
    });
  });

  it("is none in a minute that is not held, and says so", () => {
    expect(kinds(60, 62, { shift: 20 })).toBe("none");
    expect(of.trail({ shift: 20 }, 59, 61)).toHaveLength(21);
    expect(of.held(0, 59.9)).toBe(true);
    expect(of.held(59, 61)).toBe(false);
    expect(of.held(62, 63)).toBe(false);
  });

  it("needs no puck for a skater, only for the puck", () => {
    const { puck: _, ...minute } = held.get(0) as Minutes extends Map<
      number,
      infer M
    >
      ? M
      : never;
    const lost = layers({
      ...given,
      held: new Map([[0, minute]]),
      record: openRecord(head, { places: { 0: drawn.places["0"] } }),
    });
    expect(lost.held(0, 59)).toBe(true);
    expect(lost.trail(me, 5, 5)[0]?.as).toBe("there");
    expect(lost.trail("a 17 p1", 5, 5)[0]?.as).toBe("there");
    expect(lost.trail("puck", 1, 1)[0]?.as).toBe("none");
  });

  it("gives no speed where movement is not held", () => {
    const still = layers({
      ...given,
      record: openRecord(head, { places: { 0: drawn.places["0"] } }),
    });
    expect(still.trail(me, 5, 5)[0]).toMatchObject({
      as: "there",
      speed: null,
    });
  });
});

describe("the puck", () => {
  it("comes and goes several times within ten seconds", () => {
    const seen = of.trail("puck", 0, 9.9).map((p) => p.as === "there");
    const pieces = seen.filter((on, i) => on && !seen[i - 1]);
    expect(pieces).toHaveLength(4);
    expect(kinds(0, 0.9, "puck")).toBe("none");
  });

  it("is faint under 0.75 and there from it", () => {
    expect(kinds(12, 14.9, "puck")).toBe("faint");
    expect(kinds(16, 17.9, "puck")).toBe("there");
  });

  it("stays for eight seconds, with a place and no speed", () => {
    const points = of.trail("puck", 20, 28);
    expect(points.every((p) => p.as === "there" && p.ice && p.film)).toBe(true);
    expect(points.every((p) => p.speed === null)).toBe(true);
  });

  it("says from the head how much of play it is there, and if steady", () => {
    expect(validSentHead(head)).toBe(true);
    expect(of.puck).toEqual(drawn.head.puck);
    expect(of.puck?.steady).toBe(false);
    const { puck: _, ...old } = head;
    expect(validSentHead(old)).toBe(true);
    expect(layers({ ...given, head: old }).puck).toBeNull();
  });
});

describe("who is on", () => {
  it("lists our side by number, those without one last", () => {
    expect(numbers(5)).toEqual([9, 17, 23, 30, 44, null, null]);
    expect(of.on(5).every((p) => p.side === "a")).toBe(true);
  });

  it("needs no teammate's shift", () => {
    const player = layers({
      ...given,
      shifts: shifts.filter((s) => s.id === 1 || s.id === 20),
    });
    expect(player.on(5)).toEqual(of.on(5));
    expect(player.on(5).filter((p) => p.shift !== undefined)).toHaveLength(1);
  });

  it("changes five at the moment the old one's places end", () => {
    expect(numbers(40)).toEqual([9, 17, 23, 30, 44, null, null]);
    expect(numbers(40.1)).toEqual([2, 3, 4, 5, 8, 30]);
  });

  it("marks me, with my shift, and the goalie", () => {
    const on = of.on(5);
    expect(on.filter((p) => p.mine)).toEqual([
      {
        key: "a 17 p1",
        shift: 1,
        side: "a",
        kind: "skater",
        number: 17,
        mine: true,
      },
    ]);
    expect(on.find((p) => p.kind === "goalie")?.number).toBe(30);
  });

  it("keeps somebody in through a gap of two seconds, as one", () => {
    for (const at of [9.9, 10, 11, 11.9, 12])
      expect(numbers(at).filter((n) => n === 23)).toEqual([23]);
  });

  it("is one entry for two paths of one player, over three seconds", () => {
    for (const at of [24.9, 26, 27.9, 28])
      expect(of.on(at).filter((p) => p.number === 17)).toHaveLength(1);
    expect(of.on(26).find((p) => p.mine)?.shift).toBe(1);
  });

  it("lets somebody go after a longer gap", () => {
    const paths = (drawn.paths as unknown as PathRow[]).map((p) =>
      p[0] === 19 ? (p.with(5, 140) as PathRow) : p,
    );
    const later = layers({ ...given, paths });
    expect(later.on(11).map((p) => p.number)).not.toContain(23);
  });

  it("keeps two under one number at a moment apart", () => {
    const rows: NumberRow[] = [
      ...(drawn.numbers["0"] as NumberRow[]),
      [5, 9, 1, 0, 400, 99],
    ];
    const twice = layers({
      ...given,
      held: new Map([
        [0, { ...held.get(0), places: drawn.places["0"], numbers: rows }],
      ]),
    });
    const nines = twice.on(5).filter((p) => p.number === 9);
    expect(nines.map((p) => p.key)).toEqual(["a 9 p4", "a 9 p5"]);
  });

  it("never holds a coach or an official", () => {
    // Seven of ours: five skaters, the goalie and the one left out.
    expect(of.on(5)).toHaveLength(7);
  });

  it("lists everybody without a number in a minute without number rows", () => {
    const blank = layers({
      ...given,
      held: new Map([
        [0, { places: drawn.places["0"] }],
        [
          1,
          {
            places: drawn.places["1"],
            numbers: drawn.numbers["1"] as NumberRow[],
          },
        ],
      ]),
    });
    expect(blank.on(5).map((p) => p.number)).toEqual(Array(7).fill(null));
    const nothing = layers({
      ...given,
      held: new Map([[0, { places: drawn.places["0"] }]]),
    });
    // Nothing says which side is ours.
    expect(nothing.on(5)).toEqual([]);
  });
});

describe("my shifts", () => {
  it("are in order, through gaps and minutes that are not held", () => {
    expect(of.myShifts()).toEqual([
      { shift: 1, from: 0, to: 40 },
      { shift: 20, from: 56, to: 69.9 },
    ]);
  });

  it("are nobody's for a viewer who did not play, whatever shifts they read", () => {
    const unmarked = shifts.map(({ mine: _, ...s }) => s);
    const coach = layers({ ...given, mine: [], shifts: unmarked });
    expect(coach.myShifts()).toEqual([]);
    expect(coach.on(5).some((p) => p.mine)).toBe(false);
  });

  it("are those the server marks, also where no path is wholly mine", () => {
    const marked = layers({ ...given, mine: [] });
    expect(marked.myShifts()).toEqual(of.myShifts());
    expect(marked.on(5).filter((p) => p.mine)).toEqual(
      of.on(5).filter((p) => p.mine),
    );
  });
});

describe("a path that changes hands", () => {
  // As shifts.py `_pieces` leaves two who met at moment 200: both paths cut
  // there, b - 1 the last moment before, and each shift on the other's after it.
  const part = (path: number, first: number, last: number) =>
    [path, first, last] as [number, number, number];
  const shift = (id: number, parts: Shift["parts"], more = {}): Shift => ({
    ...(shifts[0] as Shift),
    mine: undefined,
    id,
    on: parts[0]?.[1] ?? 0,
    off: parts.at(-1)?.[2] ?? 0,
    parts,
    fill: [],
    ...more,
  });
  // Without a number read somewhere, no side is ours.
  const drawnGame = (some: Shift[], rows: ReadRow[] = [read(7, 23)]) => {
    const cuts = figuresOf(
      {
        game: true,
        ours,
        numbers: rows,
        figures: ours,
        own: ours,
        today: ours,
      },
      record,
      some,
      head.sides,
      given.paths,
    ).cuts;
    const carried = carriedRows(
      { game: true, ours, numbers: rows },
      record,
      some,
      head.sides,
      given.paths,
      0,
      599,
    ) as NumberRow[];
    const minute = { places: drawn.places["0"], numbers: carried };
    const at = new Map([[0, minute]]);
    return {
      cuts,
      of: layers({
        ...given,
        mine: [],
        cuts,
        shifts: some,
        held: at,
      }),
      held: at,
    };
  };
  const read = (path: number, number: number, from = 20, to = 60): ReadRow => [
    path,
    number,
    head.sides.a as number,
    30,
    95,
    from,
    to,
  ];

  it("is mine only while my shift has it", () => {
    const { of } = drawnGame([
      shift(1, [part(5, 0, 199), part(6, 200, 400)], { mine: true }),
      shift(2, [part(6, 0, 199), part(5, 200, 400)]),
    ]);
    const mine = (at: number) =>
      of.on(at).flatMap((p) => (p.mine ? [`${p.key} ${p.shift}`] : []));
    expect(mine(5)).toEqual(["p5 1"]);
    // My shift goes on on path 6, under the key it began with.
    expect(mine(30)).toEqual(["p5 1"]);
    const [now] = of.trail("p5", 30, 30);
    const spot = record.show(6, 30);
    expect(now?.ice).toEqual([spot?.x, spot?.y]);
  });

  it("ends a path's key, told by the cut alone", () => {
    const all = [shift(1, [part(5, 0, 199)]), shift(2, [part(5, 200, 400)])];
    const { cuts, of, held } = drawnGame(all);
    expect(cuts).toEqual([[5, 200]]);
    // A player is sent neither shift.
    const player = layers({ ...given, held, shifts: [], cuts });
    for (const from of [of, player]) {
      expect(from.trail("p5", 19.9, 20).map((p) => p.as)).toEqual([
        "there",
        "none",
      ]);
      expect(keys(30, from).join()).toContain("p5@200:");
    }
  });

  it("does not draw a number on another's filled way", () => {
    const { of } = drawnGame(
      [
        shift(1, [part(4, 0, 199)]),
        shift(2, [part(4, 200, 300), part(6, 320, 400)], {
          fill: [
            {
              from: 301,
              x: [500, ...Array(18).fill(0)],
              y: Array(19).fill(300),
            },
          ],
        }),
      ],
      [read(4, 9)],
    );
    expect(of.trail("a 9 p4", 30.5, 31.5).map((p) => p.as)).toEqual(
      Array(11).fill("none"),
    );
  });

  it("draws the filled way only between two places with the number", () => {
    const fill = [
      {
        from: 200,
        x: [500, ...Array(19).fill(0)],
        y: [300, ...Array(19).fill(0)],
      },
    ];
    const gapped = [shift(1, [part(4, 0, 199), part(6, 220, 400)], { fill })];
    // A shift that carries no one number: a second one is read after the gap.
    const over = (second: number) => {
      const color = head.sides.a as number;
      const numbers: NumberRow[] = [
        [4, 9, color, 0, 199, 95],
        [6, second, color, 220, 400, 95],
      ];
      const minute = { places: drawn.places["0"], numbers };
      const of = layers({
        ...given,
        shifts: gapped,
        held: new Map([[0, minute]]),
      });
      return new Set(of.trail("a 9 p4", 20, 21.9).map((p) => p.as));
    };
    expect(over(17)).toEqual(new Set(["none"]));
    expect(over(9)).toEqual(new Set(["faint"]));
  });

  it("does not join two paths read with one number at different times", () => {
    const { of } = drawnGame(
      [shift(1, [part(7, 0, 99)]), shift(2, [part(19, 120, 400)])],
      [read(7, 9), read(19, 9, 150, 190)],
    );
    expect(keys(5, of)).toContain("a 9 p7:9");
    expect(keys(30, of)).toContain("a 9 p19:9");
    expect(of.trail("a 9 p7", 30, 30)[0]?.as).toBe("none");
  });
});

it("says nothing of the number of somebody left out", () => {
  const all = [0, 10, 26, 39, 45, 59].flatMap(numbers);
  expect(all).not.toContain(drawn.leftOut);
  expect(JSON.stringify([drawn.numbers, drawn.shifts])).not.toContain(
    `,${drawn.leftOut},`,
  );
});
