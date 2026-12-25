import { InputError } from "../../errors";
import { printColor, printNumber } from "./replay-print";
import { historyPrefix } from "./replays";
import { sameSession } from "./scrimmage-conflicts";
import type { ScrimmageReport } from "./scrimmage-types";
import { hasRecording, recording } from "./storage";
import type { MotionAccumulator, StudyMotion } from "./study-motion";

type Sql = Pick<SqlStorage, "exec">;
export type Mark = { number: number; color: number };

/**
 * The sweaters of forgotten players. A review's marks are its game's, under `game-<game>`: every camera and every later
 * review shows the same people, so they stay as long as the game does. A review without a game stands alone, under its
 * own id. A recording's marks are under its folder, `scrimmage-<hash>`, and go with its files. Never the date: two teams
 * can skate on one day, and a day can be imported again with another recording. No person. Color 0 is a color nobody
 * knows, and stands for every sweater with that number.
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
    throw new InputError(
      `Leave ${row.number} without a player. They asked to be left out of film.`,
    );
}

/** The film's own folder: the last piece of its prefix. */
export const filmFolder = (prefix: string) => prefix.split("/").at(-2) ?? "";

// Alarms read these even when the Teams module failed before installing the table.
const installed = (sql: Sql) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='hone_forgotten'",
    )
    .toArray().length > 0;

/** The name a film's marks are under. */
const markName = (sql: Sql, team: string, film: string) => {
  const [row] = sql
    .exec<{ game: string }>(
      "SELECT coalesce(game_id,id) game FROM hone_jobs WHERE team_id=? AND 'game-'||id=?",
      team,
      film,
    )
    .toArray();
  return row ? `game-${row.game}` : film;
};

/** The folder's own name does not depend on the server. `report` holds at least what `recording` keeps. */
export const recordingFolder = (team: string, report: string) =>
  filmFolder(historyPrefix("", team, JSON.parse(report) as ScrimmageReport));

/** Every name that shows the same people: a scrimmage's recording and the reviews of its game. */
export function markNames(sql: Sql, team: string, film: string) {
  const name = markName(sql, team, film);
  const same = sql
    .exec<{ game: string; report: string }>(
      `SELECT 'game-'||g.id game,${recording("s")} report FROM games g
        JOIN hone_scrimmages s ON ${sameSession}
        WHERE g.team_id=?1 AND ${hasRecording("s")}
          AND (?2 NOT LIKE 'game-%' OR 'game-'||g.id=?2)`,
      team,
      name,
    )
    .toArray()
    .map((row) => [row.game, recordingFolder(team, row.report)])
    .filter((names) => names.includes(name));
  return [...new Set([name, ...same.flat()])];
}

/** The sweaters nobody may be told from in this film. */
export function forgottenIn(sql: Sql, team: string, film: string): Mark[] {
  if (
    !installed(sql) ||
    !sql
      .exec("SELECT 1 FROM hone_forgotten WHERE team_id=? LIMIT 1", team)
      .toArray().length
  )
    return [];
  return sql
    .exec<Mark>(
      `SELECT DISTINCT number,color FROM hone_forgotten
        WHERE team_id=? AND film IN (SELECT value FROM json_each(?)) ORDER BY number,color`,
      team,
      JSON.stringify(markNames(sql, team, film)),
    )
    .toArray();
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
  return [
    ...sql
      .exec<Sweater>(
        `SELECT j.team_id,'game-'||n.job film,n.number,n.color FROM hone_numbers n
          JOIN hone_jobs j ON j.id=n.job WHERE n.person_id ${theirs}`,
        people,
      )
      .toArray(),
    ...sql
      .exec<Mark & { team_id: string; report: string }>(
        `SELECT s.team_id,n.number,coalesce(c.color,0) color,${recording("s")} report
          FROM hone_scrimmages s JOIN (
            SELECT team_id,local_date,number FROM hone_scrimmage_links WHERE person_id ${theirs}
            UNION SELECT r.team_id,r.local_date,r.number FROM hone_scrimmage_roster r JOIN player_league_links k
              ON r.slot->>0=k.provider AND r.slot->>1=k.league_ref AND r.slot->>4=k.player_ref WHERE k.person_id ${theirs}
          ) n USING(team_id,local_date) LEFT JOIN hone_scrimmage_colors c USING(team_id,local_date,number)
          WHERE ${hasRecording("s")}`,
        people,
      )
      .toArray()
      .map(({ report, ...s }) => ({
        ...s,
        film: recordingFolder(s.team_id, report),
      })),
  ];
}

/** The marks of a film, and the sweaters of everybody who is left out of film by now, under any id they were joined to. */
export function hiddenIn(sql: Sql, team: string, film: string): Mark[] {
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
  const names = new Set(markNames(sql, team, film));
  const theirs = sweatersOf(sql, out?.people ?? "[]").filter(
    (s) =>
      s.team_id === team &&
      markNames(sql, team, s.film).some((name) => names.has(name)),
  );
  const all = [...forgottenIn(sql, team, film), ...theirs].map(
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

/** After a film's files are gone. A game that is still there keeps its marks for its next review. */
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

/** Before this step a review's marks had its own name. Now they are its game's, and go when the game does. */
export function marksOfGames(sql: Sql) {
  sql.exec(`UPDATE OR IGNORE hone_forgotten SET film='game-'||j.game_id FROM hone_jobs j
      WHERE j.team_id=hone_forgotten.team_id AND 'game-'||j.id=hone_forgotten.film AND j.game_id IS NOT NULL;
    DELETE FROM hone_forgotten WHERE film IN (
      SELECT 'game-'||id FROM hone_jobs WHERE game_id IS NOT NULL AND game_id<>id);
    CREATE TRIGGER IF NOT EXISTS hone_forgotten_game AFTER DELETE ON games BEGIN
      DELETE FROM hone_forgotten WHERE team_id=OLD.team_id AND film='game-'||OLD.id;
    END`);
}

/** Whether a sweater is one of these. A color nobody knows, on either side, is every color. */
export const marked = (marks: Mark[], number: number, color: number | null) =>
  marks.some(
    (m) => m.number === number && (!m.color || !color || m.color === color),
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
  const keyStays = (key: number) =>
    stays({ number: printNumber(key), color: printColor(key) });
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
    progress: without<MotionAccumulator>(study.progress, (m) => {
      m.live = m.live.filter((run) => keyStays(run.key));
      if (m.reads)
        m.reads = Object.fromEntries(
          Object.entries(m.reads).filter(([, read]) => stays(read)),
        );
      const keep = (
        totals: MotionAccumulator["pairs"],
        still: (key: number) => boolean,
      ) => {
        totals.rows = Object.fromEntries(
          Object.entries(totals.rows).filter(([key]) => still(Number(key))),
        );
        totals.size = Object.keys(totals.rows).length;
      };
      keep(m.jerseys, keyStays);
      // A pair is the first sweater's key and the other's number, in one color.
      keep(m.pairs, (key) => {
        const first = Math.floor(key / 100);
        return (
          keyStays(first) &&
          stays({ number: printNumber(key), color: printColor(first) })
        );
      });
    }),
  };
}
