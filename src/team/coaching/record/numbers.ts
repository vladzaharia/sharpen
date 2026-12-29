import { sha256Hex } from "../../../sha256";
import {
  filmFolder,
  forgottenIn,
  hiddenIn,
  leftOutOf,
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
import { readStudyAgain } from "../study-store";
import { checkRows, NoFit, type NumberRow } from "./carry";
import { MINUTE, maxId, maxSide, type PathRow, type Shift } from "./form";
import { ownColorSet } from "./grant";
import { hurryAgain } from "./making";
import { checkSheet } from "./sheet-check";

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
 * those where nobody read a number, and the record's files cannot be read at that moment. No player is in here.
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
  run: string | null;
  stale: number;
};
/** Taken before the film's row is written again: what is under way goes on, and finds the change by itself. */
const bodyRow = (sql: Sql, team: string, film: string) =>
  sql
    .exec<BodyRow>(
      "SELECT state,tries,next_at,run,stale FROM hone_bodies WHERE team_id=? AND film=?",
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
    "INSERT INTO hone_bodies(team_id,film,state,tries,next_at,run,stale) VALUES(?,?,?,?,?,?,?)",
    team,
    film,
    kept?.state ?? "waiting",
    kept?.tries ?? 0,
    kept?.next_at ?? Math.floor(Date.now() / 1000) + 3600,
    kept?.run ?? null,
    before?.stale ?? 0,
  );
}

/** Where somebody stood in a reading that is gone: how what was said of them finds them in the next one. */
export type Stood = {
  /** Of the sweater, by its side. Null: not known. */
  color: number | null;
  /** Of the other side's. Not there in what has waited since before it was kept. */
  other?: number | null;
  kind: string;
  /** Tenths of a second, feet, and whether nobody else was near. */
  at: (readonly [m: number, x: number, y: number, alone: number])[];
  /** Of a change by hand: the stretch as it was read, and the others of its shift, as read and as counted. */
  said?: {
    number: number;
    color: number | null;
    first: number;
    last: number;
    worn: [read: number, counted: number, first: number, last: number][];
  };
};

/** A stretch somebody changed by hand, found by its path and first moment. `number` null: they can't tell. */
export type Fix = {
  path: number;
  first: number;
  /** The tenth of a second that was looked at: what finds the stretch again in a new set. */
  moment: number;
  number: number | null;
  by: string;
  at: number;
  /** It waits for a place in a later reading. */
  stood?: Stood;
  /**
   * Nobody said this one: it stands for the change that waits under that path (`marksFor` in again-carry.ts). Zero where
   * the shift is mostly somebody else's: taking it back there closes no change that waits.
   */
  of?: number;
};

/** The number of a stretch where somebody can't tell. No sweater has it, so nothing is carried across it. */
export const UNKNOWN = -1;

/**
 * Changes by hand lie beside the rows and go with them: what was read stays, and taking one back deletes it. The rows
 * lose the two columns that wrote over a reading.
 */
export function initNumberFixes(sql: Sql) {
  sql.exec(`CREATE TABLE hone_paths_new (
    team_id TEXT NOT NULL, film TEXT NOT NULL, path INTEGER NOT NULL,
    number INTEGER, color INTEGER, reads INTEGER NOT NULL, sure INTEGER NOT NULL,
    first INTEGER NOT NULL, last INTEGER NOT NULL,
    PRIMARY KEY(team_id,film,path,first),
    FOREIGN KEY(team_id,film) REFERENCES hone_path_films(team_id,film) ON DELETE CASCADE
  );
  INSERT INTO hone_paths_new SELECT team_id,film,path,number,color,reads,sure,first,last FROM hone_paths;
  DROP TABLE hone_paths;
  ALTER TABLE hone_paths_new RENAME TO hone_paths;
  CREATE TABLE IF NOT EXISTS hone_number_fixes (
    team_id TEXT NOT NULL, film TEXT NOT NULL, path INTEGER NOT NULL, first INTEGER NOT NULL,
    moment INTEGER NOT NULL, number INTEGER, by TEXT NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY(team_id,film,path,first),
    FOREIGN KEY(team_id,film) REFERENCES hone_path_films(team_id,film) ON DELETE CASCADE
  )`);
}

/**
 * A player's answers to "Is this you?" lie beside the rows and go with them. A shift is found by its first stretch.
 * Nobody but that player ever reads theirs.
 */
