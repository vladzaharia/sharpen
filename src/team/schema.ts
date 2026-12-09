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
    name: "team-0004-positions",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS position_ranks (
          person_id TEXT NOT NULL REFERENCES people(id),
          position TEXT NOT NULL CHECK (position IN ('C','W','D','G')),
          rank INTEGER CHECK (rank BETWEEN 1 AND 4),
          source TEXT NOT NULL CHECK (source IN ('import','self','ca')),
          updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL,
          PRIMARY KEY (person_id, position)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS position_ranks_rank ON position_ranks(person_id, rank) WHERE rank IS NOT NULL;
      `);
    },
  },
];
