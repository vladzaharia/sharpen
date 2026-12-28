import { InputError } from "../../errors";
import { localDate } from "../../local-time";
import { DEFAULT_TIMEZONE } from "../../zones";
import { ownColorSet } from "./record/grant";
import { hurryAgain, readAgainTarget } from "./record/making";
import { closeForgotten, outdateBodies } from "./record/numbers";
import { historyPrefix } from "./replays";
import { sameSession } from "./scrimmage-conflicts";
import type { ScrimmageReport } from "./scrimmage-types";
import { hasRecording, recording } from "./storage";
import {
  keepSweaters,
  type MotionAccumulator,
  type StudyMotion,
} from "./study-motion";

type Sql = Pick<SqlStorage, "exec">;
/** The stored color of a mark for somebody of the other team. */
const OTHER_SIDE = -1;
/** As answered for a film, a color below 0 stands for every color but that one. */
export type Mark = { number: number; color: number };

/**
 * The sweaters of forgotten players. A review's marks are its game's, under `game-<game>`: every camera and every later
 * review shows the same people, so they stay as long as the game does. A recording's marks are its day's, under
 * `day-<date>`: a day can be imported again with another recording, and they were there all the same. That can hide
 * somebody else with that number on that day. A review without a game has both, its own id and its day. No person. Color
 * 0 stands for every sweater with that number, and every mark of a player of ours has it: what was noted and what is read
 * can differ. `OTHER_SIDE` marks somebody of the other team (`forgetOtherSide`): no color is stored for them, because the
 * colors of a game can be corrected afterwards.
 */
