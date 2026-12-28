import { onGameMerged } from "../league/game-merged";
import { attendanceAgrees, filmDateAgrees } from "../smartmatch/evidence";
import { noteSheet } from "./film-hints";
import { sessionSweater } from "./scrimmage-conflicts";

type Sql = Pick<SqlStorage, "exec">;

// Zero keeps the single number per competitive jersey and marks legacy
// sessions with no confirmed sweater. Only a private session supplies 1–16.
const numbersTable = `CREATE TABLE IF NOT EXISTS hone_numbers (
    job TEXT NOT NULL REFERENCES hone_jobs(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    number INTEGER NOT NULL CHECK(number BETWEEN 0 AND 99),
    goalie INTEGER NOT NULL, disputed INTEGER NOT NULL DEFAULT 0,
    color INTEGER NOT NULL DEFAULT 0 CHECK(typeof(color)='integer' AND color BETWEEN 0 AND 16),
    PRIMARY KEY(job,number,color), UNIQUE(job,person_id)
  );`;

export function initAnalysis(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_jobs (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    game_id TEXT REFERENCES games(id) ON DELETE CASCADE,
    fixture TEXT NOT NULL,
    level TEXT NOT NULL CHECK(level IN ('own','medium','deep')),
    kind TEXT NOT NULL,
    owner TEXT NOT NULL,
    state TEXT NOT NULL,
    created INTEGER NOT NULL, updated INTEGER NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER,
    home_ref TEXT NOT NULL, away_ref TEXT NOT NULL,
    home_name TEXT NOT NULL, away_name TEXT NOT NULL,
    our_side TEXT CHECK (our_side IN ('home','away')),
    request TEXT NOT NULL, quote TEXT NOT NULL,
    coverage TEXT, error TEXT,
    cache INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS hone_jobs_recent ON hone_jobs(team_id,active,starts_at);
  CREATE INDEX IF NOT EXISTS hone_jobs_game ON hone_jobs(game_id);
  CREATE INDEX IF NOT EXISTS hone_jobs_scope ON hone_jobs(team_id,fixture);
  ${numbersTable}
  CREATE TABLE IF NOT EXISTS hone_clips (
    id TEXT PRIMARY KEY, job TEXT NOT NULL REFERENCES hone_jobs(id) ON DELETE CASCADE,
    source TEXT NOT NULL, angle TEXT NOT NULL,
    start REAL NOT NULL, end REAL NOT NULL, at REAL NOT NULL, score INTEGER NOT NULL,
    expires INTEGER NOT NULL, samples TEXT, UNIQUE(job,source)
  );
  CREATE TABLE IF NOT EXISTS hone_reads (
    clip TEXT NOT NULL REFERENCES hone_clips(id) ON DELETE CASCADE,
    side TEXT NOT NULL CHECK(side IN ('home','away')),
    metric TEXT NOT NULL, observed INTEGER, confidence REAL NOT NULL,
    jersey INTEGER, unit TEXT, at REAL NOT NULL,
    PRIMARY KEY(clip,side,metric)
  );
  CREATE TABLE IF NOT EXISTS hone_uploads (
    id TEXT PRIMARY KEY, team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    owner TEXT NOT NULL, created INTEGER NOT NULL, bytes INTEGER NOT NULL,
    upload TEXT, parts TEXT, completed INTEGER, job TEXT,
    goalie_camera TEXT CHECK(goalie_camera IS NULL OR json_valid(goalie_camera))
  );
  CREATE INDEX IF NOT EXISTS hone_uploads_owner ON hone_uploads(team_id,owner,created);
  CREATE TABLE IF NOT EXISTS hone_options (
    team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
    data TEXT NOT NULL, revision INTEGER NOT NULL, updated INTEGER NOT NULL, actor TEXT NOT NULL
  )`);
}

export function initReviewedFrames(sql: Sql) {
  const columns = sql
    .exec<{ name: string }>("PRAGMA table_info(hone_reads)")
    .toArray();
  for (const column of ["before_at", "after_at"])
    if (!columns.some((c) => c.name === column))
      sql.exec(`ALTER TABLE hone_reads ADD COLUMN ${column} REAL`);
}

// Store only the seven inputs to historyPrefix. The JSON arrow preserves the
// original fractional offsets. Re-encoding a REAL in SQL can change the hash.
export const recording = (row: string) =>
  `json_object('date',${row}.local_date,
    'startsAt',${row}.report->'$.startsAt','endsAt',${row}.report->'$.endsAt',
    'video',json_object(
      'follow',json_object('id',${row}.report->'$.video.follow.id','start',${row}.report->'$.video.follow.start'),
      'rink',json_object('id',${row}.report->'$.video.rink.id','start',${row}.report->'$.video.rink.start')))`;

// A legacy report need only have a date and skaters to pass its table CHECK.
// Never copy an arbitrary JSON object or URL into a pending deletion.
export const hasRecording = (row: "OLD" | "NEW" | "s") =>
  `${row}.local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
   AND json_type(${row}.report,'$.startsAt') IN ('integer','real')
   AND json_type(${row}.report,'$.endsAt') IN ('integer','real')
   ${["follow", "rink"]
     .map((camera) => {
       const path = `$.video.${camera}`;
       const id = `json_extract(${row}.report,'${path}.id')`;
       return `AND json_type(${row}.report,'${path}.start') IN ('integer','real')
       AND json_type(${row}.report,'${path}.id')='text'
       AND length(${id}) BETWEEN 1 AND 80 AND ${id} NOT GLOB '*[^a-zA-Z0-9_-]*'`;
     })
     .join(" ")}`;

// If the same recording was restored and removed again, an in-flight empty
// listing predates the new removal. Revoke that lease before it can acknowledge.
const requeue =
  "ON CONFLICT(team_id,kind,target) DO UPDATE SET leased=0,next_attempt=0";
const enqueueJob = `INSERT INTO hone_replay_cleanup(team_id,kind,target)
    VALUES (OLD.team_id,CASE OLD.level WHEN 'own' THEN 'own' ELSE 'scout' END,OLD.id)
    ${requeue};`;
const enqueueHistory = `INSERT INTO hone_replay_cleanup(team_id,kind,target)
    VALUES (OLD.team_id,'history',${recording("OLD")}) ${requeue};`;

/** Another team's game, read for its record alone: it is on no list. */
export const recordOnly = (row: "j" | "hone_jobs") =>
  `CASE WHEN json_valid(${row}.request) THEN ${row}.request->>'$.recordOnly' IS NOT NULL ELSE 0 END`;

// Withdrawing a replay-only result preserves its independent billing state.
export const withdrawnFilm = (row: "OLD" | "NEW" | "j") =>
  `(${row}.state='withdrawn' OR (${row}.state IN ('failed','uncertain')
    AND ${row}.coverage IS NULL AND CASE WHEN json_valid(${row}.request)
      THEN json_extract(${row}.request,'$.replayWithdrawn') IS 1 ELSE 0 END))`;

// A failed analysis can still have a published recovery recording.
export const unpublishedFilm = (row: "NEW" | "j") =>
  `(${row}.state IN ('failed','uncertain','cancelled') AND ${row}.active=0 AND ${row}.coverage IS NULL)`;

const cleanupWithdrawn = `CREATE TRIGGER IF NOT EXISTS hone_cleanup_withdrawn AFTER UPDATE OF state,coverage,request ON hone_jobs
  WHEN ${withdrawnFilm("NEW")} AND NOT ${withdrawnFilm("OLD")} BEGIN
    ${enqueueJob}
    DELETE FROM hone_clips WHERE job=OLD.id;
    DELETE FROM hone_numbers WHERE job=OLD.id;
  END;`;

export function initSweaterColors(sql: Sql) {
  if (
    !sql
      .exec(
        "SELECT 1 FROM pragma_table_info('hone_clips') WHERE name='source_only'",
      )
      .toArray().length
  )
    sql.exec(
      "ALTER TABLE hone_clips ADD COLUMN source_only INTEGER NOT NULL DEFAULT 0 CHECK (source_only IN (0,1))",
    );
  const fields = sql
    .exec<{ name: string }>("PRAGMA table_info(hone_reads)")
    .toArray();
  for (const column of ["jersey_first", "jersey_last"]) {
    if (!fields.some((c) => c.name === column))
      sql.exec(`ALTER TABLE hone_reads ADD COLUMN ${column} REAL`);
  }
  if (!fields.some((c) => c.name === "jersey_points"))
    sql.exec("ALTER TABLE hone_reads ADD COLUMN jersey_points TEXT");
  const color = sql
    .exec<{ pk: number }>(
      "SELECT pk FROM pragma_table_info('hone_numbers') WHERE name='color'",
    )
    .toArray()[0];
  if (color?.pk === 3) return;
  // SQLite would rewrite the trigger on hone_jobs to target the old table.
  // Restore just that trigger without requeuing previously cleaned jobs.
  sql.exec(`DROP TRIGGER IF EXISTS hone_cleanup_withdrawn;
    ALTER TABLE hone_numbers RENAME TO hone_numbers_old;
    ${numbersTable}
    INSERT INTO hone_numbers(job,person_id,number,goalie,disputed,color)
      SELECT job,person_id,number,goalie,disputed,${color ? "color" : "0"} FROM hone_numbers_old;
    DROP TABLE hone_numbers_old;
    ${cleanupWithdrawn}`);
}

/** The still pictures of a cut of film, kept with the cut. */
export function initClipStills(sql: Sql) {
  if (
    !sql
      .exec("SELECT 1 FROM pragma_table_info('hone_clips') WHERE name='stills'")
      .toArray().length
  )
    sql.exec("ALTER TABLE hone_clips ADD COLUMN stills TEXT");
}

/** Which versions made a review, and what is kept of its doubts beside the
 * film. It follows its job through a merge and goes with it, or with its film. */
export function initRuns(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_runs (
    job TEXT PRIMARY KEY REFERENCES hone_jobs(id) ON DELETE CASCADE,
    mode TEXT NOT NULL CHECK(mode IN ('film','reread')),
    kind TEXT NOT NULL CHECK(kind IN ('game','playoff','scrimmage','practice')),
    versions TEXT, settings TEXT, commit_sha TEXT,
    seconds INTEGER NOT NULL DEFAULT 0,
    evidence TEXT NOT NULL CHECK(evidence IN ('stored','missing','none')),
    files INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0,
    digest TEXT, at INTEGER NOT NULL, expires INTEGER
  );
  CREATE TRIGGER IF NOT EXISTS hone_runs_withdrawn AFTER UPDATE OF state,coverage,request ON hone_jobs
  WHEN ${withdrawnFilm("NEW")} AND NOT ${withdrawnFilm("OLD")} BEGIN
    DELETE FROM hone_runs WHERE job=OLD.id;
  END`);
}

