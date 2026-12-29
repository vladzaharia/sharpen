import { onGameMerged } from "../league/game-merged";
import { markNames, type Sweater } from "./forgotten";

type Sql = Pick<SqlStorage, "exec">;

/**
 * Thumbs up and down on what Hone+ says: one row for a person and an answer. A row stands on lasting facts, never on
 * the id of a clip, because a film that is read again gets new ones. `game` and the subject's own game change
 * together, in the merge below. A written review is of many films: `films` has them all. A comment's text is for
 * Sharpen's operators, and Cloudflare's own model reads it without the person's name or account: no other page,
 * message, log or audit row has it.
 */
export function initRatings(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_ratings (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('play','step','habit','lineup','review')),
    game TEXT NOT NULL DEFAULT '',
    key TEXT NOT NULL,
    fixture TEXT, second REAL, number INTEGER,
    subject TEXT NOT NULL CHECK (json_valid(subject)),
    verdict TEXT NOT NULL CHECK (verdict IN ('up','down')),
    reason TEXT CHECK (reason IS NULL OR (verdict='down' AND reason IN
      ('notMe','didntHappen','notUseful','wrongTeam','wrongPosition'))),
    comment TEXT CHECK (comment IS NULL OR length(comment) BETWEEN 1 AND 300),
    said TEXT NOT NULL CHECK (length(said) <= 600),
    role TEXT NOT NULL CHECK (role IN ('player','captain','coach')),
    maker TEXT NOT NULL CHECK (maker IN ('hosted','tracking','rules')),
    made TEXT NOT NULL CHECK (json_valid(made)),
    films TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(films)),
    first INTEGER NOT NULL, at INTEGER NOT NULL,
    UNIQUE (team_id, person_id, kind, game, key)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS hone_ratings_game ON hone_ratings(team_id, game);
  CREATE TABLE IF NOT EXISTS hone_rating_hours (
    discord_id TEXT PRIMARY KEY,
    since INTEGER NOT NULL,
    count INTEGER NOT NULL
  ) STRICT;`);
  // What was said of a film goes with it, whoever takes it away. So does what was said of a review it was part of.
  const review = (film: string) =>
    `(kind='review' AND EXISTS (SELECT 1 FROM json_each(films) WHERE value=${film}))`;
  const drop = `DELETE FROM hone_ratings WHERE team_id=OLD.team_id
    AND ((kind='play' AND fixture=OLD.fixture) OR ${review("OLD.fixture")});`;
  sql.exec(`CREATE TRIGGER IF NOT EXISTS hone_ratings_withdrawn AFTER UPDATE OF state ON hone_jobs
      WHEN NEW.state='withdrawn' AND OLD.state<>'withdrawn' BEGIN ${drop} END;
    CREATE TRIGGER IF NOT EXISTS hone_ratings_deleted AFTER DELETE ON hone_jobs BEGIN ${drop} END;
    CREATE TRIGGER IF NOT EXISTS hone_ratings_scrimmage AFTER DELETE ON hone_scrimmages BEGIN
      DELETE FROM hone_ratings WHERE team_id=OLD.team_id AND ${review("'scrimmage-'||OLD.local_date")}; END;`);
}

const HOUR = 3_600;
const AN_HOUR = 120;
/** Counts one press of this account, on a page or in Discord: the seconds to wait once an hour has too many. */
export function pressWait(sql: Sql, account: string, now: number) {
  sql.exec("DELETE FROM hone_rating_hours WHERE since<=?", now - HOUR);
  const { since, count } = sql
    .exec<{ since: number; count: number }>(
      `INSERT INTO hone_rating_hours(discord_id,since,count) VALUES(?,?,1)
        ON CONFLICT(discord_id) DO UPDATE SET count=count+1 RETURNING since,count`,
      account,
      now,
    )
    .one();
  return count > AN_HOUR ? since + HOUR - now : undefined;
}

/** Anybody's rating of a play of a forgotten player's sweater, in every review of that game. */
export function dropSweaterRatings(sql: Sql, sweaters: Sweater[]) {
  for (const { team_id, film, number } of sweaters)
    sql.exec(
      `WITH names AS (SELECT value FROM json_each(?3))
        DELETE FROM hone_ratings WHERE team_id=?1 AND kind='play' AND number=?2 AND (
          'game-'||game IN names OR fixture IN (SELECT fixture FROM hone_jobs
            WHERE team_id=?1 AND 'game-'||coalesce(game_id,id) IN names))`,
      team_id,
      number,
      JSON.stringify(markNames(sql, team_id, film)),
    );
}

onGameMerged(
  "ratings",
  (sql, from, to) => {
    // One answer has one rating: the later one stays.
    const same = `SELECT 1 FROM hone_ratings o WHERE o.team_id=hone_ratings.team_id
      AND o.person_id=hone_ratings.person_id AND o.kind=hone_ratings.kind AND o.key=hone_ratings.key`;
    sql.exec(
      `DELETE FROM hone_ratings WHERE game=?1 AND EXISTS (${same} AND o.game=?2 AND o.at>=hone_ratings.at)`,
      from,
      to,
    );
    sql.exec(
      `DELETE FROM hone_ratings WHERE game=?2 AND EXISTS (${same} AND o.game=?1)`,
      from,
      to,
    );
    sql.exec(
      "UPDATE hone_ratings SET game=?2,subject=json_set(subject,'$.game',?2) WHERE game=?1",
      from,
      to,
    );
  },
  // `tables` lists those with a `game_id`; a rating keeps its game in `game`.
  { after: ["coaching"] },
);
