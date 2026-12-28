import { runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { forgetFilm } from "../src/team/coaching/forget";
import {
  carryOver,
  placeMoment,
  type Reading,
  switchNumbers,
  tellMoment,
  withoutPlaces,
} from "../src/team/coaching/record/again-carry";
import type { NumberRow } from "../src/team/coaching/record/carry";
import type { Side } from "../src/team/coaching/record/form";
import {
  dropTap,
  type Fix,
  filmOf,
  fixesOf,
  numbersOf,
  putFix,
  putTap,
  type Tap,
  tapsOfFilm,
  waitingOf,
  writeNumbers,
} from "../src/team/coaching/record/numbers";
import { historyPrefix } from "../src/team/coaching/replays";
import { teamModule } from "../src/team/module";
import {
  ann,
  bea,
  cat,
  end,
  film,
  fix,
  lane,
  made,
  now,
  type Path,
  reads,
  seed,
  tap,
  three,
  type Walk,
} from "./fixtures/record/readings";
import { guildId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const old = made(three());
const was = [reads(1, 9), reads(2, 17)];
/** Without the "can't tell" that stands for what waits. */
const said = (got: ReturnType<typeof carryOver>) =>
  "refused" in got
    ? got
    : { ...got, fixes: got.fixes.filter((f) => f.of === undefined) };
/** The correction and the answer, each alone, in a new reading. */
const both = (
  now: Reading,
  rows: NumberRow[],
  before: Reading = old,
  read = was,
) => {
  const all = { old: before, now, was: read, rows };
  return {
    fix: said(carryOver({ ...all, fixes: [fix()], taps: [] })),
    tap: carryOver({ ...all, fixes: [], taps: [tap()] }),
  };
};
const refused = (why: string) => ({ refused: why });
/** Neither moved nor lost, and why. */
const waits = (why: string) => ({
  fixes: [],
  taps: [],
  why: [why],
  waiting: expect.objectContaining({}),
});
const moves = (over: { fixes?: Fix[]; taps?: Tap[] }) => ({
  ...{ fixes: [], taps: [], why: [], waiting: { fixes: [], taps: [] } },
  ...over,
});

describe("a correction and an answer in a new reading", () => {
  it("follow the person to a new id, with who said it and when", () => {
    const now = made(three([31, 7, 2]));
    const rows = [reads(31, 9, [120, 380]), reads(7, 17)];
    const { fix: moved, tap: answered } = both(now, rows);
    expect(moved).toEqual(moves({ fixes: [fix({ path: 31, first: 120 })] }));
    expect(answered).toEqual(moves({ taps: [tap({ path: 31 })] }));
  });

  it("never stay on an id that is somebody else's now", () => {
    const now = made(three([2, 1, 3]));
    const got = both(now, [reads(2, 9), reads(1, 17)]);
    expect(got.fix).toMatchObject({ fixes: [{ path: 2 }] });
    expect(got.tap).toMatchObject({ taps: [{ path: 2 }] });
  });

  it("keep a Not me and a can't tell as they are", () => {
    const now = made(three([31, 7, 2]));
    expect(
      carryOver({
        ...{ old, now, was, rows: [reads(31, 9)] },
        fixes: [fix({ number: null })],
        taps: [tap({ answer: "not" })],
      }),
    ).toEqual(
      moves({
        fixes: [fix({ number: null, path: 31 })],
        taps: [tap({ answer: "not", path: 31 })],
      }),
    );
  });

  it("go by any clear moment, and wait where two are together all along", () => {
    // Bea comes over to Ann for these seconds and goes back. The correction looked at 20.0.
    const crossing = (
      from: number,
      to: number,
      ids: [number, number] = [1, 2],
    ) =>
      made([
        { id: ids[0], way: ann },
        {
          id: ids[1],
          way: (m) => [20 + m / 10, m > from && m < to ? 22 : 30],
        },
      ]);
    const rows = [reads(1, 9)];
    const before = both(made(three()), rows, crossing(180, 300));
    expect(before.fix).toEqual(moves({ fixes: [fix()] }));
    expect(before.tap).toEqual(moves({ taps: [tap()] }));
    const after = both(crossing(180, 300, [2, 1]), [reads(2, 9)]);
    expect(after.fix).toEqual(moves({ fixes: [fix({ path: 2 })] }));
    // The whole stretch: whose number it was is not certain, whose shift it is still is.
    expect(both(crossing(90, 410), rows).fix).toEqual(waits("unread"));
    expect(both(crossing(10, 690), rows)).toEqual({
      ...{ fix: waits("crowd"), tap: waits("crowd") },
    });
  });

  it("wait where the paths swap people, also after the number's stretch", () => {
    for (const then of [360, 450]) {
      const swap =
        (a: Walk, b: Walk): Walk =>
        (m) =>
          m < then ? a(m) : b(m);
      const now = made([
        { id: 1, way: swap(ann, bea) },
        { id: 2, way: swap(bea, ann) },
        { id: 3, way: cat, side: "b" },
      ]);
      expect(both(now, was)).toEqual({
        ...{ fix: waits("cut"), tap: waits("cut") },
      });
    }
  });

  it("wait where nobody stands, or only somebody a few feet off", () => {
    const [, second, third] = three() as [Path, Path, Path];
    expect(both(made([second, third]), [reads(2, 17)])).toEqual({
      ...{ fix: waits("nobody"), tap: waits("nobody") },
    });
    const beside = made([{ id: 1, way: lane(24.5) }, second, third]);
    expect(both(beside, was)).toEqual({
      ...{ fix: waits("nobody"), tap: waits("nobody") },
    });
  });

  it("wait where two stand", () => {
    const now = made([...three(), { id: 4, way: lane(21) }]);
    expect(both(now, was)).toEqual({
      ...{ fix: waits("crowd"), tap: waits("crowd") },
    });
  });

  it("wait where the old path or the new one is only a few seconds of it", () => {
    // Clear for two seconds: two people pass for one that long.
    const short = made([
      { id: 1, way: ann, first: 190, last: 210 },
      ...three().slice(1),
    ]);
    const rows = [reads(1, 9, [190, 210])];
    expect(both(short, rows)).toEqual({
      ...{ fix: waits("nobody"), tap: waits("nobody") },
    });
    // Six seconds of an old path name no shift of seventy.
    const six = made([
      { id: 1, way: ann, first: 180, last: 240 },
      ...three().slice(1),
    ]);
    const all = { old: six, now: old, was: [reads(1, 9, [180, 240])] };
    expect(
      carryOver({
        ...{ ...all, rows: was, taps: [tap({ first: 180 })] },
        fixes: [fix({ first: 180 })],
      }),
    ).toEqual({ refused: "many", why: ["brief", "brief"] });
  });

  it("wait for a place that was only guessed", () => {
    const now = made([{ id: 1, way: ann, how: "f" }, ...three().slice(1)]);
    expect(both(now, was)).toEqual({
      ...{ fix: waits("unseen"), tap: waits("unseen") },
    });
  });

  it("go by the color of a side, never by its letter", () => {
    const turned = three().map((p) => ({
      ...p,
      side: (p.side === "b" ? "a" : "b") as Side,
    }));
    expect(both(made(turned), was)).toEqual({
      ...{ fix: waits("side"), tap: waits("side") },
    });
    const letters = made(turned, undefined, { sides: { a: 6, b: 1 } });
    expect(both(letters, was)).toMatchObject({
      ...{ fix: { fixes: [{ path: 1 }] }, tap: { taps: [{ path: 1 }] } },
    });
    // Nobody can say which side it is.
    for (const over of [
      { sides: { a: 1, b: 1 } },
      { sides: { a: null, b: 6 } },
    ])
      expect(both(made(three(), undefined, over), was)).toEqual({
        ...{ fix: waits("side"), tap: waits("side") },
      });
    const unsided = made([{ id: 1, way: ann, side: null }]);
    expect(both(unsided, was).fix).toEqual(waits("side"));
    // The same path, but its number was read on a sweater of the other color.
    expect(both(old, [reads(1, 9, [100, 400], 6)]).fix).toEqual(waits("side"));
  });

  it("follow a side whose color lost its name, where the other side kept its own", () => {
    const [their, neutral] = [6, 17];
    const rows = [reads(1, 9, [100, 400], neutral)];
    const letters = { a: neutral, b: their };
    const now = made(three(), undefined, { sides: letters });
    expect(both(now, rows)).toEqual({
      ...{ fix: moves({ fixes: [fix()] }), tap: moves({ taps: [tap()] }) },
    });
    const refused = { fix: waits("side"), tap: waits("side") };
    // On the side that kept its color it is somebody else.
    const turned = { sides: { a: their, b: neutral } };
    expect(both(made(three(), undefined, turned), rows)).toEqual(refused);
    // With no color left, or another color's name, nobody can say which side it was.
    for (const sides of [
      { a: neutral, b: 18 },
      { a: 18, b: neutral },
      { a: neutral, b: 11 },
      { a: 11, b: their },
      { a: neutral, b: null },
    ])
      expect(both(made(three(), undefined, { sides }), rows)).toEqual(refused);
    // The number was read on the other side's sweater, in this reading or in the one before.
    const other = [reads(1, 9, [100, 400], their)];
    expect(both(now, other).fix).toEqual(waits("side"));
    expect(both(now, rows, old, other).fix).toEqual(waits("side"));
  });

  it("wait where a path is cut in two and a part would lose what was said", () => {
    const pieces: Path[] = [
      { id: 11, way: ann, last: 290 },
      { id: 12, way: ann, first: 310 },
      { id: 2, way: bea },
    ];
    const first = reads(11, 9, [100, 280]);
    // Nobody can say that both pieces are hers.
    expect(both(made(pieces), [first])).toEqual({
      ...{ fix: waits("cut"), tap: waits("cut") },
    });
    const joined = made(pieces, [
      [
        [11, 0, 290],
        [12, 310, end],
      ],
      [[2, 0, end]],
    ]);
    // The second piece still reads 9, which was put right.
    const again = both(joined, [first, reads(12, 9, [420, 600])]);
    expect(again.fix).toMatchObject({ why: ["cut"] });
    // It reads what was meant, or nothing: nothing is lost.
    for (const rows of [[first], [first, reads(12, 22, [320, 400])]])
      expect(both(joined, rows)).toMatchObject({
        ...{ fix: { fixes: [{ path: 11 }] }, tap: { taps: [{ path: 11 }] } },
      });
  });

  it("wait where the new shift takes in somebody else's, with or without a number", () => {
    const pieces: Path[] = [
      { id: 1, way: ann, last: 400 },
      { id: 2, way: ann, first: 420 },
    ];
    const whole = made([{ id: 1, way: ann }]);
    for (const other of [[reads(2, 17, [430, 600])], []])
      expect(
        both(whole, [reads(1, 9)], made(pieces), [reads(1, 9), ...other]),
      ).toEqual({ fix: waits("joined"), tap: waits("joined") });
    // Another path of the same new shift, which is Bea from there on.
    const now = made(
      [
        { id: 1, way: ann, last: 400 },
        { id: 2, way: bea, first: 420 },
      ],
      [
        [
          [1, 0, 400],
          [2, 420, end],
        ],
      ],
    );
    expect(both(now, [reads(1, 9)])).toEqual({
      ...{ fix: waits("parted"), tap: waits("parted") },
    });
  });

  it("wait where the new shift runs on with somebody of no old shift, or whom the old reading missed", () => {
    const whole = made([{ id: 1, way: ann }]);
    const first: Path = { id: 1, way: ann, last: 400 };
    const loose = made(
      [first, { id: 2, way: ann, first: 420 }],
      [[[1, 0, 400]]],
    );
    for (const before of [loose, made([first])])
      expect(both(whole, [reads(1, 9)], before, [reads(1, 9)])).toEqual({
        ...{ fix: waits("joined"), tap: waits("joined") },
      });
    // Three seconds more of her are no other person.
    const longer = made([{ ...first, last: 425 }]);
    expect(both(longer, [reads(1, 9)], made([first]))).toMatchObject({
      ...{ fix: { fixes: [{ path: 1 }] }, tap: { taps: [{ path: 1 }] } },
    });
  });

  it("need the number that was put right, or the one meant, and a shift", () => {
    expect(both(old, [reads(1, 17)]).fix).toEqual(waits("third"));
    expect(both(old, [reads(1, 22)]).fix).toEqual(moves({ fixes: [fix()] }));
    expect(both(old, [reads(1, 9, [500, 600])]).fix).toMatchObject({
      why: ["unread"],
    });
    const loose = made(three(), [[[2, 0, end]]]);
    expect(both(loose, was).tap).toEqual(waits("shiftless"));
  });

  it("need the same clock from its first moment, and every minute's places", () => {
    const longer = made(three(), undefined, { seconds: 70.4 });
    expect(both(longer, was)).toEqual({
      ...{ fix: refused("clock"), tap: refused("clock") },
    });
    // As long, but begun later. Two seconds are two tenths of a foot at this pace, so they skate faster.
    const fast = (late: number) =>
      made(
        three().map(({ way, ...p }) => ({
          ...p,
          way: (m) => [20 + ((m + late) % 160), way(m)[1]],
        })),
      );
    expect(both(fast(20), was, fast(0))).toEqual({
      ...{ fix: refused("clock"), tap: refused("clock") },
    });
    const missing = { ...old, minutes: new Set([1]) };
    expect(both(missing, was).fix).toEqual(refused("places"));
  });
});

describe("what finds no certain place", () => {
  const [annOnly, beaOnly] = [tap(), tap({ path: 2, person_id: "t-b" })];
  const all = { old, was, now: made(three([1, 2, 3])), rows: [reads(1, 9)] };

  it("waits alone, and refuses the film only as more than a quarter of it", () => {
    const people = ["a", "b", "c", "d", "e", "f"];
    // Bea is not there any more.
    const now = made([three()[0], three()[2]] as Path[]);
    const say = (lost: number, stay: number) =>
      carryOver({
        ...{ ...all, now, fixes: [] },
        taps: [
          ...people.slice(0, lost).map((p) => ({ ...beaOnly, person_id: p })),
          ...people.slice(0, stay).map((p) => ({ ...annOnly, person_id: p })),
        ],
      });
    expect(say(1, 0)).toMatchObject({ why: ["nobody"] });
    expect(say(2, 6)).toMatchObject({ why: ["nobody", "nobody"] });
    expect(say(2, 5)).toMatchObject({ refused: "many" });
    // Those that waited already do not hold it back.
    const first = say(2, 6);
    if ("refused" in first) throw new Error(first.refused);
    expect(
      carryOver({ ...all, now, fixes: [], taps: first.waiting.taps }),
    ).toMatchObject({ taps: [], why: ["nobody", "nobody"] });
  });

  it("finds its place in a later reading by where that person stood", () => {
    const away = made([
      ...three([1, 2, 3]).slice(1),
      { id: 1, way: ann, how: "f" },
    ]);
    for (const [now, why] of [
      [away, "unseen"],
      [made([...three(), { id: 9, way: lane(21) }]), "crowd"],
    ] as const) {
      const got = carryOver({ ...all, now, fixes: [fix()], taps: [] });
      if ("refused" in got) throw new Error(got.refused);
      expect(got).toMatchObject({
        why: [why],
        waiting: { fixes: [{ path: -1 }] },
      });
      const next = { old: now, now: made(three([31, 2, 3])), was: [] };
      const { fixes } = got.waiting;
      expect(
        carryOver({ ...next, rows: [reads(31, 9)], fixes, taps: [] }),
      ).toEqual(moves({ fixes: [fix({ path: 31 })] }));
    }
  });

  it("does not come back as the number that was put right", () => {
    // Somebody is beside Ann all the time now, and her path reads 9 again.
    const now = made([...three([31, 2, 3]), { id: 4, way: lane(25) }]);
    const rows = [reads(31, 9), reads(2, 9)];
    const got = carryOver({ ...all, now, rows, fixes: [fix()], taps: [] });
    expect(got).toMatchObject({
      fixes: [{ path: 31, first: 100, number: null, by: "captain", of: -1 }],
      why: ["crowd"],
    });
  });

  it("does not come back on a sweater of another color either", () => {
    const rows = [reads(1, 9, [100, 400], 6)];
    expect(carryOver({ ...all, rows, fixes: [fix()], taps: [] })).toMatchObject(
      { fixes: [{ path: 1, number: null, of: -1 }], why: ["side"] },
    );
  });

  it("finds its place on a side that lost its color's name, and is not back as the wrong number until then", () => {
    const [here, rows] = [{ a: 17, b: 6 }, [reads(1, 9, [100, 400], 17)]];
    const crowd = made([...three(), { id: 9, way: lane(21) }]);
    const got = carryOver({ ...all, now: crowd, fixes: [fix()], taps: [] });
    if ("refused" in got) throw new Error(got.refused);
    const [{ stood, ...one }] = got.waiting.fixes as [
      (typeof got.waiting.fixes)[0],
    ];
    const next = (sides: Record<"a" | "b", number>, kept = stood) =>
      carryOver({
        ...{ old: crowd, was: [], rows, taps: [] },
        now: made(three(), undefined, { sides }),
        fixes: [{ ...one, stood: kept }],
      });
    expect(next(here)).toEqual(moves({ fixes: [fix()] }));
    // Both without a name, or kept before the other side's color was: nobody can say.
    const { other, ...before } = stood;
    expect(other).toBe(6);
    for (const some of [next({ a: 17, b: 18 }), next(here, before)])
      expect(some).toMatchObject({
        fixes: [{ path: 1, first: 100, number: null, of: -1 }],
        why: ["side"],
      });
    // Somebody else stands nearer to where she stood. Her color's side may still be the one without a name.
    const near = [
      { id: 1, way: lane(22) },
      { id: 9, way: lane(19) },
    ];
    const marks = (sides: Record<"a" | "b", number>) =>
      carryOver({
        ...{ ...all, rows, fixes: [fix()], taps: [] },
        now: made(near, undefined, { sides }),
      });
    expect(marks({ a: 17, b: 18 })).toMatchObject({
      fixes: [{ path: 1, number: null, of: -1 }],
    });
    expect(marks({ a: 17, b: 1 })).toMatchObject({ fixes: [], why: ["crowd"] });
  });

  it("is not back as the wrong number either when a side without a color's name gets one", () => {
    const sides = { a: 17, b: 6 };
    const [before, crowd] = [
      made(three(), undefined, { sides }),
      made([...three(), { id: 9, way: lane(21) }], undefined, { sides }),
    ];
    const read = [reads(1, 9, [100, 400], 17)];
    const got = carryOver({
      ...{ old: before, was: read, now: crowd, rows: read },
      ...{ fixes: [fix()], taps: [] },
    });
    if ("refused" in got) throw new Error(got.refused);
    expect(got.why).toEqual(["crowd"]);
    // Somebody else stands nearer to where she stood.
    const near = [
      { id: 1, way: lane(22) },
      { id: 9, way: lane(19) },
    ];
    const next = (a: number, color = a) =>
      carryOver({
        ...{ old: crowd, was: [], taps: [], fixes: got.waiting.fixes },
        now: made(near, undefined, { sides: { a, b: 6 } }),
        rows: [reads(1, 9, [100, 400], color)],
      });
    for (const color of [17, 5])
      expect(next(color)).toMatchObject({
        fixes: [{ path: 1, first: 100, number: null, of: -1 }],
        why: ["crowd"],
      });
    // While her side goes by its code, a 9 in the other color is another player's.
    expect(next(17, 6)).toMatchObject({ fixes: [], why: ["crowd"] });
  });

  it("is not back as the wrong number in the color of a side that was not known", () => {
    // Without sides a number has the color of its own sweater, which need not be the one the team goes by now.
    const bare = made(
      three().map((p) => ({ ...p, side: null })),
      undefined,
      { sides: { a: null, b: null } },
    );
    const near = [
      { id: 1, way: lane(22) },
      { id: 9, way: lane(19) },
    ];
    const marks = (old: Reading) =>
      carryOver({
        ...{ old, was: [reads(1, 9, [100, 400], 5)], now: made(near) },
        ...{ rows: [reads(1, 9)], fixes: [fix()], taps: [], league: true },
      });
    expect(marks(bare)).toMatchObject({
      fixes: [{ path: 1, first: 100, number: null, of: -1 }],
    });
    // Where the side was known, another color is another team's.
    expect(marks(old)).toMatchObject({ fixes: [], why: ["crowd"] });
  });

  it("does not keep a league game's record that has no sides", () => {
    const none = { sides: { a: null, b: null } };
    const bare = made(
      three().map((p) => ({ ...p, side: null })),
      undefined,
      none,
    );
    const said = {
      fixes: [fix(), fix({ path: 2, number: 30 })],
      taps: [tap()],
    };
    const league = true;
    const all = { was, now: old, rows: was, league };
    const got = carryOver({ ...all, old: bare, ...said });
    if ("refused" in got) throw new Error(got.refused);
    expect(got.why).toEqual(["side", "side", "side"]);
    expect(got.waiting.fixes.map((f) => f.number)).toEqual([22, 30]);
    expect(got.waiting.taps).toMatchObject([{ person_id: "t-a" }]);
    // No player has the number that was meant, nor the wrong one, and nobody has the answer.
    expect(got.taps).toEqual([]);
    const marks = [
      { path: 1, number: null, of: -1 },
      { path: 2, number: null, of: -2 },
    ];
    expect(got.fixes).toMatchObject(marks);
    // Nor in any reading after it, and none is refused for them.
    const { fixes, taps } = got.waiting;
    const next = carryOver({ ...all, old, fixes, taps });
    expect(next).toMatchObject({ fixes: marks, taps: [], why: got.why });
    // With one side known it is as with two, and an evening of our own keeps what was said on its players.
    const half = made(three(), undefined, { sides: { a: null, b: 6 } });
    for (const other of [{ old: half }, { old: bare, league: false }])
      expect(carryOver({ ...all, ...other, ...said })).toMatchObject({
        refused: "many",
      });
  });

  it("lets no other number stand there either, and leaves everybody else theirs", () => {
    const marks = (now: Reading, rows: NumberRow[]) => {
      const got = carryOver({ ...all, now, rows, fixes: [fix()], taps: [] });
      if ("refused" in got) throw new Error(got.refused);
      expect(got.waiting.fixes).toHaveLength(1);
      return got.fixes.map((f) => [f.path, f.number, f.of]);
    };
    const ann17 = [reads(1, 17), reads(2, 9)];
    expect(marks(made(three()), ann17)).toEqual([[1, null, -1]]);
    // Bea is two feet from her for twelve seconds and is still Bea. The number that was meant may stand.
    const beside = made([
      { id: 1, way: ann, side: "b" },
      { id: 2, way: (m) => [20 + m / 10, m > 180 && m < 300 ? 22 : 30] },
    ]);
    expect(
      marks(
        beside,
        ann17.map((r) => reads(r[0], 17)),
      ),
    ).toEqual([[1, null, -1]]);
    expect(marks(beside, [reads(1, 22), reads(2, 17)])).toEqual([]);
    // Ann is missed now, and Bea stands for six of her seventy seconds where Ann stood.
    const six = made([
      { id: 2, way: (m) => [20 + m / 10, m >= 180 && m < 240 ? 20 : 30] },
      { id: 3, way: cat, side: "b" },
    ]);
    expect(marks(six, [reads(2, 17)])).toEqual([]);
    expect(marks(six, [reads(2, 17, [100, 400], 6)])).toEqual([]);
    // The wrong number is told nowhere she may stand. What is said of Bea there is no answer about her: 0.
    expect(marks(six, [reads(2, 9)])).toEqual([[2, null, 0]]);
  });

  describe("a Not me", () => {
    const not = (over: Partial<Tap> = {}) => tap({ answer: "not", ...over });
    /** What stands for it in the new reading, by path. */
    const marks = (now: Reading, over: object = {}) => {
      const got = carryOver({
        ...{ ...all, now, fixes: [], taps: [not()] },
        ...{ wears: [["t-a", 9] as const, ["t-b", 17] as const], ...over },
      });
      if ("refused" in got) throw new Error(got.refused);
      expect(got.waiting.taps).toMatchObject([{ answer: "not", path: -1 }]);
      // It is an answer: nobody's number changes for it.
      expect(got.fixes).toEqual([]);
      return got.taps;
    };
    // Somebody is a foot from Ann all along.
    const beside = made([...three(), { id: 9, way: lane(21) }]);

    it("stands on the shift that may be the one, as that player's own", () => {
      expect(marks(beside, { rows: [] })).toEqual([not({ of: -1 })]);
      // A Me does not: nobody can say that a shift is theirs.
      expect(
        carryOver({ ...all, now: beside, fixes: [], taps: [tap()] }),
      ).toMatchObject({ taps: [], why: ["crowd"] });
      // Bea stands for six of her seventy seconds where Ann stood, who is missed now.
      const passing = made([
        { id: 2, way: (m) => [20 + m / 10, m >= 180 && m < 240 ? 20 : 30] },
        { id: 3, way: cat, side: "b" },
      ]);
      expect(marks(passing, { rows: [] })).toEqual([]);
    });

    it("stands on a shift with that player's number that was near, which would count again", () => {
      const on = (rows: NumberRow[], over = {}) =>
        marks(beside, { rows, ...over }).map((t) => [t.path, t.of]);
      expect(on([reads(9, 9)])).toEqual([
        [1, -1],
        [9, -1],
      ]);
      // Another's number, or the same on somebody else, says nothing of that player.
      expect(on([reads(9, 17)])).toEqual([[1, -1]]);
      expect(on([reads(9, 9)], { wears: [["t-b", 9]] })).toEqual([[1, -1]]);
      // Ten feet off is another skater, whatever is read there.
      expect(on([reads(2, 9)])).toEqual([[1, -1]]);
    });

    it.each([
      ["a shift of that player's own", "a"],
      ["an opponent with the same number", "b"],
    ] as const)("leaves %s alone that only came by", (_, side) => {
      // For 3.2 of the seventy seconds two feet from Ann, whose own path is there as it was.
      const by: Walk = (m) => [20 + m / 10, m >= 200 && m < 232 ? 18 : 5];
      const now = made([
        ...three(),
        { id: 9, way: lane(21) },
        { id: 4, way: by, side },
      ]);
      const color = side === "a" ? 1 : 6;
      expect(marks(now, { rows: [reads(4, 9, [100, 400], color)] })).toEqual([
        not({ of: -1 }),
      ]);
    });

    it("stands on both pieces of a shift that was cut", () => {
      const cut = made([
        { id: 11, way: ann, last: 290 },
        { id: 12, way: ann, first: 310 },
        { id: 2, way: bea },
      ]);
      expect(marks(cut, { rows: [reads(12, 9, [420, 600])] })).toEqual([
        not({ path: 11, of: -1 }),
        not({ path: 12, first: 310, of: -1 }),
      ]);
    });

    it("gives way to what the same player surely says of that shift, and to nobody else", () => {
      const bare = made(
        three().map((p) => ({ ...p, side: null })),
        undefined,
        { sides: { a: null, b: null } },
      );
      const league = { league: true, rows: was };
      const got = carryOver({
        ...{ ...all, ...league, old: bare, now: old },
        ...{ fixes: [], taps: [not()] },
      });
      if ("refused" in got) throw new Error(got.refused);
      expect(got).toMatchObject({ taps: [not({ of: -1 })], why: ["side"] });
      const next = (sure: Tap) =>
        marks(old, { ...league, taps: [...got.waiting.taps, sure] });
      expect(next(tap())).toEqual([tap()]);
      const theirs = tap({ person_id: "t-b" });
      expect(next(theirs)).toEqual([not({ of: -1 }), theirs]);
    });
  });

  it("waits where two that were apart fall on one and do not say the same", () => {
    const twice = [reads(1, 9, [100, 210]), reads(1, 9, [300, 400])];
    const say = (number: number) =>
      carryOver({
        ...{
          ...all,
          was: twice,
          taps: ["a", "b", "c", "d", "e", "f"].map((p) => ({
            ...annOnly,
            person_id: p,
          })),
        },
        fixes: [fix(), fix({ first: 300, moment: 350, number, at: 6 })],
      });
    expect(say(22)).toMatchObject({
      ...{ fixes: [{ at: 6, first: 100 }], why: ["twice"] },
    });
    expect(say(30)).toMatchObject({
      ...{ fixes: [{ number: null }], why: ["joined", "joined"] },
    });
  });
});

describe("one moment of somebody", () => {
  /** Ann at 20.0, in a new reading. */
  const at = (now: Reading, from = old) =>
    placeMoment(tellMoment(from, 1, 200), now);
  const [, bea2, cat3] = three();
  const others = [bea2, cat3] as Path[];

  it("is on the path that is theirs then, whatever its id", () => {
    expect(at(made(three([3, 1, 2])))).toEqual({ at: 200, path: 3, shift: 1 });
    // The first half of the same shift is another path.
    const cut = [
      { id: 1, way: ann, last: 180 },
      { id: 4, way: ann, first: 181 },
      ...others,
    ];
    const parts = cut.map(({ id }) =>
      id === 1 ? [1, 0, 180] : id === 4 ? [4, 181, end] : [id, 0, end],
    ) as [number, number, number][];
    const [first, second, ...rest] = parts;
    const joined = [[first, second], ...rest.map((part) => [part])];
    expect(at(made(cut, joined as never))).toEqual({
      at: 200,
      path: 4,
      shift: 1,
    });
  });

  it("is not of somebody who only skates by", () => {
    const by: Walk = (m) => [40, m - 180];
    const passing = { id: 4, way: by, first: 191, last: 209 };
    expect(at(made([...three(), passing]))).toEqual({
      ...{ at: 200, path: 1, shift: 1 },
    });
  });

  it("is nobody's where nobody stands, or two do, or the paths swap people around then", () => {
    expect(at(made(others))).toBeUndefined();
    const two = made([...three(), { id: 4, way: lane(22) }]);
    expect(at(two)).toBeUndefined();
    const swapped = [
      { id: 1, way: ((m) => (m < 215 ? ann(m) : bea(m))) as Walk },
      { id: 2, way: ((m) => (m < 215 ? bea(m) : ann(m))) as Walk },
      cat3 as Path,
    ];
    expect(at(made(swapped))).toBeUndefined();
  });

  it("is nobody's where they were seen only in passing", () => {
    const short = { id: 1, way: ann, first: 185, last: 215 };
    expect(at(made([short, ...others]))).toBeUndefined();
    // Nobody's before.
    expect(at(old, made(others))).toBeUndefined();
  });

  type Parts = [path: number, first: number, last: number][];
  /** Ann in these shifts, on paths of these stretches; Bea and Cat as ever. */
  const cut = (stretches: Parts, shifts: Parts[], ...more: Path[]) =>
    made(
      [
        ...stretches.map(([id, first, last]) => ({
          id,
          way: ann,
          first,
          last,
        })),
        ...others,
        ...more,
      ],
      [...shifts, [[2, 0, end]], [[3, 0, end]]],
    );

  it("is theirs where a shift begins on a path that was there before", () => {
    // Nobody's until then, or another shift's.
    const from = cut([[1, 0, end]], [[[1, 200, end]]]);
    expect(at(from, from)).toEqual({ at: 200, path: 1, shift: 1 });
    const next = cut([[1, 0, end]], [[[1, 0, 199]], [[1, 200, end]]]);
    expect(at(next, next)).toEqual({ at: 200, path: 1, shift: 2 });
    expect(at(from, next)).toEqual({ at: 200, path: 1, shift: 1 });
    expect(at(next, from)).toEqual({ at: 200, path: 1, shift: 2 });
  });

  it("is on a path that begins within a second, at the first tenth both saw", () => {
    const from = cut([[1, 200, end]], [[[1, 200, end]]]);
    const later = (first: number) =>
      at(cut([[6, first, end]], [[[6, first, end]]]), from);
    expect(later(201)).toEqual({ at: 201, path: 6, shift: 1 });
    expect(later(210)).toEqual({ at: 210, path: 6, shift: 1 });
    expect(later(211)).toBeUndefined();
    // Between two paths of one shift.
    const parts: Parts = [
      [1, 0, 199],
      [6, 201, end],
    ];
    expect(at(cut(parts, [parts]))).toEqual({ at: 201, path: 6, shift: 1 });
  });

  it("is told where its shift is first seen, when it began unseen", () => {
    const from = cut([[1, 280, end]], [[[1, 280, end]]]);
    Object.assign(from.shifts[0] as object, { on: 200 });
    expect(at(from, from)).toEqual({ at: 280, path: 1, shift: 1 });
  });

  it("is found by the nearest looks of its shift where a crowd stands at the door", () => {
    const door = { id: 4, way: lane(22), first: 100, last: 400 };
    const whole = cut([[1, 200, end]], [[[1, 200, end]]], door);
    expect(at(whole, whole)).toEqual({ at: 200, path: 1, shift: 1 });
    // Its first path ends in the crowd, and it goes on on another.
    const parts: Parts = [
      [1, 200, 210],
      [6, 214, end],
    ];
    const on = cut(parts, [parts], door);
    expect(at(on, on)).toEqual({ at: 200, path: 1, shift: 1 });
    // Never seen alone.
    const always = cut([[1, 200, end]], [[[1, 200, end]]], {
      ...{ ...door, last: end },
    });
    expect(at(always, always)).toBeUndefined();
  });

  it("does not take a path for the shift of the same number", () => {
    const parts: Parts = [
      [5, 0, 199],
      [6, 200, end],
    ];
    const both = cut(parts, [[[6, 200, end]]]);
    Object.assign(both.shifts[0] as object, { id: 5 });
    expect(at(both)).toBeUndefined();
  });

  it("needs the places of the old reading only while it is told", () => {
    const told = tellMoment(old, 1, 200);
    const light = withoutPlaces(old);
    expect(light.all(200)).toEqual([]);
    expect(light).toMatchObject({ minutes: old.minutes, shifts: old.shifts });
    expect(placeMoment(told, old)).toEqual({ at: 200, path: 1, shift: 1 });
  });
});

describe("the switch to a new reading", () => {
  const db = <T>(fn: (sql: SqlStorage, ctx: DurableObjectState) => T) =>
    runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx));
  const all = (sql: SqlStorage) =>
    JSON.stringify(
      ["hone_path_films", "hone_paths", "hone_number_fixes", "hone_taps"].map(
        (table) => sql.exec(`SELECT * FROM ${table}`).toArray(),
      ),
    );
  // Ann and Bea have each other's ids now.
  const swapped = made(three([2, 1, 3]));
  const rows = [reads(2, 9), reads(1, 17)];
  const worn = (sql: SqlStorage) =>
    Object.fromEntries(
      (numbersOf(sql, "t", film) ?? []).map((r) => [r[0], r[1]]),
    );

  it("gave the name to somebody else when it went by the path's id", async () => {
    await db((sql) => {
      seed(sql);
      writeNumbers(sql, "t", film, rows, swapped);
      // Path 1 is Bea, who was never corrected and never answered.
      expect(worn(sql)).toEqual({ 1: 22, 2: 9 });
      expect(tapsOfFilm(sql, "t", film)).toMatchObject([{ path: 1 }]);
    });
  });

  it("writes the numbers, corrections and answers of the new paths at once", async () => {
    await db((sql, ctx) => {
      seed(sql);
      const done = ctx.storage.transactionSync(() =>
        switchNumbers(sql, "t", film, old, swapped, rows),
      );
      expect(done).toEqual({ ok: true, waiting: [] });
      expect(worn(sql)).toEqual({ 1: 17, 2: 22 });
      expect(fixesOf(sql, "t", film)).toEqual([fix({ path: 2 })]);
      expect(tapsOfFilm(sql, "t", film)).toEqual([tap({ path: 2 })]);
      // From here on it is the old reading of the next one.
      expect(switchNumbers(sql, "t", film, swapped, old, was)).toEqual({
        ok: true,
        waiting: [],
      });
      expect(worn(sql)).toEqual({ 1: 22, 2: 17 });
    });
  });

  it("changes nothing when it refuses", async () => {
    await db((sql) => {
      seed(sql);
      const before = all(sql);
      const tries: [Reading, Reading, NumberRow[], string][] = [
        [old, made([{ id: 2, way: bea }]), [reads(2, 17)], "many"],
        // The record is not the one these corrections were made on.
        [swapped, old, was, "old"],
        // A number on a path there is not.
        [old, swapped, [...rows, reads(99, 4)], "form"],
      ];
      for (const [from, to, read, why] of tries) {
        expect(switchNumbers(sql, "t", film, from, to, read)).toEqual(
          expect.objectContaining(refused(why)),
        );
        expect(all(sql)).toBe(before);
      }
    });
  });

  it("counts a correction made while the film was read", async () => {
    await db((sql) => {
      seed(sql);
      putFix(sql, "t", film, fix({ path: 2, number: 30, at: 6 }));
      switchNumbers(sql, "t", film, old, swapped, rows);
      expect(worn(sql)).toEqual({ 1: 30, 2: 22 });
    });
  });

  /** Only the correction, which now waits: somebody is beside Ann. */
  const crowd = made([...three([2, 1, 3]), { id: 4, way: lane(25) }]);
  const wait = (sql: SqlStorage) => {
    seed(sql);
    dropTap(sql, "t", film, "t-a", 1, 0);
    expect(switchNumbers(sql, "t", film, old, crowd, rows)).toEqual({
      ok: true,
      waiting: ["crowd"],
    });
  };

  it("keeps what waits out of sight, and gives it its place in a later reading", async () => {
    await db((sql) => {
      wait(sql);
      expect(waitingOf(sql, "t", film).fixes).toMatchObject([
        { ...fix({ path: -1 }), stood: { color: 1 } },
      ]);
      // Neither the wrong number nor the right one: nobody can tell.
      expect(worn(sql)).toEqual({ 1: 17, 2: -1 });
      // The same numbers written once more lose nothing.
      const before = all(sql);
      writeNumbers(sql, "t", film, rows, crowd);
      expect(all(sql)).toBe(before);
      expect(switchNumbers(sql, "t", film, crowd, old, was)).toEqual({
        ok: true,
        waiting: [],
      });
      expect(fixesOf(sql, "t", film)).toEqual([fix()]);
      expect(waitingOf(sql, "t", film)).toEqual({ fixes: [], taps: [] });
      expect(worn(sql)).toEqual({ 1: 22, 2: 17 });
    });
  });

  it("forgets what waits with anybody in the film", async () => {
    await db((sql) => {
      wait(sql);
      forgetFilm(sql, "t-b", now);
      expect(waitingOf(sql, "t", film).fixes).toEqual([]);
    });
  });

  const bare = made(
    three().map((p) => ({ ...p, side: null })),
    undefined,
    { sides: { a: null, b: null } },
  );

  it.each(["scrimmage", "practice"])(
    "keeps the record of a %s without sides, with what was said on its players",
    async (kind) => {
      await db((sql) => {
        seed(sql);
        sql.exec("UPDATE hone_jobs SET kind=?", kind);
        const before = all(sql);
        expect(
          switchNumbers(sql, "t", film, bare, swapped, rows),
        ).toMatchObject({ refused: "many", why: ["side", "side"] });
        expect(all(sql)).toBe(before);
        expect(worn(sql)).toEqual({ 1: 22, 2: 17 });
        expect(tapsOfFilm(sql, "t", film)).toEqual([tap()]);
      });
    },
  );

  it.each(["game", "playoff"])(
    "goes ahead where the old record of a %s has no sides, with all that was said kept out of sight",
    async (kind) => {
      await db((sql) => {
        seed(sql);
        sql.exec("UPDATE hone_jobs SET kind=?", kind);
        expect(switchNumbers(sql, "t", film, bare, swapped, rows)).toEqual({
          ok: true,
          waiting: ["side", "side"],
        });
        expect(waitingOf(sql, "t", film)).toMatchObject({
          fixes: [{ number: 22, by: "captain" }],
          taps: [{ person_id: "t-a", answer: "me" }],
        });
        expect(worn(sql)).toEqual({ 1: 17, 2: -1 });
        expect(tapsOfFilm(sql, "t", film)).toEqual([]);
      });
    },
  );

  it("keeps an answer that waits its player's alone", async () => {
    await db((sql) => {
      seed(sql);
      sql.exec("DELETE FROM hone_number_fixes");
      switchNumbers(sql, "t", film, old, crowd, rows);
      expect(tapsOfFilm(sql, "t", film)).toEqual([]);
      expect(waitingOf(sql, "t", film).taps).toMatchObject([
        { person_id: "t-a", answer: "me", path: -1 },
      ]);
      switchNumbers(sql, "t", film, crowd, old, was);
      expect(tapsOfFilm(sql, "t", film)).toEqual([tap()]);
    });
  });

  /** Only Ann's "Not me" is said, in a film of this kind. */
  const denied = (sql: SqlStorage, kind: string) => {
    seed(sql);
    sql.exec("DELETE FROM hone_number_fixes");
    sql.exec("UPDATE hone_taps SET answer='not'");
    sql.exec("UPDATE hone_jobs SET kind=?", kind);
  };
  const not = (over: Partial<Tap> = {}) => tap({ answer: "not", ...over });
  /** Somebody is a foot from Ann, and Bea is alone. */
  const near = made([...three([2, 1, 3]), { id: 9, way: lane(21) }]);

  it.each([
    ["game", bare, swapped, "side", [not({ of: -1 })]],
    ["playoff", bare, swapped, "side", [not({ of: -1 })]],
    ["scrimmage", old, crowd, "crowd", [not()]],
    ["practice", old, crowd, "crowd", [not()]],
  ] as const)(
    "keeps a Not me that waits in a %s on that player's shift too, anew in each reading",
    async (kind, from, to, why, next) => {
      await db((sql) => {
        denied(sql, kind);
        const step = (old: Reading, now: Reading, rows: NumberRow[]) =>
          switchNumbers(sql, "t", film, old, now, rows);
        expect(step(from, to, rows)).toEqual({ ok: true, waiting: [why] });
        expect(waitingOf(sql, "t", film).taps).toMatchObject([
          not({ path: -1 }),
        ]);
        expect(tapsOfFilm(sql, "t", film)).toEqual([not({ path: 2, of: -1 })]);
        expect(worn(sql)).toEqual({ 1: 17, 2: 9 });
        // The same numbers written once more lose nothing.
        const said = () => sql.exec("SELECT * FROM hone_taps").toArray();
        const before = said();
        writeNumbers(sql, "t", film, rows, to);
        expect(said()).toEqual(before);
        // It has its place again, or waits on and stands on the shift of this reading alone.
        expect(step(to, old, was)).toMatchObject({ ok: true });
        expect(tapsOfFilm(sql, "t", film)).toEqual(next);
        expect(waitingOf(sql, "t", film).taps).toHaveLength(
          next[0].of === undefined ? 0 : 1,
        );
      });
    },
  );

  it.each(["a game", "a recorded evening"])(
    "knows in %s whose number is read on a shift that was near",
    async (which) => {
      await db((sql) => {
        denied(sql, "game");
        let of = film;
        if (which !== "a game") {
          const report = scrimmageFixture("2030-01-08");
          sql.exec("DELETE FROM hone_numbers");
          sql.exec(
            "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES ('t','2030-01-08',?)",
            JSON.stringify(report),
          );
          sql.exec(
            "INSERT INTO hone_scrimmage_links(team_id,local_date,number,person_id) VALUES ('t','2030-01-08',9,'t-a')",
          );
          of = filmOf(historyPrefix(guildId, "t", report));
          expect(writeNumbers(sql, "t", of, was, old)).toBe(true);
          putTap(sql, "t", of, not());
        }
        expect(
          switchNumbers(sql, "t", of, old, near, [reads(9, 9), reads(1, 17)]),
        ).toEqual({ ok: true, waiting: ["crowd"] });
        expect(tapsOfFilm(sql, "t", of)).toEqual([
          not({ path: 2, of: -1 }),
          not({ path: 9, of: -1 }),
        ]);
      });
    },
  );

  it("leaves nothing of a Not me that waits when its player is forgotten", async () => {
    await db((sql) => {
      denied(sql, "scrimmage");
      putTap(sql, "t", film, tap({ person_id: "t-b", path: 2 }));
      switchNumbers(sql, "t", film, old, near, rows);
      const whose = () =>
        sql
          .exec("SELECT person_id,path,waits IS NULL own FROM hone_taps")
          .toArray();
      const other = { person_id: "t-b", path: 1, own: 1 };
      const pair = [-1, 2].map((path) => ({ person_id: "t-a", path, own: 0 }));
      expect(whose()).toEqual(expect.arrayContaining([other, ...pair]));
      expect(whose()).toHaveLength(3);
      forgetFilm(sql, "t-a", now);
      expect(whose()).toEqual([other]);
    });
  });

  it("skips a film in which somebody was forgotten, or that is gone", async () => {
    await db((sql) => {
      seed(sql);
      forgetFilm(sql, "t-b", now);
      const before = all(sql);
      expect(switchNumbers(sql, "t", film, old, swapped, rows)).toEqual(
        refused("forgotten"),
      );
      expect(all(sql)).toBe(before);
      sql.exec("UPDATE hone_jobs SET state='withdrawn',active=0");
      expect(switchNumbers(sql, "t", film, old, swapped, rows)).toEqual(
        refused("gone"),
      );
    });
  });
});
