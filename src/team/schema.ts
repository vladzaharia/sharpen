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
  {
    name: "team-0005-games",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS games (
          id TEXT PRIMARY KEY,
          team_id TEXT NOT NULL REFERENCES teams(id),
          provider TEXT, league_ref TEXT, season_ref TEXT, game_ref TEXT,
          starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, time_zone TEXT NOT NULL,
          local_date TEXT NOT NULL, local_time TEXT NOT NULL,
          previous_starts_at INTEGER, moved_at INTEGER,
          rink TEXT NOT NULL DEFAULT '', opponent TEXT NOT NULL DEFAULT '', opponent_ref TEXT,
          opponent_team_id TEXT REFERENCES teams(id),
          home INTEGER CHECK (home IN (0,1)),
          kind TEXT NOT NULL DEFAULT 'game' CHECK (kind IN ('game','playoff','scrimmage','practice')),
          status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','postponed','cancelled','final','forfeit')),
          goals_for INTEGER, goals_against INTEGER, decided_in TEXT CHECK (decided_in IN ('REG','OT','SO')),
          result TEXT CHECK (result IN ('W','L','T','OTL','SOL')),
          result_source TEXT CHECK (result_source IN ('league','ca')), result_by TEXT,
          source TEXT NOT NULL CHECK (source IN ('league','manual')),
          edited TEXT NOT NULL DEFAULT '[]',
          note TEXT NOT NULL DEFAULT '', locker_room TEXT NOT NULL DEFAULT '',
          jersey TEXT CHECK (jersey IN ('dark','light')),
          league_hash TEXT, missing_syncs INTEGER NOT NULL DEFAULT 0, time_issue TEXT,
          roll_call_confirmed_by TEXT, roll_call_confirmed_at INTEGER,
          revision INTEGER NOT NULL DEFAULT 0, gameday_revision INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER,
          UNIQUE (provider, league_ref, game_ref, team_id)
        );
        CREATE INDEX IF NOT EXISTS games_team_time ON games(team_id, starts_at);
        CREATE TABLE IF NOT EXISTS game_changes (
          id INTEGER PRIMARY KEY, game_id TEXT NOT NULL, at INTEGER NOT NULL,
          source TEXT NOT NULL,
          field TEXT NOT NULL, before TEXT, after TEXT, actor_id TEXT
        );
        CREATE TABLE IF NOT EXISTS team_game_settings (
          team_id TEXT PRIMARY KEY,
          open_days INTEGER CHECK (open_days IN (3,5,6,7)),
          ping_role INTEGER CHECK (ping_role IN (0,1)),
          nudge INTEGER CHECK (nudge IN (0,1)),
          nudge_minutes INTEGER,
          gameday TEXT CHECK (gameday IN ('noon','3h','off')),
          roster_publish_minutes INTEGER,
          max_lines INTEGER CHECK (max_lines BETWEEN 1 AND 4),
          max_pairs INTEGER CHECK (max_pairs IN (2,3)),
          goalies INTEGER, min_dressed INTEGER, max_dressed INTEGER, game_minutes INTEGER
        );
        INSERT OR IGNORE INTO team_game_settings (team_id, open_days, ping_role, nudge, nudge_minutes, gameday,
          roster_publish_minutes, max_lines, max_pairs, goalies, min_dressed, max_dressed, game_minutes)
          VALUES ('*', 7, 1, 1, 2880, 'noon', NULL, 3, 3, 1, 10, NULL, 75);
      `);
    },
  },
  {
    name: "team-0006-availability",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS availability (
          game_id TEXT NOT NULL REFERENCES games(id), person_id TEXT NOT NULL REFERENCES people(id),
          status TEXT NOT NULL CHECK (status IN ('in','out','maybe')),
          timing TEXT NOT NULL DEFAULT 'on_time' CHECK (timing IN ('on_time','late','early','late_early')),
          note TEXT NOT NULL DEFAULT '', running_late_at INTEGER,
          guest INTEGER NOT NULL DEFAULT 0,
          source TEXT NOT NULL CHECK (source IN ('card','dm','web','ca','away','gameday')),
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL, first_set_at INTEGER NOT NULL,
          after_publish INTEGER NOT NULL DEFAULT 0, reconfirm INTEGER NOT NULL DEFAULT 0,
          version INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (game_id, person_id)
        );
        CREATE INDEX IF NOT EXISTS availability_person ON availability(person_id);
        CREATE TABLE IF NOT EXISTS availability_log (
          id INTEGER PRIMARY KEY, game_id TEXT NOT NULL, person_id TEXT NOT NULL,
          status TEXT NOT NULL, timing TEXT NOT NULL, source TEXT NOT NULL, set_by TEXT NOT NULL, at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS nudges (
          game_id TEXT NOT NULL, person_id TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL,
          PRIMARY KEY (game_id, person_id, at)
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
