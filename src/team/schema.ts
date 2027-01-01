import { Temporal } from "@js-temporal/polyfill";
import type { Migration } from "../core/migrations";
import { initCredits } from "../credits/ledger";
import { handoverSchema } from "./captain/handover-store";
import { initAdvice } from "./coaching/advice";
import { initBodyBudget, initBudget } from "./coaching/budget";
import { initClipDrawings, initClipSends } from "./coaching/clip-sends";
import { initFeedback } from "./coaching/feedback-read";
import { initFilmNames } from "./coaching/film-hints";
import { initForgotten, marksOfGames } from "./coaching/forgotten";
import { initPractice } from "./coaching/practice";
import { initRatings } from "./coaching/rating-store";
import { initRatingsSent } from "./coaching/ratings-send";
import { initAgain, initAgainBusy } from "./coaching/record/again";
import { awaitOldBodies, initBodies } from "./coaching/record/bodies";
import { initGoals, initGoalsByFinal } from "./coaching/record/goals";
import { initMaking } from "./coaching/record/making";
import {
  initNumberFixes,
  initNumbers,
  initTaps,
  initWaits,
} from "./coaching/record/numbers";
import { initSavedSheets } from "./coaching/saved-sheets";
import {
  chartNumber,
  legacyScrimmageEligible,
  scrimmageEligible,
} from "./coaching/scrimmage-conflicts";
import {
  initScrimmageRoster,
  leaveOutForgotten,
} from "./coaching/scrimmage-roster";
import { initSweaters } from "./coaching/scrimmage-sweaters";
import {
  filmEndTriggers,
  initAnalysis,
  initClipStills,
  initPlayKinds,
  initReplayCleanup,
  initReviewedFrames,
  initRuns,
  initSweaterColors,
} from "./coaching/storage";
import { initStudies, refreshScrimmageReviews } from "./coaching/study-store";
import { initSweaterAsks } from "./coaching/sweater-asks";
import { warningFacts } from "./discipline-record";
import { hiddenRow } from "./league/hidden";
import { LEAGUE_SOURCE_IDS } from "./league/sources";
import {
  KHL_LEAGUE_REF,
  KHL_LEGACY_LEAGUE_REF,
} from "./league/sources/khl/refs";
import { nightGoalsSchema } from "./night-goals";
import { initReviewMessages } from "./review-told";
import { checkValue, keysOf } from "./rules/values";
import { initReceipts } from "./smartmatch/receipts";
import { initChecks } from "./smartmatch/store";
import { timeAwaySchema } from "./time-away";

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
 * The KHL values as seeded, in canonical JSON, frozen here. One KHL seed has
 * ever shipped, so every row was written against these. A server may run this
 * migration months after the deploy, so it never reads the live seed.
 */
const SHIPPED_KHL = new Map<string, string>([
  [
    "penalty_length",
    '{"carryoverReduction":{"denominator":3,"numerator":1},"early":{"major":420,"minor":180,"misconduct":600},"late":{"major":300,"minor":120,"misconduct":600},"overtimeExpands":false}',
  ],
  [
    "three_penalty_limit",
    '{"counts":{"benchMinor":0,"delayedWithGoal":1,"doubleMinor":2,"misconduct":1,"penaltyShot":1},"limit":3}',
  ],
  [
    "three_penalty_ladder",
    '{"committeeFrom":7,"steps":[{"games":1,"occurrence":3},{"games":2,"occurrence":4},{"games":4,"occurrence":5},{"games":8,"occurrence":6}]}',
  ],
  ["major_minimum", '{"games":2}'],
  ["second_major_minimum", '{"games":4}'],
  ["third_major_minimum", '{"games":20}'],
  ["game_misconduct_games", '{"games":1}'],
  ["match_minimum", '{"games":1,"openEnded":true}'],
  ["window_months", '{"months":12,"rolling":true}'],
  ["appeal_minimum_games", '{"games":3}'],
  ["appeal_days", '{"days":7}'],
  ["roster_skaters", '{"max":24,"min":9}'],
  ["roster_goalies", '{"max":1,"min":1}'],
  ["start_minimum", '{"players":6}'],
  ["forfeit_below", '{"players":4}'],
  ["playoff_minimum_games", '{"fallWinter":8,"summer":4}'],
  ["division_gap", '{"divisions":2}'],
  ["forfeit_playoff_risk", '{"forfeits":3}'],
  [
    "ineligible_ladder",
    '{"steps":[{"captainGamesMin":2,"effect":"forfeit","occurrence":1},{"captainGamesMin":10,"effect":"playoff-ban","occurrence":2},{"captainGamesMin":null,"effect":"season-forfeited","occurrence":3}]}',
  ],
  ["reentry_total_games", '{"games":20}'],
]);

/** What a person said about a key in a set: a value, or unset. A key with none follows the book. */
type Want = {
  state: "value" | "unset";
  value: string | null;
  setBy: string;
  setAt: number;
};

/** The old tables count milliseconds; every timestamp in the new ones is Unix seconds, as the team tick. */
const seconds = (ms: number) => Math.floor(ms / 1000);

/** The keys a person changed in a set. Rows the seed wrote (`system`) are never changes; what cannot be carried is named in `dropped`. */
function wantsOf(sql: SqlStorage, setId: string, dropped: Set<string>) {
  const keys = (keysOf(1) ?? []) as readonly string[];
  const wants = new Map<string, Want>();
  for (const row of sql
    .exec<{
      key: string;
      value: string | null;
      set_by: string;
      set_at: number;
    }>(
      "SELECT key, value, set_by, set_at FROM rule_values WHERE rule_set_id = ? AND set_by <> 'system'",
      setId,
    )
    .toArray()) {
    // A Map and the frozen version 1 key list: a name such as `toString` or `constructor` stored by an old write reaches nothing.
    if (!keys.includes(row.key)) {
      dropped.add(row.key);
      continue;
    }
    const shipped = SHIPPED_KHL.get(row.key);
    const who = { setBy: row.set_by, setAt: seconds(row.set_at) };
    if (row.value === null) {
      // Cleared by an administrator: unset, unless the seed had nothing either.
      if (shipped !== undefined)
        wants.set(row.key, { state: "unset", value: null, ...who });
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(row.value);
    } catch {
      dropped.add(row.key);
      continue;
    }
    if (checkValue(row.key, value, 1) !== null) {
      dropped.add(row.key);
      continue;
    }
    if (canonical(value) !== shipped)
      wants.set(row.key, {
        state: "value",
        value: JSON.stringify(value),
        ...who,
      });
  }
  return wants;
}

/** A KHL season's first or last day: its first or last game's local date, else that game's time in the default zone. */
function seasonDay(
  sql: SqlStorage,
  seasonRef: string,
  end: "first" | "last",
): string | null {
  const [pick, column] =
    end === "first" ? ["MIN", "first_game_at"] : ["MAX", "last_game_at"];
  const day = sql
    .exec<{ day: string | null }>(
      `SELECT ${pick}(local_date) AS day FROM games WHERE provider = 'khl' AND league_ref = ? AND season_ref = ?`,
      KHL_LEAGUE_REF,
      seasonRef,
    )
    .toArray()[0]?.day;
  if (day) return day;
  const at = sql
    .exec<{ at: number | null }>(
      `SELECT ${column} AS at FROM league_seasons WHERE provider = 'khl' AND league_ref = ? AND season_ref = ?`,
      KHL_LEAGUE_REF,
      seasonRef,
    )
    .toArray()[0]?.at;
  return at == null
    ? null
    : Temporal.Instant.fromEpochMilliseconds(at * 1000)
        .toZonedDateTimeISO("America/Los_Angeles")
        .toPlainDate()
        .toString();
}

/**
 * The backfill of team-0019 (rulebook design 3.4), one transaction with the
 * tables. Only a team linked to the Kraken Hockey League is put on its
 * rulebook, and that rulebook enabled when such a team is active. What an
 * administrator changed is carried as overrides: the latest published KHL
 * set's values from the first day; a season bound to another set reads that
 * set's values from its first game day until the day after its last game or
 * the next season's start, whichever is first; edited
 * KHL and USA Hockey entry text from the first day. One `team_audit` row names
 * what was carried and what could not be. The record shares the transaction,
 * so it runs once; run again by hand, it moves no team that has a choice.
 */
