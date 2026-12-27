// "Is this you?": which shifts a player is asked about, and their answers. An answer is the player's alone: nothing
// here reads anybody else's, and it changes only what that player's own reading says.
import { InputError } from "../../../errors";
import type { CoachingActor } from "../view";
import type { NumberRow } from "./carry";
import { recordHead, recordPart } from "./feet";
import { type Clock, type Head, type PathRow, RATE, type Shift } from "./form";
import {
  figuresOf,
  namesGrant,
  ownSweaters,
  type RecordGrant,
  recordGrant,
  sidedRows,
} from "./grant";
import { openRecord } from "./judge";
import { dropTap, filmOf, putTap, tapsOf } from "./numbers";
import { Busy } from "./places";
import type { TapQuestion, TapShift, Taps } from "./tap-types";

/** Answers of one player about one film. */
const most = 3;
// How much of a shift is played, and the shortest one that is asked about.
const clip = 6 * RATE;
const moved = "Film changed. Try again.";

type Who = Parameters<typeof recordGrant>[1] &
  Pick<CoachingActor, "userId" | "readOnly">;
type Access = () => Who;
type Storage = Pick<DurableObjectStorage, "sql" | "transactionSync">;
type Files = {
  prefix: string;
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
): Promise<Files | undefined> {
  const prefix = asked(sql, access, id)?.grant.prefix;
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
    prefix,
    head,
    shifts: shifts as Shift[],
    paths: paths as PathRow[],
    periods: (clock as Clock | undefined)?.periods,
  };
}

function asked(sql: SqlStorage, access: Access, id: string) {
  const who = access();
  if (who.admin || who.review || who.readOnly || !who.personId) return;
  const grant = recordGrant(sql, who, id);
  // Who is left out has no answers to count by.
  return grant?.taps && { who, grant };
}

const keyOf = ({ parts: [part] }: Shift) => `${part?.[0]}.${part?.[1]}`;

