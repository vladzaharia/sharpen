// A stored film can be read a second time. Its first reading lies in the film's own folder; every later one, its maps, its
// record and its skeletons, lies whole in a folder of its own beside it. One word in the film's row says which one stands.

import { InputError } from "../../../errors";
import { lateWait } from "./store";

type Sql = Pick<SqlStorage, "exec">;

/** Which reading of a film stands: the folder of its files. Null: the first one. */
export function initMaking(sql: Sql) {
  if (!hasMakings(sql))
    sql.exec("ALTER TABLE hone_path_films ADD COLUMN made TEXT");
}

// Reading and removing also run where the Teams module failed before installing the column.
const hasMakings = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM pragma_table_info('hone_path_films') WHERE name='made'",
    )
    .toArray().length > 0;

export const isMaking = (made: unknown): made is string =>
  typeof made === "string" && /^[0-9a-f]{12}$/.test(made);

/** The reading of a film that stands. Undefined: the first one, or none at all. */
export function madeOf(sql: Sql, team: string, film: string) {
  if (!hasMakings(sql)) return;
  const [row] = sql
    .exec<{ made: string | null }>(
      "SELECT made FROM hone_path_films WHERE team_id=? AND film=?",
      team,
      film,
    )
    .toArray();
  return row?.made ?? undefined;
}

/** Where the maps and the record of the reading that stands lie. The movie and what was said of it stay with the film. */
export const madeIn = ({ prefix, made }: { prefix: string; made?: string }) =>
  made ? `${prefix}${made}/` : prefix;

/** What a page asks of a film is of the reading the page was opened with. One that names none has the first. */
export const sameMaking = (asked: string | null | undefined, made?: string) =>
  (asked ?? undefined) === made;

/** Another reading of the film stands now: the page asks for the film anew. */
export class OtherMaking extends InputError {
  constructor() {
    super("Film changed. Try again.");
  }
}

const target = "again:";
/** The word for the files of one reading in the clean-up. */
export const againTarget = (film: string, made = "") =>
  `${target}${film}/${made}`;

export function readAgainTarget(word: string) {
  const [, film, made] =
    /^again:(game-[\w-]{1,128})\/([0-9a-f]{12})?$/.exec(word) ?? [];
  return film ? { film, ...(made && { made }) } : undefined;
}

/**
 * Somebody is left out of a film, or it is gone: its readings that do not stand are removed as soon as nobody can still
 * write there. From its first attempt on a folder is only removed: `reserveAgain` gives it to nobody.
 */
export function hurryAgain(sql: Sql, team: string, film: string) {
  sql.exec(
    `UPDATE hone_replay_cleanup SET attempts=1,next_attempt=min(next_attempt,?3)
      WHERE team_id=?1 AND kind='own' AND attempts=0 AND substr(target,1,length(?2))=?2`,
    team,
    againTarget(film),
    Date.now() + lateWait,
  );
}

/** Such files are still there: a removal is not proven. Those that only wait out their day are of nobody who left. */
export const holdsAgain = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='hone_replay_cleanup'",
    )
    .toArray().length > 0 &&
  sql
    .exec(
      `SELECT 1 FROM hone_replay_cleanup WHERE kind='own' AND target LIKE '${target}%' AND attempts>0 LIMIT 1`,
    )
    .toArray().length > 0;
