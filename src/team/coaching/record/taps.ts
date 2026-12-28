// "Is this you?": which shifts a player is asked about, and their answers. An answer is the player's alone: nothing
// here reads anybody else's, and it changes only what that player's own reading says.
import { InputError } from "../../../errors";
import type { CoachingActor } from "../view";
import { NoFit, type NumberRow } from "./carry";
import { recordHead, recordPart } from "./feet";
import { type Clock, type Head, type PathRow, RATE, type Shift } from "./form";
import {
  answersOf,
  figuresOf,
  granted,
  namesGrant,
  ownSweaters,
  type RecordGrant,
  recordGrant,
  sidedRows,
} from "./grant";
import { openRecord } from "./judge";
import { OtherMaking, sameMaking } from "./making";
import { dropTap, filmOf, putTap } from "./numbers";
import { Busy } from "./places";
import type { TapQuestion, TapShift, Taps } from "./tap-types";

/** Answers of one player about one film. */
const most = 3;
// How much of a shift is played, and the shortest one that is asked about.
const clip = 6 * RATE;
const moved = "Film changed. Try again.";
const refusals = {
  read: "Another number was read there",
  overlap: "Overlaps another of your shifts",
  shut: "Shift can no longer change",
};

/** Numbers that do not fit the shifts of a record are those of a film that changed. */
function fitting<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw error instanceof NoFit ? new InputError(moved) : error;
  }
}

type Who = Parameters<typeof recordGrant>[1] &
  Pick<CoachingActor, "userId" | "readOnly">;
type Access = () => Who;
type Storage = Pick<DurableObjectStorage, "sql" | "transactionSync">;
type Files = {
  /** The reading of the page that asks: its files, read while it stood. */
  make: string | null | undefined;
  head: Head;
  shifts: Shift[];
  paths: PathRow[];
  periods: Clock["periods"] | undefined;
};

/** What of the film lies in storage. Nothing: not theirs to see. */
async function files(
  sql: SqlStorage,
  bucket: Pick<R2Bucket, "get">,
  access: Access,
  id: string,
  make?: string | null,
): Promise<Files | undefined> {
  const prefix = asked(sql, access, id, make)?.grant.prefix;
  if (!prefix) return;
  const head = await recordHead(bucket, prefix);
  if (!head) return;
  const [shifts, paths, clock] = await Promise.all([
    recordPart(bucket, prefix, head, "shifts"),
    recordPart(bucket, prefix, head, "paths"),
    head.parts.clock ? recordPart(bucket, prefix, head, "clock") : undefined,
  ]);
  if (!shifts || !paths) return;
  return {
    make,
    head,
    shifts: shifts as Shift[],
    paths: paths as PathRow[],
    periods: (clock as Clock | undefined)?.periods,
  };
}

function asked(
  sql: SqlStorage,
  access: Access,
  id: string,
  make?: string | null,
) {
  const who = access();
  if (who.admin || who.review || who.readOnly || !who.personId) return;
  // The film of a question marks the skater, which only a film with a lens can.
  if (granted(sql, who, id)?.expected?.mapped === false) return;
  const grant = fitting(() => recordGrant(sql, who, id));
  // A shift of another reading is another shift.
  if (grant && !sameMaking(make, grant.made)) throw new OtherMaking();
  // Who is left out has no answers to count by.
  return grant?.taps && { who, grant };
}

const keyOf = ({ parts: [part] }: Shift) => `${part?.[0]}.${part?.[1]}`;

/** What the player is shown of a shift: the middle of its longest stretch. */
function clipOf({ parts }: Shift): Shift["parts"][number] {
  const [path, first, last] = parts.reduce((a, b) =>
    b[2] - b[1] > a[2] - a[1] ? b : a,
  );
  const from = Math.max(first, Math.floor((first + last - clip) / 2));
  return [path, from, Math.min(last, from + clip)];
}

