import { describe, expect, it } from "vitest";
import {
  type BodyFile,
  type BodyRow,
  SLACK,
  stepsAFoot,
  USUAL,
} from "../../../../../src/team/coaching/record/body";
import {
  type Head,
  type Loaded,
  unpackPart,
} from "../../../../../src/team/coaching/record/form";
import {
  type GameRecord,
  openRecord,
} from "../../../../../src/team/coaching/record/judge";
import fixture from "../../../../../test/fixtures/record/body.json";
import madeUp from "../../../../../test/fixtures/record/made-up.json";
import { placeAt } from "./place";
import { openBodies, type Stance, usualStance } from "./stance";

// Made-up bodies on made-up paths.
const head = fixture.head as unknown as Head;
const bytes = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer;

async function made() {
  const read = async (name: "places" | "paths") => ({
    0: await unpackPart(name, bytes(madeUp.files[name]["0"]), head),
  });
  const parts: Loaded = {
    places: await read("places"),
    paths: await read("paths"),
  };
  const file = (await unpackPart(
    "body",
    bytes(fixture.good),
    head,
  )) as BodyFile;
  return { record: openRecord(head, parts), file };
}

/** Somebody who is at 50 + 5 ft a second along x, hollow after `end`. */
const walker = (end = 1000, gone = end + 1) =>
  ({
    show: (_: number, at: number) =>
      at >= gone
        ? null
        : {
            x: 50 + 5 * Math.min(at, end),
            y: 40,
            off: 0,
            as: at > end ? "hollow" : "seen",
          },
  }) as unknown as GameRecord;

const sum = (steps: number[]) => {
  let at = 0;
  return steps.map((step) => {
    at += step;
    return at;
  });
};
const steps = (values: number[]) =>
  values.map((v, i) => v - (values[i - 1] ?? 0));

/** `size` moments of a row from its moment `first`, to begin at `from`. */
function cut(row: BodyRow, first: number, size: number, from: number): BodyRow {
  const part = (lists: number[][]) =>
    lists.map((one) => steps(sum(one).slice(first, first + size)));
  const text = (all: string[]) =>
    all.map((one) => one.slice(first, first + size));
  return {
    ...row,
    from,
    body: part(row.body),
    skates: part(row.skates),
    head: part(row.head),
    stick: row.stick && part(row.stick),
    how: text(row.how),
    sure: text(row.sure),
  };
}

const one = (rows: BodyRow[]): BodyFile => ({ v: 1, rows });
const point = (s: Stance, i: number) =>
  [...s.points.slice(3 * i, 3 * i + 3)] as [number, number, number];
const apart = (s: Stance, a: number, b: number) =>
  Math.hypot(...point(s, a).map((v, k) => v - (point(s, b)[k] as number)));
/** The furthest any number moved, sticks that came or went left out. */
const moved = (a: Stance, b: Stance) =>
  Math.max(
    ...[...a.points].map((v, i) => Math.abs(v - (b.points[i] as number)) || 0),
  );
const copy = (s: Stance): Stance => ({
  points: s.points.slice(),
  as: s.as.slice(),
  sure: s.sure.slice(),
  head: { ...s.head },
});

