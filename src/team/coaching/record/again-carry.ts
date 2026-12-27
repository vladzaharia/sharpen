// A stored film that is read again has other paths. What people said of the old ones, corrections and answers to "Is
// this you?", goes along by where somebody stood, never by a path's id. One that finds no certain place refuses the
// whole film, which keeps its old record: a name on somebody else is worse than an old reading.
import { forgottenIn } from "../forgotten";
import { NoFit, type NumberRow } from "./carry";
import {
  type Head,
  type Loaded,
  MINUTE,
  type PathRow,
  RATE,
  type Shift,
  type Side,
} from "./form";
import { type GameRecord, openRecord, type Spot } from "./judge";
import {
  type Fix,
  fixesOf,
  lay,
  stored,
  type Tap,
  tapsOfFilm,
  UNKNOWN,
  writeNumbers,
} from "./numbers";
import { clipOf } from "./taps";

/** Feet. How far apart two readings may put one person. */
const near = 3;
// With nobody else this close in either reading, no error under `near` can make one person of two.
const clear = 2 * near;

/** Why a film keeps its old record. For the log: it names nobody. */
export type Refusal =
  /** The film is gone, or somebody in it was forgotten. */
  | "gone"
  | "forgotten"
  /** The old record is not the one the corrections were made on, or the new one is not in form. */
  | "old"
  | "form"
  /** Another length, or a minute without its places. */
  | "clock"
  | "places"
  /** At that moment: not seen, nobody there, or more than one. */
  | "unseen"
  | "nobody"
  | "crowd"
  /** Another side or kind, or not known. */
  | "side"
  | "kind"
  /** No number was read there, or the path is in no shift. */
  | "unread"
  | "shiftless"
  /** They go different ways, or a part of it is now somebody else's, or somebody else's is now a part of it. */
  | "parted"
  | "cut"
  | "joined"
  /** Two that were apart fall on one. */
  | "twice";

class Refused extends Error {
  constructor(readonly why: Refusal) {
    super(why);
  }
}

type Part = Shift["parts"][number];
/** A record opened for this, with its places of every minute. */
export type Reading = {
  head: Head;
  record: GameRecord;
  minutes: ReadonlySet<number>;
  paths: PathRow[];
  shifts: Shift[];
};

/** Before the transaction: it is the slow half. Throws on parts out of form. */
export const openReading = (head: Head, parts: Loaded): Reading => ({
  ...{ head, record: openRecord(head, parts) },
  minutes: new Set(Object.keys(parts.places ?? {}).map(Number)),
  paths: (parts.paths?.[0] ?? []) as PathRow[],
  shifts: (parts.shifts?.[0] ?? []) as Shift[],
});

const inside = ([, first, last]: Part, m: number) => first <= m && m <= last;
const partOf = (row: NumberRow): Part => [row[0], row[5], row[6]];
const rowAt = (rows: readonly NumberRow[], path: number, m: number) =>
  rows.find((row) => row[0] === path && inside(partOf(row), m));
const shiftAt = ({ shifts }: Reading, path: number, m: number) =>
  shifts.find((s) => s.parts.some((p) => p[0] === path && inside(p, m)));
const feet = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);

/** Where a path was seen. */
function seen({ record, minutes }: Reading, path: number, m: number) {
  if (!minutes.has(Math.floor(m / MINUTE))) throw new Refused("places");
  return record.judge(path, m / RATE, "other");
}
/** Everybody around a place, also where they were only guessed. */
const around = ({ record }: Reading, spot: Spot, m: number) =>
  record.present(m / RATE).ids.filter((id) => {
    const other = record.show(id, m / RATE);
    return other && feet(other, spot) <= clear;
  });

/** The one path of the other reading that stands where this one does, or why there is none. */
function find(
  from: Reading,
  path: number,
  m: number,
  to: Reading,
): number | Refusal {
  const here = seen(from, path, m);
  if (!here) return "unseen";
  if (around(from, here, m).length !== 1) return "crowd";
  const [one, ...more] = around(to, here, m);
  if (one === undefined) return "nobody";
  if (more.length) return "crowd";
  const there = seen(to, one, m);
  if (!there) return "unseen";
  return feet(here, there) <= near ? one : "nobody";
}

/** Each moment of these stretches at which that one is certain. */
function* follow(from: Reading, parts: readonly Part[], to: Reading) {
  for (const [path, first, last] of parts)
    for (let m = first; m <= last; m++) {
      const one = find(from, path, m, to);
      if (typeof one === "number") yield [one, m] as const;
    }
}

/** Nobody is in two places at once: wherever both were seen, they stand together. */
function together(
  old: Reading,
  before: readonly Part[],
  now: Reading,
  after: readonly Part[],
) {
  for (const [path, first, last] of before)
    for (const [other, from, to] of after)
      for (let m = Math.max(first, from); m <= Math.min(last, to); m++) {
        const [a, b] = [seen(old, path, m), seen(now, other, m)];
        if (a && b && feet(a, b) > clear) throw new Refused("parted");
      }
}

/** By color: "a" of one reading may be "b" of the other. Not known, or the same on both sides, is no side. */
function sameSide(old: Reading, was: Side, now: Reading, is: Side) {
  const color = ({ head: { sides } }: Reading, side: Side) =>
    side && sides.a !== sides.b ? sides[side] : null;
  const one = color(old, was);
  if (one === null || one !== color(now, is)) throw new Refused("side");
}

