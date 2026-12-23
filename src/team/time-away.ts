/**
 * Time away: the days are kept, so a night that is made or moved into them is answered Out in the
 * same transaction as the game (the triggers of `timeAwaySchema`), whoever writes the game. A night
 * the person answered themselves keeps their answer. An answer time away gave carries `away_id`,
 * which any answer after it clears.
 */
import { Temporal } from "@js-temporal/polyfill";
import { InputError } from "../errors";
import { afterAnswer } from "./answer-effects";
import { type Answerer, answer, answerOf } from "./availability";

type Sql = Pick<SqlStorage, "exec">;

/** A night moved out of every range of that person loses the answer a range gave. */
const LEFT = `DELETE FROM availability WHERE game_id = NEW.id AND away_id IS NOT NULL
  AND NEW.starts_at <> OLD.starts_at AND NOT EXISTS (
  SELECT 1 FROM time_away a WHERE a.person_id = availability.person_id
    AND NEW.starts_at >= a.starts_at AND NEW.starts_at < a.ends_at);`;
/** On the team now: added by hand, holding one of its roles, or on its current league roster. */
const ON_TEAM = `EXISTS (SELECT 1 FROM teams t WHERE t.id = NEW.team_id AND t.archived_at IS NULL) AND (
  EXISTS (SELECT 1 FROM team_players tp JOIN people p ON p.id = tp.person_id
    WHERE tp.person_id = a.person_id AND tp.team_id = NEW.team_id AND p.merged_into IS NULL)
  OR EXISTS (SELECT 1 FROM profiles pr, json_each(pr.roles) held JOIN team_roles tr ON tr.role_id = held.value
    WHERE pr.person_id = a.person_id AND tr.team_id = NEW.team_id)
  OR EXISTS (SELECT 1 FROM player_league_links pl
    JOIN available_league_links l ON l.team_id = NEW.team_id AND l.provider = pl.provider AND l.league_ref = pl.league_ref AND l.conflict IS NULL
      AND l.confirmed_at = (SELECT MAX(m.confirmed_at) FROM available_league_links m WHERE m.team_id = l.team_id AND m.conflict IS NULL)
    JOIN league_roster r ON r.provider = l.provider AND r.league_ref = l.league_ref AND r.season_ref = l.season_ref
      AND r.league_team_ref = l.league_team_ref AND r.player_ref = pl.player_ref AND r.removed_at IS NULL
    WHERE pl.person_id = a.person_id AND pl.conflict IS NULL))`;
const COVERED = `FROM time_away a
  WHERE NEW.status = 'scheduled' AND NEW.archived_at IS NULL
    AND NEW.starts_at >= a.starts_at AND NEW.starts_at < a.ends_at AND NEW.starts_at > a.at
    AND ${ON_TEAM}
    AND NOT EXISTS (SELECT 1 FROM availability v WHERE v.game_id = NEW.id AND v.person_id = a.person_id)
  GROUP BY a.person_id`;
// The log first: after the answer is in, nobody is left uncovered.
const ENTERED = `INSERT INTO availability_log (game_id, person_id, status, timing, source, set_by, at)
  SELECT NEW.id, a.person_id, 'out', 'on_time', 'away', a.person_id, a.at ${COVERED};
  INSERT INTO availability (game_id, person_id, status, note, source, set_by, set_at, first_set_at, away_id)
  SELECT NEW.id, a.person_id, 'out', '', 'away', a.person_id, a.at, a.at, a.id ${COVERED};`;

/** Safe to run twice. */
export function timeAwaySchema(sql: Sql) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS time_away (
      id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id),
      first_day TEXT NOT NULL, last_day TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL,
      at INTEGER NOT NULL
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

/** The most trips one person keeps. */
const MOST_TRIPS = 20;
const DAY = 86_400;

/** The Workshop asks even when the team module never installed the table. */
const installed = (sql: Sql) =>
  sql
    .exec("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='time_away'")
    .toArray().length > 0;

/** Drops the trips that are over; run by the alarm and before a save. */
export const forgetOldTrips = (sql: Sql, now: number) => {
  if (installed(sql)) sql.exec("DELETE FROM time_away WHERE ends_at <= ?", now);
};

/** When the alarm next drops a trip: the day boundary after the first one ends, epoch seconds. */
export function oldTripsWake(sql: Sql) {
  if (!installed(sql)) return null;
  const { next } = sql
    .exec<{ next: number | null }>("SELECT MIN(ends_at) AS next FROM time_away")
    .one();
  return next === null ? null : Math.ceil(next / DAY) * DAY;
}

