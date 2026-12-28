import { describe, expect, it } from "vitest";
import type {
  SentHead,
  Shift,
} from "../../../../src/team/coaching/record/form";
import { openRecord } from "../../../../src/team/coaching/record/judge";
import made from "../../../../test/fixtures/record/player-layers.json";
import {
  called,
  distances,
  heldIn,
  holdOn,
  PLATE,
  plateWidth,
  type Stander,
  seat,
  spoken,
  standers,
  tape,
  trimmed,
  under,
  ways,
} from "./pause";
import { layers } from "./world/layers";
import type { Minutes } from "./world/load";
import type { Look } from "./world/view";

const drawn = made as unknown as {
  head: SentHead;
  paths: [number, Look["kind"], number, Look["side"], number, number, number][];
  shifts: Shift[];
  figures: number[];
  // biome-ignore lint/suspicious/noExplicitAny: the sent minutes, as the file has them.
} & Record<string, any>;
const { head } = drawn;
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
      numbers: drawn.numbers["0"],
      puck: drawn.puck["0"],
    },
  ],
]);
const of = layers({
  record,
  head,
  paths: drawn.paths,
  held,
  mine: drawn.figures,
  shifts: drawn.shifts,
});
const look = (id: number): Look => {
  const [, kind, kindSure, side] = drawn.paths.find(
    ([path]) => path === id,
  ) as (typeof drawn.paths)[number];
  return { kind, kindSure, side, color: 0, number: 99, sure: 90 };
};
const at = (now: number, ours: "a" | "b" | null = "a") =>
  standers({ record, look, layers: of, now, ours, mine: 1 });
const byId = (all: Stander[], id: number) =>
  all.find((one) => one.id === id) as Stander;

const stander = (
  id: number,
  x: number,
  y: number,
  more: Partial<Stander> = {},
): Stander => ({
  id,
  at: [x, y],
  firm: true,
  who: "ours",
  side: "a",
  goalie: false,
  number: id,
  piece: -1,
  color: "#fff",
  ...more,
});
const other = (id: number, x: number, y: number, more: Partial<Stander> = {}) =>
  stander(id, x, y, { who: "theirs", side: "b", number: null, ...more });
const goals = head.rink.goals;

describe("who can be pressed", () => {
  it("has both teams and their goalies, no official and no coach", () => {
    const ids = at(5).map((one) => one.id);
    expect(ids).toEqual(expect.arrayContaining([1, 4, 5, 6, 7, 13, 16, 17]));
    expect(ids).not.toContain(14);
    expect(ids).not.toContain(15);
    expect(byId(at(5), 1)).toMatchObject({ who: "me", number: 17 });
    expect(byId(at(5), 13).goalie).toBe(true);
  });

  it("gives the other team no number, whatever was read", () => {
    for (const id of [16, 17])
      expect(byId(at(5), id)).toMatchObject({ who: "theirs", number: null });
  });

  it("is nobody while our own side is not known", () => {
    expect(at(5, null)).toEqual([]);
  });
});

describe("a pressed skater", () => {
  const reading = {};
  it("is found by the record's own key in another reading", () => {
    const one = byId(at(5), 4);
    const kept = holdOn(one, reading);
    const again = [{ ...one, id: 400 }];
    expect(heldIn(again, kept, {})?.id).toBe(400);
    expect(heldIn([{ ...one, key: "a 9 p900" }], kept, {})).toBeUndefined();
  });

  it("is gone with the reading where only a path says who it is", () => {
    for (const one of [
      byId(at(5), 16),
      stander(5, 1, 1, { number: null, key: "p5" }),
    ]) {
      const kept = holdOn(one, reading);
      expect(heldIn([one], kept, reading)).toBe(one);
      expect(heldIn([one], kept, {})).toBeUndefined();
    }
  });

  it("is let go at a cut, where the same path is somebody else", () => {
    const there = (now: number, cuts?: [number, number][]) =>
      standers({ record, look, layers: of, now, ours: "a", mine: 1, cuts });
    const cuts: [number, number][] = [[16, 52]];
    const kept = holdOn(byId(there(5, cuts), 16), reading);
    expect(heldIn(there(5.1, cuts), kept, reading)?.id).toBe(16);
    expect(byId(there(5.3, cuts), 16)).toBeDefined();
    expect(heldIn(there(5.3, cuts), kept, reading)).toBeUndefined();
    // One of ours is known by the record's own key on both sides of it.
    const ours = holdOn(byId(there(5, [[4, 52]]), 4), reading);
    expect(heldIn(there(5.3, [[4, 52]]), ours, reading)?.id).toBe(4);
  });
});