/** Everything about one player and one film, asked anew. Nothing: there is nothing to ask this viewer. */
function look(sql: SqlStorage, access: Access, id: string, read: Files) {
  const now = asked(sql, access, id, read.make);
  if (!now) return;
  const { who, grant } = now;
  const { head, shifts, paths, periods } = read;
  const own = ownSweaters(sql, who, id, grant);
  if (!own.length) return;
  const record = openRecord(head, {});
  const readers = (some: Partial<RecordGrant>) =>
    fitting(() =>
      figuresOf({ ...grant, ...some }, record, shifts, head.sides, paths),
    );
  const byId = new Map(shifts.map((s) => [s.id, s]));
  const read_ = readers({ figures: grant.own, taps: undefined });
  // By the numbers alone. A goalie is never asked.
  const carried = read_.sweaters.flatMap((s) => s.shifts);
  if (carried.some((n) => byId.get(n)?.kind === "goalie")) return;
  const film = filmOf(grant.prefix);
  const taps = answersOf(sql, who, id, film);
  if (!taps) return;
  // Answers are by the shifts as stored with the numbers: the ones read here have to be the same stretches.
  const stretches = shifts.flatMap((s) => s.parts.map((p) => [s.id, ...p]));
  if (JSON.stringify(stretches) !== JSON.stringify(taps.parts))
    throw new InputError(moved);
  const current = readers({ figures: grant.own });
  const theirs = current.mine;
  const rows = sidedRows(grant, head.sides, paths);
  const on = (shift: Shift): NumberRow[] =>
    rows.filter(([path, , , , , first, last]) =>
      shift.parts.some(([p, a, b]) => p === path && a <= last && first <= b),
    );
  const colorOf = (s: Shift) => s.side && head.sides[s.side];
  const played = (s: Shift) =>
    !periods || periods.some((p) => s.on <= p.to && s.off >= p.from);
  const mine = [...theirs].flatMap((n) => byId.get(n) ?? []);
  // Also a "Me" that counts for nobody keeps the player from being in another shift then.
  const said = [...taps.given].flatMap(([n, answer]) =>
    answer === "me" && !taps.shut.has(n) ? (byId.get(n) ?? []) : [],
  );
  const barred = (s: Shift) =>
    current.barred(s.id) ??
    (said.some((m) => m.id !== s.id && m.on <= s.off && s.on <= m.off)
      ? "overlap"
      : undefined);
  const sweatersOn = (s: Shift) => own.filter((w) => w.color === colorOf(s));
  const candidates = shifts
    .flatMap((s) => {
      const worn = sweatersOn(s);
      if (
        !worn.length ||
        s.kind !== "skater" ||
        !played(s) ||
        s.off - s.on < clip ||
        taps.shut.has(s.id) ||
        taps.given.has(s.id) ||
        barred(s)
      )
        return [];
      const numbers = on(s);
      const isTheirs = (r: NumberRow) =>
        worn.some((w) => w.number === r[1] && w.color === r[2]);
      // Somebody else's number was read on it.
      if (numbers.some((r) => !isTheirs(r))) return [];
      // Theirs already, unless somebody else wears the same.
      if (theirs.has(s.id) && !worn.some((w) => w.shared)) return [];
      return [{ shift: s, read: numbers.length > 0 }];
    })
    // A reading of their number first, then the longest: it settles most.
    .sort(
      (a, b) =>
        Number(b.read) - Number(a.read) ||
        b.shift.off - b.shift.on - (a.shift.off - a.shift.on) ||
        a.shift.on - b.shift.on,
    )
    .map((c) => c.shift);
  const askable = (s: Shift) => s.kind === "skater" && sweatersOn(s).length > 0;
  // In film order. What stands for one that waits was pressed once: it is one answer, told of the first of its shifts.
  const given = [...taps.given]
    .flatMap(([n, answer]) => {
      const s = byId.get(n);
      return s ? [{ s, answer }] : [];
    })
    .sort((a, b) => a.s.on - b.s.on)
    .filter(({ s }, i, all) => {
      const of = taps.stands.get(s.id);
      return (
        of === undefined ||
        all.findIndex((one) => taps.stands.get(one.s.id) === of) === i
      );
    });
  return {
    ...{ who, grant, readers, mine, candidates, taps, byId, film, own },
    ...{ barred, askable, given },
  };
}
type Seen = NonNullable<ReturnType<typeof look>>;

function answerFor(sql: SqlStorage, id: string, read: Files, seen: Seen): Taps {
  const { who, grant, readers, mine, candidates, given, byId, own } = seen;
  const { head } = read;
  const shiftSent = (s: Shift): TapShift => {
    const all = [...new Set([...mine, s])].sort((a, b) => a.on - b.on);
    return {
      shift: keyOf(s),
      number: all.indexOf(s) + 1,
      of: all.length,
      from: s.on / RATE,
      to: s.off / RATE,
    };
  };
  const named = namesGrant(sql, who, id)?.named ?? [];
  const all = readers({ figures: grant.ours, taps: undefined });
  // A number that two wear at once is nobody's name.
  const twice = new Set(all.twice.map(([color, n]) => `${n}/${color}`));
  const mates = (s: Shift, from: number, to: number) =>
    named.flatMap(({ number, color, name }) =>
      color === (s.side && head.sides[s.side]) &&
      !own.some((o) => o.number === number && o.color === color) &&
      !twice.has(`${number}/${color}`) &&
      all.sweaters.some(
        (w) =>
          w.number === number &&
          w.color === color &&
          w.shifts.some((n) => {
            const other = byId.get(n);
            return other && n !== s.id && other.on < to && from < other.off;
          }),
      )
        ? [name]
        : [],
    );
  /** What is played of a shift: the middle of its longest stretch. */
  const asked = (s: Shift) => {
    const [path, from, to] = clipOf(s);
    return { path, from, to, clip: { from: from / RATE, to: to / RATE } };
  };
  const question = (s: Shift): TapQuestion => {
    const { path, from, to, clip } = asked(s);
    return { ...shiftSent(s), clip, path, with: mates(s, from, to) };
  };
  const open = candidates.slice(0, Math.max(0, most - given.length));
  return {
    questions: Math.min(most, given.length + candidates.length),
    ask: open.map(question),
    answered: given.map(({ s, answer }) => ({
      ...shiftSent(s),
      answer,
      clip: asked(s).clip,
    })),
    mine: mine.map((s) => s.on / RATE).sort((a, b) => a - b),
  };
}