function backfillRulebooks(sql: SqlStorage) {
  const at = Math.floor(Date.now() / 1000);
  const first = "0000-01-01";
  const refs = [KHL_LEAGUE_REF, KHL_LEGACY_LEAGUE_REF];
  const linked = `provider = 'khl' AND league_ref IN (?, ?)`;
  sql.exec(
    `INSERT INTO team_rulebooks (team_id, rulebook, from_date, set_by, set_at, version)
     SELECT DISTINCT team_id, 'khl', ?, 'migration', ?, 1 FROM team_league_links
     WHERE ${linked} AND NOT EXISTS (SELECT 1 FROM team_rulebooks WHERE team_rulebooks.team_id = team_league_links.team_id)`,
    first,
    at,
    ...refs,
  );
  // Archived teams keep their history above, but do not turn the switch on.
  sql.exec(
    `INSERT OR IGNORE INTO rulebooks_enabled (rulebook, set_by, set_at)
     SELECT 'khl', 'migration', ? WHERE EXISTS (SELECT 1 FROM team_league_links JOIN teams ON teams.id = team_id AND teams.archived_at IS NULL WHERE ${linked})`,
    at,
    ...refs,
  );
  const latest = (authority: string, leagueRef: string | null) =>
    sql
      .exec<{ id: string }>(
        "SELECT id FROM rule_sets WHERE authority = ? AND state = 'published' AND (? IS NULL OR (provider = 'khl' AND league_ref = ?)) ORDER BY published_at DESC, created_at DESC, id LIMIT 1",
        authority,
        leagueRef,
        leagueRef,
      )
      .toArray()[0]?.id ?? null;
  const khl = latest("league", KHL_LEAGUE_REF);
  const usah = latest("usah", null);

  const dropped = new Set<string>();
  const undated: string[] = [];
  const open: string[] = [];
  const sameDay: string[] = [];
  const cache = new Map<string, Map<string, Want>>();
  const wantsFor = (id: string | null) => {
    if (!id) return new Map<string, Want>();
    const known = cache.get(id) ?? wantsOf(sql, id, dropped);
    cache.set(id, known);
    return known;
  };
  // The set each day reads from, as `boundSets` reads it today: a season's binding, else the latest published.
  const starts = new Map<string, string | null>([[first, khl]]);
  const bound = new Map(
    sql
      .exec<{ season_ref: string; rule_set_id: string }>(
        "SELECT season_ref, rule_set_id FROM season_rule_sets WHERE provider = 'khl' AND league_ref = ?",
        KHL_LEAGUE_REF,
      )
      .toArray()
      .map((row) => [row.season_ref, row.rule_set_id]),
  );
  if ([...bound.values()].some((id) => id !== khl)) {
    const seasons = new Set([
      ...bound.keys(),
      ...sql
        .exec<{ season_ref: string }>(
          "SELECT season_ref FROM league_seasons WHERE provider = 'khl' AND league_ref = ?",
          KHL_LEAGUE_REF,
        )
        .toArray()
        .map((row) => row.season_ref),
    ]);
    const dated = [...seasons]
      .flatMap((ref) => {
        const day = seasonDay(sql, ref, "first");
        const set = bound.get(ref) ?? khl;
        if (!day) {
          if (set !== khl) undated.push(ref);
          return [];
        }
        return [{ ref, day, set }];
      })
      .sort((a, b) => a.day.localeCompare(b.day) || a.ref.localeCompare(b.ref));
    // Two seasons on one day: the one bound to another set keeps the day; the other is named.
    const byDay = new Map<string, (typeof dated)[number]>();
    for (const season of dated) {
      const held = byDay.get(season.day);
      if (held && held.set !== season.set) {
        const keep = held.set === khl ? season : held;
        sameDay.push(keep === held ? season.ref : held.ref);
        byDay.set(season.day, keep);
      } else if (!held) byDay.set(season.day, season);
    }
    const kept = [...byDay.values()];
    kept.forEach((season, index) => {
      starts.set(season.day, season.set);
      if (season.set === khl) return;
      // A bound season ends the day after its last game, unless the next season starts first.
      const next = kept[index + 1]?.day;
      const last = seasonDay(sql, season.ref, "last");
      if (!last) {
        if (!next) open.push(season.ref);
        return;
      }
      const end = Temporal.PlainDate.from(last).add({ days: 1 }).toString();
      if (!next || end < next) starts.set(end, khl);
    });
  }
  const timeline = [...starts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, set]) => ({ day, wants: wantsFor(set) }));
  const carried: string[] = [];
  for (const key of new Set(timeline.flatMap((t) => [...t.wants.keys()]))) {
    let before = "book";
    for (const { day, wants } of timeline) {
      const want = wants.get(key);
      const now = want ? `${want.state}:${want.value}` : "book";
      if (now === before) continue;
      before = now;
      sql.exec(
        `INSERT OR IGNORE INTO rule_overrides (rulebook, key, from_date, state, value, schema_version, set_by, set_at, version)
         VALUES ('khl', ?, ?, ?, ?, 1, ?, ?, 1)`,
        key,
        day,
        want?.state ?? "book",
        want?.value ?? null,
        want?.setBy ?? "migration",
        want?.setAt ?? at,
      );
      carried.push(`khl:${key}:${day}`);
    }
  }

  const edited =
    "rule_set_id = ? AND seed_title IS NOT NULL AND seed_body IS NOT NULL AND (title <> seed_title OR body <> seed_body)";
  for (const [book, id] of [
    ["khl", khl],
    ["usah", usah],
  ] as const) {
    if (!id) continue;
    for (const row of sql
      .exec<{ key: string }>(`SELECT key FROM rule_entries WHERE ${edited}`, id)
      .toArray())
      carried.push(`${book}:entry:${row.key}`);
    sql.exec(
      `INSERT OR IGNORE INTO rule_entry_overrides (rulebook, entry_key, from_date, title, summary, schema_version, set_by, set_at, version)
       SELECT ?, key, ?, title, body, 1, COALESCE(edited_by, 'migration'), COALESCE(edited_at / 1000, ?), 1 FROM rule_entries
       WHERE ${edited}`,
      book,
      first,
      at,
      id,
    );
  }
  if (
    carried.length ||
    dropped.size ||
    undated.length ||
    open.length ||
    sameDay.length
  )
    sql.exec(
      `INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at)
       SELECT NULL, NULL, 'rulebooks-backfill', NULL, ?, 'migration', ? WHERE NOT EXISTS (SELECT 1 FROM team_audit WHERE subject = 'rulebooks-backfill')`,
      JSON.stringify({
        carried,
        dropped: [...dropped].sort(),
        undatedSeasons: undated.sort(),
        openSeasons: open.sort(),
        sameDaySeasons: sameDay.sort(),
      }),
      at,
    );
}

const confirmedScrimmages = (
  eligible: string,
  assignments = "hone_scrimmage_links",
) => `CREATE VIEW IF NOT EXISTS confirmed_scrimmage_film AS
        SELECT s.team_id,s.local_date,'scrimmage-'||s.local_date game_id,
          l.person_id,l.number,r.value report,s.revision,
          json_extract(s.report,'$.startsAt') starts_at,json_extract(s.report,'$.endsAt') ends_at
        FROM ${assignments} l JOIN hone_scrimmages s USING(team_id,local_date)
        JOIN team_hone h ON h.team_id=s.team_id
        JOIN people p ON p.id=l.person_id AND p.merged_into IS NULL
        JOIN json_each(s.report,'$.skaters') r ON ${chartNumber}
        WHERE h.plus_granted=1 AND h.enabled=1 AND h.plus_enabled=1
          AND NOT EXISTS(SELECT 1 FROM server_hone WHERE id=1 AND enabled=0)
          AND ${eligible}`;

