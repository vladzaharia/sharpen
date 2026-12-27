import { runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { forgetFilm } from "../src/team/coaching/forget";
import {
  carryOver,
  openReading,
  type Reading,
  switchNumbers,
} from "../src/team/coaching/record/again-carry";
import type { NumberRow } from "../src/team/coaching/record/carry";
import {
  checkParts,
  type Head,
  MINUTE,
  type PathMinute,
  type PathRow,
  type Shift,
  type Side,
} from "../src/team/coaching/record/form";
import {
  type Fix,
  fixesOf,
  numbersOf,
  putFix,
  putTap,
  type Tap,
  tapsOfFilm,
  writeNumbers,
} from "../src/team/coaching/record/numbers";
import { teamModule } from "../src/team/module";
import madeUp from "./fixtures/record/made-up.json";
import { userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

// Seventy seconds. Side a wears 1, ours, and side b wears 6.
const head = madeUp.head as unknown as Head;
const end = 699;
const film = "game-first";

type Walk = (m: number) => [x: number, y: number];
type Path = {
  id: number;
  way: Walk;
  side?: Side;
  first?: number;
  last?: number;
  how?: string;
};
/** Everybody skates along the rink, each in a lane, ten feet from the next. */
const lane =
  (y: number): Walk =>
  (m) => [20 + m / 10, y];
const [ann, bea, cat] = [lane(20), lane(30), lane(40)];

/** A record of these paths. Each is a shift of its own unless `shifts` joins or cuts them. */
function made(
  paths: Path[],
  shifts?: [path: number, first: number, last: number][][],
  over: Partial<Head> = {},
): Reading {
  const rows = paths.map(
    ({ id, side = "a", first = 0, last = end }): PathRow => [
      ...([id, "skater", 95, side, 95, first, last] as const),
    ],
  );
  const places: Record<number, PathMinute[]> = { 0: [], 1: [] };
  for (const { id, way, first = 0, last = end, how = "s" } of paths)
    for (const n of [0, 1]) {
      const from = Math.max(first, n * MINUTE);
      const to = Math.min(last, (n + 1) * MINUTE - 1);
      if (to < from) continue;
      const at = Array.from({ length: to - from + 1 }, (_, i) =>
        way(from + i).map((v) => Math.round(v * 10)),
      );
      const steps = (k: number) =>
        at.map((p, i) => (p[k] as number) - (at[i - 1]?.[k] ?? 0));
      places[n]?.push({
        ...{ id, from: from - n * MINUTE, x: steps(0), y: steps(1) },
        ...{ how: how.repeat(at.length), off: at.map(() => 15) },
      });
    }
  const cut =
    shifts ?? rows.map((r) => [[r[0], r[5], r[6]] as [number, number, number]]);
  const drawn = cut.map((parts, i): Shift => {
    const [on, off] = [parts[0]?.[1] ?? 0, parts.at(-1)?.[2] ?? 0];
    const fill = parts.slice(1).flatMap(([, first], k) => {
      const from = (parts[k]?.[2] ?? 0) + 1;
      const still = Array.from({ length: first - from }, (_, j) => +!j * 500);
      return still.length ? [{ from, x: still, y: still }] : [];
    });
    return {
      ...{ id: i + 1, kind: "skater", on, off, parts, sure: [], fill },
      side: rows.find((r) => r[0] === parts[0]?.[0])?.[3] ?? null,
    };
  });
  const parts = { places, paths: { 0: rows }, shifts: { 0: drawn } };
  const its = { ...head, ...over };
  checkParts(parts, its);
  return openReading(its, parts);
}

/** A number read on a path. */
const reads = (
  path: number,
  number: number,
  [first, last]: [number, number] = [100, 400],
  color = 1,
): NumberRow => [path, number, color, 20, 94, first, last];
/** Ann's 9 was wrong: she is 22. Looked at at 20.0. */
const fix = (over: Partial<Fix> = {}): Fix => ({
  ...{ path: 1, first: 100, moment: 200, number: 22, by: "captain", at: 5 },
  ...over,
});
const tap = (over: Partial<Tap> = {}): Tap => ({
  ...{ person_id: "t-a", path: 1, first: 0, answer: "me", at: 7 },
  ...over,
});

const three = (ids: [number, number, number] = [1, 2, 3]): Path[] => [
  { id: ids[0], way: ann },
  { id: ids[1], way: bea },
  { id: ids[2], way: cat, side: "b" },
];
const old = made(three());
const was = [reads(1, 9), reads(2, 17)];
/** The correction and the answer, each alone, in a new reading. */
const both = (
  now: Reading,
  rows: NumberRow[],
  before: Reading = old,
  read = was,
) => {
  const all = { old: before, now, was: read, rows };
  return {
    fix: carryOver({ ...all, fixes: [fix()], taps: [] }),
    tap: carryOver({ ...all, fixes: [], taps: [tap()] }),
  };
};
const refused = (why: string) => ({ refused: why });

describe("a correction and an answer in a new reading", () => {
  it("follow the person to a new id, with who said it and when", () => {
    const now = made(three([31, 7, 2]));
    const rows = [reads(31, 9, [120, 380]), reads(7, 17)];
    const { fix: moved, tap: answered } = both(now, rows);
    expect(moved).toEqual({ fixes: [fix({ path: 31, first: 120 })], taps: [] });
    expect(answered).toEqual({ fixes: [], taps: [tap({ path: 31 })] });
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
    ).toEqual({
      fixes: [fix({ number: null, path: 31 })],
      taps: [tap({ answer: "not", path: 31 })],
    });
  });

  it("refuse where two cross, in the old reading or in the new one", () => {
    // Bea comes over to Ann for seconds 18 to 40 and goes back.
    const over: Walk = (m) => [20 + m / 10, m > 180 && m < 400 ? 22 : 30];
    const crossing = (ids: [number, number]) =>
      made([
        { id: ids[0], way: ann },
        { id: ids[1], way: over },
      ]);
    const rows = [reads(1, 9)];
    expect(both(made(three()), rows, crossing([1, 2]))).toEqual({
      ...{ fix: refused("crowd"), tap: refused("crowd") },
    });
    expect(both(crossing([1, 2]), rows)).toEqual({
      ...{ fix: refused("crowd"), tap: refused("crowd") },
    });
  });

  it("refuse where the paths swap people after the moment", () => {
    const swap =
      (a: Walk, b: Walk): Walk =>
      (m) =>
        m < 360 ? a(m) : b(m);
    const now = made([
      { id: 1, way: swap(ann, bea) },
      { id: 2, way: swap(bea, ann) },
      { id: 3, way: cat, side: "b" },
    ]);
    expect(both(now, was)).toEqual({
      ...{ fix: refused("parted"), tap: refused("parted") },
    });
  });

  it("refuse where nobody stands, or only somebody a few feet off", () => {
    const [, second, third] = three() as [Path, Path, Path];
    expect(both(made([second, third]), [reads(2, 17)])).toEqual({
      ...{ fix: refused("nobody"), tap: refused("nobody") },
    });
    const beside = made([{ id: 1, way: lane(24.5) }]);
    expect(both(beside, was)).toEqual({
      ...{ fix: refused("nobody"), tap: refused("nobody") },
    });
  });

  it("refuse where two stand", () => {
    const now = made([...three(), { id: 4, way: lane(21) }]);
    expect(both(now, was)).toEqual({
      ...{ fix: refused("crowd"), tap: refused("crowd") },
    });
  });

  it("refuse a place that was only guessed", () => {
    const now = made([{ id: 1, way: ann, how: "f" }]);
    expect(both(now, was)).toEqual({
      ...{ fix: refused("unseen"), tap: refused("unseen") },
    });
  });

  it("go by the color of a side, never by its letter", () => {
    const turned = three().map((p) => ({
      ...p,
      side: (p.side === "b" ? "a" : "b") as Side,
    }));
    const away = made(turned);
    expect(both(away, was)).toEqual({
      ...{ fix: refused("side"), tap: refused("side") },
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
        ...{ fix: refused("side"), tap: refused("side") },
      });
    const unsided = made([{ id: 1, way: ann, side: null }]);
    expect(both(unsided, was).fix).toEqual(refused("side"));
    // The same path, but its number was read on a sweater of the other color.
    expect(both(old, [reads(1, 9, [100, 400], 6)]).fix).toEqual(
      refused("side"),
    );
  });

  it("refuse a path cut in two where a part would lose what was said", () => {
    const pieces: Path[] = [
      { id: 11, way: ann, last: 290 },
      { id: 12, way: ann, first: 310 },
      { id: 2, way: bea },
    ];
    const first = reads(11, 9, [100, 280]);
    const apart = made(pieces);
    // The second piece still reads 9, which was put right.
    expect(both(apart, [first, reads(12, 9, [320, 400])])).toEqual({
      ...{ fix: refused("cut"), tap: refused("cut") },
    });
    // It reads what was meant, or nothing: nothing is lost. One shift holds both pieces.
    const joined = made(pieces, [
      [
        [11, 0, 290],
        [12, 310, end],
      ],
      [[2, 0, end]],
    ]);
    for (const rows of [[first], [first, reads(12, 22, [320, 400])]])
      expect(both(joined, rows)).toMatchObject({
        ...{ fix: { fixes: [{ path: 11 }] }, tap: { taps: [{ path: 11 }] } },
      });
  });

  it("refuse where the new stretch or shift takes in somebody else's", () => {
    const pieces: Path[] = [
      { id: 1, way: ann, last: 290 },
      { id: 2, way: ann, first: 310 },
    ];
    const got = both(
      made([{ id: 1, way: ann }]),
      [reads(1, 9, [100, 600])],
      made(pieces),
      [reads(1, 9, [100, 280]), reads(2, 17, [320, 600])],
    );
    expect(got).toEqual({ fix: refused("joined"), tap: refused("joined") });
  });

  it("differ where only the shift is another", () => {
    // The path is the same one, but the new reading takes two people's stretches for one shift.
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
    const got = both(now, [reads(1, 9)]);
    expect(got.fix).toEqual({ fixes: [fix()], taps: [] });
    expect(got.tap).toEqual(refused("parted"));
  });

  it("need a number read there, and a shift", () => {
    expect(both(old, [reads(1, 9, [100, 150])]).fix).toEqual(refused("unread"));
    const loose = made(three(), [[[2, 0, end]]]);
    expect(both(loose, was).tap).toEqual(refused("shiftless"));
  });

  it("need the same clock and every minute's places", () => {
    const longer = made(three(), undefined, { seconds: 70.4 });
    expect(both(longer, was)).toEqual({
      ...{ fix: refused("clock"), tap: refused("clock") },
    });
    const late = made(
      three().map((p) => ({ ...p, way: (m: number) => p.way(m + 100) })),
    );
    expect(both(late, was).fix).toEqual(refused("nobody"));
    const missing = { ...old, minutes: new Set([1]) };
    expect(both(missing, was).fix).toEqual(refused("places"));
  });

  it("refuse all when one is in doubt, and two that fall on one", () => {
    const now = made(three());
    const all = { old, now, was, rows: [reads(1, 9)] };
    expect(
      carryOver({
        ...all,
        fixes: [fix(), fix({ path: 2, number: 9 })],
        taps: [],
      }),
    ).toEqual(refused("unread"));
    const twice = [reads(1, 9, [100, 210]), reads(1, 22, [300, 400])];
    expect(
      carryOver({
        ...{ ...all, was: twice, rows: [reads(1, 9)] },
        fixes: [fix(), fix({ first: 300, moment: 350 })],
        taps: [],
      }),
    ).toEqual(refused("twice"));
  });
});

describe("the switch to a new reading", () => {
  const db = <T>(fn: (sql: SqlStorage, ctx: DurableObjectState) => T) =>
    runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx));
  const now = Date.UTC(2030, 0, 15, 20) / 1000;
  const start = now - 2 * 86400;

  /** A reviewed game with the old reading, a correction and an answer. */
  function seed(sql: SqlStorage) {
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1)",
    );
    sql.exec(
      `INSERT INTO games(id,team_id,kind,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
        VALUES ('first','t','game',?1,?1+3600,'America/Los_Angeles','2030-01-13','12:00','Wolves','manual','final',0,0)`,
      start,
    );
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
        home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
        VALUES ('first','t','first','first','own','game',?1,'complete',?2,?2,?2,?2+3600,'t',json_array('name','wolves'),
          'Ours','Wolves','home','{}','{}',1,'{"complete":false,"replay":{"parts":1,"mapped":true}}')`,
      ...[userId, start],
    );
    for (const [person, number] of [
      ["t-a", 9],
      ["t-b", 17],
    ])
      sql.exec(
        "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES ('first',?,?,0)",
        ...[number, person],
      );
    expect(writeNumbers(sql, "t", film, was, old)).toBe(true);
    putFix(sql, "t", film, fix());
    putTap(sql, "t", film, tap());
  }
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
      expect(done).toEqual({ ok: true });
      expect(worn(sql)).toEqual({ 1: 17, 2: 22 });
      expect(fixesOf(sql, "t", film)).toEqual([fix({ path: 2 })]);
      expect(tapsOfFilm(sql, "t", film)).toEqual([tap({ path: 2 })]);
      // From here on it is the old reading of the next one.
      expect(switchNumbers(sql, "t", film, swapped, old, was)).toEqual({
        ok: true,
      });
      expect(worn(sql)).toEqual({ 1: 22, 2: 17 });
    });
  });

  it("changes nothing when it refuses", async () => {
    await db((sql) => {
      seed(sql);
      const before = all(sql);
      const tries: [Reading, Reading, NumberRow[], string][] = [
        [old, made([{ id: 2, way: bea }]), [reads(2, 17)], "nobody"],
        // The record is not the one these corrections were made on.
        [swapped, old, was, "old"],
        // A number on a path there is not.
        [old, swapped, [...rows, reads(99, 4)], "form"],
      ];
      for (const [from, to, read, why] of tries) {
        expect(switchNumbers(sql, "t", film, from, to, read)).toEqual(
          refused(why),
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