/** What kind of ice a play is from and the place its player had there. Both
 * are written with the play and never follow a later change of position. */
export function initPlayKinds(sql: Sql) {
  const fields = sql
    .exec<{ name: string }>("PRAGMA table_info(hone_reads)")
    .toArray();
  if (fields.some((c) => c.name === "role")) return;
  sql.exec(`ALTER TABLE hone_reads ADD COLUMN kind TEXT NOT NULL DEFAULT 'game' CHECK(kind IN ('game','scrimmage','practice'));
  ALTER TABLE hone_reads ADD COLUMN playoff INTEGER NOT NULL DEFAULT 0 CHECK(playoff IN (0,1));
  ALTER TABLE hone_reads ADD COLUMN role TEXT NOT NULL DEFAULT 'unknown' CHECK(role IN ('forward','defense','goalie','unknown'));
  -- An earlier play keeps what is certain. Its lineup can have changed since.
  UPDATE hone_reads SET kind=j.kind FROM hone_clips c JOIN hone_jobs j ON j.id=c.job
    WHERE c.id=hone_reads.clip AND j.kind IN ('scrimmage','practice');
  UPDATE hone_reads SET playoff=1 FROM hone_clips c JOIN hone_jobs j ON j.id=c.job
    WHERE c.id=hone_reads.clip AND j.kind='playoff';
  UPDATE hone_reads SET role='goalie' WHERE metric IN ('postSeal','steer','goaliePass','goalieSet','hold','reset');
  UPDATE hone_reads SET role='goalie' FROM hone_clips c JOIN hone_numbers n ON n.job=c.job
    WHERE c.id=hone_reads.clip AND n.goalie=1 AND hone_reads.jersey=n.number+100*n.color`);
}