export async function filmTaps(
  sql: SqlStorage,
  bucket: Pick<R2Bucket, "get">,
  access: Access,
  id: string,
  make?: string | null,
): Promise<Taps | undefined> {
  try {
    const read = await files(sql, bucket, access, id, make);
    if (!read) return;
    const seen = look(sql, access, id, read);
    return seen && answerFor(sql, id, read, seen);
  } catch (error) {
    // Nothing to ask where the record and its numbers do not belong together.
    if (
      error instanceof InputError &&
      !(error instanceof OtherMaking) &&
      error.message === moved
    )
      return;
    throw error;
  }
}

/** Me, Not me, or with `answer: null` the answer taken back. Nothing: the film is not theirs to be asked about. */
export async function pressTap(
  storage: Storage,
  bucket: Pick<R2Bucket, "get">,
  access: Access,
  id: string,
  { shift, answer }: Record<string, unknown>,
  over?: () => boolean,
  make?: string | null,
): Promise<Taps | undefined> {
  const { sql } = storage;
  if (answer !== "me" && answer !== "not" && answer !== null)
    throw new InputError(moved);
  const read = await files(sql, bucket, access, id, make);
  if (!read) return;
  return storage.transactionSync(() => {
    // Asked here, where no timer comes between: either saved and said so, or neither.
    if (over?.()) throw new Busy();
    const seen = look(sql, access, id, read);
    if (!seen) return;
    const { who, taps, candidates, given, film, byId, barred, askable } = seen;
    const named = [...byId.values()].find((s) => keyOf(s) === shift);
    const before = named && taps.given.get(named.id);
    // What is so already, also taking back what was never said, changes nothing.
    if (answer === (before ?? null)) return answerFor(sql, id, read, seen);
    const [part] = named?.parts ?? [];
    if (!named || !part) throw new InputError(moved);
    const person = who.personId as string;
    const theirs = "team_id=? AND film=? AND person_id=?";
    const them = [who.teamId, film, person];
    // What they say of that time now goes before an answer that waits since an earlier reading. One that stands on
    // shifts is about one of those, so it ends only with a press there.
    const of = taps.stands.get(named.id);
    sql.exec(
      `DELETE FROM hone_taps WHERE ${theirs} AND path<0 AND (path=?
        OR (waits->>'$.at[0][0]'<=? AND waits->>'$.at[#-1][0]'>=? AND path NOT IN
          (SELECT CAST(waits AS INTEGER) FROM hone_taps WHERE ${theirs} AND path>0 AND waits IS NOT NULL)))`,
      ...[...them, of ?? null, named.off, named.on, ...them],
    );
    // Taken back, it stands nowhere. Else it stays as said of its other shifts.
    if (of !== undefined)
      sql.exec(
        `${answer === null ? "DELETE FROM hone_taps" : "UPDATE hone_taps SET waits=NULL"}
          WHERE ${theirs} AND path>0 AND waits=?`,
        ...[...them, String(of)],
      );
    // Taking back is always open, also where a change by hand has since beaten the answer.
    if (answer === null)
      dropTap(sql, who.teamId, film, person, part[0], part[1]);
    else {
      const open = before !== undefined || candidates.includes(named);
      if (before !== undefined && taps.shut.has(named.id))
        throw new InputError(refusals.shut);
      const why = answer === "me" && askable(named) && barred(named);
      if (why) throw new InputError(refusals[why]);
      if (!open || (before === undefined && given.length >= most))
        throw new InputError(moved);
      putTap(sql, who.teamId, film, {
        ...{ person_id: person, path: part[0], first: part[1] },
        ...{ answer, at: who.now },
      });
    }
    const after = look(sql, access, id, read);
    return after && answerFor(sql, id, read, after);
  });
}