export function initForgotten(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_forgotten (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    film TEXT NOT NULL, number INTEGER NOT NULL, color INTEGER NOT NULL,
    at INTEGER NOT NULL, PRIMARY KEY(team_id,film,number,color)
  )`);
}

/** Nobody puts a player who asked to be forgotten back on a sweater, except that player. */
export function checkForgotten(
  sql: Sql,
  userId: string,
  links: { personId: string; number: number }[],
) {
  const [row] = sql
    .exec<{ number: number }>(
      `SELECT value->>'$.number' number FROM json_each(?1)
        WHERE value->>'$.personId' IN (SELECT person_id FROM lineup_excluded)
          AND value->>'$.personId' IS NOT (SELECT person_id FROM profiles WHERE discord_id=?2)
        LIMIT 1`,
      JSON.stringify(links),
      userId,
    )
    .toArray();
  if (row)
    // Says nothing of why: that somebody asked to be left out is not told.
    throw new InputError(`Choose another player for ${row.number}.`);
}

/** The film's own folder, also from the folder of one of its readings. */
export const filmFolder = (prefix: string) => {
  const pieces = prefix.split("/");
  return (pieces[0] === "replays" ? pieces[2] : pieces.at(-2)) ?? "";
};

// Alarms read these even when the Teams module failed before installing the table.
const installed = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='hone_forgotten'",
    )
    .toArray().length > 0;

/** The folder's own name does not depend on the server. `report` holds at least what `recording` keeps. */
export const recordingFolder = (team: string, report: string) =>
  filmFolder(historyPrefix("", team, JSON.parse(report) as ScrimmageReport));

type Clock = { date?: string; startsAt: number; endsAt: number };
/** The days a recording lies on in Los Angeles: two when it runs past midnight. */
function daysOf({ date, startsAt, endsAt }: Clock) {
  const first = Math.floor(startsAt);
  const last = Math.max(first, Math.ceil(endsAt) - 1);
  const days = [first, last].map((at) => localDate(at, DEFAULT_TIMEZONE));
  return [...(date ? [date] : []), ...days].map((day) => `day-${day}`);
}

/** A team's recordings: the folder of each, and the names of its days and of the games it is a film of. */
const recordingsOf = (sql: Sql, team: string) =>
  sql
    .exec<{ report: string; games: string }>(
      `SELECT ${recording("s")} report,
          (SELECT json_group_array('game-'||g.id) FROM games g WHERE ${sameSession}) games
        FROM hone_scrimmages s WHERE s.team_id=? AND ${hasRecording("s")}`,
      team,
    )
    .toArray()
    .map(({ report, games }) => ({
      folder: recordingFolder(team, report),
      same: [
        ...daysOf(JSON.parse(report) as Clock),
        ...(JSON.parse(games) as string[]),
      ],
    }));

/** Every name the marks of a film are under. */
export function markNames(
  sql: Sql,
  team: string,
  film: string,
  recordings = recordingsOf(sql, team),
) {
  const [job] = sql
    .exec<Clock & { game: string; alone: number }>(
      `SELECT coalesce(game_id,id) game,game_id IS NULL alone,starts_at startsAt,coalesce(ends_at,starts_at+1) endsAt
        FROM hone_jobs WHERE team_id=? AND 'game-'||id=?`,
      team,
      film,
    )
    .toArray();
  const name = job ? `game-${job.game}` : film;
  const names = new Set([name, ...(job?.alone ? daysOf(job) : [])]);
  for (const { folder, same } of recordings) {
    if (folder === film) names.delete(film);
    if (folder === film || same.includes(name))
      for (const one of same) names.add(one);
  }
  return [...names];
}

/**
 * The sweaters nobody may be told from in this film. A mark for the other team covers every color but the one staff set
 * as ours, and every color until they do: a color that was only read can be wrong. It only hides: with `lasting`, for what is closed or deleted in
 * storage, it is not answered, since any color may yet turn out to be ours.
 */
export function forgottenIn(
  sql: Sql,
  team: string,
  film: string,
  lasting = false,
): Mark[] {
  if (
    !installed(sql) ||
    !sql
      .exec("SELECT 1 FROM hone_forgotten WHERE team_id=? LIMIT 1", team)
      .toArray().length
  )
    return [];
  const marks = sql
    .exec<Mark>(
      `SELECT DISTINCT number,color FROM hone_forgotten
        WHERE team_id=? AND film IN (SELECT value FROM json_each(?)) ORDER BY number,color`,
      team,
      JSON.stringify(markNames(sql, team, film)),
    )
    .toArray();
  if (!marks.some((m) => m.color === OTHER_SIDE)) return marks;
  if (lasting) return marks.filter((m) => m.color !== OTHER_SIDE);
  const own = ownColorSet(sql, film.slice("game-".length));
  return marks.map(({ number, color }) => ({
    number,
    color: color === OTHER_SIDE ? (own ? -own : 0) : color,
  }));
}

/** Marks a sweater in a film, and in every other film of the same people. */
export function markForgotten(
  sql: Sql,
  { team_id, film, number, color }: Sweater,
  now: number,
) {
  for (const name of markNames(sql, team_id, film))
    sql.exec(
      "INSERT OR IGNORE INTO hone_forgotten(team_id,film,number,color,at) VALUES (?,?,?,?,?)",
      team_id,
      name,
      number,
      color,
      now,
    );
}

export type Sweater = Mark & { team_id: string; film: string };
/** Every sweater these people were linked to in film, also where the link is disputed. `people` is a list in JSON. */
export function sweatersOf(sql: Sql, people: string): Sweater[] {
  const theirs = "IN (SELECT value FROM json_each(?1))";
  return sql
    .exec<Sweater>(
      `SELECT j.team_id,'game-'||n.job film,n.number,0 color FROM hone_numbers n
          JOIN hone_jobs j ON j.id=n.job WHERE n.person_id ${theirs}
        UNION SELECT team_id,'day-'||local_date,number,0 FROM hone_scrimmage_links WHERE person_id ${theirs}
        UNION SELECT r.team_id,'day-'||r.local_date,r.number,0 FROM hone_scrimmage_roster r JOIN player_league_links k
          ON r.slot->>0=k.provider AND r.slot->>1=k.league_ref AND r.slot->>4=k.player_ref WHERE k.person_id ${theirs}`,
      people,
    )
    .toArray();
}

/** Everybody who is left out of film by now, under any id they were joined to, as a list in JSON. */
function leftOut(sql: Sql) {
  const [out] = sql
    .exec<{ people: string }>(
      `WITH RECURSIVE up(id) AS (
        SELECT person_id FROM lineup_excluded UNION SELECT p.merged_into FROM people p JOIN up ON p.id=up.id
        WHERE p.merged_into IS NOT NULL
      ), every(id) AS (
        SELECT id FROM up UNION SELECT p.id FROM people p JOIN every e ON p.merged_into=e.id
      ) SELECT json_group_array(id) people FROM every`,
    )
    .toArray();
  return out?.people ?? "[]";
}

/**
 * What `hiddenIn` of any film of a team goes by, cheap to ask. Empty where nobody is left out and nothing is marked:
 * then only a film's own numbers close its paths.
 */
export function leftOutOf(sql: Sql, team: string): unknown[] {
  const marks = installed(sql)
    ? sql
        .exec(
          "SELECT film,number,color FROM hone_forgotten WHERE team_id=? ORDER BY film,number,color",
          team,
        )
        .toArray()
    : [];
  const theirs = sweatersOf(sql, leftOut(sql)).filter(
    (s) => s.team_id === team,
  );
  if (!marks.length && !theirs.length) return [];
  // These say which film is which other film.
  const jobs = sql
    .exec(
      "SELECT id,game_id,starts_at,ends_at FROM hone_jobs WHERE team_id=? ORDER BY id",
      team,
    )
    .toArray();
  return [marks, theirs, recordingsOf(sql, team), jobs];
}

/** The marks of a film, and the sweaters of everybody who is left out of film by now, under any id they were joined to. */
export function hiddenIn(
  sql: Sql,
  team: string,
  film: string,
  lasting = false,
): Mark[] {
  const some = sweatersOf(sql, leftOut(sql)).filter((s) => s.team_id === team);
  const recordings = some.length ? recordingsOf(sql, team) : [];
  const names = new Set(
    some.length ? markNames(sql, team, film, recordings) : [],
  );
  const theirs = some.filter((s) =>
    markNames(sql, team, s.film, recordings).some((name) => names.has(name)),
  );
  const all = [...forgottenIn(sql, team, film, lasting), ...theirs].map(
    ({ number, color }) => ({ number, color }),
  );
  return all
    .filter(
      (m, i) =>
        all.findIndex((o) => o.number === m.number && o.color === m.color) ===
        i,
    )
    .sort((a, b) => a.number - b.number || a.color - b.color);
}

/** After a film's files are gone. A game that is still there keeps its marks for its next review, and a day always does. */
export function dropMarks(sql: Sql, team: string, film: string) {
  if (installed(sql))
    sql.exec(
      `DELETE FROM hone_forgotten WHERE team_id=?1 AND film=?2
        AND NOT EXISTS (SELECT 1 FROM games WHERE 'game-'||id=?2)
        AND NOT EXISTS (SELECT 1 FROM hone_jobs WHERE 'game-'||id=?2)`,
      team,
      film,
    );
}

/**
 * Before this step a review's marks had its own name and a recording's its folder's. Now they are the game's, and go when
 * it does, and the day's. All are in every color: another camera or a new reading may see the sweater in another one.
 */
export function marksOfGames(sql: Sql) {
  sql.exec(`UPDATE OR IGNORE hone_forgotten SET film='game-'||j.game_id FROM hone_jobs j
      WHERE j.team_id=hone_forgotten.team_id AND 'game-'||j.id=hone_forgotten.film AND j.game_id IS NOT NULL;
    DELETE FROM hone_forgotten WHERE film IN (
      SELECT 'game-'||id FROM hone_jobs WHERE game_id IS NOT NULL AND game_id<>id);
    CREATE TRIGGER IF NOT EXISTS hone_forgotten_game AFTER DELETE ON games BEGIN
      DELETE FROM hone_forgotten WHERE team_id=OLD.team_id AND film='game-'||OLD.id;
    END`);
  for (const { at, ...mark } of sql
    .exec<Sweater & { at: number }>(
      "SELECT team_id,film,number,color,at FROM hone_forgotten",
    )
    .toArray()) {
    markForgotten(sql, { ...mark, color: 0 }, at);
    if (!markNames(sql, mark.team_id, mark.film).includes(mark.film))
      sql.exec(
        "DELETE FROM hone_forgotten WHERE team_id=? AND film=?",
        mark.team_id,
        mark.film,
      );
  }
  // The loop left each of these a mark in every color.
  sql.exec("DELETE FROM hone_forgotten WHERE color<>0");
}

/** Whether a sweater is one of these. A color nobody knows, on either side, is every color. */
export const marked = (marks: Mark[], number: number, color: number | null) =>
  marks.some(
    (m) =>
      m.number === number &&
      (!m.color ||
        !color ||
        (m.color < 0 ? color !== -m.color : color === m.color)),
  );

type Study = {
  motion: string | null;
  lessons: string | null;
  progress: string | null;
};

/** What was read from a film, without the sweaters that were forgotten in it. */
export function withoutForgotten(marks: Mark[], study: Study): Study {
  if (!marks.length) return study;
  const stays = ({ number, color }: Mark) => !marked(marks, number, color);
  const without = <T>(json: string | null, change: (value: T) => void) => {
    if (json === null) return null;
    const value = JSON.parse(json) as T;
    change(value);
    return JSON.stringify(value);
  };
  return {
    motion: without<StudyMotion>(study.motion, (m) => {
      m.jerseys = m.jerseys.filter(stays);
      m.pairs = m.pairs.filter(({ a, b, color }) =>
        [a, b].every((number) => stays({ number, color })),
      );
      if (m.routes) m.routes = m.routes.filter(stays);
    }),
    lessons: without<{ observations?: { positions: Mark[] } | null }>(
      study.lessons,
      ({ observations }) => {
        if (observations)
          observations.positions = observations.positions.filter(stays);
      },
    ),
    progress: without<MotionAccumulator>(study.progress, (m) =>
      keepSweaters(m, stays),
    ),
  };
}

/**
 * Takes what a team's marks cover out of what is stored: its studies, which the season is told from, and its record's
 * numbers. Maps, jumps and later readings ask the marks themselves.
 */
export function clearMarked(sql: Sql, team: string, now: number) {
  for (const { id, film } of sql
    .exec<{ id: number; film: string }>(
      "SELECT id,source film FROM hone_studies WHERE team_id=? AND source LIKE 'game-%'",
      team,
    )
    .toArray())
    clearStudy(sql, id, forgottenIn(sql, team, film, true));
  for (const { id, report } of sql
    .exec<{ id: number; report: string }>(
      `SELECT d.id,${recording("s")} report FROM hone_studies d JOIN hone_scrimmages s
        ON s.team_id=d.team_id AND d.source='scrimmage-'||s.local_date WHERE d.team_id=? AND ${hasRecording("s")}`,
      team,
    )
    .toArray())
    clearStudy(
      sql,
      id,
      forgottenIn(sql, team, recordingFolder(team, report), true),
    );
  closeForgotten(sql, team, now);
}

function clearStudy(sql: Sql, id: number, marks: Mark[]) {
  if (!marks.length) return;
  const kept = withoutForgotten(
    marks,
    sql
      .exec<{
        motion: string | null;
        lessons: string | null;
        progress: string | null;
      }>("SELECT motion,lessons,progress FROM hone_studies WHERE id=?", id)
      .one(),
  );
  sql.exec(
    "UPDATE hone_studies SET motion=?,lessons=?,progress=? WHERE id=?",
    kept.motion,
    kept.lessons,
    kept.progress,
    id,
  );
}

/**
 * Somebody of the other team, who asked with a number and a game: that number in every color but ours, so a reading
 * that names their color differently is covered too. Nothing is deleted: ours with the same number is told again as
 * soon as the film's colors say it is ours.
 */
export function forgetOtherSide(
  sql: Sql,
  film: { team_id: string; film: string; number: number },
  now: number,
) {
  markForgotten(sql, { ...film, color: OTHER_SIDE }, now);
  outdateBodies(sql, now);
  // A film with a mark is not switched: what lies beside it goes, also where it has no bodies.
  for (const { target } of sql
    .exec<{ target: string }>(
      "SELECT target FROM hone_replay_cleanup WHERE team_id=? AND kind='own' AND attempts=0",
      film.team_id,
    )
    .toArray()) {
    const again = readAgainTarget(target);
    if (again && forgottenIn(sql, film.team_id, again.film).length)
      hurryAgain(sql, film.team_id, again.film);
  }
}
