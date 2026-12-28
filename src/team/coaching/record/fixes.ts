// A wrong number, put right by hand. Only a Captain or Alternate, and only on what they are told: anything else gets
// one answer, so nobody learns that somebody asked to be forgotten.
import { InputError } from "../../../errors";
import { marked } from "../forgotten";
import type { CoachingActor } from "../view";
import type { NumberRow } from "./carry";
import { recordHead, recordPart } from "./feet";
import { type PathRow, RATE } from "./form";
import { ourRows, recordGrant } from "./grant";
import { OtherMaking, sameMaking } from "./making";
import {
  filmOf,
  fixesOf,
  outdateBodies,
  putFix,
  readFilmAgain,
  readOf,
  waitingOf,
} from "./numbers";
import { Busy } from "./places";

const refused = "That number can’t be changed here.";
const moved = "Film changed. Try again.";
// Changes that people entered in one film.
const most = 400;

type Who = Parameters<typeof recordGrant>[1] &
  Pick<CoachingActor, "userId" | "readOnly">;
/** Who is asking, asked anew each time: a role taken away or a pause counts at once. */
type Access = () => Who;
type Storage = Pick<DurableObjectStorage, "sql" | "transactionSync">;

/** The list: each stretch with the number that was read and the one it has now. */
export type Changes = {
  at: number;
  path: number;
  was: number;
  number: number | null;
}[];
export type Changed = { ok: true; twice?: true };

const sweater = (n: unknown): n is number =>
  Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 99;

/**
 * Reads what of the film lies in storage. What it gives back asks who is asking and the grant once more, in the same turn
 * as what is done with the answer: a film withdrawn or a player forgotten while storage was read counts. Nothing: not
 * theirs to see. `make` is the reading of the page that asks: of another one its paths and its moments mean nothing.
 */
async function look(
  sql: SqlStorage,
  bucket: Pick<R2Bucket, "get">,
  access: Access,
  id: string,
  make?: string | null,
) {
  const ask = () => {
    const who = access();
    if (!who.staff || who.admin || who.review || who.readOnly) return;
    const grant = recordGrant(sql, who, id);
    if (grant && !sameMaking(make, grant.made)) throw new OtherMaking();
    return grant && { who, grant };
  };
  const first = ask()?.grant.prefix;
  if (!first) return;
  const head = await recordHead(bucket, first);
  const paths = head && (await recordPart(bucket, first, head, "paths"));
  if (!head || !paths) return;
  return () => {
    const now = ask();
    if (now?.grant.prefix !== first) return;
    return {
      ...now,
      sides: head.sides,
      paths: paths as PathRow[],
      film: filmOf(first),
    };
  };
}
type Seen = NonNullable<
  ReturnType<NonNullable<Awaited<ReturnType<typeof look>>>>
>;

/** The changes this viewer is shown: each on a stretch of ours that is open now, with the row as it was read. */
function listed(sql: SqlStorage, team: string, seen: Seen) {
  const { grant, sides, paths, film } = seen;
  const key = (row: NumberRow) => `${row[0]}/${row[5]}`;
  const open = new Map((grant.numbers ?? []).map((row) => [key(row), row]));
  const read = readOf(sql, team, film).filter(
    (row) => row[1] !== null && open.has(key(row)),
  );
  // Ours by the number read or the number it has now. "Can't tell" has no number now.
  const told = new Set(
    ourRows(
      {
        ...grant,
        // Every row read is in `open`: it was filtered by it.
        numbers: [
          ...read,
          ...read.map((row) => open.get(key(row)) as NumberRow),
        ],
      },
      sides,
      paths,
    ).map(key),
  );
  const fixes = new Map(
    fixesOf(sql, team, film).map((fix) => [`${fix.path}/${fix.first}`, fix]),
  );
  return read.flatMap((row) => {
    const fix = told.has(key(row)) ? fixes.get(key(row)) : undefined;
    return fix ? [{ fix, row }] : [];
  });
}

export async function numberFixes(
  sql: SqlStorage,
  bucket: Pick<R2Bucket, "get">,
  access: Access,
  id: string,
  make?: string | null,
): Promise<Changes | undefined> {
  const seen = (await look(sql, bucket, access, id, make))?.();
  return (
    seen &&
    listed(sql, seen.who.teamId, seen)
      .map(({ fix, row }) => ({
        at: fix.moment / RATE,
        path: fix.path,
        was: row[1] as number,
        number: fix.number,
      }))
      .sort((a, b) => a.at - b.at || a.path - b.path)
  );
}

