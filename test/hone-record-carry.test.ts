import { describe, expect, it } from "vitest";
import {
  type Carried,
  carry,
  checkRows,
  him,
  type NumberRow,
} from "../src/team/coaching/record/carry";
import {
  type Head,
  type Loaded,
  type PartName,
  type Shift,
  unpackPart,
} from "../src/team/coaching/record/form";
import { openRecord } from "../src/team/coaching/record/judge";
import answers from "./fixtures/record/carried.json";
import disputed from "./fixtures/record/disputed.json";
import madeUp from "./fixtures/record/made-up.json";

// Made by video/tests/record_made_up.py. The answers are Python's.
const head = madeUp.head as unknown as Head;
const rows = madeUp.numbers as unknown as NumberRow[];
const bytes = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer;

async function opened() {
  const loaded: Loaded = {};
  for (const [name, files] of Object.entries(madeUp.files)) {
    const minutes: Record<number, unknown> = {};
    for (const [n, gz] of Object.entries(files))
      minutes[Number(n)] = await unpackPart(name as PartName, bytes(gz), head);
    loaded[name as PartName] = minutes;
  }
  return {
    record: openRecord(head, loaded),
    shifts: loaded.shifts?.[0] as Shift[],
  };
}

type Row = Record<string, unknown[] | null>;
const said = (row: unknown[] | null | undefined) => {
  const [shift, number, color, sure, read, between] = row ?? [];
  return row
    ? { shift, number, color, sure, read, between }
    : {
        shift: null,
        number: null,
        color: null,
        sure: null,
        read: false,
        between: [],
      };
};
const spot = (row: unknown[] | null | undefined) =>
  row ? { x: row[0], y: row[1], off: row[2] } : null;
const nobody = said(null);

describe("whose moment it is", () => {
  it.each([
    ["is what Python answers", rows, answers],
    [
      "is what Python answers for two in one number, and for unsure readings",
      disputed.numbers as unknown as NumberRow[],
      disputed.answers as unknown as typeof answers,
    ],
  ])("%s", async (_, numbers, answers) => {
    const { record, shifts } = await opened();
    const all = carry(record, shifts, numbers);
    for (const row of answers) {
      const { at } = row;
      expect(all.present(at)).toEqual(row.present);
      for (const id of [...shifts.map((s) => s.id), 99]) {
        const of = (row.of as unknown as Row)[id];
        expect(all.of(id, at)).toEqual(said(of));
        if (!of) continue;
        const shown = (row.show as unknown as Row)[id];
        expect(all.path(id, at)).toBe(
          (row.path as unknown as Record<string, number | null>)[id],
        );
        expect(all.show(id, at)).toEqual(
          shown ? { ...spot(shown), as: shown[3] } : null,
        );
        expect(all.himself(id, at)).toEqual(
          spot((row.himself as unknown as Row)[id]),
        );
      }
      for (let id = 1; id <= 12; id++)
        expect(all.at(id, at)).toEqual(said((row.by as unknown as Row)[id]));
    }
  });

  // One path that 9 leaves to 17 at a known moment.
  it("gives nobody the time between two numbers", async () => {
    const { record, shifts } = await opened();
    const all = carry(record, shifts, rows);
    const [nine, seventeen] = rows.filter((r) => r[0] === 1);
    if (!nine || !seventeen) throw new Error("No change in the made-up record");
    expect([nine[1], seventeen[1]]).toEqual([9, 17]);
    expect(nine[6] < madeUp.change && madeUp.change < seventeen[5]).toBe(true);
    for (let m = 50; m <= 690; m++) {
      const { number, sure, between } = all.of(1, m / 10);
      const right = m < madeUp.change ? 9 : 17;
      expect([right, null]).toContain(number);
      if (m > nine[6] && m < seventeen[5]) {
        expect({ number, sure, between }).toEqual({
          ...{ number: null, sure: null, between: [9, 17] },
        });
        expect(all.himself(1, m / 10)).toBeNull();
      }
    }
  });

  // The same number, first in one color and then in the other, is two people.
  it("gives nobody the time between two colors", async () => {
    const { record, shifts } = await opened();
    const all = carry(
      record,
      shifts,
      disputed.numbers as unknown as NumberRow[],
    );
    expect(all.whole(1)).toBeNull();
    for (const [at, color] of [
      [12, 1],
      [60, 6],
    ] as const)
      expect(all.of(1, at)).toMatchObject({ number: 9, color });
    expect(all.of(1, 30)).toMatchObject({ number: null, sure: null });
    expect(all.himself(1, 30)).toBeNull();
  });

  it("lets few sure readings beat many unsure ones", async () => {
    const { record, shifts } = await opened();
    const all = carry(
      record,
      shifts,
      disputed.numbers as unknown as NumberRow[],
    );
    expect([all.whole(2), all.whole(8)]).toEqual([null, 10]);
    for (let m = 0; m <= 350; m++) {
      expect(all.of(8, m / 10).number).toBe(10);
      expect(all.of(2, m / 10)).toMatchObject({ number: null, between: [10] });
    }
  });

  it("puts a number on one player of a side at a time", async () => {
    const { record, shifts } = await opened();
    const twice = rows.map(
      (r): NumberRow => (r[0] === 9 ? [9, 10, 1, 60, 94, 300, 330] : r),
    );
    // Shift 8 has 10 too, and was read more often than shift 2.
    const all = carry(
      record,
      shifts,
      twice.filter((r) => r[0] !== 8),
    );
    for (let m = 0; m <= 460; m++) {
      expect(all.of(8, m / 10).number).toBe(10);
      if (m <= 350)
        expect(all.of(2, m / 10)).toMatchObject({
          number: null,
          between: [10],
        });
    }
  });

  it("lets no number reach a forgotten player", async () => {
    const { record, shifts } = await opened();
    const more: NumberRow[] = rows.map((r) =>
      r[0] === 8 ? [8, null, null, 0, 0, 0, 0] : r,
    );
    const all = carry(record, shifts, more);
    for (let m = 0; m <= 460; m++)
      expect(all.of(8, m / 10)).toEqual({ ...nobody, shift: 8 });
  });

  it("refuses two stretches of a path at one moment", () => {
    const row = (first: number, last: number): NumberRow => [
      1,
      9,
      1,
      5,
      80,
      first,
      last,
    ];
    expect(checkRows([row(10, 20), row(0, 9)]).map((r) => r[5])).toEqual([
      0, 10,
    ]);
    expect(() => checkRows([row(0, 10), row(10, 20)])).toThrow();
    expect(() => checkRows([row(5, 4)])).toThrow();
  });

  it("does not hang on anything below the bar", async () => {
    const { record, shifts } = await opened();
    const other = shifts.map((s) => ({
      ...s,
      sure: s.sure.map(([sure, n]): [number, number] => [
        sure < him ? (sure * 37) % him : sure,
        n,
      ]),
      fill: s.fill.map((f) => ({ ...f, x: f.x.map((_, i) => (i ? 0 : 900)) })),
    }));
    const [before, after] = [shifts, other].map((some) =>
      carry(record, some, rows),
    ) as [Carried, Carried];
    let moved = 0;
    for (let m = 0; m < 700; m++)
      for (const { id } of shifts) {
        expect(after.himself(id, m / 10)).toEqual(before.himself(id, m / 10));
        expect(after.of(id, m / 10).number).toBe(before.of(id, m / 10).number);
        if (after.of(id, m / 10).sure !== before.of(id, m / 10).sure) moved++;
      }
    expect(moved).toBeGreaterThan(30);
  });
});