export function initTaps(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_taps (
    team_id TEXT NOT NULL, film TEXT NOT NULL, person_id TEXT NOT NULL,
    path INTEGER NOT NULL, first INTEGER NOT NULL,
    answer TEXT NOT NULL CHECK(answer IN ('me','not')), at INTEGER NOT NULL,
    PRIMARY KEY(team_id,film,person_id,path,first),
    FOREIGN KEY(team_id,film) REFERENCES hone_path_films(team_id,film) ON DELETE CASCADE
  )`);
}

/**
 * What was said of a film's old paths and has no certain place on the new ones waits in the same tables, under a path
 * below zero, with where that person stood. On a real path `waits` is the path below zero of the change it stands for.
 */
export function initWaits(sql: Sql) {
  for (const table of ["hone_number_fixes", "hone_taps"])
    if (!hasColumn(sql, table, "waits"))
      sql.exec(`ALTER TABLE ${table} ADD COLUMN waits TEXT`);
}

// Forgetting and reading also run where the Teams module failed before installing a table or a column.
const hasColumn = (sql: Sql, table: string, column: string) =>
  sql
    .exec("SELECT 1 FROM pragma_table_info(?) WHERE name=?", table, column)
    .toArray().length > 0;
const hasTaps = (sql: Sql) => hasColumn(sql, "hone_taps", "path");

/** The changes and answers that wait. They show nowhere and count for nothing. */
export function waitingOf(sql: Sql, team: string, film: string) {
  const all = <T extends Fix | Tap>(table: string, columns: string) =>
    hasColumn(sql, table, "waits")
      ? sql
          .exec<Record<string, SqlStorageValue>>(
            `SELECT ${columns},at,waits FROM ${table} WHERE team_id=? AND film=? AND path<0 ORDER BY path DESC`,
            team,
            film,
          )
          .toArray()
          .map(
            ({ waits, ...said }) =>
              ({ ...said, stood: JSON.parse(waits as string) }) as T & {
                stood: Stood;
              },
          )
      : [];
  return {
    fixes: all<Fix>("hone_number_fixes", "path,first,moment,number,by"),
    taps: all<Tap>("hone_taps", "person_id,path,first,answer"),
  };
}

export type Tap = {
  person_id: string;
  path: number;
  first: number;
  answer: "me" | "not";
  at: number;
  /** It waits for a place in a later reading. */
  stood?: Stood;
  /** It stands for the "Not me" that waits under that path (`denials` in again-carry.ts). */
  of?: number;
};

export const tapsOfFilm = (sql: Sql, team: string, film: string) =>
  hasTaps(sql)
    ? sql
        .exec<Omit<Tap, "of" | "stood"> & { waits: string | null }>(
          `SELECT person_id,path,first,answer,at,${hasColumn(sql, "hone_taps", "waits") ? "waits" : "NULL waits"}
            FROM hone_taps WHERE team_id=? AND film=? AND path>0`,
          team,
          film,
        )
        .toArray()
        .map(
          ({ waits, ...tap }): Tap =>
            waits === null ? tap : { ...tap, of: Number(waits) },
        )
    : [];

export function putTap(sql: Sql, team: string, film: string, tap: Tap) {
  sql.exec(
    "INSERT OR REPLACE INTO hone_taps(team_id,film,person_id,path,first,answer,at,waits) VALUES(?,?,?,?,?,?,?,?)",
    team,
    film,
    tap.person_id,
    tap.path,
    tap.first,
    tap.answer,
    tap.at,
    tap.stood ? JSON.stringify(tap.stood) : (tap.of?.toString() ?? null),
  );
}

export const dropTap = (
  sql: Sql,
  team: string,
  film: string,
  person: string,
  path: number,
  first: number,
) =>
  sql.exec(
    "DELETE FROM hone_taps WHERE team_id=? AND film=? AND person_id=? AND path=? AND first=?",
    team,
    film,
    person,
    path,
    first,
  );

/** The shifts of one film, each by its stretches. */
function shiftParts(parts: readonly Part[]) {
  const shifts = new Map<number, Part[]>();
  for (const part of parts) {
    const some = shifts.get(part[0]);
    if (some) some.push(part);
    else shifts.set(part[0], [part]);
  }
  return shifts;
}

/**
 * One player's answers as they count now, by shift. `me` and `not` are theirs to count by; `given` is what they pressed,
 * also where it counts for nothing: two who both say Me to a shift. `stands` says under which path the one waits that an
 * answer stands for: that was one press, on whichever of those shifts. A shift somebody changed by hand, or one that
 * touches a closed path, is in `shut`: nothing is asked or counted there. Only what stands for a change that waits is
 * nobody's word on that shift, so a "Not me" counts beside it.
 */
export function tapsOf(
  sql: Sql,
  team: string,
  film: string,
  person: string,
  claims: (people: string[]) => Set<string>,
) {
  const found = stored(sql, team, film);
  if (!found) return;
  const closed = new Set(closedIn(sql, team, film));
  const fixes = fixesOf(sql, team, film);
  const shut = new Set<number>();
  const settled = new Set<number>();
  const starts = new Map<string, number>();
  for (const [shift, parts] of shiftParts(found.parts)) {
    for (const [, path, first, last] of parts) {
      starts.set(`${path}/${first}`, shift);
      const changes = fixes.filter(
        (f) => f.path === path && first <= f.moment && f.moment <= last,
      );
      if (closed.has(path) || changes.length) shut.add(shift);
      if (closed.has(path) || changes.some((f) => f.of === undefined))
        settled.add(shift);
    }
  }
  const all = tapsOfFilm(sql, team, film);
  const shiftOf = (tap: Tap) => starts.get(`${tap.path}/${tap.first}`);
  const mes = all.filter((t) => t.person_id !== person && t.answer === "me");
  const claiming = claims([...new Set(mes.map((t) => t.person_id))]);
  const others = new Set(
    mes.filter((t) => claiming.has(t.person_id)).map(shiftOf),
  );
  const given = new Map<number, "me" | "not">();
  const stands = new Map<number, number>();
  for (const tap of all) {
    const shift = shiftOf(tap);
    if (tap.person_id !== person || shift === undefined) continue;
    given.set(shift, tap.answer);
    if (tap.of !== undefined) stands.set(shift, tap.of);
  }
  const counts = (answer: "me" | "not") =>
    [...given].flatMap(([shift, said]) =>
      said === answer &&
      !(said === "me" ? shut : settled).has(shift) &&
      !(said === "me" && others.has(shift))
        ? [shift]
        : [],
    );
  const { parts } = found;
  return { me: counts("me"), not: counts("not"), given, stands, shut, parts };
}

/** A new set keeps the answers about a shift that is the same stretches in it. */
function keptTaps(taps: readonly Tap[], old: Stored, now: Stored) {
  const shapes = ({ parts }: Stored) =>
    new Map(
      [...shiftParts(parts).values()].flatMap((some) => {
        const shape = JSON.stringify(some.map((p) => p.slice(1)));
        return some.map((p) => [`${p[1]}/${p[2]}`, shape] as const);
      }),
    );
  const before: Map<string, string> = shapes(old);
  const after: Map<string, string> = shapes(now);
  return taps.filter((tap) => {
    const key = `${tap.path}/${tap.first}`;
    return before.has(key) && before.get(key) === after.get(key);
  });
}

const hasFixes = (sql: Sql) => hasColumn(sql, "hone_number_fixes", "path");

export const fixesOf = (sql: Sql, team: string, film: string) =>
  hasFixes(sql)
    ? sql
        .exec<Omit<Fix, "of" | "stood"> & { waits: string | null }>(
          `SELECT path,first,moment,number,by,at,${hasColumn(sql, "hone_number_fixes", "waits") ? "waits" : "NULL waits"}
            FROM hone_number_fixes WHERE team_id=? AND film=? AND path>0 ORDER BY at,moment`,
          team,
          film,
        )
        .toArray()
        .map(
          ({ waits, ...fix }): Fix =>
            waits === null ? fix : { ...fix, of: Number(waits) },
        )
    : [];

/**
 * Empties and queues the study of a film, which is kept under its review or its day, and keeps who was left out of it
 * then.
 */
export function readFilmAgain(
  sql: Sql,
  team: string,
  film: string,
  now: number,
) {
  const [study] = sql
    .exec<{ source: string | null }>(
      `SELECT CASE WHEN f.job IS NULL THEN 'scrimmage-'||s.local_date ELSE f.film END source
        FROM hone_path_films f LEFT JOIN hone_scrimmages s ON s.team_id=f.team_id AND ${recording("s")}=f.recording
        WHERE f.team_id=? AND f.film=?`,
      team,
      film,
    )
    .toArray();
  if (!study?.source) return;
  readStudyAgain(sql, team, study.source, now);
  keepSeen(
    sql,
    team,
    film,
    stampOf(sql, team),
    digest(shutIn(sql, team, film)),
  );
}

/** `seen` is what the team's films went by, and who is left out of this one. */
const stampOf = (sql: Sql, team: string) => digest(leftOutOf(sql, team));
const keepSeen = (
  sql: Sql,
  team: string,
  film: string,
  stamp: string,
  shut: string,
) =>
  sql.exec(
    "UPDATE hone_path_films SET seen=? WHERE team_id=? AND film=?",
    `${stamp}:${shut}`,
    team,
    film,
  );

/**
 * Somebody may have been left out, or a sweater may be theirs by now. A change by hand put what was counted of them under
 * another number, which no mark covers, so a film with a change is studied again when who is left out of it moved. Its
 * state does not count: a new set of numbers reads it again by itself. A film is only worked through when what its team's
 * films go by moved since it was last looked at, or its numbers are new. One that fails is left for the next time.
 */
export function readChanged(sql: Sql, now: number) {
  if (!hasFixes(sql)) return;
  const stamps = new Map<string, string>();
  for (const { team, film, seen } of sql
    .exec<{ team: string; film: string; seen: string | null }>(
      `SELECT team_id team,film,seen FROM hone_path_films
        WHERE (team_id,film) IN (SELECT team_id,film FROM hone_number_fixes)`,
    )
    .toArray()) {
    try {
      const stamp = stamps.get(team) ?? stampOf(sql, team);
      stamps.set(team, stamp);
      const [before, was] = seen?.split(":") ?? [];
      if (before === stamp || !filmState(sql, team, film)) continue;
      const shut = digest(shutIn(sql, team, film));
      if (shut === was) keepSeen(sql, team, film, stamp, shut);
      else readFilmAgain(sql, team, film, now);
    } catch {
      console.error("hone-film-reread-failed");
    }
  }
}

export function putFix(sql: Sql, team: string, film: string, fix: Fix) {
  sql.exec(
    "INSERT OR REPLACE INTO hone_number_fixes(team_id,film,path,first,moment,number,by,at,waits) VALUES(?,?,?,?,?,?,?,?,?)",
    team,
    film,
    fix.path,
    fix.first,
    fix.moment,
    fix.number,
    fix.by,
    fix.at,
    fix.stood ? JSON.stringify(fix.stood) : (fix.of?.toString() ?? null),
  );
}

/** The rows with the changes on them. A closed path has none. */
export function lay(rows: readonly NumberRow[], fixes: readonly Fix[]) {
  const by = new Map(fixes.map((f) => [`${f.path}/${f.first}`, f.number]));
  return rows.map((row): NumberRow => {
    const [path, number, color, reads, , first, last] = row;
    const to = by.get(`${path}/${first}`);
    if (number === null || to === undefined) return row;
    return to === null
      ? [path, UNKNOWN, null, 0, 0, first, last]
      : [path, to, color, reads, 100, first, last];
  });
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
 * `also` closes as the rows do and is not in the answer: a number that was read and the one it was changed to both
 * protect.
 */
function close(
  rows: readonly NumberRow[],
  parts: readonly Part[],
  marks: Mark[],
  also: readonly NumberRow[] = [],
) {
  const paths = onPath(parts);
  const theirs = [...rows, ...also].filter(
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
export function stored(
  sql: Sql,
  team: string,
  film: string,
): Stored | undefined {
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

/** For a sheet that came after the film: each reading is checked once. */
export function checkLate(sql: Sql, team: string, job: string) {
  for (const { film } of sql
    .exec<{ film: string }>(
      "SELECT film FROM hone_path_films WHERE team_id=? AND job=? AND checked=0",
      team,
      job,
    )
    .toArray()) {
    const done = stored(sql, team, film);
    if (!done) continue;
    checkSheet(
      sql,
      team,
      film,
      job,
      done.rows,
      fixesOf(sql, team, film),
      hiddenIn(sql, team, film, true),
    );
  }
}

/** A film's numbers as stored, with the changes by hand: to tell whether they changed, without working them out. */
export const numbersAsStored = (sql: Sql, team: string, film: string) =>
  JSON.stringify([stored(sql, team, film), fixesOf(sql, team, film)]);

/** What was read, without the changes by hand. */
export const readOf = (sql: Sql, team: string, film: string) =>
  stored(sql, team, film)?.rows ?? [];

/**
 * The changes a new set takes over: the path is as long as it was, a stretch on it holds the moment that was looked at,
 * and it does not read the same by now.
 */
function kept(fixes: readonly Fix[], old: Stored, now: Stored): readonly Fix[] {
  const length = ({ rows, parts }: Stored, path: number) => {
    const shifted = parts.filter((p) => p[1] === path);
    const some = shifted.length
      ? shifted.map((p) => [p[2], p[3]] as const)
      : rows.filter((r) => r[0] === path).map((r) => [r[5], r[6]] as const);
    return `${Math.min(...some.map((s) => s[0]))}-${Math.max(...some.map((s) => s[1]))}`;
  };
  return fixes.flatMap((fix) => {
    const row = now.rows.find(
      (r) => r[0] === fix.path && r[5] <= fix.moment && fix.moment <= r[6],
    );
    return row &&
      row[1] !== fix.number &&
      length(old, fix.path) === length(now, fix.path)
      ? [{ ...fix, first: row[5] }]
      : [];
  });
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
      !(color === null || between(color, 1, maxSide)) ||
      !between(reads, 1, maxId) ||
      !between(sure, 0, 100) ||
      !between(first, 0, maxMinutes * MINUTE) ||
      !between(last, first, maxMinutes * MINUTE) ||
      n > maxOfPath
    )
      throw new NoFit();
  }
  if (read.length > maxStretches) throw new NoFit();
  return read;
}

type Waiting = ReturnType<typeof waitingOf>;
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
    throw new NoFit();
  return parts;
}

/**
 * The numbers of a film, all of them at once, in the place of those before. The record belongs to them: without its
 * shifts a path of somebody who was forgotten stays open where no number was read. A film without a record gets no rows:
 * its digits stay in its files. False when the film went or was withdrawn meanwhile. Throws before it writes on rows out
 * of form. `carried` is for a film that was read again: the changes and answers, already on its new paths
 * (`switchNumbers`).
 */
export function writeNumbers(
  sql: Sql,
  team: string,
  film: string,
  rows: readonly NumberRow[],
  record?: Drawn,
  carried?: { fixes: Fix[]; taps: Tap[]; waiting: Waiting },
): boolean {
  const read = readRows(rows, record?.paths ?? []);
  const parts = record ? readParts(record) : [];
  const found = filmState(sql, team, film);
  if (!found) return false;
  // What was closed for somebody who asked to be forgotten stays closed, also when this set was read from the film before.
  // Somebody who was only left out can be let back in, and then their paths open again here. Not if anybody else in
  // the film was forgotten: a closed path does not say whose it was, so all of them stay closed, to be safe.
  const gone = forgottenIn(sql, team, film, true);
  const old = stored(sql, team, film);
  const before = gone.length
    ? (old?.rows ?? []).filter((row) => row[1] === null)
    : [];
  const shut = new Set(before.map((row) => row[0]));
  const next = [...read.filter((row) => !shut.has(row[0])), ...before];
  const changes = fixesOf(sql, team, film);
  const fixes =
    carried?.fixes ?? (old ? kept(changes, old, { rows: next, parts }) : []);
  const laid = lay(next, fixes);
  // A path closed for somebody who was forgotten takes its changes with it. One closed for somebody left out keeps them.
  const lost = new Set(
    close(next, parts, gone, laid)
      .filter((row) => row[1] === null)
      .map((row) => row[0]),
  );
  const taps =
    carried?.taps ??
    (old
      ? keptTaps(tapsOfFilm(sql, team, film), old, { rows: next, parts })
      : []);
  const waiting = carried?.waiting ?? waitingOf(sql, team, film);
  const bodies = bodyRow(sql, team, film);
  const hidden = hiddenIn(sql, team, film, true);
  const closed = close(next, parts, hidden, laid);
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
  insert(sql, team, film, closed);
  for (const fix of fixes)
    if (!lost.has(fix.path)) putFix(sql, team, film, fix);
  // A film in which somebody was forgotten is never read again, and a change that waits may be about them.
  if (!gone.length)
    for (const fix of waiting.fixes) putFix(sql, team, film, fix);
  for (const tap of [...taps, ...waiting.taps]) putTap(sql, team, film, tap);
  // The study counted by the changes on the set before. One that is gone now would leave it under the wrong number.
  if (changes.length || carried)
    readFilmAgain(sql, team, film, Math.floor(Date.now() / 1000));
  if (record) awaitBodies(sql, team, film, bodies);
  if (found.job) checkSheet(sql, team, film, found.job, closed, fixes, hidden);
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
  lasting = true,
): NumberRow[] | undefined {
  const found = stored(sql, team, film);
  return (
    found &&
    close(
      found.rows,
      found.parts,
      hiddenIn(sql, team, film, lasting),
      lay(found.rows, fixesOf(sql, team, film)),
    )
  );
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
  const laid = lay(found.rows, fixesOf(sql, team, film));
  const rows = close(laid, found.parts, marks, found.rows);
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
  return digest([found.state, ...shutIn(sql, team, film)]);
}

const digest = (value: unknown) =>
  sha256Hex(new TextEncoder().encode(JSON.stringify(value)));

/** The closed paths of a film. Without `lasting` also those of the other team's. Nothing: no numbers yet. */
export const closedIn = (
  sql: Sql,
  team: string,
  film: string,
  lasting = false,
) =>
  numbersForMaking(sql, team, film, lasting)
    ?.filter((row) => row[1] === null)
    .map((row) => row[0]);

/** The marks of a film and the paths that are closed: who is left out of it. */
const shutIn = (sql: Sql, team: string, film: string) => [
  hiddenIn(sql, team, film, true).map((m) => [m.number, m.color]),
  closedIn(sql, team, film, true) ?? [],
];

// Forgetting also runs where the Teams module failed before installing the table.
export const hasBodies = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='hone_bodies'",
    )
    .toArray().length > 0;

/**
 * Bodies in which somebody is who is left out by now are stale: `dropStale` takes them away, and they are made anew. Only
 * a path that was open when they were made counts, so letting somebody back in costs nothing. `seen` is what the closed
 * paths went by when they were last compared: the whole film is read only when that moved. It runs where a mark, a fix or
 * a color changes, and in each alarm for whatever else closes a path. A film that cannot be compared is stale as well.
 */
export function outdateBodies(sql: Sql, now: number) {
  if (!hasBodies(sql)) return;
  const teams = new Map<string, unknown[]>();
  for (const { team, film, shut, seen } of sql
    .exec<{ team: string; film: string; shut: string; seen: string | null }>(
      "SELECT team_id team,film,shut,seen FROM hone_bodies WHERE state IN ('running','done')",
    )
    .toArray()) {
    // A try that is under way finds the change by itself, and its files go when it has ended.
    const outdate = (stamp: string | null, closed: string) => {
      sql.exec(
        `UPDATE hone_bodies SET stale=1,seen=?,shut=?,state=iif(state='done','waiting',state),
          tries=iif(state='done',0,tries),next_at=iif(state='done',?,next_at) WHERE team_id=? AND film=?`,
        ...[stamp, closed, now, team, film],
      );
      hurryAgain(sql, team, film);
    };
    try {
      const out = teams.get(team) ?? leftOutOf(sql, team);
      teams.set(team, out);
      const color = ownColorSet(sql, film.slice("game-".length)) ?? 0;
      const stamp = digest([out, fixesOf(sql, team, film), color]);
      const closed = stamp === seen ? undefined : closedIn(sql, team, film);
      if (!closed) continue;
      const before = new Set(JSON.parse(shut) as number[]);
      if (closed.every((path) => before.has(path)))
        sql.exec(
          "UPDATE hone_bodies SET seen=? WHERE team_id=? AND film=?",
          ...[stamp, team, film],
        );
      else outdate(stamp, JSON.stringify(closed));
    } catch {
      console.error("hone-film-bodies-compare-failed");
      outdate(null, shut);
    }
  }
}

/** Takes the numbers of forgotten players out of the table itself, in every film of a team that has a mark. */
export function closeForgotten(sql: Sql, team: string, now: number) {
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
    hurryAgain(sql, team, film);
    const laid = lay(found.rows, fixesOf(sql, team, film));
    const shut = close(found.rows, found.parts, marks, laid).filter(
      (row) => row[1] === null,
    );
    sql.exec(
      "DELETE FROM hone_paths WHERE team_id=? AND film=? AND path IN (SELECT value->>0 FROM json_each(?))",
      team,
      film,
      JSON.stringify(shut),
    );
    insert(sql, team, film, shut);
    if (
      hasFixes(sql) &&
      sql
        .exec(
          "DELETE FROM hone_number_fixes WHERE team_id=? AND film=? AND (path<0 OR path IN (SELECT value->>0 FROM json_each(?))) RETURNING path",
          team,
          film,
          JSON.stringify(shut),
        )
        .toArray().length
    )
      // What was counted under the other number may be theirs: nothing of it stays to be read.
      readFilmAgain(sql, team, film, now);
  }
}