/**
 * Changes one stretch, or takes a change back. `was` is the number the page showed there, so two who work at once do not
 * write over each other. Nothing: the film is not theirs to see.
 */
export async function changeNumber(
  storage: Storage,
  bucket: Pick<R2Bucket, "get">,
  access: Access,
  id: string,
  body: Record<string, unknown>,
  over?: () => boolean,
  make?: string | null,
): Promise<Changed | undefined> {
  const { sql } = storage;
  const ask = await look(sql, bucket, access, id, make);
  if (!ask) return;
  return storage.transactionSync(() => {
    // Asked here, where no timer comes between: either saved and said so, or neither.
    if (over?.()) throw new Busy();
    const seen = ask();
    return seen && change(sql, seen, body);
  });
}

/** The whole change, inside one transaction with the grant it goes by. */
function change(
  sql: SqlStorage,
  seen: Seen,
  { path, at, was, number, undo }: Record<string, unknown>,
): Changed {
  const { who, grant, sides, paths, film } = seen;
  if (typeof at !== "number" || !Number.isFinite(at) || at < 0)
    throw new InputError(refused);
  const m = Math.floor(at * RATE + 0.5);
  const then = (row: NumberRow) => row[5] <= m && m <= row[6];
  const here = (row: NumberRow) => row[0] === path && then(row);
  const changed = listed(sql, who.teamId, seen).find(({ row }) => here(row));
  const save = (write: () => void) => {
    write();
    readFilmAgain(sql, who.teamId, film, who.now);
    outdateBodies(sql, who.now);
  };
  const drop = (on: number, first: number) => {
    const [gone] = sql
      .exec<{ waits: string | null }>(
        "DELETE FROM hone_number_fixes WHERE team_id=? AND film=? AND path=? AND first=? RETURNING waits",
        ...[who.teamId, film, on, first],
      )
      .toArray();
    // Zero stands on a shift that is mostly somebody else's.
    if (!gone?.waits || gone.waits === "0") return;
    // It stood for a change that waits, and this is the answer to it. The others that stand for it stay by themselves.
    const its = [who.teamId, film, gone.waits];
    sql.exec(
      "DELETE FROM hone_number_fixes WHERE team_id=? AND film=? AND path=?",
      ...its,
    );
    sql.exec(
      "UPDATE hone_number_fixes SET waits=NULL WHERE team_id=? AND film=? AND waits=?",
      ...its,
    );
  };

  if (undo === true) {
    if (!changed) throw new InputError(refused);
    save(() => drop(changed.row[0], changed.row[5]));
    return { ok: true };
  }
  const told = ourRows(grant, sides, paths);
  const row = told.find(here);
  if (!sweater(was) || !(number === null || sweater(number)))
    throw new InputError(refused);
  // Somebody else's "can't tell" leaves no number to tell: the list has it.
  if (!row)
    throw new InputError(changed?.fix.number === null ? moved : refused);
  if (row[1] !== was) throw new InputError(moved);
  const [on, , color, , , first] = row;
  if (
    number !== null &&
    (marked(grant.marks, number, color) ||
      !ourRows(
        { ...grant, numbers: [row.with(1, number) as NumberRow] },
        sides,
        paths,
      ).length)
  )
    throw new InputError(refused);
  const read = readOf(sql, who.teamId, film).find(
    (r) => r[0] === on && r[5] === first,
  );
  const fixes = fixesOf(sql, who.teamId, film).filter(
    (f) => f.of === undefined,
  );
  if (
    !read ||
    (number !== read[1] &&
      fixes.length + waitingOf(sql, who.teamId, film).fixes.length >= most &&
      !fixes.some((f) => f.path === on && f.first === first))
  )
    throw new InputError(refused);
  save(() => {
    // Back to what was read is no change.
    if (number === read[1]) drop(on, first);
    else
      putFix(sql, who.teamId, film, {
        ...{ path: on, first, moment: m, number },
        ...{ by: who.userId, at: who.now },
      });
  });
  const twice =
    number !== null &&
    told.some(
      (r) => r[0] !== on && r[1] === number && r[2] === color && then(r),
    );
  return twice ? { ok: true, twice } : { ok: true };
}