function moveFix(
  fix: Fix,
  { old, now, was, rows, fixes }: Saying & { rows: NumberRow[] },
): Fix {
  const { path, moment } = fix;
  const stretch = was.find((r) => r[0] === path && r[5] === fix.first);
  if (!stretch || stretch[1] === null || !inside(partOf(stretch), moment))
    throw new Refused("old");
  const one = find(old, path, moment, now);
  if (typeof one !== "number") throw new Refused(one);
  const side = ({ paths }: Reading, id: number) =>
    paths.find((p) => p[0] === id)?.[3] ?? null;
  sameSide(old, side(old, path), now, side(now, one));
  const row = rowAt(rows, one, moment);
  if (!row) throw new Refused("unread");
  if (row[2] !== stretch[2]) throw new Refused("side");
  const [before, after] = [partOf(stretch), partOf(row)];
  together(old, [before], now, [after]);
  // The correction speaks for the whole stretch and for nothing else.
  const meant = fix.number ?? UNKNOWN;
  for (const [other, m] of follow(old, [before], now)) {
    if (inside(after, m)) {
      if (other !== one) throw new Refused("parted");
      continue;
    }
    const there = rowAt(rows, other, m);
    if (there && there[1] !== meant) throw new Refused("cut");
  }
  const counted = lay(was, fixes);
  for (const [other, m] of follow(now, [after], old)) {
    if (inside(before, m)) {
      if (other !== path) throw new Refused("parted");
      continue;
    }
    const there = rowAt(counted, other, m);
    if (there && there[1] !== meant) throw new Refused("joined");
  }
  return { ...fix, path: one, first: row[5] };
}

/** An answer is about a whole shift. What its player saw was the clip: any clear moment of that will do. */
function moveTap(tap: Tap, { old, now }: Saying): Tap {
  const shift = old.shifts.find((s) =>
    s.parts.some(([path, first]) => path === tap.path && first === tap.first),
  );
  if (!shift) throw new Refused("old");
  const clip = clipOf(shift);
  const [first] = follow(old, [clip], now);
  if (!first) {
    const why = find(old, clip[0], Math.floor((clip[1] + clip[2]) / 2), now);
    throw new Refused(why as Refusal);
  }
  const one = shiftAt(now, ...first);
  if (!one) throw new Refused("shiftless");
  sameSide(old, shift.side, now, one.side);
  if (one.kind !== shift.kind) throw new Refused("kind");
  together(old, shift.parts, now, one.parts);
  const only = (
    from: Reading,
    { parts }: Shift,
    to: Reading,
    its: Shift,
    why: Refusal,
  ) => {
    for (const [path, m] of follow(from, parts, to))
      if ((shiftAt(to, path, m) ?? its) !== its) throw new Refused(why);
  };
  only(old, shift, now, one, "cut");
  only(now, one, old, shift, "joined");
  const [path, start] = one.parts[0] as Part;
  return { ...tap, path, first: start };
}

type Saying = {
  old: Reading;
  now: Reading;
  /** The numbers as they were read, without the corrections. */
  was: readonly NumberRow[];
  rows: readonly NumberRow[];
  fixes: readonly Fix[];
  taps: readonly Tap[];
};
export type CarriedOver = { fixes: Fix[]; taps: Tap[] };

/** The same corrections and answers on the new paths, every one of them, or why not. */
export function carryOver(all: Saying): CarriedOver | { refused: Refusal } {
  try {
    const { old, now } = all;
    // Every moment here is one of the film's. Under a tenth of a second it is the same one.
    if (Math.abs(old.head.seconds - now.head.seconds) * RATE >= 1)
      throw new Refused("clock");
    const rows = all.rows.filter((r) => r[0] !== 0 && r[1] !== null);
    const fixes = all.fixes.map((fix) => moveFix(fix, { ...all, rows }));
    const taps = all.taps.map((tap) => moveTap(tap, all));
    const keys = [
      ...fixes.map((f) => `${f.path}/${f.first}`),
      ...taps.map((t) => `${t.path}/${t.first}/${t.person_id}`),
    ];
    if (new Set(keys).size < keys.length) throw new Refused("twice");
    return { fixes, taps };
  } catch (error) {
    if (error instanceof Refused) return { refused: error.why };
    throw error;
  }
}

/**
 * Puts the numbers of a new reading in the place of the old, with everything people said. All that is written for it is
 * written here, inside the caller's transaction, and by what is stored at that moment: a correction made while the film
 * was read counts. Refused: nothing was written.
 */
export function switchNumbers(
  sql: SqlStorage,
  team: string,
  film: string,
  old: Reading,
  now: Reading,
  rows: readonly NumberRow[],
): { ok: true } | { refused: Refusal } {
  const before = stored(sql, team, film);
  if (!before) return { refused: "gone" };
  // A closed path does not say whose it was, so nobody could close it in the new record.
  if (forgottenIn(sql, team, film).length) return { refused: "forgotten" };
  const parts = old.shifts.flatMap((s) => s.parts.map((p) => [s.id, ...p]));
  if (JSON.stringify(parts) !== JSON.stringify(before.parts))
    return { refused: "old" };
  const carried = carryOver({
    ...{ old, now, was: before.rows, rows },
    fixes: fixesOf(sql, team, film),
    taps: tapsOfFilm(sql, team, film),
  });
  if ("refused" in carried) return carried;
  try {
    return writeNumbers(sql, team, film, rows, now, carried)
      ? { ok: true }
      : { refused: "gone" };
  } catch (error) {
    // Thrown before anything is written.
    if (error instanceof NoFit) return { refused: "form" };
    throw error;
  }
}
