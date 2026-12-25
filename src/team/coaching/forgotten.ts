import { InputError } from "../../errors";
import { printColor, printNumber } from "./replay-print";
import type { MotionAccumulator, StudyMotion } from "./study-motion";

type Sql = Pick<SqlStorage, "exec">;
type Mark = { number: number; color: number };

/**
 * The sweaters of forgotten players, by the film's own folder: `game-<job>`, or `scrimmage-<hash>`. Never the date: two
 * teams can skate on one day, and a day can be imported again with another recording. No person. Color 0 is a color
 * nobody knows, and stands for every sweater with that number. The marks go with the film's files.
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

export const forgottenIn = (sql: Sql, team: string, film: string) =>
  installed(sql)
    ? sql
        .exec<Mark>(
          "SELECT number,color FROM hone_forgotten WHERE team_id=? AND film=?",
          team,
          film,
        )
        .toArray()
    : [];

export function dropMarks(sql: Sql, team: string, film: string) {
  if (installed(sql))
    sql.exec(
      "DELETE FROM hone_forgotten WHERE team_id=? AND film=?",
      team,
      film,
    );
}

type Study = {
  motion: string | null;
  lessons: string | null;
  progress: string | null;
};

/** What was read from a film, without the sweaters that were forgotten in it. */
export function withoutForgotten(marks: Mark[], study: Study): Study {
  if (!marks.length) return study;
  const stays = ({ number, color }: Mark) =>
    !marks.some(
      (m) => m.number === number && (!m.color || !color || m.color === color),
    );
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
