// Which number somebody carries, how sure it is, and what may be said of them.
// carry.py gives the same answers. The record holds shifts without numbers; the
// numbers stand in the rows of `hone_paths`, one for each stretch of a path in
// which a number was read. Here the two are put together, and nowhere else.
import { type Fill, maxId, RATE, type Shift, type Side } from "./form";
import type { GameRecord, Known, Spot } from "./judge";

/** How sure the readings of a shift must be together before its number is carried. */
export const enough = 84;
/** From here on a seen moment is right 95 times out of 100. */
export const him = 90;

/**
 * A number read on a stretch of a path, from its first reading to its last.
 * Without a number: a path of somebody who was forgotten. Path 0: the film is done.
 */
export type NumberRow = [
  path: number,
  number: number | null,
  color: number | null,
  reads: number,
  sure: number,
  first: number,
  last: number,
];

/** Whose moment this is. All null: nobody can tell. */
export type Said = {
  shift: number | null;
  number: number | null;
  color: number | null;
  /** 0 to 100, only with a number. */
  sure: number | null;
  /** Read around this very moment, not carried here. */
  read: boolean;
  /** The numbers it lies between: it is nobody's, and both are to be protected. */
  between: number[];
};

/** Times are film time in seconds. The answer is that of the nearest moment. */
export interface Carried {
  /** Whose moment of this path it is. */
  at(path: number, at: number): Said;
  /** The same for a shift, also where no path goes on. */
  of(shift: number, at: number): Said;
  /** The number carried over the whole shift: only then does its own `sure` count. */
  whole(shift: number): number | null;
  path(shift: number, at: number): number | null;
  /** Everybody on the ice. Where nobody saw them: hollow, on the likely way. */
  show(shift: number, at: number): (Spot & { as: Known }) | null;
  /** The shifts on the ice. */
  present(at: number): number[];
  /** Where they were, when one player may be judged on it: seen, and surely them. */
  himself(shift: number, at: number): Spot | null;
}

/** The rows of one shift, or of a path in no shift. One: carried over the whole shift. */
type Worn = { rows: NumberRow[]; one: NumberRow | null };
/** Somebody has this number from first to last. The highest rank keeps it. */
type Claim = {
  rank: [carried: number, reads: number, id: number];
  shift: number | null;
  path: number;
  side: Side;
  first: number;
  last: number;
};

const NOBODY: Worn = { rows: [], one: null };
const nobody = (shift: number | null, between: number[] = []): Said => ({
  ...{ shift, number: null, color: null },
  ...{ sure: null, read: false, between },
});
const moment = (at: number) => Math.floor(at * RATE + 0.5);
const readings = (rows: NumberRow[]) => rows.reduce((sum, r) => sum + r[3], 0);
/** How sure all looks at one number are, 0 to 1: all of them would have to be wrong. */
const together = (rows: NumberRow[]) =>
  1 - rows.reduce((doubt, r) => doubt * (1 - r[4] / 100), 1);
const inside = (first: number, last: number, m: number) =>
  first <= m && m <= last;
const above = (a: Claim, b: Claim) => {
  const i = a.rank.findIndex((n, k) => n !== b.rank[k]);
  return i >= 0 && (a.rank[i] as number) > (b.rank[i] as number);
};

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const some = map.get(key);
  if (some) some.push(value);
  else map.set(key, [value]);
}

/** Spread out only for the shifts that are asked about: few are, and there are thousands. */
function cached<T>(make: (shift: Shift) => T) {
  const had = new Map<number, T>();
  return (shift: Shift) => {
    const out = had.get(shift.id) ?? make(shift);
    had.set(shift.id, out);
    return out;
  };
}

/** Numbers that do not fit the shifts of their record. */
export class NoFit extends Error {
  constructor() {
    super("Not the numbers of a record");
  }
}

/** Sorted. Throws when two stretches of one path share a moment. */
export function checkRows(rows: readonly NumberRow[]): NumberRow[] {
  const out = [...rows].sort((a, b) => a[0] - b[0] || a[5] - b[5]);
  for (const [i, row] of out.entries()) {
    const next = out[i + 1];
    if (row[6] < row[5] || (next?.[0] === row[0] && next[5] <= row[6]))
      throw new NoFit();
  }
  return out;
}

function worn(some: NumberRow[]): Worn {
  if (some.some((r) => r[1] === null)) return NOBODY;
  const rows = [...some].sort((a, b) => a[5] - b[5] || a[0] - b[0]);
  const worn = new Set(rows.map((r) => `${r[1]}/${r[2]}`));
  if (worn.size !== 1 || together(rows) < enough / 100)
    return { rows, one: null };
  return { rows, one: rows.reduce((a, b) => (b[3] > a[3] ? b : a)) };
}

function way({ from, x, y }: Fill) {
  const add = (steps: number[]) => {
    let at = 0;
    return steps.map((step) => {
      at += step;
      return at;
    });
  };
  return { from, x: add(x), y: add(y) };
}