/** Everything about one player and one film, asked anew. Nothing: there is nothing to ask this viewer. */
function look(sql: SqlStorage, access: Access, id: string, read: Files) {
  const now = asked(sql, access, id);
  if (now?.grant.prefix !== read.prefix) return;
  const { who, grant } = now;
  const { head, shifts, paths, periods } = read;
  const own = ownSweaters(sql, who, id, grant);
  if (!own.length) return;
  const record = openRecord(head, {});
  const readers = (some: Partial<RecordGrant>) =>
    figuresOf({ ...grant, ...some }, record, shifts, head.sides, paths);
  const byId = new Map(shifts.map((s) => [s.id, s]));
  const read_ = readers({ figures: grant.own, taps: undefined });
  // By the numbers alone. A goalie is never asked.
  const carried = read_.sweaters.flatMap((s) => s.shifts);
  if (carried.some((n) => byId.get(n)?.kind === "goalie")) return;
  const film = filmOf(read.prefix);
  const taps = tapsOf(sql, who.teamId, film, who.personId as string);
  if (!taps) return;
  const theirs = readers({ figures: grant.own }).mine;
  const rows = sidedRows(grant, head.sides, paths);
  const on = (shift: Shift): NumberRow[] =>
    rows.filter(([path, , , , , first, last]) =>
      shift.parts.some(([p, a, b]) => p === path && a <= last && first <= b),
    );
  const colorOf = (s: Shift) => s.side && head.sides[s.side];
  const played = (s: Shift) =>
    !periods || periods.some((p) => s.on <= p.to && s.off >= p.from);
  const mine = [...theirs].flatMap((n) => byId.get(n) ?? []);
  const candidates = shifts
    .flatMap((s) => {
      const worn = own.filter((w) => w.color === colorOf(s));
      if (
        !worn.length ||
        s.kind !== "skater" ||
        !played(s) ||
        s.off - s.on < clip ||
        taps.shut.has(s.id) ||
        taps.given.has(s.id)
      )
        return [];
      const numbers = on(s);
      const isTheirs = (r: NumberRow) =>
        worn.some((w) => w.number === r[1] && w.color === r[2]);
      // Somebody else's number was read on it.
      if (numbers.some((r) => !isTheirs(r))) return [];
      if (theirs.has(s.id)) {
        // Theirs already, unless somebody else wears the same.
        if (!worn.some((w) => w.shared)) return [];
      } else if (mine.some((m) => m.on <= s.off && s.on <= m.off)) return [];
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
  return { who, grant, readers, mine, candidates, taps, byId, film, own };
}
type Seen = NonNullable<ReturnType<typeof look>>;

function answerFor(sql: SqlStorage, id: string, read: Files, seen: Seen): Taps {
  const { who, grant, readers, mine, candidates, taps, byId, own } = seen;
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
  const everybody = readers({ figures: grant.ours }).sweaters;
  const mates = (s: Shift, from: number, to: number) =>
    named.flatMap(({ number, color, name }) =>
      color === (s.side && head.sides[s.side]) &&
      !own.some((o) => o.number === number && o.color === color) &&
      everybody.some(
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
  const question = (s: Shift): TapQuestion => {
    const [path, first, last] = s.parts.reduce((a, b) =>
      b[2] - b[1] > a[2] - a[1] ? b : a,
    );
    const from = Math.max(first, Math.floor((first + last - clip) / 2));
    const to = Math.min(last, from + clip);
    return {
      ...shiftSent(s),
      clip: { from: from / RATE, to: to / RATE },
      path,
      with: mates(s, from, to),
    };
  };
  const given = [...taps.given]
    .flatMap(([n, answer]) => {
      const s = byId.get(n);
      return s ? [{ s, answer }] : [];
    })
    .sort((a, b) => a.s.on - b.s.on);
  const open = candidates.slice(0, Math.max(0, most - given.length));
  return {
    questions: Math.min(most, given.length + candidates.length),
    ask: open.map(question),
    answered: given.map(({ s, answer }) => ({ ...shiftSent(s), answer })),
    mine: mine.map((s) => s.on / RATE).sort((a, b) => a - b),
  };
}

export async function filmTaps(
  sql: SqlStorage,
  bucket: Pick<R2Bucket, "get">,
  access: Access,
  id: string,
): Promise<Taps | undefined> {
  const read = await files(sql, bucket, access, id);
  if (!read) return;
  try {
    const seen = look(sql, access, id, read);
    return seen && answerFor(sql, id, read, seen);
  } catch {
    // Numbers that do not fit the shifts: nothing to ask.
    return;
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
): Promise<Taps | undefined> {
  const { sql } = storage;
  if (answer !== "me" && answer !== "not" && answer !== null)
    throw new InputError(moved);
  const read = await files(sql, bucket, access, id);
  if (!read) return;
  return storage.transactionSync(() => {
    // Asked here, where no timer comes between: either saved and said so, or neither.
    if (over?.()) throw new Busy();
    const seen = look(sql, access, id, read);
    if (!seen) return;
    const { who, taps, candidates, film, byId } = seen;
    const named = [...candidates, ...byId.values()].find(
      (s) =>
        keyOf(s) === shift && (taps.given.has(s.id) || candidates.includes(s)),
    );
    const [part] = named?.parts ?? [];
    // Taking back what was never said changes nothing.
    if (!named || !part) {
      if (answer === null) return answerFor(sql, id, read, seen);
      throw new InputError(moved);
    }
    const before = taps.given.get(named.id);
    const person = who.personId as string;
    // A change by hand beats an answer, which then stays as it was.
    if (!taps.shut.has(named.id) && answer !== (before ?? null)) {
      if (answer === null)
        dropTap(sql, who.teamId, film, person, part[0], part[1]);
      else if (before === undefined && taps.given.size >= most)
        throw new InputError(moved);
      else
        putTap(sql, who.teamId, film, {
          ...{ person_id: person, path: part[0], first: part[1] },
          ...{ answer, at: who.now },
        });
    }
    const after = look(sql, access, id, read);
    return after && answerFor(sql, id, read, after);
  });
}
