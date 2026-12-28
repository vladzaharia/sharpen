// A stored film that is read again has other paths. What people said of the old ones, corrections and answers to "Is
// this you?", goes along by where somebody stood, never by a path's id. A number is worn a whole shift and an answer is
// about one, so it is the shift that has to be the same person's. One without a certain place waits, with where that
// person stood: it shows nowhere, and the next reading may have a place for it. A name on somebody else is worse.
import { forgottenIn } from "../forgotten";
import { validColor } from "../replay-print";
import { recording } from "../storage";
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
  type Stood,
  stored,
  type Tap,
  tapsOfFilm,
  UNKNOWN,
  waitingOf,
  writeNumbers,
} from "./numbers";

/** Feet. How far apart two readings may put one person. */
const near = 3;
// With nobody else this close in either reading, no error under `near` can make one person of two.
const clear = 2 * near;
// Shifts are compared every 0.4 seconds: people are looked for every second tenth.
const step = 4;
/**
 * How many of these moments two readings of one person agree at the least: about three seconds. Two people can pass for
 * one at a moment, where each reading missed the other of them; skating on, they part. Besides, the two stand together
 * for half of the longer shift, so nobody else can have as good a claim to it, and no short piece names a long shift.
 */
const enough = 8;
/**
 * One moment, for which nothing is named or answered: tenths of a second on either side in which its person is looked
 * for, how many looks they need there at the least, and how much later than the old reading a new one may see them.
 */
const about = 40;
const looks = 4;
const late = 10;

/** Why something waits, or a film keeps its old record. For the log: it names nobody. */
export type Refusal =
  /** The film is gone, or somebody in it was forgotten. */
  | "gone"
  | "forgotten"
  /** The old record is not the one the corrections were made on, or the new one is not in form. */
  | "old"
  | "form"
  /** Another length or start, or a minute without its places. */
  | "clock"
  | "places"
  /** Too much of what people said would wait. */
  | "many"
  /** Not seen, nobody there, or more than one, nearly all the time. */
  | "unseen"
  | "nobody"
  | "crowd"
  /** Together for too short a time. */
  | "brief"
  /** Another side or kind, or not known. */
  | "side"
  | "kind"
  /** No number was read there, or neither the one that was put right nor the one meant. Or it is in no one shift. */
  | "unread"
  | "third"
  | "shiftless"
  /** They go different ways, or a part of it is now somebody else's, or somebody else's is now a part of it. */
  | "parted"
  | "cut"
  | "joined"
  /** Two that were apart fall on one. */
  | "twice";

