// A wrong number, put right by hand. Only a Captain or Alternate, and only on what they are told: anything else gets
// one answer, so nobody learns that somebody asked to be forgotten.
import { InputError } from "../../../errors";
import { marked } from "../forgotten";
import { readStudyAgain } from "../study-index";
import type { CoachingActor } from "../view";
import type { NumberRow } from "./carry";
import { recordHead, recordPart } from "./feet";
import { type PathRow, RATE } from "./form";
import { ourRows, recordGrant } from "./grant";
import { filmOf, fixesOf, putFix, readOf } from "./numbers";

const refused = "That number can't be changed here.";
const moved = "Film changed. Try again.";
// Changes of one film.
const most = 400;

type Who = Parameters<typeof recordGrant>[1] &
  Pick<CoachingActor, "userId" | "readOnly">;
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
 * The film as this viewer is told of it. The grant is asked again after storage was read: a film withdrawn or a player
 * forgotten meanwhile counts. Nothing: not theirs to see.
 */
async function look(
  sql: SqlStorage,
  bucket: Pick<R2Bucket, "get">,
  who: Who,
  id: string,
) {
  if (!who.staff || who.admin || who.review || who.readOnly) return;
  const first = recordGrant(sql, who, id);
  if (!first) return;
  const head = await recordHead(bucket, first.prefix);
  const paths = head && (await recordPart(bucket, first.prefix, head, "paths"));
  const grant = recordGrant(sql, who, id);
  if (!head || !paths || grant?.prefix !== first.prefix) return;
  return {
    grant,
    sides: head.sides,
    paths: paths as PathRow[],
    film: filmOf(grant.prefix),
  };
}
type Seen = NonNullable<Awaited<ReturnType<typeof look>>>;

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
  who: Who,
  id: string,
): Promise<Changes | undefined> {
  const seen = await look(sql, bucket, who, id);
  return (
    seen &&
    listed(sql, who.teamId, seen)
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
  who: Who,
  id: string,
  { path, at, was, number, undo }: Record<string, unknown>,
): Promise<Changed | undefined> {
  const { sql } = storage;
  const seen = await look(sql, bucket, who, id);
  if (!seen) return;
  const { grant, sides, paths, film } = seen;
  if (typeof at !== "number" || !Number.isFinite(at) || at < 0)
    throw new InputError(refused);
  const m = Math.floor(at * RATE + 0.5);
  const then = (row: NumberRow) => row[5] <= m && m <= row[6];
  const here = (row: NumberRow) => row[0] === path && then(row);
  const changed = listed(sql, who.teamId, seen).find(({ row }) => here(row));
  const save = (write: () => void) =>
    storage.transactionSync(() => {
      write();
      readStudyAgain(sql, who.teamId, id, who.now);
    });
  const drop = (on: number, first: number) =>
    sql.exec(
      "DELETE FROM hone_number_fixes WHERE team_id=? AND film=? AND path=? AND first=?",
      who.teamId,
      film,
      on,
      first,
    );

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
  const fixes = fixesOf(sql, who.teamId, film);
  if (
    !read ||
    (number !== read[1] &&
      fixes.length >= most &&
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
