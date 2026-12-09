import type { Migration } from "../core/migrations";

/**
 * Team migrations for players and links. They hold only tables no sharpening
 * code reads, so the team module registers them and a failure only makes that
 * module unhealthy.
 */
export const TEAM_SCHEMA_MIGRATIONS: Migration[] = [
  {
    name: "team-0001-players",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS player_merges (
          id TEXT PRIMARY KEY, from_person TEXT NOT NULL, to_person TEXT NOT NULL, discord_id TEXT NOT NULL,
          actor_id TEXT NOT NULL, at INTEGER NOT NULL,
          fields TEXT NOT NULL,
          moved TEXT NOT NULL,
          dropped TEXT NOT NULL,
          undone_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS team_players (
          team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          person_id TEXT NOT NULL REFERENCES people(id),
          added_by TEXT NOT NULL, added_at INTEGER NOT NULL,
          PRIMARY KEY (team_id, person_id)
        );
      `);
    },
  },
  {
    name: "team-0002-links",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS link_suggestions (
          kind TEXT NOT NULL CHECK (kind IN ('team-role','team-channel','team-league','player-account','player-league')),
          subject_id TEXT NOT NULL,
          target_ref TEXT NOT NULL,
          confidence REAL NOT NULL, evidence TEXT NOT NULL,
          source TEXT NOT NULL CHECK (source IN ('system','claim')),
          created_at INTEGER NOT NULL, dismissed_by TEXT, dismissed_at INTEGER,
          PRIMARY KEY (kind, subject_id, target_ref)
        );
        CREATE TABLE IF NOT EXISTS review_flags (
          subject TEXT PRIMARY KEY,
          flag TEXT NOT NULL CHECK (flag IN ('ignore','non-league')),
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS team_audit (
          id INTEGER PRIMARY KEY, team_id TEXT, person_id TEXT,
          subject TEXT NOT NULL,
          before TEXT, after TEXT, actor_id TEXT NOT NULL, at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS team_audit_team ON team_audit(team_id, at);
      `);
    },
  },
  {
    name: "team-0003-ranks",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS team_rank_overrides (
          team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          person_id TEXT NOT NULL REFERENCES people(id),
          rank TEXT NOT NULL CHECK (rank IN ('captain','alternate','player')),
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL,
          PRIMARY KEY (team_id, person_id)
        );
      `);
    },
  },
  {
    name: "team-0014-rules",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS rule_sets (
          id TEXT PRIMARY KEY,
          authority TEXT NOT NULL CHECK (authority IN ('league','usah')),
          provider TEXT, league_ref TEXT,
          title TEXT NOT NULL, revision_label TEXT NOT NULL,
          source_url TEXT NOT NULL, source_sha256 TEXT NOT NULL,
          page_offset INTEGER NOT NULL DEFAULT 0,
          state TEXT NOT NULL CHECK (state IN ('draft','published','retired')),
          seed TEXT,
          created_by TEXT NOT NULL, created_at INTEGER NOT NULL, published_by TEXT, published_at INTEGER,
          version INTEGER NOT NULL DEFAULT 0,
          CHECK ((authority = 'usah') = (provider IS NULL))
        );
        CREATE TABLE IF NOT EXISTS rule_entries (
          rule_set_id TEXT NOT NULL REFERENCES rule_sets(id) ON DELETE CASCADE,
          key TEXT NOT NULL CHECK (length(key) <= 40),
          topic TEXT NOT NULL CHECK (topic IN ('captains','eligibility','roster','subs','game','penalties',
                                               'suspensions','forfeits','appeals','equipment','conduct')),
          title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 60),
          body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 300),
          citation TEXT NOT NULL, page INTEGER NOT NULL CHECK (page > 0),
          league_decides INTEGER NOT NULL DEFAULT 0 CHECK (league_decides IN (0,1)),
          overrides TEXT,
          sort INTEGER NOT NULL,
          seed_title TEXT, seed_body TEXT,
          edited_by TEXT, edited_at INTEGER, version INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (rule_set_id, key)
        );
        CREATE TABLE IF NOT EXISTS rule_values (
          rule_set_id TEXT NOT NULL REFERENCES rule_sets(id) ON DELETE CASCADE,
          key TEXT NOT NULL,
          value TEXT,
          entry_key TEXT NOT NULL,
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL,
          PRIMARY KEY (rule_set_id, key)
        );
        CREATE TABLE IF NOT EXISTS season_rule_sets (
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, season_ref TEXT NOT NULL,
          rule_set_id TEXT NOT NULL REFERENCES rule_sets(id),
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL,
          PRIMARY KEY (provider, league_ref, season_ref)
        );
      `);
    },
  },
];