/** An answer is about one recording: it goes when the scrimmage does, or when
 * another recording takes its date. */
export function filmEndTriggers(sql: Sql) {
  const forget = (row: "OLD" | "NEW") =>
    `DELETE FROM hone_film_sides
      WHERE team_id=${row}.team_id AND game='scrimmage-'||${row}.local_date`;
  sql.exec(`CREATE TRIGGER IF NOT EXISTS hone_ends_history_deleted AFTER DELETE ON hone_scrimmages BEGIN
    ${forget("OLD")};
  END;
  CREATE TRIGGER IF NOT EXISTS hone_ends_history_changed
  AFTER UPDATE OF team_id,local_date,report ON hone_scrimmages
  WHEN OLD.team_id<>NEW.team_id OR OLD.local_date<>NEW.local_date
    OR ${recording("OLD")}<>${recording("NEW")} BEGIN
    ${forget("OLD")};
  END;
  -- REPLACE can silently delete the old row without firing a delete trigger.
  CREATE TRIGGER IF NOT EXISTS hone_ends_history_replaced BEFORE INSERT ON hone_scrimmages
  WHEN EXISTS (SELECT 1 FROM hone_scrimmages s
    WHERE s.team_id=NEW.team_id AND s.local_date=NEW.local_date
      AND ${recording("s")}<>${recording("NEW")}) BEGIN
    ${forget("NEW")};
  END`);
}

