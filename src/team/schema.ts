import type { Migration } from "../core/migrations";
import { KHL_LEAGUE_REF, KHL_LEGACY_LEAGUE_REF } from "./league/refs";
import { KHL_VALUES } from "./rules/seed/khl-values";
import { checkValue, keysOf } from "./rules/values";

/** Canonical JSON, so two writings of one value compare equal. */
const canonical = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map(canonical).join(",")}]`
    : typeof value === "object" && value !== null
      ? `{${Object.keys(value)
          .sort()
          .map(
            (key) =>
              `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`,
          )
          .join(",")}}`
      : JSON.stringify(value);

/**
 * The backfill of team-0019 (rulebook design 3.4), one transaction with the
 * tables. Only a team linked to the Kraken Hockey League is put on its
 * rulebook, and that rulebook enabled; no other team is. Values and entry text
 * the administrator changed are carried as overrides from the first day.
 * Idempotent: a rerun adds nothing a team or an administrator has since moved.
 */
function backfillRulebooks(sql: SqlStorage) {
  const at = Math.floor(Date.now() / 1000);
  const first = "0000-01-01";
  const refs = [KHL_LEAGUE_REF, KHL_LEGACY_LEAGUE_REF];
  const linked = `provider = 'khl' AND league_ref IN (?, ?)`;
  sql.exec(
    `INSERT INTO team_rulebooks (team_id, rulebook, from_date, set_by, set_at)
     SELECT DISTINCT team_id, 'khl', ?, 'migration', ? FROM team_league_links
     WHERE ${linked} AND NOT EXISTS (SELECT 1 FROM team_rulebooks WHERE team_rulebooks.team_id = team_league_links.team_id)`,
    first,
    at,
    ...refs,
  );
  sql.exec(
    `INSERT OR IGNORE INTO rulebooks_enabled (rulebook, set_by, set_at)
     SELECT 'khl', 'migration', ? WHERE EXISTS (SELECT 1 FROM team_league_links WHERE ${linked})`,
    at,
    ...refs,
  );
  const set = sql
    .exec<{ id: string }>(
      "SELECT id FROM rule_sets WHERE authority = 'league' AND state = 'published' AND provider = 'khl' AND league_ref = ? ORDER BY published_at DESC, created_at DESC, id LIMIT 1",
      KHL_LEAGUE_REF,
    )
    .toArray()[0];
  if (!set) return;
  // A Map and the frozen version 1 key list: a name such as `toString` or `constructor` stored by an old write reaches nothing.
  const keys = keysOf(1) ?? [];
  const shipped = new Map(
    KHL_VALUES.map((value) => [value.key, canonical(value.value)]),
  );
  for (const row of sql
    .exec<{
      key: string;
      value: string | null;
      set_by: string;
      set_at: number;
    }>(
      "SELECT key, value, set_by, set_at FROM rule_values WHERE rule_set_id = ?",
      set.id,
    )
    .toArray()) {
    // An old NULL means the administrator unset the value; the new NULL means no override, so it cannot carry that.
    if (!(keys as readonly string[]).includes(row.key) || row.value === null)
      continue;
    let value: unknown;
    try {
      value = JSON.parse(row.value);
    } catch {
      continue;
    }
    if (checkValue(row.key, value, 1) !== null) continue;
    if (shipped.get(row.key) === canonical(value)) continue;
    sql.exec(
      `INSERT OR IGNORE INTO rule_overrides (rulebook, key, from_date, value, schema_version, set_by, set_at, version)
       VALUES ('khl', ?, ?, ?, 1, ?, ?, 1)`,
      row.key,
      first,
      JSON.stringify(value),
      row.set_by,
      row.set_at,
    );
  }
  sql.exec(
    `INSERT OR IGNORE INTO rule_entry_overrides (rulebook, entry_key, from_date, title, summary, set_by, set_at, version)
     SELECT 'khl', key, ?, title, body, COALESCE(edited_by, 'migration'), COALESCE(edited_at, ?), 1 FROM rule_entries
     WHERE rule_set_id = ? AND seed_title IS NOT NULL AND seed_body IS NOT NULL AND (title <> seed_title OR body <> seed_body)`,
    first,
    at,
    set.id,
  );
}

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
    name: "team-0007-rosters",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS rosters (
          game_id TEXT PRIMARY KEY REFERENCES games(id),
          state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','published')),
          generator TEXT NOT NULL DEFAULT 'lineup-1',
          input_hash TEXT NOT NULL DEFAULT '',
          needs_review TEXT NOT NULL DEFAULT '[]',
          revision INTEGER NOT NULL DEFAULT 0,
          published_revision INTEGER, published_by TEXT, published_at INTEGER,
          published_slots TEXT, published_issues TEXT,
          publishes INTEGER NOT NULL DEFAULT 0,
          updated_by TEXT, updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS roster_slots (
          game_id TEXT NOT NULL REFERENCES rosters(game_id) ON DELETE CASCADE,
          slot TEXT NOT NULL,
          person_id TEXT REFERENCES people(id),
          position TEXT NOT NULL CHECK (position IN ('C','W','D','G','X')),
          line INTEGER NOT NULL,
          rank_used INTEGER,
          source TEXT NOT NULL DEFAULT 'auto' CHECK (source IN ('auto','ca')),
          locked INTEGER NOT NULL DEFAULT 0,
          vacated_by TEXT,
          PRIMARY KEY (game_id, slot)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS roster_slots_person ON roster_slots(game_id, person_id) WHERE person_id IS NOT NULL;
      `);
    },
  },
  {
    name: "team-0008-alerts",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS ca_threads (
          team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
          thread_id TEXT NOT NULL, created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS ca_thread_members (
          team_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (team_id, user_id)
        );
        CREATE TABLE IF NOT EXISTS ca_alerts (
          id TEXT PRIMARY KEY,
          team_id TEXT NOT NULL, game_id TEXT,
          kind TEXT NOT NULL CHECK (kind IN ('goalie-out','below-min','late-out','late-in','moved','cancelled',
                                             'cant-post','sheet-differs','access-request',
                                             'suspension','eligibility','below-start','roster-size',
                                             'forfeits','appeal-due','penalty-check')),
          detail TEXT NOT NULL, mention INTEGER NOT NULL,
          claimed_by TEXT, claimed_at INTEGER, resolved_at INTEGER, created_at INTEGER NOT NULL
        );
      `);
    },
  },
  {
    name: "team-0009-gameday",
    run(sql) {
      // gameday_ops: the mutations ledger shape plus age (ms), pruned by the team tick after 7 days.
      // The triggers keep games.gameday_revision moving on every write that touches the game (design 10.6), from any surface.
      sql.exec(`
        CREATE TABLE IF NOT EXISTS gameday_ops (
          id TEXT PRIMARY KEY, result TEXT NOT NULL, created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS gameday_ops_age ON gameday_ops(created_at);
        CREATE TABLE IF NOT EXISTS attendance (
          game_id TEXT NOT NULL REFERENCES games(id), person_id TEXT NOT NULL REFERENCES people(id),
          status TEXT CHECK (status IN ('here','late','no_show','excused')),
          source TEXT NOT NULL CHECK (source IN ('roll-call','confirm','game-sheet')),
          recorded_by TEXT NOT NULL,
          recorded_at INTEGER NOT NULL, device_at INTEGER,
          sheet_played INTEGER,
          disagreement TEXT CHECK (disagreement IN ('sheet-played','sheet-absent')),
          resolved_by TEXT, resolved_at INTEGER,
          version INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (game_id, person_id)
        );
        CREATE TABLE IF NOT EXISTS game_awards (
          game_id TEXT NOT NULL REFERENCES games(id),
          award TEXT NOT NULL DEFAULT 'mvp' CHECK (award = 'mvp'),
          person_id TEXT REFERENCES people(id),
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL,
          version INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (game_id, award)
        );
        CREATE TRIGGER IF NOT EXISTS gameday_rev_game AFTER UPDATE ON games
          WHEN NEW.gameday_revision = OLD.gameday_revision
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_answer_in AFTER INSERT ON availability
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_answer_up AFTER UPDATE ON availability
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_answer_del AFTER DELETE ON availability
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = OLD.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_roster_in AFTER INSERT ON rosters
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_roster_up AFTER UPDATE ON rosters
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_alert_in AFTER INSERT ON ca_alerts WHEN NEW.game_id IS NOT NULL
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_alert_up AFTER UPDATE ON ca_alerts WHEN NEW.game_id IS NOT NULL
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_attendance_in AFTER INSERT ON attendance
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_attendance_up AFTER UPDATE ON attendance
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_award_in AFTER INSERT ON game_awards
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_award_up AFTER UPDATE ON game_awards
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
      `);
    },
  },
  {
    name: "team-0010-league",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS league_seasons (
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, season_ref TEXT NOT NULL,
          name TEXT NOT NULL DEFAULT '',
          kind TEXT NOT NULL DEFAULT 'regular' CHECK (kind IN ('regular','playoffs','tournament','other')),
          state TEXT NOT NULL DEFAULT 'discovered' CHECK (state IN ('discovered','imported','archived')),
          started_at INTEGER, started_by TEXT,
          first_game_at INTEGER, last_game_at INTEGER,
          discovered_at INTEGER NOT NULL, archived_at INTEGER,
          PRIMARY KEY (provider, league_ref, season_ref)
        );
        CREATE TABLE IF NOT EXISTS league_teams (
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, season_ref TEXT NOT NULL, league_team_ref TEXT NOT NULL,
          name TEXT NOT NULL, division TEXT NOT NULL DEFAULT '',
          logo_file TEXT, logo_hash TEXT, seen_at INTEGER NOT NULL,
          PRIMARY KEY (provider, league_ref, season_ref, league_team_ref)
        );
        CREATE TABLE IF NOT EXISTS team_league_links (
          team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, season_ref TEXT NOT NULL,
          league_team_ref TEXT NOT NULL,
          confirmed_by TEXT NOT NULL, confirmed_at INTEGER NOT NULL, conflict TEXT,
          sync TEXT NOT NULL DEFAULT 'auto' CHECK (sync IN ('auto','manual')),
          PRIMARY KEY (team_id, provider, league_ref, season_ref),
          UNIQUE (provider, league_ref, season_ref, league_team_ref)
        );
        CREATE TABLE IF NOT EXISTS league_players (
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, player_ref TEXT NOT NULL,
          name TEXT NOT NULL, seen_at INTEGER NOT NULL,
          PRIMARY KEY (provider, league_ref, player_ref)
        );
        CREATE TABLE IF NOT EXISTS league_roster (
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, season_ref TEXT NOT NULL,
          league_team_ref TEXT NOT NULL, player_ref TEXT NOT NULL,
          roster_number TEXT NOT NULL DEFAULT '',
          position TEXT NOT NULL DEFAULT '' CHECK (position IN ('G','S','')),
          first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, removed_at INTEGER,
          PRIMARY KEY (provider, league_ref, season_ref, league_team_ref, player_ref)
        );
        CREATE INDEX IF NOT EXISTS league_roster_player ON league_roster(provider, league_ref, player_ref);
        CREATE TABLE IF NOT EXISTS player_league_links (
          person_id TEXT NOT NULL REFERENCES people(id),
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, player_ref TEXT NOT NULL,
          confirmed_by TEXT NOT NULL, confirmed_at INTEGER NOT NULL, conflict TEXT,
          PRIMARY KEY (person_id, provider, league_ref),
          UNIQUE (provider, league_ref, player_ref)
        );
        CREATE TABLE IF NOT EXISTS league_jobs (
          id TEXT PRIMARY KEY, team_id TEXT, kind TEXT NOT NULL,
          payload TEXT NOT NULL DEFAULT '{}', due_at INTEGER NOT NULL,
          cls INTEGER NOT NULL DEFAULT 5 CHECK (cls BETWEEN 0 AND 5),
          state TEXT NOT NULL DEFAULT 'due' CHECK (state IN ('due','waiting','done','failed','skipped')),
          request_key TEXT, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT,
          requested_by TEXT, updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS league_jobs_due ON league_jobs(state, due_at);
        CREATE TABLE IF NOT EXISTS league_sync_log (
          id INTEGER PRIMARY KEY, job_id TEXT, team_id TEXT, kind TEXT NOT NULL,
          outcome TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}', at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS league_review (
          id TEXT PRIMARY KEY, game_id TEXT, team_id TEXT, player_ref TEXT,
          kind TEXT NOT NULL CHECK (kind IN ('missing','edited','adopt','roster_removed',
                                             'result','sheet','dressed',
                                             'penalties','suspension')),
          subject TEXT NOT NULL,
          field TEXT NOT NULL DEFAULT '',
          detail TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
          decision TEXT CHECK (decision IN ('apply','keep','closed')), decided_by TEXT, decided_at INTEGER
        );
        CREATE UNIQUE INDEX IF NOT EXISTS league_review_open ON league_review(kind, subject, field) WHERE decision IS NULL;
      `);
    },
  },
  {
    name: "team-0011-sheet",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS game_player_stats (
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, game_ref TEXT NOT NULL,
          player_ref TEXT NOT NULL,
          league_team_ref TEXT NOT NULL, sheet_name TEXT NOT NULL,
          sheet_number TEXT NOT NULL DEFAULT '',
          goalie INTEGER NOT NULL DEFAULT 0 CHECK (goalie IN (0,1)),
          goals INTEGER, assists INTEGER, pim INTEGER,
          shots_against INTEGER, goals_against INTEGER, saves INTEGER, minutes TEXT,
          source TEXT NOT NULL CHECK (source IN ('league','upload')),
          sheet_hash TEXT NOT NULL, fetched_at INTEGER NOT NULL,
          PRIMARY KEY (provider, league_ref, game_ref, player_ref)
        );
        CREATE TABLE IF NOT EXISTS game_goals (
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, game_ref TEXT NOT NULL,
          seq INTEGER NOT NULL,
          league_team_ref TEXT NOT NULL,
          period TEXT NOT NULL CHECK (period IN ('1','2','3','OT','')),
          clock TEXT NOT NULL DEFAULT '',
          scorer_ref TEXT, assist1_ref TEXT, assist2_ref TEXT,
          strength TEXT NOT NULL DEFAULT '' CHECK (strength IN ('','EV','PP','SH','EN')),
          source TEXT NOT NULL CHECK (source IN ('league','upload')),
          PRIMARY KEY (provider, league_ref, game_ref, seq)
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
          version INTEGER NOT NULL DEFAULT 0,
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
  {
    name: "team-0015-discipline",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS league_suspension_rows (
          provider TEXT NOT NULL, league_ref TEXT NOT NULL,
          league_key TEXT NOT NULL,
          player_ref TEXT NOT NULL, league_team_ref TEXT NOT NULL, season_ref TEXT NOT NULL,
          on_date TEXT NOT NULL,
          division TEXT NOT NULL DEFAULT '', games INTEGER NOT NULL CHECK (games >= 1),
          first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, missing_at INTEGER,
          PRIMARY KEY (provider, league_ref, league_key)
        );
        CREATE INDEX IF NOT EXISTS league_suspension_rows_player ON league_suspension_rows(player_ref);
        CREATE TABLE IF NOT EXISTS suspensions (
          id TEXT PRIMARY KEY,
          person_id TEXT NOT NULL REFERENCES people(id),
          provider TEXT, league_ref TEXT,
          team_id TEXT REFERENCES teams(id),
          source TEXT NOT NULL CHECK (source IN ('league','entered')),
          league_key TEXT,
          state TEXT NOT NULL CHECK (state IN ('active','lifted','replaced')),
          on_date TEXT NOT NULL,
          games INTEGER CHECK (games BETWEEN 1 AND 99),
          open_ended INTEGER NOT NULL DEFAULT 0 CHECK (open_ended IN (0,1)),
          edited TEXT NOT NULL DEFAULT '[]',
          note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 60),
          appeal_sent_on TEXT,
          lift_reason TEXT CHECK (lift_reason IN ('league','appeal','other')), lifted_at INTEGER,
          replaced_by TEXT REFERENCES suspensions(id),
          entered_by TEXT NOT NULL,
          created_at INTEGER NOT NULL, updated_by TEXT, updated_at INTEGER, version INTEGER NOT NULL DEFAULT 0,
          CHECK (games IS NOT NULL OR open_ended = 1),
          CHECK ((source = 'league') = (league_key IS NOT NULL)),
          CHECK (source = 'league' OR team_id IS NOT NULL)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS suspensions_league ON suspensions(provider, league_ref, league_key) WHERE league_key IS NOT NULL;
        CREATE INDEX IF NOT EXISTS suspensions_person ON suspensions(person_id, state);
        CREATE TABLE IF NOT EXISTS suspension_games (
          person_id TEXT NOT NULL REFERENCES people(id),
          game_id TEXT NOT NULL REFERENCES games(id),
          suspension_id TEXT REFERENCES suspensions(id),
          state TEXT NOT NULL CHECK (state IN ('served','not-served','league-decides')),
          source TEXT NOT NULL CHECK (source IN ('system','ca')),
          reason TEXT NOT NULL DEFAULT '',
          marked_by TEXT NOT NULL, marked_at INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (person_id, game_id)
        );
        CREATE TABLE IF NOT EXISTS league_approvals (
          team_id TEXT NOT NULL REFERENCES teams(id), person_id TEXT NOT NULL REFERENCES people(id),
          season_ref TEXT NOT NULL, game_id TEXT NOT NULL DEFAULT '*',
          note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 60),
          noted_by TEXT NOT NULL, noted_at INTEGER NOT NULL,
          PRIMARY KEY (team_id, person_id, season_ref, game_id)
        );
        CREATE TABLE IF NOT EXISTS playoff_exemptions (
          team_id TEXT NOT NULL REFERENCES teams(id), person_id TEXT NOT NULL REFERENCES people(id),
          season_ref TEXT NOT NULL, noted_by TEXT NOT NULL, noted_at INTEGER NOT NULL,
          PRIMARY KEY (team_id, person_id, season_ref)
        );
      `);
      // ADD COLUMN has no IF NOT EXISTS, so a rerun skips the columns already there.
      const columns: [string, string, string][] = [
        [
          "games",
          "forfeit_reason",
          "TEXT CHECK (forfeit_reason IN ('ineligible','short','other'))",
        ],
        ["games", "forfeit_reason_by", "TEXT"],
        [
          "league_seasons",
          "season_type",
          "TEXT CHECK (season_type IN ('fw','summer'))",
        ],
        ["league_seasons", "regular_ref", "TEXT"],
        ["league_seasons", "roster_locked_on", "TEXT"],
        [
          "league_teams",
          "division_number",
          "INTEGER CHECK (division_number BETWEEN 1 AND 20)",
        ],
        ["league_teams", "division_number_by", "TEXT"],
      ];
      for (const [table, column, type] of columns)
        if (
          !sql
            .exec(
              "SELECT 1 FROM pragma_table_info(?) WHERE name = ?",
              table,
              column,
            )
            .toArray().length
        )
          sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    },
  },
  {
    // Links saved before the fix carried the provider's name as the league; the rules are keyed by the league's own reference.
    name: "team-0017-league-ref",
    run(sql) {
      const [from, to] = [KHL_LEGACY_LEAGUE_REF, KHL_LEAGUE_REF];
      for (const table of [
        "league_seasons",
        "league_teams",
        "team_league_links",
        "league_players",
        "league_roster",
        "player_league_links",
        "games",
        "game_player_stats",
        "game_goals",
        "season_rule_sets",
        "league_suspension_rows",
        "suspensions",
      ])
        sql.exec(
          `UPDATE OR IGNORE ${table} SET league_ref = ? WHERE provider = 'khl' AND league_ref = ?`,
          to,
          from,
        );
      sql.exec(
        "UPDATE OR IGNORE link_suggestions SET target_ref = ? || substr(target_ref, ?) WHERE kind IN ('team-league','player-league') AND target_ref LIKE ?",
        `khl:${to}:`,
        `khl:${from}:`.length + 1,
        `khl:${from}:%`,
      );
      sql.exec(
        "UPDATE OR IGNORE review_flags SET subject = ? || substr(subject, ?) WHERE subject LIKE ?",
        `league:khl:${to}:`,
        `league:khl:${from}:`.length + 1,
        `league:khl:${from}:%`,
      );
      sql.exec(
        "UPDATE league_review SET detail = json_set(detail, '$.leagueRef', ?) WHERE json_extract(detail, '$.leagueRef') = ?",
        to,
        from,
      );
      // The one job id that carries the league: a logo already fetched stays done, so nothing is asked for twice.
      sql.exec(
        "UPDATE OR IGNORE league_jobs SET id = ? || substr(id, ?) WHERE id LIKE ?",
        `logo:khl:${to}:`,
        `logo:khl:${from}:`.length + 1,
        `logo:khl:${from}:%`,
      );
      sql.exec(
        "UPDATE league_jobs SET payload = json_set(payload, '$.leagueRef', ?) WHERE json_extract(payload, '$.provider') = 'khl' AND json_extract(payload, '$.leagueRef') = ?",
        to,
        from,
      );
    },
  },
  {
    // Migrations are applied by name, so the gap at team-0018 is harmless; this one reads only tables from team-0010 and team-0014.
    name: "team-0019-rulebooks",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS team_rulebooks (
          team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          rulebook TEXT NOT NULL,
          from_date TEXT NOT NULL CHECK (from_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL,
          PRIMARY KEY (team_id, from_date)
        );
        CREATE TABLE IF NOT EXISTS rulebooks_enabled (
          rulebook TEXT PRIMARY KEY,
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS rule_overrides (
          rulebook TEXT NOT NULL, key TEXT NOT NULL,
          from_date TEXT NOT NULL CHECK (from_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
          value TEXT,
          schema_version INTEGER NOT NULL,
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL,
          version INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (rulebook, key, from_date)
        );
        CREATE TABLE IF NOT EXISTS rule_entry_overrides (
          rulebook TEXT NOT NULL, entry_key TEXT NOT NULL,
          from_date TEXT NOT NULL CHECK (from_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
          title TEXT NOT NULL, summary TEXT NOT NULL,
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL,
          version INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (rulebook, entry_key, from_date)
        );
        CREATE TABLE IF NOT EXISTS suspension_rules (
          suspension_id TEXT PRIMARY KEY REFERENCES suspensions(id),
          rulebook TEXT NOT NULL, edition TEXT NOT NULL, revision INTEGER NOT NULL,
          "values" TEXT NOT NULL, frozen_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS rulebook_seen (
          rulebook TEXT PRIMARY KEY,
          fingerprint TEXT NOT NULL, seen_at INTEGER NOT NULL
        );
      `);
      backfillRulebooks(sql);
    },
  },
];
