/**
 * Time away: the days are kept, so a night that is made or moved into them is answered Out in the
 * same transaction as the game (the triggers of `timeAwaySchema`), whoever writes the game. A night
 * the person answered themselves keeps their answer. An answer time away gave carries `away_id`,
 * which any answer after it clears.
 */
import type { Temporal } from "@js-temporal/polyfill";
import { InputError } from "../errors";
import { type Answerer, answer } from "./availability";

type Sql = Pick<SqlStorage, "exec">;

/** An answer given by time away stays only while a range of that person still holds the night. */
const LEFT = `DELETE FROM availability WHERE game_id = NEW.id AND away_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM time_away a WHERE a.person_id = availability.person_id
    AND NEW.starts_at >= a.starts_at AND NEW.starts_at < a.ends_at);`;
const ENTERED = `INSERT INTO availability (game_id, person_id, status, note, source, set_by, set_at, first_set_at, away_id)
  SELECT NEW.id, a.person_id, 'out', a.note, 'away', a.person_id, a.at, a.at, a.id FROM time_away a
  WHERE NEW.status = 'scheduled' AND NEW.archived_at IS NULL
    AND NEW.starts_at >= a.starts_at AND NEW.starts_at < a.ends_at AND NEW.starts_at > a.at
    AND (NEW.team_id IN (SELECT value FROM json_each(a.teams))
      OR EXISTS (SELECT 1 FROM team_players p WHERE p.person_id = a.person_id AND p.team_id = NEW.team_id))
    AND NOT EXISTS (SELECT 1 FROM availability v WHERE v.game_id = NEW.id AND v.person_id = a.person_id)
  GROUP BY a.person_id;`;

/** Safe to run twice. */
export function timeAwaySchema(sql: Sql) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS time_away (
      id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id),
      first_day TEXT NOT NULL, last_day TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL,
      teams TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS time_away_person ON time_away(person_id);
  `);
  if (
    !sql
      .exec<{ name: string }>("PRAGMA table_info(availability)")
      .toArray()
      .some((column) => column.name === "away_id")
  )
    sql.exec("ALTER TABLE availability ADD COLUMN away_id TEXT");
  sql.exec(`
    CREATE TRIGGER IF NOT EXISTS time_away_game_made AFTER INSERT ON games BEGIN ${ENTERED} END;
    CREATE TRIGGER IF NOT EXISTS time_away_game_moved
      AFTER UPDATE OF starts_at, status, archived_at, team_id ON games BEGIN ${LEFT} ${ENTERED} END;
  `);
}

const clearOver = (sql: Sql, now: number) =>
  sql.exec("DELETE FROM time_away WHERE ends_at <= ?", now);

export const isAway = (sql: Sql, personId: string, now: number) =>
  sql
    .exec(
      "SELECT 1 FROM time_away WHERE person_id = ? AND ends_at > ?",
      personId,
      now,
    )
    .toArray().length > 0;

/**
 * Keeps the days, whole in the server's time zone, and answers Out for every night already in them.
 * `games` are the person's nights ahead on `teams`.
 */
export function saveTimeAway(
  sql: Sql,
  who: Answerer,
  now: number,
  away: {
    first: Temporal.PlainDate;
    last: Temporal.PlainDate;
    zone: string;
    teams: readonly string[];
    games: readonly { id: string; starts_at: number }[];
  },
) {
  clearOver(sql, now);
  const midnight = (day: Temporal.PlainDate) =>
    day.toZonedDateTime(away.zone).epochMilliseconds / 1000;
  const from = midnight(away.first);
  const until = midnight(away.last.add({ days: 1 }));
  if (until <= from || until <= now)
    throw new InputError("Those days are over. Nothing was saved", "to");
  const id = crypto.randomUUID();
  sql.exec(
    "INSERT INTO time_away (id, person_id, first_day, last_day, starts_at, ends_at, teams, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    who.personId,
    away.first.toString(),
    away.last.toString(),
    from,
    until,
    JSON.stringify(away.teams),
    now,
  );
  let out = 0;
  let refused: string | undefined;
  for (const game of away.games) {
    if (game.starts_at < from || game.starts_at >= until) continue;
    try {
      const saved = answer(sql, who, now, {
        gameId: game.id,
        status: "out",
        source: "away",
      });
      if (saved.changed)
        sql.exec(
          "UPDATE availability SET away_id = ? WHERE game_id = ? AND person_id = ?",
          id,
          game.id,
          who.personId,
        );
      out++;
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      refused = error.message;
    }
  }
  return { out, refused };
}

/** Takes back the days and only the answers they gave, on nights still ahead. */
export function takeTimeAwayBack(sql: Sql, personId: string, now: number) {
  sql.exec(
    "DELETE FROM availability WHERE person_id = ? AND away_id IS NOT NULL AND game_id IN (SELECT id FROM games WHERE starts_at > ?)",
    personId,
    now,
  );
  sql.exec("DELETE FROM time_away WHERE person_id = ?", personId);
}