/** The person's trips still on or to come, soonest first. */
export const tripsOf = (sql: Sql, personId: string, now: number) =>
  sql
    .exec<{ id: string; first_day: string; last_day: string }>(
      "SELECT id, first_day, last_day FROM time_away WHERE person_id = ? AND ends_at > ? ORDER BY starts_at",
      personId,
      now,
    )
    .toArray();

/** Who is away when a game starts. */
export const awayAt = (sql: Sql, startsAt: number) =>
  new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM time_away WHERE starts_at <= ? AND ends_at > ?",
        startsAt,
        startsAt,
      )
      .toArray()
      .map((row) => row.person_id),
  );

/**
 * Keeps the days, whole in the server's time zone, and answers Out for every night already in them.
 * `games` are the person's nights ahead.
 */
export function saveTimeAway(
  sql: Sql,
  who: Answerer,
  now: number,
  away: {
    first: Temporal.PlainDate;
    last: Temporal.PlainDate;
    zone: string;
    games: readonly { id: string; starts_at: number }[];
  },
) {
  forgetOldTrips(sql, now);
  const midnight = (day: Temporal.PlainDate) =>
    day.toZonedDateTime(away.zone).epochMilliseconds / 1000;
  const from = midnight(away.first);
  const until = midnight(away.last.add({ days: 1 }));
  if (until <= from || until <= now)
    throw new InputError("Those days are over. Nothing was saved", "to");
  // The same days saved again are the same trip.
  const kept = sql
    .exec<{ id: string }>(
      "SELECT id FROM time_away WHERE person_id = ? AND starts_at = ? AND ends_at = ?",
      who.personId,
      from,
      until,
    )
    .toArray()[0];
  const yearOn = Temporal.Instant.fromEpochMilliseconds(now * 1000)
    .toZonedDateTimeISO(away.zone)
    .toPlainDate()
    .add({ years: 1 });
  if (Temporal.PlainDate.compare(away.last, yearOn) > 0)
    throw new InputError("Time away is a year ahead at most", "to");
  if (!kept && tripsOf(sql, who.personId, now).length >= MOST_TRIPS)
    throw new InputError(
      `${MOST_TRIPS} trips is the most. Remove one first`,
      "from",
    );
  const id = kept?.id ?? crypto.randomUUID();
  if (!kept)
    sql.exec(
      "INSERT INTO time_away (id, person_id, first_day, last_day, starts_at, ends_at, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      id,
      who.personId,
      away.first.toString(),
      away.last.toString(),
      from,
      until,
      now,
    );
  let out = 0;
  let refused: string | undefined;
  for (const game of away.games) {
    if (game.starts_at < from || game.starts_at >= until) continue;
    // An Out already given stays his own, so taking the trip back leaves it.
    const before = answerOf(sql, game.id, who.personId);
    if (before?.status === "out" && !before.reconfirm) {
      out++;
      continue;
    }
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

/** Takes back one trip and only the answers it gave, on nights still ahead. */
export function takeTimeAwayBack(
  sql: Sql,
  personId: string,
  tripId: string,
  now: number,
) {
  const nights = sql
    .exec<{ game_id: string; other: string | null }>(
      `SELECT v.game_id, (SELECT a.id FROM time_away a WHERE a.person_id = v.person_id AND a.id <> v.away_id
         AND g.starts_at >= a.starts_at AND g.starts_at < a.ends_at LIMIT 1) AS other
       FROM availability v JOIN games g ON g.id = v.game_id
       WHERE v.person_id = ? AND v.away_id = ? AND g.starts_at > ?`,
      personId,
      tripId,
      now,
    )
    .toArray();
  sql.exec(
    "DELETE FROM time_away WHERE id = ? AND person_id = ?",
    tripId,
    personId,
  );
  for (const { game_id, other } of nights) {
    if (other) {
      sql.exec(
        "UPDATE availability SET away_id = ? WHERE game_id = ? AND person_id = ?",
        other,
        game_id,
        personId,
      );
      continue;
    }
    sql.exec(
      "DELETE FROM availability WHERE game_id = ? AND person_id = ?",
      game_id,
      personId,
    );
    afterAnswer(sql, { id: game_id }, personId, now, false);
  }
}
