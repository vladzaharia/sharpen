import { onGameMerged } from "../league/game-merged";

type Sql = Pick<SqlStorage, "exec">;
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
  CREATE TABLE IF NOT EXISTS hone_numbers (
    job TEXT NOT NULL REFERENCES hone_jobs(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    number INTEGER NOT NULL CHECK(number BETWEEN 0 AND 99),
    goalie INTEGER NOT NULL, disputed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(job,number), UNIQUE(job,person_id)
  );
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
    upload TEXT, parts TEXT, completed INTEGER, job TEXT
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
const recording = (row: string) =>
  `json_object('date',${row}.local_date,
    'startsAt',${row}.report->'$.startsAt','endsAt',${row}.report->'$.endsAt',
    'video',json_object(
      'follow',json_object('id',${row}.report->'$.video.follow.id','start',${row}.report->'$.video.follow.start'),
      'rink',json_object('id',${row}.report->'$.video.rink.id','start',${row}.report->'$.video.rink.start')))`;

// A legacy report need only have a date and skaters to pass its table CHECK.
// Never copy an arbitrary JSON object or URL into a pending deletion.
const hasRecording = (row: "OLD" | "s") =>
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

// Withdrawing a replay-only result preserves its independent billing state.
export const withdrawnFilm = (row: "OLD" | "NEW" | "j") =>
  `(${row}.state='withdrawn' OR (${row}.state IN ('failed','uncertain')
    AND ${row}.coverage IS NULL AND CASE WHEN json_valid(${row}.request)
      THEN json_extract(${row}.request,'$.replayWithdrawn') IS 1 ELSE 0 END))`;

// A failed analysis can still have a published recovery recording.
export const unpublishedFilm = (row: "NEW" | "j") =>
  `(${row}.state IN ('failed','uncertain','cancelled') AND ${row}.active=0 AND ${row}.coverage IS NULL)`;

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
  CREATE TRIGGER IF NOT EXISTS hone_cleanup_withdrawn AFTER UPDATE OF state,coverage,request ON hone_jobs
  WHEN ${withdrawnFilm("NEW")} AND NOT ${withdrawnFilm("OLD")} BEGIN
    ${enqueueJob}
    DELETE FROM hone_clips WHERE job=OLD.id;
    DELETE FROM hone_numbers WHERE job=OLD.id;
  END;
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

onGameMerged(
  "coaching",
  (sql, from, to) => {
    sql.exec("UPDATE hone_jobs SET game_id=? WHERE game_id=?", to, from);
  },
  { tables: ["hone_jobs"] },
);