const registered = () => LEAGUE_SOURCE_IDS.map((id) => `'${id}'`).join(",");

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
        -- Every set_at, seen_at and frozen_at below is Unix seconds. A from_date is a real calendar date.
        CREATE TABLE IF NOT EXISTS team_rulebooks (
          team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          rulebook TEXT NOT NULL,
          from_date TEXT NOT NULL CHECK (date(from_date) IS from_date),
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL,
          version INTEGER NOT NULL CHECK (version >= 1),
          PRIMARY KEY (team_id, from_date)
        );
        CREATE TABLE IF NOT EXISTS rulebooks_enabled (
          rulebook TEXT PRIMARY KEY,
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL
        );
        -- state: value (value holds JSON), unset (the server has none), book (back to the book).
        CREATE TABLE IF NOT EXISTS rule_overrides (
          rulebook TEXT NOT NULL, key TEXT NOT NULL,
          from_date TEXT NOT NULL CHECK (date(from_date) IS from_date),
          state TEXT NOT NULL CHECK (state IN ('value','unset','book')),
          value TEXT,
          schema_version INTEGER NOT NULL CHECK (schema_version >= 1),
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL,
          version INTEGER NOT NULL CHECK (version >= 1),
          PRIMARY KEY (rulebook, key, from_date),
          CHECK ((state = 'value') = (value IS NOT NULL))
        );
        -- No title and summary: back to the book.
        CREATE TABLE IF NOT EXISTS rule_entry_overrides (
          rulebook TEXT NOT NULL, entry_key TEXT NOT NULL,
          from_date TEXT NOT NULL CHECK (date(from_date) IS from_date),
          title TEXT, summary TEXT,
          schema_version INTEGER NOT NULL CHECK (schema_version >= 1),
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL,
          version INTEGER NOT NULL CHECK (version >= 1),
          PRIMARY KEY (rulebook, entry_key, from_date),
          CHECK ((title IS NULL) = (summary IS NULL))
        );
        -- A closed suspension's values. rulebook NULL: None. resolved: JSON by key of state, value, origin, edition, revision, rule, read under schema_version.
        CREATE TABLE IF NOT EXISTS suspension_rules (
          suspension_id TEXT PRIMARY KEY REFERENCES suspensions(id),
          schema_version INTEGER NOT NULL CHECK (schema_version >= 1),
          rulebook TEXT,
          resolved TEXT NOT NULL,
          frozen_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS rulebook_seen (
          rulebook TEXT PRIMARY KEY,
          fingerprint TEXT NOT NULL, seen_at INTEGER NOT NULL
        );
      `);
      backfillRulebooks(sql);
    },
  },
  {
    // When a game became final, recorded once: a result post is planned only within a day of it (8.3). A game that was
    // already final is dated at least a day back, so the deploy posts nothing and pings no one.
    name: "team-0020-final-at",
    run(sql) {
      if (
        !sql
          .exec(
            "SELECT 1 FROM pragma_table_info('games') WHERE name = 'final_at'",
          )
          .toArray().length
      )
        sql.exec("ALTER TABLE games ADD COLUMN final_at INTEGER");
      sql.exec(
        "UPDATE games SET final_at = MIN(ends_at, ?) WHERE status IN ('final', 'forfeit')",
        Math.floor(Date.now() / 1000) - 86400,
      );
    },
  },
  {
    // Reserved as team-0016 (penalties, design 18.2). Migrations are applied by name, so a database that already ran later ones
    // still gets this one; the order of this list matters only among migrations not yet applied. It reads `suspensions` from team-0015.
    name: "team-0016-penalties",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS penalties (
          id TEXT PRIMARY KEY,
          game_id TEXT NOT NULL REFERENCES games(id),
          team_id TEXT NOT NULL REFERENCES teams(id),
          seq INTEGER,
          player_ref TEXT,
          person_id TEXT REFERENCES people(id),
          sheet_name TEXT NOT NULL DEFAULT '',
          period TEXT NOT NULL CHECK (period IN ('1','2','3','OT','')),
          clock TEXT NOT NULL DEFAULT '', infraction TEXT NOT NULL DEFAULT '',
          seconds INTEGER,
          class TEXT NOT NULL CHECK (class IN ('minor','double','major','misconduct','game','match','bench','shot','unknown')),
          source TEXT NOT NULL CHECK (source IN ('league','upload','ca')),
          pim_mismatch INTEGER NOT NULL DEFAULT 0,
          entered_by TEXT NOT NULL,
          created_at INTEGER NOT NULL, superseded_at INTEGER,
          CHECK (source <> 'ca' OR person_id IS NOT NULL)
        );
        CREATE INDEX IF NOT EXISTS penalties_game ON penalties(game_id);
        CREATE INDEX IF NOT EXISTS penalties_person ON penalties(person_id) WHERE person_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS penalties_player ON penalties(player_ref) WHERE player_ref IS NOT NULL;
        CREATE TABLE IF NOT EXISTS discipline_events (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK (kind IN ('three-penalty','major','game-misconduct','match','ineligible-forfeit')),
          person_id TEXT NOT NULL REFERENCES people(id), team_id TEXT NOT NULL REFERENCES teams(id),
          game_id TEXT NOT NULL REFERENCES games(id),
          local_date TEXT NOT NULL,
          ordinal INTEGER NOT NULL CHECK (ordinal >= 1),
          minimum INTEGER CHECK (minimum >= 1),
          open_ended INTEGER NOT NULL DEFAULT 0 CHECK (open_ended IN (0,1)),
          league_decides INTEGER NOT NULL DEFAULT 0 CHECK (league_decides IN (0,1)),
          basis TEXT NOT NULL,
          warning TEXT CHECK (warning IN ('open','published','dismissed','expired','withdrawn')),
          suspension_id TEXT REFERENCES suspensions(id),
          dismiss_reason TEXT CHECK (dismiss_reason IN ('league-none','sheet-wrong','other')),
          decided_by TEXT, decided_at INTEGER, version INTEGER NOT NULL DEFAULT 0,
          opened_at INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS discipline_events_person ON discipline_events(person_id, local_date);
      `);
    },
  },
  {
    // Reserved as team-0018 (league sources, design 3.1), appended after 0019 and 0020, which landed first. Migrations are
    // applied by name; the order of this list matters only among migrations not yet applied. A team's league source is one row; no row is None.
    // Linking a team to a league is how it chooses that league's source until a select exists, so a link stored for a team
    // with no row sets the source to its provider: a stopped team (None) is set again by the person who links it.
    // Only a registered source id is copied, so a link of a source that no longer exists leaves the team with none. The
    // last step of this list writes the trigger.
    name: "team-0018-league-source",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS team_league_sources (
          team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
          source TEXT NOT NULL,
          zone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
          link_json TEXT,
          secret BLOB, secret_iv BLOB,
          parsed_with INTEGER,
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL
        );
        -- Each team with a link takes the provider of its latest one; the others get no row.
        INSERT OR IGNORE INTO team_league_sources (team_id, source, set_by, set_at)
        SELECT l.team_id, l.provider, 'migration', CAST(strftime('%s', 'now') AS INTEGER)
        FROM team_league_links l
        WHERE l.provider IN (${registered()}) AND l.rowid = (
          SELECT m.rowid FROM team_league_links m WHERE m.team_id = l.team_id
          ORDER BY m.confirmed_at DESC, m.rowid DESC LIMIT 1
        );
      `);
    },
  },
  {
    // Skater or Goalie, per person ('' team) with a team's own answer over it. A ranking whose 1st choice was Goalie
    // becomes Goalie with no ranking; any other ranking becomes Skater with Goalie dropped and the ranks closed up
    // (C 1st, G 2nd, W 3rd is C 1st, W 2nd); no ranking stays unanswered. 0021 to 0024 are reserved elsewhere.
    name: "team-0025-player-kind",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS player_kinds (
          person_id TEXT NOT NULL REFERENCES people(id),
          team_id TEXT NOT NULL DEFAULT '',
          kind TEXT NOT NULL CHECK (kind IN ('skater','goalie')),
          source TEXT NOT NULL CHECK (source IN ('import','self','ca')),
          updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL,
          PRIMARY KEY (person_id, team_id)
        );
        INSERT OR IGNORE INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at)
        SELECT person_id, '', 'goalie', source, updated_by, updated_at FROM position_ranks WHERE position = 'G' AND rank = 1;
        INSERT OR IGNORE INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at)
        SELECT person_id, '', 'skater', CASE MIN(CASE source WHEN 'self' THEN 0 WHEN 'ca' THEN 1 ELSE 2 END) WHEN 0 THEN 'self' WHEN 1 THEN 'ca' ELSE 'import' END, MIN(updated_by), MAX(updated_at) FROM position_ranks GROUP BY person_id;
        DELETE FROM position_ranks WHERE position = 'G';
      `);
      const rows = sql
        .exec<{ person_id: string; position: string; rank: number }>(
          "SELECT person_id, position, rank FROM position_ranks WHERE rank IS NOT NULL ORDER BY person_id, rank",
        )
        .toArray();
      const next = new Map<string, number>();
      for (const row of rows) {
        const rank = (next.get(row.person_id) ?? 0) + 1;
        next.set(row.person_id, rank);
        if (rank === row.rank) continue;
        // Ranks only fall here, and in rank order, so the lower rank is always free.
        sql.exec(
          "UPDATE position_ranks SET rank = ? WHERE person_id = ? AND position = ?",
          rank,
          row.person_id,
          row.position,
        );
      }
    },
  },
  {
    // Reserved as team-0026: the game-day DM each person was sent, so a change of the rink or the locker room edits it in place.
    // `place` is the place line that DM shows. Only DMs sent after this migration are kept.
    name: "team-0026-dm-message",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS gameday_dms (
          game_id TEXT NOT NULL, user_id TEXT NOT NULL,
          channel_id TEXT NOT NULL, message_id TEXT NOT NULL,
          place TEXT NOT NULL DEFAULT '', starts_at INTEGER NOT NULL,
          PRIMARY KEY (game_id, user_id)
        );
      `);
    },
  },
  {
    name: "team-0027-penalty-revision",
    run(sql) {
      // A penalty or a held difference of a game moves its Game Day revision, from any surface, so a poll sees it.
      sql.exec(`
        CREATE TRIGGER IF NOT EXISTS gameday_rev_penalty_in AFTER INSERT ON penalties
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_penalty_up AFTER UPDATE ON penalties
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_penalty_del AFTER DELETE ON penalties
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = OLD.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_review_in AFTER INSERT ON league_review WHEN NEW.kind = 'penalties' AND NEW.game_id IS NOT NULL
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_review_up AFTER UPDATE ON league_review WHEN NEW.kind = 'penalties' AND NEW.game_id IS NOT NULL
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
      `);
    },
  },
  {
    // Reserved as team-0028: a team's rink schedule link and the rink events matched to its games.
    // `told_at` is when the feed was told of the link; NULL means the feed still has to be told.
    // The unique index covers live events only: a rescheduled game whose old event is gone may take a new one.
    name: "team-0028-rink-games",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS team_rink_teams (
          team_id TEXT NOT NULL, company TEXT NOT NULL, rink_team_id INTEGER NOT NULL,
          name TEXT NOT NULL, season TEXT NOT NULL,
          confirmed_by TEXT NOT NULL, confirmed_at INTEGER NOT NULL, told_at INTEGER,
          PRIMARY KEY (team_id, company, rink_team_id)
        );
        CREATE TABLE IF NOT EXISTS game_rink_events (
          team_id TEXT NOT NULL, company TEXT NOT NULL, event_id TEXT NOT NULL,
          game_id TEXT, side TEXT NOT NULL CHECK (side IN ('home','away')),
          starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL,
          rink TEXT NOT NULL, sheet TEXT NOT NULL, locker_room TEXT,
          opponent TEXT, changed_at INTEGER NOT NULL, fetched_at INTEGER NOT NULL,
          matched TEXT CHECK (matched IN ('auto','person')),
          tie TEXT, gone_at INTEGER,
          PRIMARY KEY (team_id, company, event_id)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS game_rink_events_game ON game_rink_events(team_id, game_id) WHERE game_id IS NOT NULL AND gone_at IS NULL;
      `);
    },
  },
  {
    // Reserved as team-0021: the waitlist. `wait_seq` NULL is not waitlisted; both maximums start NULL (no maximum). Appended after
    // team-0026; migrations are applied by name, so a database already past it still gets this one.
    name: "team-0021-waitlist",
    run(sql) {
      const columns: [string, string][] = [
        ["availability", "wait_seq INTEGER"],
        ["availability", "moved_up_at INTEGER"],
        ["team_game_settings", "max_skaters INTEGER"],
        ["team_game_settings", "max_goalies INTEGER"],
      ];
      for (const [table, definition] of columns)
        if (
          !sql
            .exec(
              "SELECT 1 FROM pragma_table_info(?) WHERE name = ?",
              table,
              definition.split(" ")[0],
            )
            .toArray().length
        )
          sql.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
    },
  },
  {
    // Reserved as team-0022: a team's duties and who is on each game's. A `team_duties` row means the duty is on.
    name: "team-0022-duties",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS team_duties (
          team_id TEXT NOT NULL,
          duty TEXT NOT NULL CHECK (duty IN ('beer','pucks','water','snacks','laundry','scorekeeper')),
          PRIMARY KEY (team_id, duty)
        );
        CREATE TABLE IF NOT EXISTS duty_optins (
          team_id TEXT NOT NULL,
          person_id TEXT NOT NULL REFERENCES people(id),
          duty TEXT NOT NULL CHECK (duty IN ('beer','pucks','water','snacks','laundry','scorekeeper')),
          at INTEGER NOT NULL,
          PRIMARY KEY (team_id, person_id, duty)
        );
        CREATE TABLE IF NOT EXISTS game_duties (
          game_id TEXT NOT NULL,
          duty TEXT NOT NULL CHECK (duty IN ('beer','pucks','water','snacks','laundry','scorekeeper')),
          person_id TEXT REFERENCES people(id),
          counted INTEGER NOT NULL DEFAULT 1,
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1,
          PRIMARY KEY (game_id, duty)
        );
      `);
    },
  },
  {
    // Reserved as team-0012: a team's sub list and the asks sent to it for a game.
    name: "team-0012-subs",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS team_subs (
          team_id TEXT NOT NULL,
          person_id TEXT NOT NULL REFERENCES people(id),
          position TEXT NOT NULL, seq INTEGER NOT NULL,
          added_by TEXT NOT NULL, added_at INTEGER NOT NULL,
          PRIMARY KEY (team_id, person_id)
        );
        CREATE TABLE IF NOT EXISTS sub_asks (
          id TEXT PRIMARY KEY, game_id TEXT NOT NULL,
          kind TEXT NOT NULL CHECK (kind IN ('skater','goalie')),
          position TEXT,
          mode TEXT NOT NULL CHECK (mode IN ('all','order')),
          state TEXT NOT NULL CHECK (state IN ('asking','filled','stopped','ended')),
          started_by TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS sub_ask_people (
          ask_id TEXT NOT NULL REFERENCES sub_asks(id),
          person_id TEXT NOT NULL REFERENCES people(id),
          seq INTEGER NOT NULL,
          state TEXT NOT NULL CHECK (state IN ('waiting','asked','accepted','declined','expired','taken')),
          asked_at INTEGER, until INTEGER, answered_at INTEGER,
          PRIMARY KEY (ask_id, person_id)
        );
      `);
    },
  },
  {
    // Reserved as team-0030: a phone number, apart from `people` so that no SELECT * on people can leak one.
    name: "team-0030-phone",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS person_phones (
          person_id TEXT PRIMARY KEY REFERENCES people(id),
          phone TEXT NOT NULL, set_by TEXT NOT NULL, set_at INTEGER NOT NULL
        );
      `);
    },
  },
  {
    // Reserved as team-0031: what a player chooses to receive. No row means the defaults.
    name: "team-0031-player-prefs",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS player_prefs (
          person_id TEXT PRIMARY KEY REFERENCES people(id),
          sub_requests TEXT NOT NULL DEFAULT 'teams' CHECK (sub_requests IN ('off','teams','any')),
          sub_positions TEXT
        );
      `);
    },
  },
  {
    // Reserved as team-0024: a team that had the old Maximum keeps it as skaters (the old number less its goalies, at least 1).
    // A team without one is untouched; a skater maximum already set is kept.
    name: "team-0024-max-skaters",
    run(sql) {
      sql.exec(`
        UPDATE team_game_settings SET max_skaters = MAX(max_dressed - COALESCE(goalies, (SELECT s.goalies FROM team_game_settings s WHERE s.team_id = '*'), 1), 1)
        WHERE max_dressed IS NOT NULL AND max_skaters IS NULL;
        UPDATE team_game_settings SET max_skaters = MAX((SELECT s.max_dressed FROM team_game_settings s WHERE s.team_id = '*') - goalies, 1)
        WHERE team_id <> '*' AND max_dressed IS NULL AND max_skaters IS NULL AND goalies IS NOT NULL
          AND (SELECT s.max_dressed FROM team_game_settings s WHERE s.team_id = '*') IS NOT NULL;
      `);
    },
  },
  {
    // Reserved as team-0023: a team's events (practice, social, anything that is not a game). Times are epoch seconds.
    name: "team-0023-events",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS team_events (
          id TEXT PRIMARY KEY,
          team_id TEXT NOT NULL,
          title TEXT NOT NULL,
          starts_at INTEGER NOT NULL,
          ends_at INTEGER NOT NULL CHECK (ends_at > starts_at),
          place TEXT NOT NULL DEFAULT '',
          note TEXT NOT NULL DEFAULT '',
          cancelled_at INTEGER,
          created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
          updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL,
          version INTEGER NOT NULL DEFAULT 1
        );
        CREATE INDEX IF NOT EXISTS team_events_by_start ON team_events (team_id, starts_at);
      `);
    },
  },
  {
    // Reserved as team-0032: the hidden lineup model. Only src/team/smartmatch/store.ts reads or writes these tables.
    name: "team-0032-lineup-model",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS lineup_ratings (
          team_id TEXT NOT NULL, person_id TEXT NOT NULL REFERENCES people(id),
          role TEXT NOT NULL CHECK (role IN ('F','D')),
          -- mu relative to the team's baseline for the role, not the absolute mu
          mu REAL NOT NULL, n_eff REAL NOT NULL,
          PRIMARY KEY (team_id, person_id, role)
        );
        CREATE TABLE IF NOT EXISTS lineup_pairs (
          team_id TEXT NOT NULL, unit TEXT NOT NULL CHECK (unit IN ('F','D')),
          person_id TEXT NOT NULL REFERENCES people(id), partner_id TEXT NOT NULL REFERENCES people(id),
          score REAL NOT NULL, together REAL NOT NULL, CHECK (person_id < partner_id),
          PRIMARY KEY (team_id, unit, person_id, partner_id)
        );
        CREATE TABLE IF NOT EXISTS lineup_model (
          team_id TEXT PRIMARY KEY, version INTEGER NOT NULL, content_hash TEXT NOT NULL, computed_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS lineup_dirty (
          team_id TEXT PRIMARY KEY, since INTEGER NOT NULL,
          fails INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS lineup_excluded (
          person_id TEXT PRIMARY KEY REFERENCES people(id), at INTEGER NOT NULL,
          inherited INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS lineup_excluded_via (
          person_id TEXT NOT NULL REFERENCES people(id), via TEXT NOT NULL REFERENCES people(id),
          PRIMARY KEY (person_id, via)
        );
      `);
    },
  },
  {
    // Reserved as team-0033: how a team's lineups are built. No row means SmartMatch.
    name: "team-0033-lineup-method",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS team_lineup_method (
          team_id TEXT PRIMARY KEY, method TEXT NOT NULL CHECK (method IN ('smartmatch','traditional')),
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL
        );
      `);
    },
  },
  {
    // Reserved as team-0034: a team with a setting of its own for duties, so one with every duty off is not mistaken for
    // one with none. Every team that has rows already is marked; the server default gets the duties on in every team,
    // which is what the old read reported, unless it has rows already.
    name: "team-0034-duty-own",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS team_duty_own (team_id TEXT PRIMARY KEY);
        INSERT OR IGNORE INTO team_duty_own (team_id)
          SELECT DISTINCT team_id FROM team_duties WHERE team_id <> '*';
      `);
      const fresh = !sql
        .exec("SELECT 1 FROM team_duties WHERE team_id = '*'")
        .toArray().length;
      if (fresh)
        sql.exec(`
          INSERT INTO team_duties (team_id, duty)
          SELECT '*', d.duty FROM team_duties d JOIN teams t ON t.id = d.team_id
          GROUP BY d.duty HAVING COUNT(DISTINCT d.team_id) = (SELECT COUNT(*) FROM teams)
        `);
    },
  },
  {
    // Reserved as team-0035: who set a number, in what role, and whether the person refused to have one kept.
    name: "team-0035-phone-refusal",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS person_phone_meta (
          person_id TEXT PRIMARY KEY REFERENCES people(id),
          set_role TEXT CHECK (set_role IN ('self','captain','alternate','manager')),
          refused_at INTEGER,
          told_day TEXT
        );
        INSERT OR IGNORE INTO person_phone_meta (person_id, set_role)
          SELECT person_id, CASE WHEN set_by = person_id THEN 'self' END FROM person_phones;
      `);
    },
  },
  {
    // Reserved as team-0036: a version per team's sub list, bumped on every change, so a save built from an old read is refused.
    name: "team-0036-sub-list-version",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS team_sub_lists (
          team_id TEXT PRIMARY KEY,
          version INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);
    },
  },
  {
    // Reserved as team-0037: a player's answer (in, maybe, out) to a team event, one row per event and person.
    name: "team-0037-event-answers",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS event_answers (
          event_id TEXT NOT NULL,
          person_id TEXT NOT NULL REFERENCES people(id),
          status TEXT NOT NULL CHECK (status IN ('in','maybe','out')),
          set_at INTEGER NOT NULL,
          version INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (event_id, person_id)
        );
        CREATE INDEX IF NOT EXISTS event_answers_person ON event_answers (person_id);
      `);
    },
  },
  {
    // Reserved as team-0038: how many minutes late a player said they are running.
    name: "team-0038-running-late-minutes",
    run(sql) {
      if (
        !sql
          .exec(
            "SELECT 1 FROM pragma_table_info('availability') WHERE name = 'running_late_minutes'",
          )
          .toArray().length
      )
        sql.exec(
          "ALTER TABLE availability ADD COLUMN running_late_minutes INTEGER",
        );
    },
  },
  {
    // Reserved as team-0039: the weekly read of a division, kept as inputs only. Rows name the league's players and teams
    // by reference; no person is made for them, nothing links them to a Discord user, and no read sent to a client holds them.
    name: "team-0039-division-read",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS division_skaters (
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, season_ref TEXT NOT NULL, division_ref TEXT NOT NULL,
          league_team_ref TEXT NOT NULL, player_ref TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
          games INTEGER NOT NULL, goals INTEGER NOT NULL, assists INTEGER NOT NULL, points INTEGER NOT NULL,
          pim INTEGER NOT NULL DEFAULT 0, fetched_at INTEGER NOT NULL,
          PRIMARY KEY (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref)
        );
        CREATE TABLE IF NOT EXISTS division_goalies (
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, season_ref TEXT NOT NULL, division_ref TEXT NOT NULL,
          league_team_ref TEXT NOT NULL, player_ref TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
          games INTEGER NOT NULL, save_pct REAL, goals_against INTEGER NOT NULL, fetched_at INTEGER NOT NULL,
          PRIMARY KEY (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref)
        );
        CREATE TABLE IF NOT EXISTS division_results (
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, season_ref TEXT NOT NULL, division_ref TEXT NOT NULL,
          game_ref TEXT NOT NULL, home_ref TEXT NOT NULL, away_ref TEXT NOT NULL,
          home_score INTEGER NOT NULL, away_score INTEGER NOT NULL, fetched_at INTEGER NOT NULL,
          PRIMARY KEY (provider, league_ref, season_ref, division_ref, game_ref)
        );
        CREATE TABLE IF NOT EXISTS division_pages (
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, season_ref TEXT NOT NULL, division_ref TEXT NOT NULL,
          standings_ref TEXT NOT NULL,
          PRIMARY KEY (provider, league_ref, season_ref, division_ref)
        );
        CREATE TABLE IF NOT EXISTS division_reads (
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, season_ref TEXT NOT NULL, division_ref TEXT NOT NULL,
          fetched_at INTEGER NOT NULL,
          PRIMARY KEY (provider, league_ref, season_ref, division_ref)
        );
      `);
    },
  },
  {
    // A line of a hand-made game's sheet names the person it was matched to at upload, so their own stats count before the league adopts the game.
    name: "team-0040-sheet-person",
    run(sql) {
      if (
        !sql
          .exec(
            "SELECT 1 FROM pragma_table_info('game_player_stats') WHERE name = 'person_id'",
          )
          .toArray().length
      )
        sql.exec("ALTER TABLE game_player_stats ADD COLUMN person_id TEXT");
    },
  },
  {
    // Reserved as team-0041: where a game's time, rink and locker room last came from (a person, the league, the rink) and
    // when, and what each automated source last said of each. A field a person typed (the `edited` mark, a manual game, a
    // locker room already written) starts as the person's; the rest as the league's.
    name: "team-0041-game-provenance",
    run(sql) {
      // Applied again on an object whose record of migrations was lost: the columns and the backfill are made once.
      const columns = ["time", "rink", "locker"].flatMap((column) => [
        [
          `${column}_by`,
          `${column}_by TEXT NOT NULL DEFAULT 'league' CHECK (${column}_by IN ('league','rink','person'))`,
        ],
        [`${column}_at`, `${column}_at INTEGER`],
      ]);
      let added = false;
      for (const [name, definition] of columns)
        if (
          !sql
            .exec(
              "SELECT 1 FROM pragma_table_info('games') WHERE name = ?",
              name,
            )
            .toArray().length
        ) {
          sql.exec(`ALTER TABLE games ADD COLUMN ${definition}`);
          added = true;
        }
      if (added)
        sql.exec(`
        UPDATE games SET
          time_by = CASE WHEN source = 'manual' OR edited LIKE '%"time"%' THEN 'person' ELSE 'league' END,
          rink_by = CASE WHEN source = 'manual' OR edited LIKE '%"rink"%' THEN 'person' ELSE 'league' END,
          locker_by = CASE WHEN locker_room <> '' THEN 'person' ELSE 'league' END,
          time_at = updated_at, rink_at = updated_at, locker_at = CASE WHEN locker_room <> '' THEN updated_at END;
      `);
      sql.exec(`
        CREATE TABLE IF NOT EXISTS game_field_values (
          game_id TEXT NOT NULL, field TEXT NOT NULL CHECK (field IN ('time','rink','locker_room')),
          source TEXT NOT NULL CHECK (source IN ('league','rink')), value TEXT NOT NULL,
          seen_at INTEGER NOT NULL, changed_at INTEGER,
          kept TEXT,
          PRIMARY KEY (game_id, field, source)
        );
        INSERT OR IGNORE INTO game_field_values (game_id, field, source, value, seen_at)
          SELECT id, 'time', 'league', CAST(starts_at AS TEXT), updated_at FROM games WHERE source = 'league' AND time_by = 'league';
        INSERT OR IGNORE INTO game_field_values (game_id, field, source, value, seen_at)
          SELECT id, 'rink', 'league', rink, updated_at FROM games WHERE source = 'league' AND rink_by = 'league' AND rink <> '';
      `);
    },
  },
  {
    // Reserved as team-0042: a Captain alert for a time, rink or locker room a source says differently. The kind list of the
    // alerts table grows by one, so the table is rebuilt once; its triggers are made again with it.
    name: "team-0042-schedule-change-alert",
    run(sql) {
      const table = sql
        .exec<{ sql: string }>(
          "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ca_alerts'",
        )
        .toArray()[0];
      if (!table || table.sql.includes("'schedule-change'")) return;
      sql.exec(`
        CREATE TABLE ca_alerts_new (
          id TEXT PRIMARY KEY,
          team_id TEXT NOT NULL, game_id TEXT,
          kind TEXT NOT NULL CHECK (kind IN ('goalie-out','below-min','late-out','late-in','moved','cancelled',
                                             'cant-post','sheet-differs','access-request',
                                             'suspension','eligibility','below-start','roster-size',
                                             'forfeits','appeal-due','penalty-check','schedule-change')),
          detail TEXT NOT NULL, mention INTEGER NOT NULL,
          claimed_by TEXT, claimed_at INTEGER, resolved_at INTEGER, created_at INTEGER NOT NULL
        );
        INSERT INTO ca_alerts_new SELECT id, team_id, game_id, kind, detail, mention, claimed_by, claimed_at, resolved_at, created_at FROM ca_alerts;
        DROP TABLE ca_alerts;
        ALTER TABLE ca_alerts_new RENAME TO ca_alerts;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_alert_in AFTER INSERT ON ca_alerts WHEN NEW.game_id IS NOT NULL
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_alert_up AFTER UPDATE ON ca_alerts WHEN NEW.game_id IS NOT NULL
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
      `);
    },
  },
  {
    name: "team-0043-rule-reference-sources",
    run(sql) {
      sql.exec(`
        CREATE TABLE rule_entries_next (
          rule_set_id TEXT NOT NULL REFERENCES rule_sets(id) ON DELETE CASCADE,
          key TEXT NOT NULL CHECK (length(key) <= 40),
          topic TEXT NOT NULL CHECK (topic IN ('captains','eligibility','roster','subs','game','penalties',
                                               'suspensions','forfeits','appeals','equipment','conduct','rink','officials','faceoffs','goaltending','checking','stick-fouls','adaptive','reference')),
          title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 60),
          body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 300),
          citation TEXT NOT NULL, page INTEGER NOT NULL CHECK (page > 0),
          league_decides INTEGER NOT NULL DEFAULT 0 CHECK (league_decides IN (0,1)),
          overrides TEXT,
          sort INTEGER NOT NULL,
          seed_title TEXT, seed_body TEXT,
          edited_by TEXT, edited_at INTEGER, version INTEGER NOT NULL DEFAULT 0,
          source_url TEXT, source_page_offset INTEGER, variation_keys TEXT CHECK (variation_keys IS NULL OR json_valid(variation_keys)),
          PRIMARY KEY (rule_set_id, key)
        );
        INSERT INTO rule_entries_next (rule_set_id,key,topic,title,body,citation,page,league_decides,overrides,sort,seed_title,seed_body,edited_by,edited_at,version)
          SELECT rule_set_id,key,topic,title,body,citation,page,league_decides,overrides,sort,seed_title,seed_body,edited_by,edited_at,version FROM rule_entries;
        DROP TABLE rule_entries;
        ALTER TABLE rule_entries_next RENAME TO rule_entries;
      `);
    },
  },
  {
    name: "team-0044-forgotten-league-players",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS forgotten_league_players (
          provider TEXT NOT NULL, league_ref TEXT NOT NULL, player_ref TEXT NOT NULL,
          PRIMARY KEY (provider, league_ref, player_ref)
        );
        INSERT OR IGNORE INTO forgotten_league_players
          SELECT k.provider, k.league_ref, k.player_ref FROM player_league_links k
          JOIN lineup_excluded x ON x.person_id = k.person_id WHERE x.inherited = 0;
        CREATE VIEW IF NOT EXISTS excluded_league_players AS
          SELECT provider, league_ref, player_ref FROM forgotten_league_players
          UNION ALL SELECT k.provider, k.league_ref, k.player_ref FROM player_league_links k
          JOIN lineup_excluded x ON x.person_id = k.person_id WHERE x.inherited = 1;
      `);
      // A directly requested exclusion survives a later unlink. An inherited one ends when the merge is undone.
      for (const event of ["INSERT", "UPDATE"])
        sql.exec(`
          CREATE TRIGGER IF NOT EXISTS forget_league_player_on_link_${event} AFTER ${event} ON player_league_links
          WHEN EXISTS (SELECT 1 FROM lineup_excluded WHERE person_id = NEW.person_id AND inherited = 0)
          BEGIN INSERT OR IGNORE INTO forgotten_league_players VALUES (NEW.provider, NEW.league_ref, NEW.player_ref); END;
          CREATE TRIGGER IF NOT EXISTS forget_league_player_on_request_${event} AFTER ${event} ON lineup_excluded
          WHEN NEW.inherited = 0
          BEGIN INSERT OR IGNORE INTO forgotten_league_players
            SELECT provider, league_ref, player_ref FROM player_league_links WHERE person_id = NEW.person_id; END;
        `);
      sql.exec(`CREATE TRIGGER IF NOT EXISTS purge_forgotten_division_player AFTER INSERT ON forgotten_league_players
        BEGIN
          DELETE FROM division_skaters WHERE provider = NEW.provider AND league_ref = NEW.league_ref AND player_ref = NEW.player_ref;
          DELETE FROM division_goalies WHERE provider = NEW.provider AND league_ref = NEW.league_ref AND player_ref = NEW.player_ref;
        END;`);
      for (const table of ["division_skaters", "division_goalies"])
        sql.exec(
          `DELETE FROM ${table} WHERE (provider, league_ref, player_ref) IN (SELECT provider, league_ref, player_ref FROM forgotten_league_players)`,
        );
    },
  },
  {
    name: "team-0045-server-defaults",
    run(sql) {
      // Existing choices (including an explicit None) stay pinned. Materialize
      // inheritance so sync joins and dated discipline reads stay unchanged.
      for (const table of ["team_league_sources", "team_rulebooks"]) {
        if (
          !sql
            .exec(
              "SELECT 1 FROM pragma_table_info(?) WHERE name='inherited'",
              table,
            )
            .toArray().length
        )
          sql.exec(
            `ALTER TABLE ${table} ADD COLUMN inherited INTEGER NOT NULL DEFAULT 0`,
          );
      }
      sql.exec(`
        CREATE TABLE IF NOT EXISTS team_defaults (
          kind TEXT PRIMARY KEY, choice TEXT NOT NULL, version INTEGER NOT NULL,
          set_by TEXT NOT NULL, set_at INTEGER NOT NULL, from_date TEXT NOT NULL
        );
        CREATE TRIGGER IF NOT EXISTS inherit_team_league AFTER INSERT ON teams BEGIN
          INSERT INTO team_league_sources(team_id,source,set_by,set_at,inherited)
            SELECT NEW.id, choice, set_by, set_at, 1 FROM team_defaults WHERE kind='league' AND choice <> 'none';
        END;
        CREATE TRIGGER IF NOT EXISTS inherit_team_rulebook AFTER INSERT ON teams BEGIN
          INSERT INTO team_rulebooks(team_id,rulebook,from_date,set_by,set_at,version,inherited)
            SELECT NEW.id, choice, from_date, set_by, set_at, 1, 1 FROM team_defaults WHERE kind='rulebook' AND choice <> 'none';
        END;
      `);
    },
  },
  {
    name: "team-0046-game-events",
    run(sql) {
      for (const [name, column] of [
        ["game_id", "TEXT REFERENCES games(id) ON DELETE SET NULL"],
        ["linked_starts_at", "INTEGER"],
      ] as const)
        if (
          !sql
            .exec(
              "SELECT 1 FROM pragma_table_info('team_events') WHERE name = ?",
              name,
            )
            .toArray().length
        )
          sql.exec(`ALTER TABLE team_events ADD COLUMN ${name} ${column}`);
      sql.exec(`
        CREATE INDEX IF NOT EXISTS team_events_by_game ON team_events (game_id, starts_at);
        -- A true deletion leaves the gathering and its replies in place.
        CREATE TRIGGER IF NOT EXISTS team_event_detached AFTER UPDATE OF game_id ON team_events
          WHEN OLD.game_id IS NOT NULL AND NEW.game_id IS NULL AND NEW.version = OLD.version
          BEGIN UPDATE team_events SET linked_starts_at = NULL, version = version + 1 WHERE id = NEW.id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_event_in AFTER INSERT ON team_events WHEN NEW.game_id IS NOT NULL
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_event_up AFTER UPDATE ON team_events
          WHEN OLD.game_id IS NOT NULL OR NEW.game_id IS NOT NULL
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id IN (OLD.game_id, NEW.game_id); END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_event_del AFTER DELETE ON team_events WHEN OLD.game_id IS NOT NULL
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = OLD.game_id; END;
      `);
    },
  },
  {
    name: "team-0047-game-announcements",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS game_announcements (
          id TEXT PRIMARY KEY, team_id TEXT NOT NULL,
          game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
          text TEXT CHECK (length(text) BETWEEN 1 AND 300),
          created_at INTEGER NOT NULL, created_by TEXT NOT NULL,
          updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL,
          version INTEGER NOT NULL DEFAULT 1, change_number INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS game_announcements_by_game ON game_announcements (game_id, updated_at, change_number);
        CREATE TRIGGER IF NOT EXISTS gameday_rev_announcement_in AFTER INSERT ON game_announcements
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id = NEW.game_id; END;
        CREATE TRIGGER IF NOT EXISTS gameday_rev_announcement_up AFTER UPDATE ON game_announcements
          BEGIN UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id IN (OLD.game_id,NEW.game_id); END;
      `);
    },
  },
  {
    name: "team-0048-announcement-dismissals",
    run(sql) {
      // An account keeps its own dismissals through roster links and unlinks.
      sql.exec(`
        CREATE TABLE IF NOT EXISTS announcement_dismissals (
          announcement_id TEXT NOT NULL REFERENCES game_announcements(id) ON DELETE CASCADE,
          discord_id TEXT NOT NULL, version INTEGER NOT NULL,
          PRIMARY KEY (announcement_id, discord_id)
        );
        CREATE TRIGGER IF NOT EXISTS clear_announcement_dismissals AFTER UPDATE OF version ON game_announcements
          WHEN NEW.version <> OLD.version
          BEGIN DELETE FROM announcement_dismissals WHERE announcement_id = OLD.id; END;
      `);
    },
  },
  {
    name: "team-0049-season-removal",
    run(sql) {
      for (const [name, definition] of [
        ["source_name", "TEXT NOT NULL DEFAULT ''"],
        ["removed_at", "INTEGER"],
        ["restored_at", "INTEGER"],
        ["removal_version", "INTEGER NOT NULL DEFAULT 0"],
      ] as const)
        if (
          !sql
            .exec(
              "SELECT 1 FROM pragma_table_info('league_seasons') WHERE name = ?",
              name,
            )
            .toArray().length
        )
          sql.exec(
            `ALTER TABLE league_seasons ADD COLUMN ${name} ${definition}`,
          );
      // Keep links for past scores and sheets. New links also work before their first import creates a season.
      sql.exec(`CREATE VIEW IF NOT EXISTS available_league_links AS
        SELECT l.* FROM team_league_links l WHERE NOT EXISTS (
          SELECT 1 FROM league_seasons s WHERE s.provider=l.provider AND s.league_ref=l.league_ref
          AND s.season_ref=l.season_ref AND s.removed_at IS NOT NULL)`);
    },
  },
  {
    name: "team-0050-lineup-options",
    run(sql) {
      for (const [table, column, initial] of [
        ["team_lineup_method", "lineup_enabled", 1],
        ["team_lineup_method", "match_positions", 1],
        ["rosters", "paused", 0],
      ] as const)
        if (
          !sql
            .exec(
              `SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`,
              column,
            )
            .toArray().length
        )
          sql.exec(
            `ALTER TABLE ${table} ADD COLUMN ${column} INTEGER NOT NULL DEFAULT ${initial} CHECK (${column} IN (0,1))`,
          );
      // Paused locks survive player merges but do not count toward a game.
      sql.exec(`CREATE VIEW IF NOT EXISTS active_roster_slots AS
        SELECT s.* FROM roster_slots s JOIN rosters r ON r.game_id = s.game_id WHERE r.paused = 0`);
    },
  },
  {
    name: "team-0051-sub-availability",
    run(sql) {
      for (const [column, declaration] of [
        ["sub_available_until", "INTEGER"],
        ["sub_version", "INTEGER NOT NULL DEFAULT 0"],
      ] as const)
        if (
          !sql
            .exec(
              "SELECT 1 FROM pragma_table_info('player_prefs') WHERE name = ?",
              column,
            )
            .toArray().length
        )
          sql.exec(
            `ALTER TABLE player_prefs ADD COLUMN ${column} ${declaration}`,
          );
    },
  },
  {
    name: "team-0052-dressed-by",
    run(sql) {
      if (
        !sql
          .exec(
            "SELECT 1 FROM pragma_table_info('games') WHERE name = 'dress_minutes'",
          )
          .toArray().length
      )
        sql.exec(
          "ALTER TABLE games ADD COLUMN dress_minutes INTEGER CHECK (dress_minutes BETWEEN 0 AND 180)",
        );
    },
  },
  {
    name: "team-0053-hone",
    run(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS team_hone (
        team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
        plus_enabled INTEGER NOT NULL DEFAULT 0 CHECK (plus_enabled IN (0,1))
      )`);
    },
  },
  {
    name: "team-0054-film",
    run(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS game_film (
        game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
        person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
        report TEXT NOT NULL,
        PRIMARY KEY(game_id,person_id)
      );
      CREATE INDEX IF NOT EXISTS film_person ON game_film(person_id,game_id);
      CREATE TABLE IF NOT EXISTS film_notes (
        game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
        note TEXT NOT NULL
      )`);
    },
  },
  {
    name: "team-0055-person-blocks",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS person_blocks (
          id TEXT PRIMARY KEY,
          owner TEXT NOT NULL REFERENCES profiles(discord_id) ON DELETE CASCADE,
          target TEXT NOT NULL REFERENCES profiles(discord_id) ON DELETE CASCADE,
          source TEXT NOT NULL CHECK(source IN ('player','announcement','ask')),
          blocked_at INTEGER NOT NULL,
          CHECK (owner <> target), UNIQUE(owner,target)
        );
        CREATE INDEX IF NOT EXISTS person_blocks_target ON person_blocks (target,owner);
      `);
    },
  },
  {
    name: "team-0056-coaching",
    run(sql) {
      initPractice(sql);
      initBudget(sql);
      initAnalysis(sql);
    },
  },
  {
    name: "team-0057-private-reports",
    run(sql) {
      // Only an explicit operator grant in this Workshop makes the saved
      // selection usable. A team administrator can still opt out.
      if (
        !sql
          .exec(
            "SELECT 1 FROM pragma_table_info('team_hone') WHERE name='plus_granted'",
          )
          .toArray().length
      )
        sql.exec(
          "ALTER TABLE team_hone ADD COLUMN plus_granted INTEGER NOT NULL DEFAULT 0 CHECK(plus_granted IN (0,1))",
        );
      sql.exec(`CREATE TABLE IF NOT EXISTS hone_scrimmages (
        team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        local_date TEXT NOT NULL,
        report TEXT NOT NULL CHECK(json_valid(report) AND json_extract(report,'$.date') IS local_date AND json_type(report,'$.skaters') IS 'array'),
        revision INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY(team_id,local_date)
      );
      CREATE TABLE IF NOT EXISTS hone_scrimmage_links (
        team_id TEXT NOT NULL, local_date TEXT NOT NULL,
        number INTEGER NOT NULL CHECK(number BETWEEN 0 AND 99),
        person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
        PRIMARY KEY(team_id,local_date,number), UNIQUE(team_id,local_date,person_id),
        FOREIGN KEY(team_id,local_date) REFERENCES hone_scrimmages(team_id,local_date) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS scrimmage_link_person ON hone_scrimmage_links (person_id,team_id,local_date);
      `);
      sql.exec(confirmedScrimmages(legacyScrimmageEligible));
    },
  },
  { name: "team-0058-replay-cleanup", run: initReplayCleanup },
  { name: "team-0059-reviewed-frames", run: initReviewedFrames },
  {
    name: "team-0060-sweater-colors",
    run(sql) {
      // Recreate the chart view around the table replacement. Existing
      // servers must also recheck overlapping, color-specific assignments.
      sql.exec("DROP VIEW IF EXISTS confirmed_scrimmage_film");
      initSweaterColors(sql);
      sql.exec(confirmedScrimmages(scrimmageEligible));
    },
  },
  {
    name: "team-0061-replay-learning",
    run(sql) {
      initStudies(sql);
      initSweaters(sql);
    },
  },
  {
    name: "team-0062-scrimmage-roster",
    run(sql) {
      initScrimmageRoster(sql);
      sql.exec("DROP VIEW IF EXISTS confirmed_scrimmage_film");
      sql.exec(confirmedScrimmages(scrimmageEligible, "scrimmage_assignments"));
    },
  },
  { name: "team-0063-scrimmage-reviews", run: refreshScrimmageReviews },
  {
    name: "team-0064-scrimmage-observations",
    run(sql) {
      sql.exec(`UPDATE hone_studies SET check_at=1,lease=lease+1
        WHERE status='ready' AND source LIKE 'scrimmage-%' AND inventory IS NOT NULL`);
    },
  },
  {
    name: "team-0065-room-reports",
    run(sql) {
      // A changed fixture or schedule assignment retires its report. Keep the
      // version so that an old form cannot write after a move and a restore.
      sql.exec(`
        CREATE TABLE IF NOT EXISTS game_room_reports (
          game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
          version INTEGER NOT NULL DEFAULT 1,
          label TEXT, reported_at INTEGER,
          reported_by TEXT REFERENCES people(id) ON DELETE SET NULL
        );
        CREATE TRIGGER IF NOT EXISTS retire_game_room AFTER UPDATE OF
          team_id, starts_at, ends_at, rink, home, opponent, opponent_team_id, kind, status,
          archived_at, locker_room, locker_by ON games
        WHEN NEW.team_id IS NOT OLD.team_id OR NEW.starts_at IS NOT OLD.starts_at
          OR NEW.ends_at IS NOT OLD.ends_at OR NEW.rink IS NOT OLD.rink OR NEW.home IS NOT OLD.home
          OR NEW.opponent IS NOT OLD.opponent OR NEW.opponent_team_id IS NOT OLD.opponent_team_id
          OR NEW.kind IS NOT OLD.kind OR NEW.status IS NOT OLD.status
          OR NEW.archived_at IS NOT OLD.archived_at OR NEW.locker_room IS NOT OLD.locker_room
          OR NEW.locker_by IS NOT OLD.locker_by
        BEGIN
          INSERT INTO game_room_reports (game_id) VALUES (NEW.id)
          ON CONFLICT(game_id) DO UPDATE SET version = version + 1,
            label = NULL, reported_at = NULL, reported_by = NULL;
        END;
      `);
    },
  },
  {
    name: "team-0066-goalie-camera",
    run(sql) {
      if (
        !sql
          .exec<{ name: string }>("PRAGMA table_info(hone_uploads)")
          .toArray()
          .some((c) => c.name === "goalie_camera")
      )
        sql.exec(
          "ALTER TABLE hone_uploads ADD COLUMN goalie_camera TEXT CHECK(goalie_camera IS NULL OR json_valid(goalie_camera))",
        );
    },
  },
  { name: "team-0067-usage-credits", run: initCredits },
  {
    // Sub requests sent or waiting to send, for the daily limit on one person for one game.
    name: "team-0068-sub-ask-sends",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS sub_ask_sends (
          notice_id TEXT PRIMARY KEY, game_id TEXT NOT NULL, person_id TEXT NOT NULL, at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS sub_ask_sends_person ON sub_ask_sends (game_id, person_id);
      `);
    },
  },
  {
    name: "team-0069-team-changed-review",
    run(sql) {
      if (
        !sql
          .exec<{ name: string }>("PRAGMA table_info(hone_jobs)")
          .toArray()
          .some((c) => c.name === "team_changed")
      )
        sql.exec(
          "ALTER TABLE hone_jobs ADD COLUMN team_changed INTEGER NOT NULL DEFAULT 0",
        );
    },
  },
  {
    // A duty nobody brings to one game.
    name: "team-0070-duty-skip",
    run(sql) {
      if (
        !sql
          .exec<{ name: string }>("PRAGMA table_info(game_duties)")
          .toArray()
          .some((c) => c.name === "skipped")
      )
        sql.exec(
          "ALTER TABLE game_duties ADD COLUMN skipped INTEGER NOT NULL DEFAULT 0",
        );
    },
  },
  {
    // Every live ticket reads both by game after every answer.
    name: "team-0071-ticket-indexes",
    run(sql) {
      sql.exec(`
        CREATE INDEX IF NOT EXISTS game_changes_game ON game_changes (game_id, field);
        CREATE INDEX IF NOT EXISTS sub_asks_game ON sub_asks (game_id);
      `);
    },
  },
  { name: "team-0072-time-away", run: timeAwaySchema },
  {
    name: "team-0073-film-ends",
    run(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS hone_film_sides (
        team_id TEXT NOT NULL,
        game TEXT NOT NULL,
        person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
        side TEXT NOT NULL CHECK (side IN ('left','right')),
        PRIMARY KEY (team_id, game, person_id)
      )`);
      filmEndTriggers(sql);
    },
  },
  {
    name: "team-0074-warning-facts",
    run(sql) {
      if (
        !sql
          .exec<{ name: string }>("PRAGMA table_info(discipline_events)")
          .toArray()
          .some((column) => column.name === "facts")
      )
        sql.exec("ALTER TABLE discipline_events ADD COLUMN facts TEXT");
      // Warnings from before this have what they say now, so a later change is seen.
      for (const row of sql
        .exec<{
          id: string;
          ordinal: number;
          minimum: number | null;
          open_ended: number;
          basis: string;
        }>(
          "SELECT id, ordinal, minimum, open_ended, basis FROM discipline_events WHERE warning IS NOT NULL AND facts IS NULL AND json_valid(basis)",
        )
        .toArray())
        sql.exec(
          "UPDATE discipline_events SET facts = ? WHERE id = ?",
          warningFacts(sql, { ...row, openEnded: row.open_ended === 1 }),
          row.id,
        );
    },
  },
  {
    // The Captain or Alternate who passed on a sub's answer; null is the sub's own.
    name: "team-0075-sub-answered-by",
    run(sql) {
      if (
        !sql
          .exec<{ name: string }>("PRAGMA table_info(sub_ask_people)")
          .toArray()
          .some((c) => c.name === "answered_by")
      )
        sql.exec("ALTER TABLE sub_ask_people ADD COLUMN answered_by TEXT");
    },
  },
  {
    // When a sub said yes to a spot that was filled; asked again if it opens.
    name: "team-0076-sub-tapped-at",
    run(sql) {
      if (
        !sql
          .exec<{ name: string }>("PRAGMA table_info(sub_ask_people)")
          .toArray()
          .some((c) => c.name === "tapped_at")
      )
        sql.exec("ALTER TABLE sub_ask_people ADD COLUMN tapped_at INTEGER");
    },
  },
  { name: "team-0077-clip-stills", run: initClipStills },
  {
    // The league sources are part of the name, so a new source runs this again on every server. A list that was here
    // before, or other words below, needs the next number after `v`.
    name: `team-0078-link-source-v1:${LEAGUE_SOURCE_IDS.join("+")}`,
    run(sql) {
      sql.exec(`
        DROP TRIGGER IF EXISTS team_league_links_source;
        CREATE TRIGGER team_league_links_source AFTER INSERT ON team_league_links
        WHEN NEW.provider IN (${registered()})
        BEGIN
          INSERT OR IGNORE INTO team_league_sources (team_id, source, set_by, set_at)
          VALUES (NEW.team_id, NEW.provider, NEW.confirmed_by, CAST(strftime('%s', 'now') AS INTEGER));
        END;
      `);
    },
  },
  {
    // Automatic film is on for every team. It covers only games that end after
    // the upgrade, so switching it on never orders a season.
    name: "team-0081-film-auto",
    run(sql) {
      const has = (column: string) =>
        sql
          .exec(
            "SELECT 1 FROM pragma_table_info('team_hone') WHERE name = ?",
            column,
          )
          .toArray().length > 0;
      if (!has("film_auto"))
        sql.exec(
          "ALTER TABLE team_hone ADD COLUMN film_auto INTEGER NOT NULL DEFAULT 1 CHECK (film_auto IN (0,1))",
        );
      if (!has("film_from")) {
        sql.exec(
          "ALTER TABLE team_hone ADD COLUMN film_from INTEGER NOT NULL DEFAULT 0",
        );
        sql.exec("UPDATE team_hone SET film_from = unixepoch()");
      }
      sql.exec(`CREATE TABLE IF NOT EXISTS hone_film_auto (
        team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
        job TEXT,
        reason TEXT,
        attempts INTEGER NOT NULL DEFAULT 1,
        at INTEGER NOT NULL,
        PRIMARY KEY (team_id, game_id)
      )`);
    },
  },
  {
    // What a team is going for in a season, and how many were In at 6 PM the
    // evening before each game. A removed goal keeps its row so its version
    // never starts again.
    name: "team-0082-season-goals",
    run(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS season_goals (
        team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        season TEXT NOT NULL,
        kind TEXT NOT NULL,
        number REAL NOT NULL,
        set_by TEXT NOT NULL,
        set_at INTEGER NOT NULL,
        version INTEGER NOT NULL,
        reached_game TEXT,
        removed_at INTEGER,
        PRIMARY KEY (team_id, season, kind)
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS game_evening_counts (
        game_id TEXT NOT NULL PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
        team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        local_date TEXT NOT NULL,
        count INTEGER NOT NULL,
        at INTEGER NOT NULL
      )`);
    },
  },
  {
    // A final is one post, the game's ticket. Separate result posts already in a channel stay there; nothing edits
    // them or sends one still waiting.
    name: "team-0083-one-final-post",
    run(sql) {
      sql.exec("DELETE FROM posts WHERE kind = 'game-result'");
    },
  },
  {
    name: "team-0084-message-teammate",
    run(sql) {
      const has = sql
        .exec(
          "SELECT 1 FROM pragma_table_info('player_prefs') WHERE name = 'discord_messages'",
        )
        .toArray().length;
      if (!has)
        sql.exec(
          "ALTER TABLE player_prefs ADD COLUMN discord_messages INTEGER NOT NULL DEFAULT 1 CHECK (discord_messages IN (0,1))",
        );
      sql.exec(`
        CREATE TABLE IF NOT EXISTS message_days (day TEXT PRIMARY KEY, salt TEXT NOT NULL, ends_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS message_marks (day TEXT NOT NULL, asker TEXT NOT NULL, person TEXT NOT NULL, PRIMARY KEY (day, asker, person));
      `);
    },
  },
  {
    name: "team-0085-join-requests",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS join_requests (
          id TEXT PRIMARY KEY, person_id TEXT NOT NULL, team_id TEXT NOT NULL,
          asked_at INTEGER NOT NULL,
          state TEXT NOT NULL DEFAULT 'asked' CHECK (state IN ('asked','taken-back','accepted','not-accepted','run-out','on-team')),
          answered_by TEXT, answered_at INTEGER, version INTEGER NOT NULL DEFAULT 1
        );
        CREATE INDEX IF NOT EXISTS join_requests_person ON join_requests (person_id, asked_at);
        CREATE INDEX IF NOT EXISTS join_requests_state ON join_requests (state);
      `);
    },
  },
  {
    // Every message sent to one person that is edited later, by what it is about: `night` (which replaces the game-day DM
    // records) and `answer` (games to answer, one row for each game of the one message). `place` is what a `night` row
    // shows, or the answer an `answer` row was last drawn with; `asked` is the answer a game had when it was asked about.
    name: "team-0086-person-messages",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS person_messages (
          kind TEXT NOT NULL, game_id TEXT NOT NULL, user_id TEXT NOT NULL,
          channel_id TEXT NOT NULL, message_id TEXT NOT NULL,
          place TEXT NOT NULL DEFAULT '', asked TEXT NOT NULL DEFAULT '',
          starts_at INTEGER NOT NULL,
          room TEXT NOT NULL DEFAULT '', closed INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (kind, game_id, user_id)
        );
        INSERT OR IGNORE INTO person_messages (kind, game_id, user_id, channel_id, message_id, place, starts_at)
          SELECT 'night', game_id, user_id, channel_id, message_id, place, starts_at FROM gameday_dms;
        DROP TABLE gameday_dms;
      `);
    },
  },
  {
    name: "team-0087-asks",
    run(sql) {
      // Where each request landed, so that it can say what became of it.
      for (const column of ["channel_id", "message_id"])
        if (
          !sql
            .exec(
              "SELECT 1 FROM pragma_table_info('sub_ask_people') WHERE name = ?",
              column,
            )
            .toArray().length
        )
          sql.exec(`ALTER TABLE sub_ask_people ADD COLUMN ${column} TEXT`);
      // An ask opened again by an undone no.
      if (
        !sql
          .exec(
            "SELECT 1 FROM pragma_table_info('sub_asks') WHERE name = 'reopened'",
          )
          .toArray().length
      )
        sql.exec("ALTER TABLE sub_asks ADD COLUMN reopened INTEGER");
      // Where the asker reads how it goes.
      for (const column of ["captain_channel", "captain_message"])
        if (
          !sql
            .exec(
              "SELECT 1 FROM pragma_table_info('sub_asks') WHERE name = ?",
              column,
            )
            .toArray().length
        )
          sql.exec(`ALTER TABLE sub_asks ADD COLUMN ${column} TEXT`);
    },
  },
  {
    name: "team-0088-captain-lists",
    run(sql) {
      sql.exec(
        `CREATE TABLE IF NOT EXISTS captain_lists (id TEXT PRIMARY KEY, team_id TEXT NOT NULL, person_id TEXT NOT NULL,
           kind TEXT NOT NULL, day TEXT NOT NULL, game_id TEXT, made_at INTEGER NOT NULL, seen TEXT NOT NULL,
           channel_id TEXT, message_id TEXT, shown TEXT NOT NULL DEFAULT '')`,
      );
    },
  },
  { name: "team-0089-night-goals", run: nightGoalsSchema },
  {
    name: "team-0091-clip-sends",
    run: initClipSends,
  },
  // What made each review.
  {
    name: "team-0092-review-runs",
    run(sql) {
      initRuns(sql);
      initPlayKinds(sql);
    },
  },
  {
    // The newest Hone+ addendum each person has seen.
    name: "team-0093-hone-privacy",
    run(sql) {
      sql.exec(
        "CREATE TABLE IF NOT EXISTS hone_privacy_seen (person_id TEXT PRIMARY KEY, version INTEGER NOT NULL)",
      );
    },
  },
  {
    name: "team-0094-forgotten-film",
    run(sql) {
      sql.exec("DROP VIEW IF EXISTS confirmed_scrimmage_film");
      initForgotten(sql);
      leaveOutForgotten(sql);
      sql.exec(confirmedScrimmages(scrimmageEligible, "scrimmage_assignments"));
    },
  },
  {
    // A search that ran out of time, kept with its cost.
    name: "team-0096-unfinished-film",
    run(sql) {
      if (
        !sql
          .exec<{ name: string }>("PRAGMA table_info(hone_budget_jobs)")
          .toArray()
          .some((c) => c.name === "unfinished")
      )
        sql.exec(
          "ALTER TABLE hone_budget_jobs ADD COLUMN unfinished INTEGER NOT NULL DEFAULT 0",
        );
    },
  },
  {
    name: "team-0097-team-questions",
    run(sql) {
      sql.exec(
        `CREATE TABLE IF NOT EXISTS team_questions (
          id TEXT PRIMARY KEY,
          team_id TEXT NOT NULL,
          game_id TEXT,
          text TEXT NOT NULL,
          answers TEXT NOT NULL,
          asked_by TEXT NOT NULL,
          asked_at INTEGER NOT NULL,
          until_at INTEGER,
          at_drop INTEGER NOT NULL DEFAULT 0,
          closed_at INTEGER
        )`,
      );
      sql.exec(
        `CREATE TABLE IF NOT EXISTS team_question_votes (
          question_id TEXT NOT NULL,
          person_id TEXT NOT NULL,
          answer INTEGER NOT NULL,
          at INTEGER NOT NULL,
          PRIMARY KEY (question_id, person_id)
        )`,
      );
    },
  },
  {
    name: "team-0098-captain-handover",
    run(sql) {
      handoverSchema(sql);
    },
  },
  {
    name: "team-0099-ask-claim",
    run(sql) {
      sql.exec(
        `CREATE TABLE IF NOT EXISTS sub_ask_claims (
          ask_id TEXT NOT NULL,
          discord_id TEXT NOT NULL,
          id TEXT NOT NULL UNIQUE,
          starts_at INTEGER NOT NULL,
          ends_at INTEGER NOT NULL,
          state TEXT NOT NULL,
          press TEXT NOT NULL,
          at INTEGER NOT NULL,
          PRIMARY KEY (ask_id, discord_id)
        )`,
      );
      sql.exec(
        `CREATE TABLE IF NOT EXISTS sub_ask_counts (
          id TEXT PRIMARY KEY,
          discord_id TEXT NOT NULL,
          at INTEGER NOT NULL,
          sent INTEGER NOT NULL
        )`,
      );
    },
  },
  {
    // How many yeses an ask of everyone at once takes.
    name: "team-0100-ask-places",
    run(sql) {
      if (
        !sql
          .exec<{ name: string }>("PRAGMA table_info(sub_asks)")
          .toArray()
          .some((c) => c.name === "places")
      )
        sql.exec(
          "ALTER TABLE sub_asks ADD COLUMN places INTEGER NOT NULL DEFAULT 1",
        );
    },
  },
  {
    // Who is left out everywhere, not only of the division tables.
    name: "team-0101-hidden-league-players",
    run(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS hidden_league_players (
        provider TEXT NOT NULL, league_ref TEXT NOT NULL, player_ref TEXT NOT NULL,
        PRIMARY KEY (provider, league_ref, player_ref)
      )`);
      // Film rosters take their numbers from this view: a hidden league player has none.
      sql.exec(`
        DROP VIEW IF EXISTS hone_roster_numbers;
        CREATE VIEW hone_roster_numbers AS
          SELECT l.team_id,CAST(r.roster_number AS INTEGER) number,
            json_array(r.provider,r.league_ref,r.season_ref,r.league_team_ref,r.player_ref) slot,
            pl.person_id
          FROM available_league_links l JOIN teams t ON t.id=l.team_id AND t.archived_at IS NULL
          JOIN league_roster r ON r.provider=l.provider AND r.league_ref=l.league_ref
            AND r.season_ref=l.season_ref AND r.league_team_ref=l.league_team_ref AND r.removed_at IS NULL
          LEFT JOIN player_league_links pl ON pl.provider=r.provider AND pl.league_ref=r.league_ref
            AND pl.player_ref=r.player_ref AND pl.conflict IS NULL
          WHERE l.conflict IS NULL AND l.confirmed_at=(
            SELECT max(confirmed_at) FROM available_league_links WHERE team_id=l.team_id AND conflict IS NULL
          ) AND (r.roster_number GLOB '[0-9]' OR r.roster_number GLOB '[0-9][0-9]')
          AND NOT ${hiddenRow("r.provider", "r.league_ref", "r.player_ref")};
      `);
    },
  },
  {
    name: "team-0102-review-messages",
    run(sql) {
      initReviewMessages(sql);
    },
  },
  {
    // Which path of a film wore which number, and marks that last as long as the game.
    name: "team-0103-film-numbers",
    run(sql) {
      marksOfGames(sql);
      initNumbers(sql);
    },
  },
  {
    // A wrong number is put right beside what was read, so it can be taken back.
    name: "team-0104-number-fixes",
    run(sql) {
      initNumberFixes(sql);
    },
  },
  {
    // Written and never read.
    name: "team-0105-unused-film-columns",
    run(sql) {
      for (const [table, column] of [
        ["hone_budget_months", "config"],
        ["hone_options", "updated"],
      ])
        if (
          sql
            .exec<{ name: string }>(`PRAGMA table_info(${table})`)
            .toArray()
            .some((c) => c.name === column)
        )
          sql.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    },
  },
  {
    // Who was left out of a film with changes when it was last studied.
    name: "team-0106-film-revision",
    run(sql) {
      if (
        !sql
          .exec(
            "SELECT 1 FROM pragma_table_info('hone_path_films') WHERE name='seen'",
          )
          .toArray().length
      )
        sql.exec("ALTER TABLE hone_path_films ADD COLUMN seen TEXT");
    },
  },
  {
    // Whether a film's bodies are made.
    name: "team-0107-hone-bodies",
    run(sql) {
      initBodyBudget(sql);
      initBodies(sql);
      awaitOldBodies(sql);
    },
  },
  {
    // A film is searched before its game's sheet; the names follow it.
    name: "team-0108-film-names",
    run(sql) {
      initFilmNames(sql);
    },
  },
  {
    // Opponents scouted by themselves: what was bought, the figures of the
    // whole team or why there are none, and why nothing was bought.
    name: "team-0109-hone-scout",
    run(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS hone_scout_reads (
        job TEXT PRIMARY KEY,
        team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        opponent TEXT NOT NULL,
        game TEXT NOT NULL,
        month TEXT NOT NULL,
        micros INTEGER NOT NULL,
        minutes INTEGER NOT NULL,
        at INTEGER NOT NULL,
        asked INTEGER NOT NULL DEFAULT 0,
        rows TEXT,
        reason TEXT,
        read_at INTEGER,
        cleared INTEGER NOT NULL DEFAULT 0
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS hone_scout_teams (
        team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        opponent TEXT NOT NULL,
        reason TEXT,
        next INTEGER NOT NULL,
        PRIMARY KEY (team_id, opponent)
      )`);
    },
  },
  {
    // A player's answers to "Is this you?".
    name: "team-0110-hone-taps",
    run(sql) {
      initTaps(sql);
    },
  },
  {
    // Advice from the tracking: moments that name a path and a shift.
    name: "team-0111-hone-advice",
    run: initAdvice,
  },
  {
    // Thumbs up and down on what Hone+ says.
    name: "team-0113-hone-ratings",
    run(sql) {
      initRatings(sql);
    },
  },
  {
    // What a player says before a scrimmage about their sweater.
    name: "team-0114-hone-sweaters",
    run(sql) {
      initSweaterAsks(sql);
    },
  },
  {
    // What was said of a film that was read again and has no place in it yet.
    name: "team-0116-hone-waits",
    run(sql) {
      initWaits(sql);
    },
  },
  {
    // What of the thumbs left for the learning store, and the server's own choice from them.
    name: "team-0117-hone-ratings-loop",
    run(sql) {
      initRatingsSent(sql);
    },
  },
  {
    // Which film job asked the league for a game's sheet. A job that ended asks no more.
    name: "team-0118-hone-sheet-asks",
    run(sql) {
      sql.exec(
        "CREATE TABLE IF NOT EXISTS hone_sheet_asks(job TEXT PRIMARY KEY, key TEXT NOT NULL, ask TEXT NOT NULL)",
      );
      for (const [name, on] of [
        [
          "ended",
          "UPDATE OF state ON hone_jobs WHEN NEW.state NOT IN ('reserved','running')",
        ],
        ["deleted", "DELETE ON hone_jobs"],
      ])
        sql.exec(
          `CREATE TRIGGER IF NOT EXISTS hone_sheet_asks_${name} AFTER ${on} BEGIN DELETE FROM hone_sheet_asks WHERE job=OLD.id; END`,
        );
    },
  },
  {
    // Which reading of a film stands: it changes in one word with the film's numbers.
    name: "team-0119-hone-makings",
    run(sql) {
      initMaking(sql);
    },
  },
  {
    // The films that are read again at night, a row for each that was looked at.
    name: "team-0120-hone-again",
    run(sql) {
      initAgain(sql);
    },
  },
  {
    // When a division's games began, and the numbers dressed that are on their way to the learning store.
    name: "team-0121-hone-saved-sheets",
    run(sql) {
      initSavedSheets(sql);
    },
  },
  {
    // A goalie clip that waits for a Captain: waiting, yes or no.
    name: "team-0122-hone-goalie-confirm",
    run(sql) {
      if (
        !sql
          .exec<{ name: string }>("PRAGMA table_info(hone_uploads)")
          .toArray()
          .some((c) => c.name === "held")
      )
        sql.exec(
          "ALTER TABLE hone_uploads ADD COLUMN held TEXT CHECK(held IN ('waiting','yes','no'))",
        );
    },
  },
  {
    // What a captain was shown and published, and the lineup ratings' forecasts with how far off they were.
    name: "team-0123-lineup-receipts",
    run(sql) {
      initReceipts(sql);
      initChecks(sql);
    },
  },
  {
    // A clip that is sent can carry a drawing.
    name: "team-0124-clip-drawings",
    run: initClipDrawings,
  },
  {
    // How often a night's film came back as busy.
    name: "team-0125-hone-again-busy",
    run(sql) {
      initAgainBusy(sql);
    },
  },
  {
    // The vectors of a team's own and edited rules, by a hash of their words.
    name: "team-0126-rule-vectors",
    run(sql) {
      sql.exec(
        "CREATE TABLE IF NOT EXISTS rule_vectors (hash TEXT PRIMARY KEY, vector BLOB NOT NULL)",
      );
    },
  },
  {
    // The stops of a game's film that can be goals, and the score sheet's goals tied to them.
    name: "team-0127-goal-moments",
    run: initGoals,
  },
  {
    // What a model made of a comment, in closed codes alone.
    name: "team-0128-feedback",
    run: initFeedback,
  },
  {
    // How many were said to come to a game before it, how many came, and the counts that number is made from.
    name: "team-0129-who-comes",
    run(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS who_comes_looks (
        game_id TEXT NOT NULL, team_id TEXT NOT NULL, look INTEGER NOT NULL, at INTEGER NOT NULL,
        will INTEGER NOT NULL, ins INTEGER NOT NULL, average INTEGER NOT NULL, came INTEGER,
        PRIMARY KEY (game_id, look))`);
      sql.exec(
        "CREATE INDEX IF NOT EXISTS who_comes_looks_team ON who_comes_looks (team_id, look)",
      );
      sql.exec(`CREATE TABLE IF NOT EXISTS who_comes (
        team_id TEXT PRIMARY KEY, format INTEGER NOT NULL, counted_at INTEGER NOT NULL, counts TEXT NOT NULL,
        silent INTEGER NOT NULL DEFAULT 0)`);
    },
  },
  {
    // A league's final proves the goals of a film that has no sheet. Films read before are held against it too.
    name: "team-0130-goals-by-final",
    run: initGoalsByFinal,
  },
  {
    // Carried and calendar links were written in seconds, all others in milliseconds. A link's time is part of its
    // import's key, so each one turned here has its season and roster asked for once more, within the usual limits.
    name: "team-0132-link-times",
    run(sql) {
      sql.exec(
        "UPDATE team_league_links SET confirmed_at = confirmed_at * 1000 WHERE confirmed_at < 100000000000",
      );
      // A calendar link left behind by a team that went back to its league is now the newer one. Only the other
      // providers' times move, so nothing of the current link is imported again for this.
      sql.exec(`
        UPDATE team_league_links AS l SET confirmed_at = c.at - 1
        FROM (
          SELECT k.team_id, k.provider, MAX(k.confirmed_at) AS at
          FROM available_league_links k
          JOIN team_league_sources s ON s.team_id = k.team_id AND s.source = k.provider AND s.source <> 'none'
          WHERE k.conflict IS NULL GROUP BY k.team_id
        ) c
        WHERE c.team_id = l.team_id AND l.provider <> c.provider AND l.confirmed_at >= c.at
      `);
    },
  },
];