describe("the feet", () => {
  const me = stander(1, 100, 40, { who: "me" });
  const mate = stander(2, 120, 40);
  const near = other(3, 123, 44);
  const wide = other(4, 160, 40);
  const words = (all: Stander[], one: Stander) =>
    distances(all, one, goals).map(({ to, id, feet }) => [to, id, feet]);

  it("go to me, to the nearest opponent and to the nearer net", () => {
    expect(words([me, mate, near, wide], mate)).toEqual([
      ["me", 1, 20],
      ["opponent", 3, 5],
      ["net", undefined, 69],
    ]);
  });

  it("leave me out of my own", () => {
    expect(words([me, mate, near], me).map(([to]) => to)).toEqual([
      "opponent",
      "net",
    ]);
  });

  it("say one line where I am the opponent's nearest", () => {
    expect(words([me, near], near)).toEqual([
      ["me", 1, 23],
      ["net", undefined, 66],
    ]);
  });

  it("never count a goalie as the nearest", () => {
    const goalie = other(5, 121, 40, { goalie: true });
    expect(words([mate, goalie, wide], mate)[0]).toEqual(["opponent", 4, 40]);
    expect(words([goalie, mate], goalie)).toEqual([["opponent", 2, 1]]);
  });

  it("need one of the two seen, and put nobody else in the place", () => {
    const lost = { ...mate, firm: false };
    const faint = { ...near, firm: false };
    expect(words([me, lost, faint, wide], lost)).toEqual([
      ["me", 1, 20],
      ["net", undefined, 69],
    ]);
    expect(words([lost, near], lost)[0]).toEqual(["opponent", 3, 5]);
  });

  it("stand between the rings, and stay a line where two are close", () => {
    expect(trimmed([0, 0], [20, 0], 3, 3)).toEqual([
      [3, 0],
      [17, 0],
    ]);
    const close = trimmed([0, 0], [4, 0], 3, 3);
    expect(close?.[0][0]).toBeCloseTo(1.25);
    expect(close?.[1][0]).toBeCloseTo(2.75);
    expect(trimmed([1, 1], [1, 1], 3, 3)).toBeUndefined();
  });

  it("are lines of the ice: mine in my colour, the others white", () => {
    for (const line of distances([me, mate, near], mate, goals)) {
      const paints = tape(line, () => 0.1).map(({ paint }) => paint);
      expect(paints).toContain(line.to === "me" ? "me" : "tape");
      expect(paints).toContain("me-edge");
    }
  });
});

describe("what is read out", () => {
  const me = stander(24, 100, 40, { who: "me" });
  const mate = stander(9, 114, 40);
  const near = other(3, 114, 49);
  it("names one of ours, and nobody of the other team", () => {
    expect(called(mate, "Dolo")).toBe("9, Dolo");
    expect(called(mate)).toBe("9");
    expect(called(me)).toBe("24, you");
    expect(called(stander(5, 0, 0, { number: null }))).toBe(
      "Skater of your team",
    );
    expect(called(near, "Dolo")).toBe("Skater of the other team");
    expect(called({ ...near, goalie: true })).toBe("Goalie of the other team");
  });

  it("says the three once, and nothing about one that is missing", () => {
    const all = [me, mate, near];
    expect(spoken(mate, distances(all, mate, goals), "Dolo")).toBe(
      "9, Dolo: 14 ft to you, 9 ft to the nearest opponent, 75 ft to the net",
    );
    expect(spoken(near, distances(all, near, goals))).toContain(
      "9 ft to the nearest of your team",
    );
    expect(spoken({ ...mate, goalie: true }, [])).toBe("9");
  });
});