describe("a row turned into points", () => {
  it("gives the row's own values at its moments, on the path's place", async () => {
    const { record, file } = await made();
    const bodies = openBodies(record, { 0: file });
    const row = file.rows[0] as BodyRow;
    const k = row.from + 7;
    const stance = bodies.stanceAt(row.id, k / 5) as Stance;
    const [x, y] = (placeAt(record, row.id, k / 5) as { at: number[] }).at as [
      number,
      number,
    ];
    for (let p = 0; p < 14; p++) {
      const at = (n: number) =>
        (sum(row.body[3 * p + n] as number[])[7] as number) / stepsAFoot;
      expect(point(stance, p)[0]).toBeCloseTo(x + at(0), 4);
      expect(point(stance, p)[1]).toBeCloseTo(y + at(1), 4);
      expect(point(stance, p)[2]).toBeCloseTo(Math.max(0, at(2)), 4);
      expect(stance.as[p]).toBe("swf".indexOf(row.how[p]?.[7] as string));
      expect(stance.sure[p]).toBe(Number(row.sure[p]?.[7]) * 10 + 5);
    }
  });

  it("moves without a jump and keeps the skates on the ice", async () => {
    const { record, file } = await made();
    const bodies = openBodies(record, { 0: file });
    for (const row of file.rows) {
      let last: Stance | null = null;
      for (let t = 0; t < 19.8; t += 0.001) {
        const stance = bodies.stanceAt(row.id, t);
        if (stance && last) expect(moved(stance, last)).toBeLessThan(0.1);
        for (let i = 14; stance && i < 18; i++)
          expect(point(stance, i)[2]).toBeGreaterThanOrEqual(0);
        last = stance;
      }
    }
  });

  it("is nothing in a hole, and no curve reaches across it", async () => {
    const { record, file } = await made();
    const bodies = openBodies(record, { 0: file });
    // Path 2 is not seen from body moment 40 to 49.
    expect(bodies.stanceAt(2, 9)).toBeNull();
    const last = bodies.stanceAt(2, 39 / 5) as Stance;
    expect(moved(bodies.stanceAt(2, 39.2 / 5) as Stance, last)).toBeLessThan(
      0.25,
    );
    expect(bodies.stanceAt(2, 39.8 / 5)).toBeNull();
    expect(bodies.stanceAt(2, 50 / 5)).not.toBeNull();
    // Path 5 loses only its stick, from 60 to 64.
    const stickless = bodies.stanceAt(5, 62 / 5) as Stance;
    expect(point(stickless, 0).every(Number.isFinite)).toBe(true);
    expect(point(stickless, 19).every(Number.isNaN)).toBe(true);
    expect([stickless.as[19], stickless.sure[19]]).toEqual([3, 0]);
  });

  it("is one curve over the edge of a minute when both are held", async () => {
    const { file } = await made();
    const row = file.rows[0] as BodyRow;
    const record = walker();
    const whole = openBodies(record, { 0: one([cut(row, 0, 20, 100)]) });
    const split = openBodies(record, {
      0: one([cut(row, 0, 10, 290)]),
      1: one([cut(row, 10, 10, 0)]),
    });
    for (const by of [8.5, 9, 9.4, 9.9, 10, 10.6]) {
      const a = whole.stanceAt(row.id, (100 + by) / 5) as Stance;
      const b = split.stanceAt(row.id, (290 + by) / 5) as Stance;
      // The same stance, 38 s further on at 5 ft a second.
      for (let i = 0; i < 63; i += 3)
        expect((b.points[i] as number) - 190).toBeCloseTo(
          a.points[i] as number,
          3,
        );
    }
    // One minute held: the last stance to the edge, then the usual one.
    const only = openBodies(record, { 0: one([cut(row, 0, 10, 290)]) });
    const held = only.stanceAt(row.id, 59.9) as Stance;
    expect(held.points[0] as number).toBeCloseTo(
      point(only.stanceAt(row.id, 59.8) as Stance, 0)[0] + 0.5,
      3,
    );
    expect(new Set(only.stanceAt(row.id, 60.2)?.sure)).toEqual(new Set([0]));
  });

  it("turns the short way", async () => {
    const { file } = await made();
    const row = cut(file.rows[0] as BodyRow, 0, 2, 0);
    const bodies = openBodies(walker(), {
      0: one([
        {
          ...row,
          head: [
            [357, 6],
            [0, 0],
          ],
        },
      ]),
    });
    expect(bodies.stanceAt(row.id, 0)?.head.turn).toBeCloseTo(-3, 6);
    expect(bodies.stanceAt(row.id, 0.1)?.head.turn).toBeCloseTo(0, 6);
  });

  it("holds the last stance for a second past the end, fading out", async () => {
    const { file } = await made();
    const row = cut(file.rows[0] as BodyRow, 0, 11, 0);
    // The path ends at 2 s and is hollow for one more.
    const bodies = openBodies(walker(2, 3.05), { 0: one([row]) });
    const last = bodies.stanceAt(row.id, 2) as Stance;
    const soon = bodies.stanceAt(row.id, 2.25) as Stance;
    const later = bodies.stanceAt(row.id, 2.75) as Stance;
    expect(moved(soon, last)).toBeLessThan(1e-4);
    expect(new Set([...soon.as].slice(0, 18))).toEqual(new Set([2]));
    expect(soon.sure[0]).toBeGreaterThan(later.sure[0] as number);
    expect(bodies.stanceAt(row.id, 3.1)).toBeNull();
  });

  it("writes over what it is handed, whole", async () => {
    const { record, file } = await made();
    const bodies = openBodies(record, { 0: file });
    const fresh = copy(bodies.stanceAt(5, 62 / 5) as Stance);
    const into = bodies.stanceAt(1, 6) as Stance;
    expect(bodies.stanceAt(5, 62 / 5, into)).toBe(into);
    expect(into).toEqual(fresh);
  });

  it("refuses a file out of form", async () => {
    const { record, file } = await made();
    expect(() => openBodies(record, { 0: { ...file, v: 9 } })).toThrow();
    expect(() => openBodies(record, { 0: { v: 1, rows: [{}] } })).toThrow();
  });
});