class Refused extends Error {
  readonly why: Refusal;
  constructor(why: Refusal) {
    super(why);
    this.why = why;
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
  /** Everybody at a moment, also where they were only guessed. */
  all(m: number): readonly (readonly [path: number, spot: Spot])[];
};

/** Before the transaction: it is the slow half. Throws on parts out of form. */
export function openReading(head: Head, parts: Loaded): Reading {
  const record = openRecord(head, parts);
  const moments = new Map<number, (readonly [number, Spot])[]>();
  return {
    ...{ head, record },
    minutes: new Set(Object.keys(parts.places ?? {}).map(Number)),
    paths: (parts.paths?.[0] ?? []) as PathRow[],
    shifts: (parts.shifts?.[0] ?? []) as Shift[],
    all(m) {
      const known = moments.get(m);
      if (known) return known;
      const all = record.present(m / RATE).ids.flatMap((id) => {
        const spot = record.show(id, m / RATE);
        return spot ? [[id, spot] as const] : [];
      });
      moments.set(m, all);
      return all;
    },
  };
}

/** One without its places, for what asks for none of them. They are nearly all of its size. */
export const withoutPlaces = ({ head, minutes, paths, shifts }: Reading) => ({
  ...openReading(head, {}),
  ...{ minutes, paths, shifts },
});

const during = (first: number, last: number, m: number) =>
  first <= m && m <= last;
const rowAt = (rows: readonly NumberRow[], path: number, m: number) =>
  rows.find((row) => row[0] === path && during(row[5], row[6], m));
const byPath = new WeakMap<Shift[], Map<number, Set<Shift>>>();
/** The shifts with a part on this path. Kept, since an hour has thousands of rows and every correction asks for all. */
function shiftsOn({ shifts }: Reading, path: number) {
  let on = byPath.get(shifts);
  if (!on) {
    on = new Map();
    for (const shift of shifts)
      for (const [p] of shift.parts)
        on.set(p, (on.get(p) ?? new Set()).add(shift));
    byPath.set(shifts, on);
  }
  return [...(on.get(path) ?? [])];
}
const shiftAt = (reading: Reading, path: number, m: number) =>
  shiftsOn(reading, path).find((s) =>
    s.parts.some((p) => p[0] === path && during(p[1], p[2], m)),
  );
/** The shifts that wear a row's number. */
const wearing = (reading: Reading, row: NumberRow) =>
  shiftsOn(reading, row[0]).filter((s) =>
    s.parts.some(([p, a, b]) => p === row[0] && a <= row[6] && row[5] <= b),
  );
type Place = Pick<Spot, "x" | "y">;
const feet = (a: Place, b: Place) => Math.hypot(a.x - b.x, a.y - b.y);
const seen = ({ record }: Reading, path: number, m: number) =>
  record.judge(path, m / RATE, "other");
const around = (reading: Reading, spot: Place, m: number) =>
  reading.all(m).filter(([, other]) => feet(other, spot) <= clear);

function* moments(parts: readonly Part[]) {
  for (const [path, first, last] of parts)
    for (let m = Math.ceil(first / step) * step; m <= last; m += step)
      yield [path, m] as const;
}

/** Where somebody was seen in these stretches, and whether nobody else was near. */
const stood = (from: Reading, parts: readonly Part[]): Stood["at"] =>
  [...moments(parts)].flatMap(([path, m]) => {
    const spot = seen(from, path, m);
    const tenths = (v: number) => Math.round(v * 10) / 10;
    return spot
      ? [
          [
            ...([m, tenths(spot.x), tenths(spot.y)] as const),
            +(around(from, spot, m).length === 1),
          ] as const,
        ]
      : [];
  });

/** The one path that stands where somebody stood alone, or why there is none. */
function find(to: Reading, m: number, here: Place): number | Refusal {
  const [one, ...more] = around(to, here, m);
  if (!one) return "nobody";
  if (more.length) return "crowd";
  const there = seen(to, one[0], m);
  if (!there) return "unseen";
  return feet(here, there) <= near ? one[0] : "nobody";
}

/** By color: "a" of one reading may be "b" of the other. Not known, or the same on both sides, is no side. */
const colorOf = ({ head: { sides } }: Reading, side: Side) =>
  side && sides.a !== sides.b ? sides[side] : null;
/** The color of a side and that of the other one. */
const colorsOf = (reading: Reading, side: Side) => ({
  color: colorOf(reading, side),
  other: colorOf(reading, side && (side === "a" ? "b" : "a")),
});

/**
 * What the side somebody was on goes by in a new reading. A league game's team may have lost its color's name for a
 * neutral code since. It is the same team only where the other side has kept its color; with both changed nobody can say.
 */
function sideNow({ color, other }: Stood, { head: { sides } }: Reading) {
  const { a, b } = sides;
  if (color === null || color === a || color === b) return color;
  if (typeof other !== "number" || (other !== a && other !== b)) return color;
  const left = other === a ? b : a;
  return left === null || validColor(left) ? color : left;
}

type From = { reading: Reading; shift: Shift };
/** The shift of the same person, and each moment at which that is certain. Without `old`, by what was kept of it. */
function place(was: Stood, now: Reading, old?: From) {
  const hits: [path: number, m: number][] = [];
  const why = new Map<Refusal, number>();
  for (const [m, x, y, alone] of was.at) {
    const one = alone ? find(now, m, { x, y }) : "crowd";
    if (typeof one === "number") hits.push([one, m]);
    else why.set(one, (why.get(one) ?? 0) + 1);
  }
  if (hits.length < enough) {
    const [most] = [...why].sort((a, b) => b[1] - a[1]);
    throw new Refused(most?.[0] ?? (was.at.length ? "brief" : "unseen"));
  }
  const on = hits.map(([path, m]) => shiftAt(now, path, m));
  const [shift, ...more] = new Set(on);
  if (more.length) throw new Refused("cut");
  if (!shift) throw new Refused("shiftless");
  const color = colorOf(now, shift.side);
  if (color === null || color !== sideNow(was, now)) throw new Refused("side");
  if (shift.kind !== was.kind) throw new Refused("kind");

  const is = stood(now, shift.parts);
  const before = new Map(was.at.map(([m, x, y]) => [m, { x, y }]));
  let [together, without] = [0, 0];
  for (const [m, x, y, alone] of is) {
    const here = before.get(m);
    const far = here ? feet(here, { x, y }) : 0;
    if (far > clear) throw new Refused("parted");
    if (!here) without++;
    else if (far <= near) together++;
    const one = old && alone ? find(old.reading, m, { x, y }) : undefined;
    // Somebody else, whether in a shift or in none.
    if (
      old &&
      typeof one === "number" &&
      shiftAt(old.reading, one, m) !== old.shift
    )
      throw new Refused("joined");
  }
  if (2 * together < Math.max(was.at.length, is.length))
    throw new Refused("brief");
  // The old reading may have missed who was there then.
  if (without >= enough) throw new Refused("joined");
  return { shift, hits };
}

/**
 * What finds the person on this path at one moment in another reading: where they are from then on, and where they
 * stood alone around it. Only their own shift is looked at, since the same path may be nobody's before it. Where a
 * crowd stands, as at a door, it is the nearest looks along the shift.
 */
export function tellMoment(old: Reading, path: number, at: number) {
  // A shift may begin before its first part, unseen as yet.
  const shift =
    shiftAt(old, path, at) ??
    shiftsOn(old, path).find((s) => s.on === at && s.parts[0]?.[0] === path);
  const part = shift?.parts.find((p) => p[0] === path && at <= p[2]);
  const start = Math.max(at, part?.[1] ?? at);
  const last = Math.min(start + late, part?.[2] ?? Number.POSITIVE_INFINITY);
  const here: [m: number, spot: Place][] = [];
  for (let m = start; m <= last; m++) {
    const spot = seen(old, path, m);
    if (spot) here.push([m, spot]);
  }
  const away = (m: number) => Math.abs(m - start);
  const parts = shift?.parts ?? [
    [path, Math.max(0, start - about), start + about] as const,
  ];
  const was: Stood["at"][number][] = [];
  for (const [p, m] of [...moments(parts)].sort(
    (a, b) => away(a[1]) - away(b[1]),
  )) {
    if (away(m) > about && was.length >= looks) break;
    was.push(...stood(old, [[p, m, m]]).filter((one) => one[3]));
  }
  return { here, was };
}

/**
 * The one path that is theirs, and the first tenth from that moment on at which both readings see them on it. Nothing:
 * none for certain, or more than one.
 */
export function placeMoment(
  { here, was }: ReturnType<typeof tellMoment>,
  now: Reading,
) {
  // The shift itself, not its number, which may be a path's as well.
  const whose = (path: number, m: number) => shiftAt(now, path, m) ?? path;
  const hits = was.flatMap(([m, x, y]) => {
    const one = find(now, m, { x, y });
    return typeof one === "number" ? whose(one, m) : [];
  });
  const [who, ...others] = new Set(hits);
  if (hits.length < Math.max(looks, was.length / 2) || others.length) return;
  for (const [at, spot] of here) {
    const [path, ...more] = now.all(at).flatMap(([one]) => {
      const there = whose(one, at) === who && seen(now, one, at);
      return there && feet(spot, there) <= near ? one : [];
    });
    if (path !== undefined && !more.length)
      return { at, path, shift: shiftAt(now, path, at)?.id ?? null };
  }
}

type Told<T> = T & { stood: Stood };
type Entry<T> = { entry: Told<T>; fresh: boolean; old?: From };

/** A correction with all that finds its person in another reading. */
function tellFix(fix: Fix, { old, was, counted }: Saying): Entry<Fix> {
  if (fix.stood) return { entry: fix as Told<Fix>, fresh: false };
  const row = was.find((r) => r[0] === fix.path && r[5] === fix.first);
  if (!row || row[1] === null) throw new Refused("old");
  const wearers = wearing(old, row);
  const shift = wearers.length === 1 ? wearers[0] : undefined;
  const worn = was.flatMap((r, i): NonNullable<Stood["said"]>["worn"] => {
    const now = counted[i]?.[1];
    return shift &&
      r !== row &&
      typeof r[1] === "number" &&
      typeof now === "number" &&
      wearing(old, r).includes(shift)
      ? [[r[1], now, r[5], r[6]]]
      : [];
  });
  const entry = {
    ...fix,
    stood: {
      // In no shift, or in two, nobody can say whose number it is. Where it stood is known.
      ...colorsOf(old, shift?.side ?? null),
      kind: shift?.kind ?? "",
      at: stood(old, shift?.parts ?? [[row[0], row[5], row[6]]]),
      said: {
        number: row[1],
        color: row[2],
        first: row[5],
        last: row[6],
        worn,
      },
    },
  };
  return { entry, fresh: true, ...(shift && { old: { reading: old, shift } }) };
}

function moveFix({ entry, old }: Entry<Fix>, { now, rows }: Saying): Fix {
  const { stood: was, ...fix } = entry;
  const { said } = was;
  if (!said || !was.kind) throw new Refused("shiftless");
  const { shift, hits } = place(was, now, old);
  const meant = fix.number ?? UNKNOWN;
  const off = (m: number) => Math.abs(m - fix.moment);
  const there = hits
    .filter(([, m]) => during(said.first, said.last, m))
    .sort((a, b) => off(a[1]) - off(b[1]))
    .flatMap(([path, m]) => {
      const row = rowAt(rows, path, m);
      return row ? [{ row, m }] : [];
    });
  const [first] = there;
  if (!first) throw new Refused("unread");
  const { row } = first;
  if (row[1] !== said.number && row[1] !== meant) throw new Refused("third");
  const color = said.color === was.color ? sideNow(was, now) : said.color;
  if (row[2] !== color) throw new Refused("side");
  if (wearing(now, row).length > 1) throw new Refused("joined");
  // The correction speaks for the whole stretch and for nothing else.
  const again = rows.filter(
    (r) => r !== row && r[1] === said.number && wearing(now, r).includes(shift),
  );
  if (
    there.some((t) => t.row !== row && t.row[1] !== meant) ||
    again.length > said.worn.filter(([read]) => read === said.number).length
  )
    throw new Refused("cut");
  if (
    said.worn.some(
      ([, counted, from, to]) =>
        counted !== meant && from <= row[6] && row[5] <= to,
    )
  )
    throw new Refused("joined");
  const moment = during(row[5], row[6], fix.moment) ? fix.moment : first.m;
  return { ...fix, path: row[0], first: row[5], moment };
}

function tellTap(tap: Tap, { old }: Saying): Entry<Tap> {
  if (tap.stood) return { entry: tap as Told<Tap>, fresh: false };
  const shift = old.shifts.find((s) =>
    s.parts.some(([path, first]) => path === tap.path && first === tap.first),
  );
  if (!shift) throw new Refused("old");
  const [colors, at] = [colorsOf(old, shift.side), stood(old, shift.parts)];
  return {
    entry: { ...tap, stood: { ...colors, kind: shift.kind, at } },
    ...{ fresh: true, old: { reading: old, shift } },
  };
}

function moveTap({ entry, old }: Entry<Tap>, { now }: Saying): Tap {
  const { stood: was, ...tap } = entry;
  const [path, first] = place(was, now, old).shift.parts[0] as Part;
  return { ...tap, path, first };
}

/** At how many moments these stretches are where somebody stood, or only where nobody stands nearer. */
function beside({ at }: Stood, now: Reading) {
  const close = new Map<number, (readonly [m: number, nearest: boolean])[]>();
  for (const [m, x, y] of at) {
    const spots = now.all(m).map(([p, s]) => [p, feet({ x, y }, s)] as const);
    const least = Math.min(...spots.map(([, far]) => far));
    for (const [p, far] of spots)
      if (far <= near)
        close.set(p, [...(close.get(p) ?? []), [m, far === least]]);
  }
  return (parts: readonly Part[], anybody: boolean) =>
    parts.flatMap(([p, a, b]) =>
      (close.get(p) ?? []).filter(
        ([m, nearest]) => during(a, b, m) && (anybody || nearest),
      ),
    ).length;
}
/** At fewer moments than this it is somebody who came by. */
const enoughOf = ({ at }: Stood) =>
  Math.min(enough, Math.max(1, at.length / 2));

/**
 * While a correction waits, no number but the one meant is told where that person may stand: the wrong one would be back,
 * or a third in its place. "Can't tell" stands there instead, in the list of whoever puts numbers right.
 */
function marksFor(fix: Told<Fix>, { now, rows }: Saying): Fix[] {
  const { at, color: side, said } = fix.stood;
  const { a: one, b: two } = now.head.sides;
  const count = beside(fix.stood, now);
  return rows.flatMap((row) => {
    const [path, number, color, , , first, last] = row;
    if (!said || number === UNKNOWN || number === (fix.number ?? UNKNOWN))
      return [];
    // They may be one team where its side was not known: what was read then is that person's own cloth. Or where one of
    // the two is a neutral code, and no side has the first any more.
    const maybe =
      side === null ||
      (![one, two].includes(said.color) &&
        !(validColor(said.color) && validColor(color)));
    const wrong =
      number === said.number &&
      (color === null || said.color === null || color === said.color || maybe);
    const worn = wearing(now, row).flatMap((s) => s.parts);
    const parts: Part[] = worn.length ? worn : [[path, first, last]];
    // Any other number may be that of somebody who only came by: whoever stands nearest counts.
    const together = count(parts, wrong);
    if (together < enoughOf(fix.stood)) return [];
    const long = [...moments(parts)].length;
    if (!wrong && 2 * together < Math.min(at.length, long)) return [];
    const moment = Math.min(Math.max(fix.moment, first), last);
    const { by, at: when } = fix;
    // Where it is mostly somebody else's shift, what is said there is no answer to this one.
    const of = 2 * together > long ? fix.path : 0;
    return [{ path, first, moment, number: null, by, at: when, of }];
  });
}

/**
 * While a "Not me" waits, a shift that may be the one it is about would count for that player again. Their own "Not me"
 * stands there too. Like every answer it is theirs alone: nobody sees it, and no number changes.
 */
function denials(tap: Told<Tap>, { now, rows, wears = [] }: Saying): Tap[] {
  const { stood: was, ...said } = tap;
  if (said.answer === "me") return [];
  const count = beside(was, now);
  const worn = wears.filter(([who]) => who === tap.person_id).map(([, n]) => n);
  // It would count by their number, so there somebody may have stood nearer. But not for a moment only: they may have
  // passed that skater on a shift of their own.
  const theirs = new Set(
    rows.flatMap((r) => (worn.includes(r[1] as number) ? wearing(now, r) : [])),
  );
  return now.shifts.flatMap((shift) => {
    const { parts } = shift;
    const together = count(parts, theirs.has(shift));
    const long = [...moments(parts)].length;
    if (
      together < enoughOf(was) ||
      2 * together < Math.min(was.at.length, long)
    )
      return [];
    const [path, first] = parts[0] as Part;
    return [{ ...said, path, first, of: tap.path }];
  });
}

type Given = {
  old: Reading;
  now: Reading;
  /** A game against another team. */
  league?: boolean;
  /** The numbers as they were read, without the corrections. */
  was: readonly NumberRow[];
  rows: readonly NumberRow[];
  /** Those that wait since an earlier reading bring where they stood. */
  fixes: readonly Fix[];
  taps: readonly Tap[];
  /** Everybody's own number in the film. */
  wears?: readonly (readonly [person: string, number: number])[];
};
/** `counted`: the numbers of the old record with the corrections. */
type Saying = Given & { counted: readonly NumberRow[] };
export type CarriedOver = {
  fixes: Fix[];
  taps: Tap[];
  /** Everything without a certain place, and why. Nothing is ever dropped. */
  waiting: { fixes: Told<Fix>[]; taps: Told<Tap>[] };
  why: Refusal[];
};
type Refusing = { refused: Refusal; why?: Refusal[] };

/** Each of them moved, or waiting. Of two that fall on one, the later word stands if they say the same. */
function settle<T extends Fix | Tap>(
  entries: readonly Entry<T>[],
  move: (entry: Entry<T>) => T,
  key: (moved: T) => string,
  says: (moved: T) => unknown,
) {
  type Placed = { from: Entry<T>; to: T };
  const on = new Map<string, Placed[]>();
  const waiting: Told<T>[] = [];
  const why: Refusal[] = [];
  let lost = 0;
  const wait = ({ entry, fresh }: Entry<T>, reason: Refusal) => {
    // Below zero, where no path is.
    waiting.push({ ...entry, path: -1 - waiting.length } as Told<T>);
    why.push(reason);
    if (fresh) lost++;
  };
  for (const from of entries)
    try {
      const to = move(from);
      on.set(key(to), [...(on.get(key(to)) ?? []), { from, to }]);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      wait(from, error.why);
    }
  const moved: T[] = [];
  for (const some of on.values()) {
    // What stood until now goes before what has waited: it was said later, and of this very stretch.
    const [first, ...rest] = some.sort(
      (a, b) => +b.from.fresh - +a.from.fresh || b.to.at - a.to.at,
    ) as [Placed, ...Placed[]];
    const against = rest.some(
      ({ from, to }) =>
        from.fresh === first.from.fresh && says(to) !== says(first.to),
    );
    if (against) wait(first.from, "twice");
    else moved.push(first.to);
    for (const { from } of rest) wait(from, "twice");
  }
  return { moved, waiting, why, lost };
}

/** Whether both readings begin at one moment: people stand where they stood, and nowhere better earlier or later. */
function sameStart(old: Reading, now: Reading) {
  const last = Math.floor(old.head.seconds * RATE) - 1;
  const every = Math.max(step, Math.floor(last / 200 / step) * step);
  const met = (late: number) => {
    let [all, some] = [0, 0];
    for (let m = 40; m + 40 <= last; m += every) {
      const [here, there] = [old.all(m), now.all(m + late)];
      all += Math.min(here.length, there.length);
      for (const [, spot] of here)
        if (there.some(([, other]) => feet(other, spot) <= near)) some++;
    }
    return all ? some / all : 0;
  };
  const here = met(0);
  // Two readings of one start differ by a little everywhere. Another start is better by far.
  return ![-40, -20, -10, 10, 20, 40].some((late) => met(late) > here + 0.1);
}

/** The same corrections and answers on the new paths, or why the film keeps its old record. */
export function carryOver(given: Given): CarriedOver | Refusing {
  try {
    const { old, now } = given;
    // Every moment here is one of the film's. Under a tenth of a second it is the same one.
    if (Math.abs(old.head.seconds - now.head.seconds) * RATE >= 1)
      throw new Refused("clock");
    for (const { head, minutes } of [old, now])
      for (let n = 0; n * MINUTE < head.seconds * RATE; n++)
        if (!minutes.has(n)) throw new Refused("places");
    const count = given.fixes.length + given.taps.length;
    if (count && !sameStart(old, now)) throw new Refused("clock");
    const rows = given.rows.filter((r) => r[0] !== 0 && r[1] !== null);
    const all = { ...given, rows, counted: lay(given.was, given.fixes) };
    const fixes = settle(
      all.fixes.map((fix) => tellFix(fix, all)),
      (entry) => moveFix(entry, all),
      (f) => `${f.path}/${f.first}`,
      (f) => f.number,
    );
    const taps = settle(
      all.taps.map((tap) => tellTap(tap, all)),
      (entry) => moveTap(entry, all),
      (t) => `${t.path}/${t.first}/${t.person_id}`,
      (t) => t.answer,
    );
    const why = [...fixes.why, ...taps.why];
    // What has waited does not hold a film back by itself, but it counts, or a quarter would be lost each time.
    // Without sides nothing has a certain place, ever. A league game has two, so that is no reason to keep its record.
    const { a, b } = old.head.sides;
    const bare = given.league && a === null && b === null;
    const lost = bare ? 0 : fixes.lost + taps.lost;
    if (lost && why.length > 1 && why.length * 4 > count)
      return { refused: "many", why };
    const placed = new Map<string, Fix>();
    for (const fix of [
      ...fixes.waiting.flatMap((fix) => marksFor(fix, all)),
      ...fixes.moved,
    ])
      placed.set(`${fix.path}/${fix.first}`, fix);
    const answered = new Map<string, Tap>();
    for (const tap of [
      ...taps.waiting.flatMap((tap) => denials(tap, all)),
      ...taps.moved,
    ])
      answered.set(`${tap.path}/${tap.first}/${tap.person_id}`, tap);
    return {
      ...{ fixes: [...placed.values()], taps: [...answered.values()], why },
      waiting: { fixes: fixes.waiting, taps: taps.waiting },
    };
  } catch (error) {
    if (error instanceof Refused) return { refused: error.why };
    throw error;
  }
}

/** Whether nobody corrected or answered anything in a film. */
export function unsaid(sql: SqlStorage, team: string, film: string) {
  const { fixes, taps } = waitingOf(sql, team, film);
  return ![
    fixes,
    taps,
    fixesOf(sql, team, film),
    tapsOfFilm(sql, team, film),
  ].flat().length;
}

/** Without the color, which another reading may name differently. */
const wearsIn = (sql: SqlStorage, team: string, film: string) => [
  ...sql
    .exec(
      `SELECT n.person_id,n.number FROM hone_path_films f JOIN hone_numbers n ON n.job=f.job
          WHERE f.team_id=?1 AND f.film=?2
        UNION SELECT l.person_id,l.number FROM hone_path_films f
          JOIN hone_scrimmages s ON s.team_id=f.team_id AND ${recording("s")}=f.recording
          JOIN hone_scrimmage_links l ON l.team_id=s.team_id AND l.local_date=s.local_date
          WHERE f.team_id=?1 AND f.film=?2`,
      team,
      film,
    )
    .raw<[string, number]>(),
];

/**
 * Puts the numbers of a new reading in the place of the old, with everything people said. All that is written for it is
 * written here, inside the caller's transaction, and by what is stored at that moment: a correction made while the film
 * was read counts. Refused: nothing was written. `waiting` says why each of those without a place has none.
 */
export function switchNumbers(
  sql: SqlStorage,
  team: string,
  film: string,
  old: Reading,
  now: Reading,
  rows: readonly NumberRow[],
): { ok: true; waiting: Refusal[] } | Refusing {
  const before = stored(sql, team, film);
  if (!before) return { refused: "gone" };
  // A closed path does not say whose it was, so nobody could close it in the new record.
  if (forgottenIn(sql, team, film).length) return { refused: "forgotten" };
  const parts = old.shifts.flatMap((s) => s.parts.map((p) => [s.id, ...p]));
  if (JSON.stringify(parts) !== JSON.stringify(before.parts))
    return { refused: "old" };
  const waiting = waitingOf(sql, team, film);
  const [league] = sql
    .exec(
      `SELECT 1 FROM hone_path_films f JOIN hone_jobs j ON j.id=f.job AND j.team_id=f.team_id
        WHERE f.team_id=? AND f.film=? AND j.kind IN ('game','playoff')`,
      team,
      film,
    )
    .toArray();
  const carried = carryOver({
    ...{ old, now, was: before.rows, rows, league: !!league },
    // What stands for one that waits is made anew.
    fixes: [
      ...fixesOf(sql, team, film).filter((fix) => fix.of === undefined),
      ...waiting.fixes,
    ],
    taps: [
      ...tapsOfFilm(sql, team, film).filter((tap) => tap.of === undefined),
      ...waiting.taps,
    ],
    wears: wearsIn(sql, team, film),
  });
  if ("refused" in carried) return carried;
  try {
    return writeNumbers(sql, team, film, rows, now, carried)
      ? { ok: true, waiting: carried.why }
      : { refused: "gone" };
  } catch (error) {
    // Thrown before anything is written.
    if (error instanceof NoFit) return { refused: "form" };
    throw error;
  }
}
