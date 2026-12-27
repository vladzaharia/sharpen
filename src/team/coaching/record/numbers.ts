import { sha256Hex } from "../../../sha256";
import {
  filmFolder,
  forgottenIn,
  hiddenIn,
  type Mark,
  marked,
  recordingFolder,
} from "../forgotten";
import { dropAssigned, replaceReleased } from "../people";
import {
  hasRecording,
  recording,
  unpublishedFilm,
  withdrawnFilm,
} from "../storage";
import { checkRows, type NumberRow } from "./carry";
import { MINUTE, maxId, type PathRow, type Shift } from "./form";

const maxMinutes = 240;
// Stretches of one path, and of a film.
const maxOfPath = 400;
const maxStretches = 20_000;

type Sql = Pick<SqlStorage, "exec">;
/** A stretch of a path that belongs to one shift. */
type Part = [shift: number, path: number, first: number, last: number];

/**
 * Which path wore which number, in one row for each stretch. A film's own row says that its numbers are done, also when
 * none was read. It holds the shifts' stretches: whoever is forgotten closes every path of their shifts at once, also
 * those where nobody read a number, and the record's files cannot be read at that moment. No player is in here; a
 * stretch that was corrected by hand says whose account did it, and when.
 */
export function initNumbers(sql: Sql) {
  const gone = (row: "OLD" | "NEW" | "s", team = row) =>
    `DELETE FROM hone_path_films WHERE team_id=${team}.team_id AND recording=${recording(row)}`;
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_path_films (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    film TEXT NOT NULL, job TEXT REFERENCES hone_jobs(id) ON DELETE CASCADE,
    recording TEXT, parts TEXT NOT NULL,
    PRIMARY KEY(team_id,film), CHECK((job IS NULL)<>(recording IS NULL))
  );
  CREATE TABLE IF NOT EXISTS hone_paths (
    team_id TEXT NOT NULL, film TEXT NOT NULL, path INTEGER NOT NULL,
    number INTEGER, color INTEGER, reads INTEGER NOT NULL, sure INTEGER NOT NULL,
    first INTEGER NOT NULL, last INTEGER NOT NULL,
    corrected_by TEXT, corrected_at INTEGER,
    PRIMARY KEY(team_id,film,path,first), CHECK((corrected_by IS NULL)=(corrected_at IS NULL)),
    FOREIGN KEY(team_id,film) REFERENCES hone_path_films(team_id,film) ON DELETE CASCADE
  );
  CREATE TRIGGER IF NOT EXISTS hone_paths_withdrawn AFTER UPDATE OF state,active,coverage,request ON hone_jobs
  WHEN ${withdrawnFilm("NEW")} OR ${unpublishedFilm("NEW")} BEGIN
    DELETE FROM hone_path_films WHERE job=NEW.id;
    -- Who gave up a sweater goes with the film. It reads 1 where nobody is named.
    ${replaceReleased("<>1")} AND id=NEW.id;
    -- So does who gave it to somebody, and when.
    ${dropAssigned} AND id=NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS hone_paths_history_deleted AFTER DELETE ON hone_scrimmages BEGIN
    ${gone("OLD")};
  END;
  CREATE TRIGGER IF NOT EXISTS hone_paths_history_changed
  AFTER UPDATE OF team_id,local_date,report ON hone_scrimmages
  WHEN OLD.team_id<>NEW.team_id OR ${recording("OLD")}<>${recording("NEW")} BEGIN
    ${gone("OLD")};
  END;
  -- REPLACE can silently delete the old row without firing a delete trigger.
  CREATE TRIGGER IF NOT EXISTS hone_paths_history_replaced BEFORE INSERT ON hone_scrimmages BEGIN
    DELETE FROM hone_path_films WHERE team_id=NEW.team_id AND recording IN (
      SELECT ${recording("s")} FROM hone_scrimmages s WHERE s.team_id=NEW.team_id
        AND s.local_date=NEW.local_date AND ${recording("s")}<>${recording("NEW")});
  END`);
}

type BodyRow = {
  state: string;
  tries: number;
  next_at: number;
  cut: string;
  run: string | null;
};
/** Taken before the film's row is written again: what is under way goes on, and finds the change by itself. */
const bodyRow = (sql: Sql, team: string, film: string) =>
  sql
    .exec<BodyRow>(
      "SELECT state,tries,next_at,cut,run FROM hone_bodies WHERE team_id=? AND film=?",
      team,
      film,
    )
    .toArray()[0];

/** A record that was written again has lost its bodies, so they begin anew. No earlier than an hour from now. */
function awaitBodies(sql: Sql, team: string, film: string, before?: BodyRow) {
  const kept =
    before?.state === "waiting" || before?.state === "running"
      ? before
      : undefined;
  sql.exec(
    "INSERT INTO hone_bodies(team_id,film,state,tries,next_at,cut,run) VALUES(?,?,?,?,?,?,?)",
    team,
    film,
    kept?.state ?? "waiting",
    kept?.tries ?? 0,
    kept?.next_at ?? Math.floor(Date.now() / 1000) + 3600,
    before?.cut ?? "[]",
    kept?.run ?? null,
  );
}

/** The key of a film in every table here: its folder, never its date. */
// Not `= filmFolder`: forgotten.ts and this module import each other.
export const filmOf = (prefix: string) => filmFolder(prefix);

type Film = { job: string | null; recording: string | null; state: string };
/** Nothing when the film is gone, withdrawn or another recording now. An opponent's scouting film is never one. */
function filmState(sql: Sql, team: string, film: string): Film | undefined {
  const [job] = sql
    .exec<Film>(
      `SELECT j.id job,NULL recording,json_array(j.revision,j.state,j.active,j.coverage,j.game_id) state
        FROM hone_jobs j WHERE j.team_id=? AND 'game-'||j.id=? AND j.level='own'
          AND NOT ${withdrawnFilm("j")} AND NOT ${unpublishedFilm("j")}`,
      team,
      film,
    )
    .toArray();
  if (job) return job;
  const row = sql
    .exec<{ recording: string }>(
      `SELECT ${recording("s")} recording FROM hone_scrimmages s WHERE s.team_id=? AND ${hasRecording("s")}`,
      team,
    )
    .toArray()
    .find((s) => recordingFolder(team, s.recording) === film);
  return row && { job: null, recording: row.recording, state: row.recording };
}

function byKey<T>(rows: readonly T[], key: (row: T) => number) {
  const map = new Map<number, T[]>();
  for (const row of rows) {
    const some = map.get(key(row));
    if (some) some.push(row);
    else map.set(key(row), [row]);
  }
  return map;
}
const onPath = (parts: readonly Part[]) => byKey(parts, (part) => part[1]);
const meets = (row: NumberRow, [, , first, last]: Part) =>
  first <= row[6] && row[5] <= last;

/**
 * Closes the paths of these sweaters: every path that any part of their shifts touches, over its whole length, also where
 * somebody else was read on it. It goes no further than that. A path that was closed stays closed.
 */
function close(
  rows: readonly NumberRow[],
  parts: readonly Part[],
  marks: Mark[],
) {
  const paths = onPath(parts);
  const theirs = rows.filter(
    ([, number, color]) => number !== null && marked(marks, number, color),
  );
  const shifts = new Set(
    theirs.flatMap((row) =>
      (paths.get(row[0]) ?? []).filter((p) => meets(row, p)).map((p) => p[0]),
    ),
  );
  const shut = new Set([
    ...rows.filter((row) => row[1] === null).map((row) => row[0]),
    ...theirs.map((row) => row[0]),
    ...parts.filter((part) => shifts.has(part[0])).map((part) => part[1]),
  ]);
  const read = byKey(rows, (row) => row[0]);
  const closed = [...shut].map((path): NumberRow => {
    const all = [
      ...(read.get(path) ?? []).map((row) => [row[5], row[6]] as const),
      ...(paths.get(path) ?? []).map((part) => [part[2], part[3]] as const),
    ];
    const first = Math.min(...all.map((s) => s[0]));
    const last = Math.max(...all.map((s) => s[1]));
    return [path, null, null, 0, 0, first, last];
  });
  return checkRows([...rows.filter((row) => !shut.has(row[0])), ...closed]);
}

type Stored = { rows: NumberRow[]; parts: Part[] };
function stored(sql: Sql, team: string, film: string): Stored | undefined {
  const [done] = sql
    .exec<{ parts: string }>(
      "SELECT parts FROM hone_path_films WHERE team_id=? AND film=?",
      team,
      film,
    )
    .toArray();
  return (
    done && {
      parts: JSON.parse(done.parts) as Part[],
      rows: [
        ...sql
          .exec(
            "SELECT path,number,color,reads,sure,first,last FROM hone_paths WHERE team_id=? AND film=? ORDER BY path,first",
            team,
            film,
          )
          .raw<NumberRow>(),
      ],
    }
  );
}

function insert(sql: Sql, team: string, film: string, rows: NumberRow[]) {
  sql.exec(
    `INSERT INTO hone_paths(team_id,film,path,number,color,reads,sure,first,last)
      SELECT ?,?,value->>0,value->>1,value->>2,value->>3,value->>4,value->>5,value->>6 FROM json_each(?)`,
    team,
    film,
    JSON.stringify(rows),
  );
}

const between = (n: unknown, low: number, high: number) =>
  Number.isInteger(n) && (n as number) >= low && (n as number) <= high;
const badRows = () => new Error("Not the numbers of a record");

/** The rows with a number, in order. A closed path is never taken from outside: the marks close it. */
function readRows(rows: readonly NumberRow[], paths: readonly PathRow[]) {
  const all = new Map(paths.map((p) => [p[0], p]));
  const read = checkRows(rows.filter((row) => row[0] !== 0 && row[1] !== null));
  const count = new Map<number, number>();
  for (const [path, number, color, reads, sure, first, last] of read) {
    const n = (count.get(path) ?? 0) + 1;
    count.set(path, n);
    const way = all.get(path);
    if (
      !way ||
      first < way[5] ||
      way[6] < last ||
      !between(path, 1, maxId) ||
      !between(number, 0, 99) ||
      !(color === null || between(color, 1, 16)) ||
      !between(reads, 1, maxId) ||
      !between(sure, 0, 100) ||
      !between(first, 0, maxMinutes * MINUTE) ||
      !between(last, first, maxMinutes * MINUTE) ||
      n > maxOfPath
    )
      throw badRows();
  }
  if (read.length > maxStretches) throw badRows();
  return read;
}

type Drawn = { paths: readonly PathRow[]; shifts: readonly Shift[] };
/** The stretches of the shifts. Each is on a path there is, and a moment of a path is in one shift. */
function readParts({ paths, shifts }: Drawn): Part[] {
  const all = new Map(paths.map((p) => [p[0], p]));
  const parts = shifts.flatMap((s) =>
    s.parts.map(([path, first, last]): Part => [s.id, path, first, last]),
  );
  const sorted = [...parts].sort((a, b) => a[1] - b[1] || a[2] - b[2]);
  if (
    parts.length > maxStretches ||
    sorted.some(([, path, first, last], i) => {
      const way = all.get(path);
      const next = sorted[i + 1];
      return (
        !way ||
        first < way[5] ||
        last < first ||
        way[6] < last ||
        (next?.[1] === path && next[2] <= last)
      );
    })
  )
    throw badRows();
  return parts;
}

/**
 * The numbers of a film, all of them at once, in the place of those before. The record belongs to them: without its
 * shifts a path of somebody who was forgotten stays open where no number was read. A film without a record gets no rows:
 * its digits stay in its files. False when the film went or was withdrawn meanwhile. Throws before it writes on rows out
 * of form.
 */
export function writeNumbers(
  sql: Sql,
  team: string,
  film: string,
  rows: readonly NumberRow[],
  record?: Drawn,
): boolean {
  const read = readRows(rows, record?.paths ?? []);
  const parts = record ? readParts(record) : [];
  const found = filmState(sql, team, film);
  if (!found) return false;
  // What was closed for somebody who asked to be forgotten stays closed, also when this set was read from the film before.
  // Somebody who was only left out can be let back in, and then their paths open again here. Not if anybody else in
  // the film was forgotten: a closed path does not say whose it was, so all of them stay closed, to be safe.
  const before = forgottenIn(sql, team, film, true).length
    ? (stored(sql, team, film)?.rows ?? []).filter((row) => row[1] === null)
    : [];
  const shut = new Set(before.map((row) => row[0]));
  const kept = close(
    [...read.filter((row) => !shut.has(row[0])), ...before],
    parts,
    hiddenIn(sql, team, film, true),
  );
  const bodies = bodyRow(sql, team, film);
  sql.exec(
    "DELETE FROM hone_path_films WHERE team_id=? AND film=?",
    team,
    film,
  );
  sql.exec(
    "INSERT INTO hone_path_films(team_id,film,job,recording,parts) VALUES(?,?,?,?,?)",
    team,
    film,
    found.job,
    found.recording,
    JSON.stringify(parts),
  );
  insert(sql, team, film, kept);
  if (record) awaitBodies(sql, team, film, bodies);
  return true;
}

/**
 * For the making of a record alone: the closed paths are in it, as rows without a number. Never sent to a page. A mark
 * for the other team closes nothing here: it is asked at reading, and moves with the colors.
 */
export function numbersForMaking(
  sql: Sql,
  team: string,
  film: string,
): NumberRow[] | undefined {
  const found = stored(sql, team, film);
  return (
    found && close(found.rows, found.parts, hiddenIn(sql, team, film, true))
  );
}

/** The paths with a number that stay open when these sweaters are closed as well, one by one over their whole length. */
export function openPaths(
  sql: Sql,
  team: string,
  film: string,
  marks: (rows: readonly NumberRow[]) => Mark[],
): number[] {
  const found = stored(sql, team, film);
  if (!found) return [];
  const rows = close(found.rows, found.parts, hiddenIn(sql, team, film, true));
  return [
    ...new Set(
      close(rows, found.parts, marks(rows))
        .filter((row) => row[1] !== null)
        .map((row) => row[0]),
    ),
  ];
}

/**
 * The numbers every reader gets. Nothing: not done yet. Whoever is left out by now is closed here as well. No row says
 * that a path is closed, and none lies on a shift that touches one: a number there would be carried onto it.
 * `lasting` is for numbers that are counted into something stored (`forgottenIn`).
 */
export function numbersOf(
  sql: Sql,
  team: string,
  film: string,
  lasting = false,
): NumberRow[] | undefined {
  const found = stored(sql, team, film);
  if (!found) return;
  const marks = hiddenIn(sql, team, film, lasting);
  const rows = close(found.rows, found.parts, marks);
  const shut = new Set(rows.filter((row) => row[1] === null).map((r) => r[0]));
  const shifts = new Set(
    found.parts.filter((part) => shut.has(part[1])).map((part) => part[0]),
  );
  const paths = onPath(found.parts);
  return rows.filter(
    (row) =>
      row[1] !== null &&
      !paths
        .get(row[0])
        ?.some((part) => shifts.has(part[0]) && meets(row, part)),
  );
}

/**
 * The state of a film. A piece of work asks before it reads and again before it writes, and writes nothing when the
 * answer changed: the film was withdrawn, reviewed or imported again, or somebody in it was forgotten or left out.
 */
export function filmRevision(
  sql: Sql,
  team: string,
  film: string,
): string | undefined {
  const found = filmState(sql, team, film);
  if (!found) return;
  const closed = numbersForMaking(sql, team, film)
    ?.filter((row) => row[1] === null)
    .map((row) => row[0]);
  return sha256Hex(
    new TextEncoder().encode(
      JSON.stringify([
        found.state,
        hiddenIn(sql, team, film, true).map((m) => [m.number, m.color]),
        closed ?? [],
      ]),
    ),
  );
}

/** Takes the numbers of forgotten players out of the table itself, in every film of a team that has a mark. */
export function closeForgotten(sql: Sql, team: string) {
  if (
    !sql
      .exec(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='hone_paths'",
      )
      .toArray().length
  )
    return;
  for (const { film } of sql
    .exec<{ film: string }>(
      "SELECT film FROM hone_path_films WHERE team_id=?",
      team,
    )
    .toArray()) {
    const marks = forgottenIn(sql, team, film, true);
    const found = marks.length ? stored(sql, team, film) : undefined;
    if (!found) continue;
    const shut = close(found.rows, found.parts, marks).filter(
      (row) => row[1] === null,
    );
    sql.exec(
      "DELETE FROM hone_paths WHERE team_id=? AND film=? AND path IN (SELECT value->>0 FROM json_each(?))",
      team,
      film,
      JSON.stringify(shut),
    );
    insert(sql, team, film, shut);
  }
}