describe("a path without a row", () => {
  it("stands as anybody does, all of it filled in", async () => {
    const { record, file } = await made();
    const row = file.rows[0] as BodyRow;
    const without = openBodies(record, { 0: one(file.rows.slice(1)) });
    const stance = without.stanceAt(row.id, 6) as Stance;
    expect(new Set([...stance.as].slice(0, 18))).toEqual(new Set([2]));
    expect(new Set(stance.sure)).toEqual(new Set([0]));
    expect([stance.head.as, stance.head.sure]).toEqual([2, 0]);
    const [x, y] = (placeAt(record, row.id, 6) as { at: number[] }).at as [
      number,
      number,
    ];
    expect(
      Math.hypot(point(stance, 6)[0] - x, point(stance, 6)[1] - y),
    ).toBeLessThan(7);
    // Left out and never seen look the same, and so does a film without bodies.
    expect(openBodies(record, {}).stanceAt(row.id, 6)).toEqual(stance);
  });

  it("faces the way it goes", () => {
    const stance = openBodies(walker(), {}).stanceAt(1, 4) as Stance;
    expect(stance.head.turn).toBeCloseTo(0, 6);
    // Toes ahead of heels, along x.
    expect(point(stance, 15)[0] - point(stance, 14)[0]).toBeGreaterThan(0.8);
  });

  it("has no stick for an official, and no place means no stance", () => {
    const bodies = openBodies(walker(2, 3), {}, () => "official");
    expect(point(bodies.stanceAt(1, 1) as Stance, 19).every(Number.isNaN)).toBe(
      true,
    );
    expect(bodies.stanceAt(1, 4)).toBeNull();
  });
});

describe("the usual stance", () => {
  it("has the usual size in every stride it is written in", () => {
    for (const [kind, speed] of [
      ["skater", 0],
      ["skater", 16],
      ["goalie", 0],
    ] as const)
      for (let step = 0; step < 8; step++) {
        const stance = usualStance(kind, speed, 0.4, step / 8);
        for (const [a, b, length] of USUAL)
          expect(Math.abs(apart(stance, a, b) - length)).toBeLessThan(SLACK);
        for (const i of [0, 5, 14, 15, 16, 17])
          expect(point(stance, i)[2]).toBeGreaterThanOrEqual(0);
      }
  });

  it("shortens a bone only a little between them", () => {
    for (const speed of [4, 8, 12])
      for (let beat = 0; beat < 1; beat += 0.05) {
        const stance = usualStance("skater", speed, 0, beat);
        for (const [a, b, length] of USUAL)
          expect(apart(stance, a, b)).toBeGreaterThan(length * 0.85);
      }
  });

  it("leans into the turn", () => {
    const straight = usualStance("skater", 16, 0, 0);
    const left = usualStance("skater", 16, 1, 0);
    expect(point(left, 7)[1]).toBeGreaterThan(point(straight, 7)[1] + 0.5);
    expect(apart(left, 6, 7)).toBeCloseTo(apart(straight, 6, 7), 4);
  });
});