/** The outbox must survive removal of both the job and its team. */
export function initReplayCleanup(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_replay_cleanup (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('own','scout','history')),
    target TEXT NOT NULL,
    next_attempt INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    leased INTEGER NOT NULL DEFAULT 0,
    UNIQUE(team_id,kind,target)
  );
  CREATE INDEX IF NOT EXISTS hone_replay_due ON hone_replay_cleanup(next_attempt);
  CREATE TRIGGER IF NOT EXISTS hone_cleanup_deleted AFTER DELETE ON hone_jobs BEGIN
    ${enqueueJob}
  END;
  CREATE TRIGGER IF NOT EXISTS hone_cleanup_interrupted AFTER UPDATE OF state ON hone_jobs
  WHEN OLD.state='running' AND ${unpublishedFilm("NEW")} BEGIN
    ${enqueueJob}
  END;
  ${cleanupWithdrawn}
  INSERT OR IGNORE INTO hone_replay_cleanup(team_id,kind,target)
    SELECT team_id,CASE level WHEN 'own' THEN 'own' ELSE 'scout' END,id
    FROM hone_jobs j WHERE ${withdrawnFilm("j")};
  CREATE TRIGGER IF NOT EXISTS hone_cleanup_history_deleted AFTER DELETE ON hone_scrimmages
  WHEN ${hasRecording("OLD")} BEGIN
    ${enqueueHistory}
  END;
  CREATE TRIGGER IF NOT EXISTS hone_cleanup_history_changed
  AFTER UPDATE OF team_id,local_date,report ON hone_scrimmages
  WHEN ${hasRecording("OLD")} AND
    (OLD.team_id<>NEW.team_id OR ${recording("OLD")}<>${recording("NEW")}) BEGIN
    ${enqueueHistory}
  END;
  -- REPLACE can silently delete the old row without firing a delete trigger.
  CREATE TRIGGER IF NOT EXISTS hone_cleanup_history_replaced BEFORE INSERT ON hone_scrimmages BEGIN
    INSERT INTO hone_replay_cleanup(team_id,kind,target)
    SELECT s.team_id,'history',${recording("s")} FROM hone_scrimmages s
    WHERE s.team_id=NEW.team_id AND s.local_date=NEW.local_date
      AND ${hasRecording("s")} AND ${recording("s")}<>${recording("NEW")}
    ${requeue};
  END`);
}

// A failed or cancelled attempt cannot publish observations. A reservation
// can still start, and a running job may already have sent its original kit.
const gameReviews = `SELECT id,team_id,game_id,kind,starts_at,ends_at,request FROM hone_jobs
  WHERE game_id=?1 AND level='own'
    AND (state IN ('reserved','running') OR (state='complete' AND active=1))`;

// Compare the original assignments together, including earlier disputes.
// Neither the surviving game nor the first job to finish decides who wore
// a sweater. Keep each row so a late result cannot become a team clip.
function disputeMergedAssignments(sql: Sql, gameId: string) {
  sql.exec(
    `WITH links AS MATERIALIZED (
      SELECT n.*,j.team_id,j.kind,j.starts_at,j.ends_at
      FROM (${gameReviews}) j JOIN hone_numbers n ON n.job=j.id
    )
    UPDATE hone_numbers AS n SET disputed=1
    FROM links a JOIN links b ON a.job<>b.job AND a.team_id=b.team_id
      AND a.kind=b.kind AND a.starts_at=b.starts_at
      AND (a.ends_at=b.ends_at OR a.ends_at IS NULL OR b.ends_at IS NULL)
    WHERE n.job=a.job AND n.person_id=a.person_id AND a.disputed=0 AND (
      (a.person_id=b.person_id AND (b.disputed=1 OR a.number<>b.number OR a.goalie<>b.goalie
        OR (a.color<>0 AND b.color<>0 AND a.color<>b.color)))
      OR (a.person_id<>b.person_id AND a.number=b.number AND (
        a.kind NOT IN ('practice','scrimmage') OR a.color=0 OR b.color=0 OR a.color=b.color))
    )`,
    gameId,
  );
}

// A number-only report can coexist with a second sweater only when that
// same session assignment confirms both players and the report owner's role.
// Check the original receipt here. Playback also checks overlapping charts,
// but during a merge the survivor still has its previous date and clock.
export function disputeFilmConflicts(
  sql: Sql,
  gameId: string,
  scheduleId = gameId,
) {
  sql.exec(
    `WITH reviews AS (${gameReviews}), confirmed AS MATERIALIZED (
      SELECT n.*, (p.merged_into IS NULL AND ${attendanceAgrees}) eligible
      FROM reviews j JOIN hone_numbers n ON n.job=j.id
      JOIN people p ON p.id=n.person_id
      LEFT JOIN attendance a ON a.game_id=j.game_id AND a.person_id=n.person_id
      WHERE j.kind IN ('practice','scrimmage') AND n.disputed=0 AND ${sessionSweater}
    )
    UPDATE hone_numbers AS n SET disputed=1
    FROM reviews j JOIN game_film f ON f.game_id=j.game_id
    JOIN games g ON g.id=?2 AND g.team_id=j.team_id
    WHERE n.job=j.id AND n.disputed=0 AND ${filmDateAgrees}
      AND ((f.person_id=n.person_id AND (json_extract(f.report,'$.number')<>n.number
        OR (json_extract(f.report,'$.role')='goalie')<>n.goalie))
      OR (f.person_id<>n.person_id AND json_extract(f.report,'$.number')=n.number
        AND NOT EXISTS (
          SELECT 1 FROM confirmed owner JOIN confirmed peer
            ON peer.job=owner.job AND peer.number=owner.number AND peer.color<>owner.color
          WHERE j.kind=g.kind AND owner.eligible
            AND owner.job=j.id AND owner.person_id=f.person_id AND peer.person_id=n.person_id
            AND owner.goalie=(json_extract(f.report,'$.role')='goalie')
        )))`,
    gameId,
    scheduleId,
  );
}

onGameMerged(
  "coaching",
  (sql, from, to) => {
    sql.exec("UPDATE hone_jobs SET game_id=? WHERE game_id=?", to, from);
    // The survivor's sheet may be stored already.
    noteSheet(sql, to);
    sql.exec("DELETE FROM hone_sheet_news WHERE game_id=?", from);
    // The marks of forgotten players are the game's.
    sql.exec(
      "UPDATE OR REPLACE hone_forgotten SET film='game-'||? WHERE film='game-'||?",
      to,
      from,
    );
    // The survivor's own automatic order stands; otherwise it takes this one.
    sql.exec(
      "UPDATE OR IGNORE hone_film_auto SET game_id=? WHERE game_id=?",
      to,
      from,
    );
    sql.exec("DELETE FROM hone_film_auto WHERE game_id=?", from);
    disputeMergedAssignments(sql, to);
    // The survivor keeps one reviewed film set but adopts the absorbed
    // game's date and kind immediately after these handlers run.
    disputeFilmConflicts(sql, to, from);
    // A goalie clip that waits for a Captain keeps its game.
    sql.exec(
      "UPDATE hone_uploads SET goalie_camera=json_set(goalie_camera,'$.gameId',?2) WHERE held IN ('waiting','no') AND goalie_camera->>'$.gameId'=?1",
      from,
      to,
    );
  },
  {
    tables: ["hone_jobs", "hone_film_auto", "hone_sheet_news"],
    after: ["film", "attendance"],
  },
);
