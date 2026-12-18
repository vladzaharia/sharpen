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

onGameMerged(
  "coaching",
  (sql, from, to) => {
    sql.exec("UPDATE hone_jobs SET game_id=? WHERE game_id=?", to, from);
  },
  { tables: ["hone_jobs"] },
);