/** The numbers of a record put onto its shifts. Throws on rows out of form. */
export function carry(
  record: GameRecord,
  shifts: readonly Shift[],
  rows: readonly NumberRow[],
): Carried {
  const all = new Map(shifts.map((s) => [s.id, s]));
  const parts = new Map<number, [first: number, last: number, id: number][]>();
  for (const s of shifts)
    for (const [path, first, last] of s.parts)
      push(parts, path, [first, last, s.id]);
  const mine = new Map<number, NumberRow[]>();
  const alone = new Map<number, NumberRow[]>();
  for (const row of checkRows(rows)) {
    const [path, number, , , , from, to] = row;
    if (path === 0) continue;
    const touched = (parts.get(path) ?? []).filter(
      ([first, last]) => number === null || (first <= to && from <= last),
    );
    for (const id of new Set(touched.map((part) => part[2])))
      push(mine, id, row);
    push(alone, path, row);
  }
  const wears = new Map(shifts.map((s) => [s.id, worn(mine.get(s.id) ?? [])]));
  const loose = new Map(
    [...alone].map(([path, some]) => [path, { ...worn(some), one: null }]),
  );
  const sures = cached((s) =>
    s.sure.flatMap(([sure, n]) => new Array<number>(n).fill(sure)),
  );
  const fills = cached((s) => s.fill.map(way));

  const claims = new Map<number | null, Claim[]>();
  for (const s of shifts) {
    const { rows, one } = wears.get(s.id) ?? NOBODY;
    const who = { shift: s.id, path: 0, side: s.side };
    if (one)
      push(claims, one[1], {
        ...{ ...who, rank: [1, readings(rows), -s.id] },
        ...{ first: s.on, last: s.off },
      });
    else
      for (const r of rows)
        push(claims, r[1], {
          ...{ ...who, rank: [0, r[3], -s.id] },
          ...{ first: r[5], last: r[6] },
        });
  }
  for (const [path, { rows }] of loose)
    for (const r of rows)
      push(claims, r[1], {
        ...{ shift: null, path, side: null, rank: [0, r[3], -maxId - path] },
        ...{ first: r[5], last: r[6] },
      });

  /** A number stands on one player of a side at a moment: where it was read most. */
  function taken(
    number: number,
    shift: number | null,
    path: number,
    m: number,
  ) {
    const here = (claims.get(number) ?? []).filter((c) =>
      inside(c.first, c.last, m),
    );
    const own = here
      .filter((c) => c.shift === shift && c.path === path)
      .reduce<Claim | undefined>(
        (a, b) => (a && !above(b, a) ? a : b),
        undefined,
      );
    return (
      !!own &&
      here.some(
        (c) =>
          (c.shift !== shift || c.path !== path) &&
          (c.shift !== null || shift === null) &&
          above(c, own) &&
          (c.side === own.side || !c.side || !own.side),
      )
    );
  }

  function said(
    { rows, one: whole }: Worn,
    shift: Shift | undefined,
    path: number | null,
    m: number,
  ): Said {
    const id = shift?.id ?? null;
    const here = rows.find((r) => r[0] === path && inside(r[5], r[6], m));
    const one = whole ?? here;
    const sure = whole && shift ? sures(shift)[m - shift.on] : here?.[4];
    if (one && one[1] !== null && sure !== undefined)
      return taken(one[1], id, shift ? 0 : (path ?? 0), m)
        ? nobody(id, [one[1]])
        : {
            ...{ shift: id, number: one[1], color: one[2], sure },
            ...{ read: !!here, between: [] },
          };
    const before = rows
      .filter((r) => r[6] < m)
      .reduce<NumberRow | undefined>(
        (a, b) => (a && a[6] >= b[6] ? a : b),
        undefined,
      );
    const after = rows.find((r) => r[5] > m);
    const near = [before?.[1], after?.[1]].filter((n) => typeof n === "number");
    return nobody(
      id,
      [...new Set(near)].sort((a, b) => a - b),
    );
  }

  const carried: Carried = {
    at(path, at) {
      const m = moment(at);
      const part = parts.get(path)?.find(([a, b]) => inside(a, b, m));
      return part
        ? said(wears.get(part[2]) ?? NOBODY, all.get(part[2]), path, m)
        : said(loose.get(path) ?? NOBODY, undefined, path, m);
    },
    of(id, at) {
      const m = moment(at);
      const shift = all.get(id);
      if (!shift || !inside(shift.on, shift.off, m)) return nobody(null);
      return said(wears.get(id) ?? NOBODY, shift, carried.path(id, at), m);
    },
    whole: (id) => wears.get(id)?.one?.[1] ?? null,
    path(id, at) {
      const m = moment(at);
      return (
        all.get(id)?.parts.find(([, a, b]) => inside(a, b, m))?.[0] ?? null
      );
    },
    show(id, at) {
      const path = carried.path(id, at);
      if (path !== null) return record.show(path, at);
      const m = moment(at);
      const shift = all.get(id);
      for (const { from, x, y } of shift ? fills(shift) : []) {
        const i = m - from;
        const [u, v] = [x[i], y[i]];
        if (u === undefined || v === undefined) continue;
        const away = Math.min(i + 1, x.length - i) / RATE;
        const off = Math.min(40, 1.5 + 6 * away);
        return { x: u / 10, y: v / 10, off, as: "hollow" };
      }
      return null;
    },
    present(at) {
      const m = moment(at);
      return shifts.filter((s) => inside(s.on, s.off, m)).map((s) => s.id);
    },
    himself(id, at) {
      const path = carried.path(id, at);
      const { sure } = carried.of(id, at);
      return path === null || sure === null || sure < him
        ? null
        : record.judge(path, at, "him");
    },
  };
  return carried;
}