describe("the last 3 seconds", () => {
  // I am the one who skates in the drawn game; the others stand.
  const me = byId(at(5), 1);
  const mate = { ...me, who: "ours" as const, color: "#fc0" };
  const foe = { ...mate, who: "theirs" as const, key: undefined };
  const drawnOf = (one: Stander, now = 5, cuts?: [number, number][]) =>
    ways(of, [one], now, () => 0.2, 2, cuts);
  const back = (shapes: ReturnType<typeof drawnOf>) =>
    Math.min(...shapes.flatMap(({ outline }) => outline.map(([x]) => x)));

  it("are mine in my colour, and the others' in their team's", () => {
    expect(drawnOf(me).map(({ paint }) => paint)).toContain("me");
    for (const one of [mate, foe]) {
      const line = drawnOf(one).filter(({ paint }) => paint === "way");
      expect(line.length).toBeGreaterThan(0);
      expect(line.every(({ fill }) => fill === "#fc0")).toBe(true);
    }
  });

  it("fade backwards", () => {
    const strong = drawnOf(mate)
      .filter(({ paint }) => paint === "way")
      .map(({ alpha }) => alpha);
    expect(strong).toEqual([...strong].sort((a, b) => a - b));
    expect(new Set(strong).size).toBe(3);
  });

  it("wait for a minute that is not here", () => {
    expect(drawnOf(mate, 65)).toEqual([]);
  });

  it("start again where a path changed hands", () => {
    expect(back(drawnOf(foe, 5, [[1, 45]]))).toBeGreaterThan(
      back(drawnOf(foe)) + 10,
    );
  });
});

describe("the numbers in the picture", () => {
  const stage = { w: 390, h: 220 };
  const line = (ax: number, ay: number, bx: number, by: number, feet = 14) => ({
    line: [
      { x: ax, y: ay },
      { x: bx, y: by },
    ] as [{ x: number; y: number }, { x: number; y: number }],
    w: plateWidth({ to: "opponent", feet }),
  });

  it("are whole, and never on each other", () => {
    const seats = seat(
      [
        line(200, 110, 214, 112, 2),
        line(200, 110, 206, 124, 1),
        line(200, 110, 900, -400, 100),
      ],
      stage,
      { x: 0, y: 0 },
      [],
    );
    expect(seats.every(Boolean)).toBe(true);
    for (const [i, a] of seats.entries()) {
      if (!a) continue;
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.y).toBeGreaterThanOrEqual(0);
      expect(a.x + a.w).toBeLessThanOrEqual(stage.w);
      expect(a.y + PLATE).toBeLessThanOrEqual(stage.h);
      for (const b of seats.slice(i + 1))
        expect(
          !b ||
            a.x + a.w <= b.x ||
            b.x + b.w <= a.x ||
            a.y + a.h <= b.y ||
            b.y + b.h <= a.y,
        ).toBe(true);
    }
  });

  it("stand beside a skater where the line has room", () => {
    const body = { x: 165, y: 90, w: 60, h: 40 };
    const [spot] = seat([line(20, 110, 370, 110)], stage, { x: 0, y: 0 }, [
      body,
    ]);
    expect(
      spot && (spot.x + spot.w <= body.x || spot.x >= body.x + body.w),
    ).toBe(true);
  });

  it("leave a short line for a free place, rather than cover a sweater", () => {
    const bodies = [
      { x: 100, y: 60, w: 44, h: 44 },
      { x: 128, y: 112, w: 44, h: 44 },
    ];
    const [spot] = seat(
      [line(128, 100, 144, 118)],
      stage,
      { x: 0, y: 0 },
      bodies,
    );
    expect(spot).toBeDefined();
    for (const body of bodies)
      expect(
        spot &&
          (spot.x + spot.w <= body.x ||
            spot.x >= body.x + body.w ||
            spot.y + spot.h <= body.y ||
            spot.y >= body.y + body.h),
      ).toBe(true);
  });

  it("never stand on another's line where there is room beside it", () => {
    // The phone's picture from above: the short line leaves by the long one.
    const lines = [line(170, 82, 180, 118), line(182, 76, 370, 104)];
    const [spot] = seat(lines, stage, { x: 0, y: 0 }, [
      { x: 145, y: 53, w: 46, h: 46 },
      { x: 162, y: 112, w: 46, h: 46 },
    ]);
    const under = (x: number) => 76 + ((x - 182) * 28) / 188;
    expect(
      spot &&
        (spot.x + spot.w <= 182 ||
          spot.y >= under(spot.x + spot.w) ||
          spot.y + spot.h <= under(Math.max(182, spot.x))),
    ).toBe(true);
  });

  it("are left out where no part of the line shows", () => {
    expect(seat([line(500, 10, 700, 90)], stage, { x: 0, y: 0 }, [])).toEqual([
      undefined,
    ]);
  });
});

describe("a press", () => {
  it("goes to the nearest of those it falls on", () => {
    const a = { x: 0, y: 0, w: 44, h: 60, id: 1 };
    const b = { x: 30, y: 0, w: 44, h: 60, id: 2 };
    expect(under([a, b], 34, 30)?.id).toBe(1);
    expect(under([a, b], 42, 30)?.id).toBe(2);
    expect(under([a, b], 90, 30)).toBeUndefined();
  });
});
