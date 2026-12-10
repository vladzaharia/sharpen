import { Temporal } from "@js-temporal/polyfill";
import type { Core } from "../../core/module";
import { InputError } from "../../errors";
import { recountGame, recountOnce } from "../discipline";
import {
  finalAt,
  type GameRow,
  isFinalStatus,
  onChanged,
  type Who,
} from "../games";
import { withdrawGameOffers } from "../offer-store";
import {
  evaluateGame,
  moveGamePenalties,
  takeLeaguePenalties,
  takeStoredPenalties,
  warningFetches,
} from "../penalties";
import { moveRoster } from "../roster";
import { gameSettings } from "../settings";
import { ACTIVE_FROM, activeLinks, activeWhere } from "./active";
import type {
  JobKind,
  LeagueGameRecord,
  LeagueRosterRecord,
  LeagueSheetRecord,
  PageKind,
  Scope,
  Side,
  SyncBatch,
  SyncJob,
} from "./provider";
import { SHEET_PAGES, takeDressed, takeLeagueSheet } from "./sheet";
import { normalizeName, sha256Hex } from "./util";

type Sql = Pick<SqlStorage, "exec">;

/** League times are local to the league (design 5.2). */
export const LEAGUE_ZONE = "America/Los_Angeles";
const ADOPT_SECONDS = 90 * 60;
const MISSES_HELD = 2;
const LOG_ROWS = 500;
const DEFAULT_MINUTES = 75;
/** The fields a person's edit holds against the league (`games.edited`, design 7.4). */
const HELD_FIELDS = ["time", "rink", "opponent", "status"] as const;
/** Kinds a team's Captain or Alternate decides for their own game; a manager decides every kind (design 3.3). */
const GAME_KINDS = ["result", "sheet", "dressed", "penalties"];

/** A job to apply: the provider job plus the league it belongs to, and the `league_jobs` row when there is one. */
export type ApplyJob = SyncJob & {
  id?: string;
  provider: string;
  leagueRef: string;
};
export type ApplyResult = {
  /** False when the job was already done: a duplicate or late delivery. */
  applied: boolean;
  inserted: string[];
  changed: string[];
  adopted: string[];
  /** Review rows opened or updated. */
  held: string[];
  warnings: string[];
};
export type ReviewKind =
  | "missing"
  | "edited"
  | "adopt"
  | "roster_removed"
  | "result"
  | "sheet"
  | "dressed"
  | "penalties"
  | "suspension";
export type ReviewRow = {
  id: string;
  game_id: string | null;
  team_id: string | null;
  player_ref: string | null;
  kind: ReviewKind;
  subject: string;
  field: string;
  detail: string;
  created_at: number;
  updated_at: number;
  decision: "apply" | "keep" | "closed" | null;
  decided_by: string | null;
  decided_at: number | null;
};
type Detail = {
  league: unknown;
  yours: unknown;
  kept?: unknown;
  [extra: string]: unknown;
};

export type Run = {
  sql: Sql;
  provider: string;
  league: string;
  now: number;
  result: ApplyResult;
  /** An uploaded file, which never removes what the league published. */
  upload?: boolean;
};

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
const seconds = (zoned: Temporal.ZonedDateTime) =>
  Math.floor(zoned.epochMilliseconds / 1000);

/** A league date and time as an instant; a time that happens twice or not at all is kept with `time_issue` (design 5.2). */
function leagueInstant(
  date: string,
  time: string,
): { at: number; issue: string | null } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time))
    return null;
  let local: Temporal.PlainDateTime;
  try {
    local = Temporal.PlainDateTime.from(`${date}T${time}`, {
      overflow: "reject",
    });
  } catch {
    return null;
  }
  try {
    return {
      at: seconds(
        local.toZonedDateTime(LEAGUE_ZONE, { disambiguation: "reject" }),
      ),
      issue: null,
    };
  } catch {
    return {
      at: seconds(
        local.toZonedDateTime(LEAGUE_ZONE, { disambiguation: "compatible" }),
      ),
      issue: "ambiguous",
    };
  }
}

function hashOf(record: LeagueGameRecord, season: string): string {
  const normalized = [
    record.gameRef,
    season,
    record.localDate,
    record.localTime,
    record.rink.trim(),
    record.home.ref ?? "",
    record.home.name.trim(),
    record.away.ref ?? "",
    record.away.name.trim(),
    record.status,
    record.score?.home ?? null,
    record.score?.away ?? null,
    record.decidedIn ?? null,
    record.practice === true,
  ];
  return sha256Hex(new TextEncoder().encode(JSON.stringify(normalized)));
}

function linkedTeam(run: Run, season: string, ref: string): string | null {
  return (
    run.sql
      .exec<{ team_id: string }>(
        `SELECT l.team_id FROM ${ACTIVE_FROM} WHERE l.provider = ? AND l.league_ref = ? AND l.season_ref = ? AND l.league_team_ref = ? AND ${activeWhere()}`,
        run.provider,
        run.league,
        season,
        ref,
      )
      .toArray()[0]?.team_id ?? null
  );
}

function teamRefByName(run: Run, season: string, name: string): string | null {
  const rows = run.sql
    .exec<{ league_team_ref: string }>(
      "SELECT league_team_ref FROM league_teams WHERE provider = ? AND league_ref = ? AND season_ref = ? AND name = ?",
      run.provider,
      run.league,
      season,
      name.trim(),
    )
    .toArray();
  return rows.length === 1 ? (rows[0]?.league_team_ref ?? null) : null;
}

function seasonRow(run: Run, season: string) {
  return run.sql
    .exec<{ kind: string; state: string; started_at: number | null }>(
      "SELECT kind, state, started_at FROM league_seasons WHERE provider = ? AND league_ref = ? AND season_ref = ?",
      run.provider,
      run.league,
      season,
    )
    .toArray()[0];
}
const started = (run: Run, season: string) =>
  seasonRow(run, season)?.started_at != null;

function ensureSeason(run: Run, season: string, name = "") {
  run.sql.exec(
    "INSERT OR IGNORE INTO league_seasons (provider, league_ref, season_ref, name, discovered_at) VALUES (?, ?, ?, ?, ?)",
    run.provider,
    run.league,
    season,
    name,
    run.now,
  );
  if (name)
    run.sql.exec(
      "UPDATE league_seasons SET name = ? WHERE provider = ? AND league_ref = ? AND season_ref = ? AND name <> ?",
      name,
      run.provider,
      run.league,
      season,
      name,
    );
}

function seeTeam(
  run: Run,
  season: string,
  ref: string,
  name: string,
  logoFile?: string,
) {
  run.sql.exec(
    `INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, logo_file, seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (provider, league_ref, season_ref, league_team_ref) DO UPDATE SET
       name = excluded.name,
       logo_hash = CASE WHEN excluded.logo_file IS NOT NULL AND excluded.logo_file IS NOT logo_file THEN NULL ELSE logo_hash END,
       logo_file = COALESCE(excluded.logo_file, logo_file), seen_at = excluded.seen_at`,
    run.provider,
    run.league,
    season,
    ref,
    name.trim(),
    logoFile ?? null,
    run.now,
  );
}

/** Posts of a game re-render; a cancelled game's unposted ones stop (design 7.6). */
function touchPosts(sql: Sql, gameId: string, stop: boolean) {
  sql.exec(
    `UPDATE posts SET revision = revision + 1${stop ? ", active = 0" : ""} WHERE module = 'team' AND (id LIKE ? OR id LIKE ?)${stop ? " AND message_id IS NULL" : ""}`,
    `game:${gameId}:%`,
    `ca:${gameId}:%`,
  );
}

function change(
  sql: Sql,
  gameId: string,
  now: number,
  field: string,
  before: unknown,
  after: unknown,
  actor: string | null = null,
) {
  sql.exec(
    "INSERT INTO game_changes (game_id, at, source, field, before, after, actor_id) VALUES (?, ?, 'league', ?, ?, ?, ?)",
    gameId,
    now,
    field,
    before === null || before === undefined ? null : String(before),
    after === null || after === undefined ? null : String(after),
    actor,
  );
}

// Review rows (design 3.3, 5.8).

export type Held = {
  kind: ReviewKind;
  subject: string;
  field?: string;
  gameId?: string;
  teamId?: string;
  playerRef?: string;
  extra?: Record<string, unknown>;
};

export const openRow = (
  sql: Sql,
  kind: string,
  subject: string,
  field: string,
) =>
  sql
    .exec<ReviewRow>(
      "SELECT * FROM league_review WHERE kind = ? AND subject = ? AND field = ? AND decision IS NULL",
      kind,
      subject,
      field,
    )
    .toArray()[0];

/** Closes a review row; `by` is who closed it (`league` when the league's own data did, `source-change` when the team's source changed). */
export function closeRow(
  run: Pick<Run, "sql" | "now">,
  row: ReviewRow,
  by = "league",
) {
  run.sql.exec(
    "UPDATE league_review SET decision = 'closed', decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?",
    by,
    run.now,
    run.now,
    row.id,
  );
}

/**
 * The loop-free review rules of design 5.8 for one held field. Equal values
 * close an open row ("agree"); a league value already kept against is never
 * raised again ("kept"); otherwise the one open row is created or updated in
 * place ("held").
 */
export function review(
  run: Run,
  held: Held,
  league: unknown,
  yours: unknown,
): "agree" | "kept" | "held" {
  const field = held.field ?? "";
  const open = openRow(run.sql, held.kind, held.subject, field);
  if (same(league, yours)) {
    if (open) closeRow(run, open);
    // The values agree again, so a Keep decided before belonged to that disagreement only.
    run.sql.exec(
      "UPDATE league_review SET detail = json_set(detail, '$.superseded', 1) WHERE kind = ? AND subject = ? AND field = ? AND decision = 'keep' AND json_extract(detail, '$.superseded') IS NULL",
      held.kind,
      held.subject,
      field,
    );
    return "agree";
  }
  const last = run.sql
    .exec<{ decision: string; detail: string }>(
      "SELECT decision, detail FROM league_review WHERE kind = ? AND subject = ? AND field = ? AND decision IN ('apply','keep') AND json_extract(detail, '$.superseded') IS NULL ORDER BY decided_at DESC, rowid DESC LIMIT 1",
      held.kind,
      held.subject,
      field,
    )
    .toArray()[0];
  if (
    last?.decision === "keep" &&
    same((JSON.parse(last.detail) as Detail).kept, league)
  ) {
    if (open) closeRow(run, open);
    return "kept";
  }
  const detail = JSON.stringify({ ...held.extra, league, yours });
  if (open) {
    if (open.detail !== detail) {
      run.sql.exec(
        "UPDATE league_review SET detail = ?, updated_at = ? WHERE id = ?",
        detail,
        run.now,
        open.id,
      );
      run.result.held.push(open.id);
    }
    return "held";
  }
  const id = crypto.randomUUID();
  run.sql.exec(
    `INSERT INTO league_review (id, game_id, team_id, player_ref, kind, subject, field, detail, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    held.gameId ?? null,
    held.teamId ?? null,
    held.playerRef ?? null,
    held.kind,
    held.subject,
    field,
    detail,
    run.now,
    run.now,
  );
  run.result.held.push(id);
  return "held";
}

// Step 1: seasons, teams, players and the league roster.

function applySeasons(run: Run, batch: SyncBatch, season: string) {
  for (const record of batch.seasons ?? [])
    ensureSeason(run, record.seasonRef, record.name);
  if (season) ensureSeason(run, season);
  if (!season) return;
  for (const team of batch.teams ?? [])
    seeTeam(run, season, team.leagueTeamRef, team.name, team.logoFile);
  const logo = batch.logo;
  if (logo && "hash" in logo) {
    const before = run.sql
      .exec<{ logo_hash: string | null }>(
        "SELECT logo_hash FROM league_teams WHERE provider = ? AND league_ref = ? AND league_team_ref = ? AND logo_file = ? AND logo_hash IS NOT ?",
        run.provider,
        run.league,
        logo.leagueTeamRef,
        logo.file,
        logo.hash,
      )
      .toArray();
    run.sql.exec(
      "UPDATE league_teams SET logo_hash = ? WHERE provider = ? AND league_ref = ? AND league_team_ref = ? AND logo_file = ?",
      logo.hash,
      run.provider,
      run.league,
      logo.leagueTeamRef,
      logo.file,
    );
    // A linked team's league image; the chosen source stays (the emoji follows in the tick).
    run.sql.exec(
      `UPDATE teams SET league_image = ? WHERE id IN (SELECT l.team_id FROM ${ACTIVE_FROM} JOIN league_teams t ON t.provider = l.provider AND t.league_ref = l.league_ref AND t.season_ref = l.season_ref AND t.league_team_ref = l.league_team_ref WHERE l.provider = ? AND l.league_ref = ? AND l.league_team_ref = ? AND ${activeWhere()} AND t.logo_file = ?)`,
      logo.hash,
      run.provider,
      run.league,
      logo.leagueTeamRef,
      logo.file,
    );
    // Cards of games against this team show the logo once it is stored.
    if (before.length)
      for (const game of run.sql
        .exec<{ id: string }>(
          "SELECT id FROM games WHERE provider = ? AND league_ref = ? AND opponent_ref = ? AND status IN ('scheduled', 'postponed') AND archived_at IS NULL",
          run.provider,
          run.league,
          logo.leagueTeamRef,
        )
        .toArray())
        touchPosts(run.sql, game.id, false);
  }
}

/** A preview names both teams: the opponent's league id fills a game that lacks it, unless a person set the opponent. */
function applyPreview(
  run: Run,
  batch: SyncBatch,
  job: ApplyJob,
  season: string,
) {
  if (job.kind !== "preview" || !job.gameRef || !season) return;
  const teams = batch.teams ?? [];
  for (const game of run.sql
    .exec<{ id: string; team_id: string; own: string }>(
      `SELECT g.id, g.team_id, l.league_team_ref AS own FROM games g JOIN ${ACTIVE_FROM} AND l.team_id = g.team_id AND l.provider = g.provider AND l.league_ref = g.league_ref AND l.season_ref = g.season_ref WHERE ${activeWhere()} AND g.provider = ? AND g.league_ref = ? AND g.season_ref = ? AND g.game_ref = ? AND g.opponent_ref IS NULL AND g.edited NOT LIKE '%"opponent"%'`,
      run.provider,
      run.league,
      season,
      job.gameRef,
    )
    .toArray()) {
    const other = teams.find((team) => team.leagueTeamRef !== game.own);
    if (
      !other ||
      teams.length !== 2 ||
      !teams.some((t) => t.leagueTeamRef === game.own)
    )
      continue;
    run.sql.exec(
      "UPDATE games SET opponent_ref = ?, opponent_team_id = ? WHERE id = ?",
      other.leagueTeamRef,
      linkedTeam(run, season, other.leagueTeamRef),
      game.id,
    );
    touchPosts(run.sql, game.id, false);
  }
}

const positionOf = (record: LeagueRosterRecord) =>
  record.position === "Goalie" ? "G" : record.position === "Skater" ? "S" : "";

/** A roster row stored by name ("No league id") takes the league id when it arrives for the same name on the same roster (design 5.2). */
function upgradeNameRef(run: Run, record: LeagueRosterRecord, season: string) {
  if (!/^\d+$/.test(record.playerRef)) return;
  const byName = `name:${normalizeName(record.name)}`;
  const found = run.sql
    .exec(
      "SELECT 1 FROM league_roster WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ? AND player_ref = ?",
      run.provider,
      run.league,
      season,
      record.leagueTeamRef,
      byName,
    )
    .toArray();
  if (!found.length) return;
  const taken = run.sql
    .exec(
      "SELECT 1 FROM league_roster WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ? AND player_ref = ?",
      run.provider,
      run.league,
      season,
      record.leagueTeamRef,
      record.playerRef,
    )
    .toArray();
  if (!taken.length)
    run.sql.exec(
      "UPDATE league_roster SET player_ref = ? WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ? AND player_ref = ?",
      record.playerRef,
      run.provider,
      run.league,
      season,
      record.leagueTeamRef,
      byName,
    );
  const linked = run.sql
    .exec(
      "SELECT 1 FROM player_league_links WHERE provider = ? AND league_ref = ? AND player_ref = ?",
      run.provider,
      run.league,
      record.playerRef,
    )
    .toArray();
  if (!linked.length)
    run.sql.exec(
      "UPDATE player_league_links SET player_ref = ? WHERE provider = ? AND league_ref = ? AND player_ref = ?",
      record.playerRef,
      run.provider,
      run.league,
      byName,
    );
}

function applyRoster(run: Run, batch: SyncBatch, season: string) {
  const records = batch.roster;
  if (!records) return;
  for (const record of records) {
    const recordSeason = record.seasonRef || season;
    if (!recordSeason || !record.leagueTeamRef) continue;
    ensureSeason(run, recordSeason);
    upgradeNameRef(run, record, recordSeason);
    run.sql.exec(
      `INSERT INTO league_players (provider, league_ref, player_ref, name, seen_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (provider, league_ref, player_ref) DO UPDATE SET name = excluded.name, seen_at = excluded.seen_at`,
      run.provider,
      run.league,
      record.playerRef,
      record.name.trim(),
      run.now,
    );
    run.sql.exec(
      `INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, roster_number, position, first_seen, last_seen)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (provider, league_ref, season_ref, league_team_ref, player_ref) DO UPDATE SET
         roster_number = excluded.roster_number, position = excluded.position, last_seen = excluded.last_seen, removed_at = NULL`,
      run.provider,
      run.league,
      recordSeason,
      record.leagueTeamRef,
      record.playerRef,
      record.number.trim(),
      positionOf(record),
      run.now,
      run.now,
    );
    const team = linkedTeam(run, recordSeason, record.leagueTeamRef);
    if (team)
      review(
        run,
        {
          kind: "roster_removed",
          subject: `roster:${team}:${record.playerRef}`,
        },
        "rostered",
        "rostered",
      );
  }
  const teamRef = batch.coverage.team;
  if (
    run.upload ||
    !batch.coverage.complete ||
    !teamRef ||
    !season ||
    !records.length
  )
    return;
  const present = new Set(records.map((record) => record.playerRef));
  const team = linkedTeam(run, season, teamRef);
  const hold = team !== null && started(run, season);
  const current = run.sql
    .exec<{ player_ref: string }>(
      "SELECT player_ref FROM league_roster WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ? AND removed_at IS NULL",
      run.provider,
      run.league,
      season,
      teamRef,
    )
    .toArray();
  for (const { player_ref: ref } of current) {
    if (present.has(ref)) continue;
    if (hold && team)
      review(
        run,
        {
          kind: "roster_removed",
          subject: `roster:${team}:${ref}`,
          teamId: team,
          playerRef: ref,
          extra: {
            provider: run.provider,
            leagueRef: run.league,
            season,
            leagueTeamRef: teamRef,
          },
        },
        "removed",
        "rostered",
      );
    else
      run.sql.exec(
        "UPDATE league_roster SET removed_at = ? WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ? AND player_ref = ?",
        run.now,
        run.provider,
        run.league,
        season,
        teamRef,
        ref,
      );
  }
}

// Steps 2 to 8: games.

type Values = {
  local_date: string;
  local_time: string;
  starts_at: number;
  time_issue: string | null;
  rink: string;
  opponent: string;
  opponent_ref: string | null;
  opponent_team_id: string | null;
  home: number;
  kind: string;
  status: string;
  goals_for: number | null;
  goals_against: number | null;
  decided_in: string | null;
  result: string | null;
};

function outcome(
  goalsFor: number,
  goalsAgainst: number,
  decidedIn: string | null,
) {
  if (goalsFor > goalsAgainst) return "W";
  if (goalsFor === goalsAgainst) return "T";
  return decidedIn === "OT" ? "OTL" : decidedIn === "SO" ? "SOL" : "L";
}

function valuesFor(
  run: Run,
  record: LeagueGameRecord,
  side: Side,
  season: string,
): Values | null {
  const time = leagueInstant(record.localDate, record.localTime);
  if (!time) {
    run.result.warnings.push(`game ${record.gameRef}: unreadable time`);
    return null;
  }
  const otherSide: Side = side === "home" ? "away" : "home";
  const other = record[otherSide];
  const otherRef = other.ref ?? teamRefByName(run, season, other.name);
  const score = record.score;
  const decidedIn = score ? (record.decidedIn ?? null) : null;
  return {
    local_date: record.localDate,
    local_time: record.localTime,
    starts_at: time.at,
    time_issue: time.issue,
    rink: record.rink.trim(),
    opponent: other.name.trim(),
    opponent_ref: otherRef,
    opponent_team_id: otherRef ? linkedTeam(run, season, otherRef) : null,
    home: side === "home" ? 1 : 0,
    kind: record.practice
      ? "practice"
      : seasonRow(run, season)?.kind === "playoffs"
        ? "playoff"
        : "game",
    status: record.status,
    goals_for: score ? score[side] : null,
    goals_against: score ? score[otherSide] : null,
    decided_in: decidedIn,
    result: score ? outcome(score[side], score[otherSide], decidedIn) : null,
  };
}

const scoreOf = (row: {
  goals_for: number | null;
  goals_against: number | null;
  decided_in: string | null;
  result: string | null;
}) => ({
  for: row.goals_for,
  against: row.goals_against,
  decidedIn: row.decided_in,
  result: row.result,
});

/** A stored game's date and time in the league's zone; a game kept in another zone is converted, so both sides are compared in one. */
function leagueLocal(row: GameRow | Values) {
  if (!("time_zone" in row) || row.time_zone === LEAGUE_ZONE)
    return `${row.local_date} ${row.local_time}`;
  const local = Temporal.Instant.fromEpochMilliseconds(
    row.starts_at * 1000,
  ).toZonedDateTimeISO(LEAGUE_ZONE);
  return `${local.toPlainDate().toString()} ${local.toPlainTime().toString({ smallestUnit: "minute" })}`;
}

const heldValue = (row: GameRow | Values, field: string) =>
  field === "time"
    ? leagueLocal(row)
    : field === "rink"
      ? row.rink
      : field === "status"
        ? row.status
        : row.opponent;

/** Writes one league record onto a stored game of one team (5.6 steps 2 to 8). */
function applyToRow(
  run: Run,
  row: GameRow,
  record: LeagueGameRecord,
  season: string,
  rolling: boolean,
) {
  const hash = hashOf(record, season);
  const edited = JSON.parse(row.edited) as string[];
  if (
    row.league_hash === hash &&
    row.missing_syncs === 0 &&
    edited.length === 0 &&
    row.result_source !== "ca"
  )
    return;
  const side: Side = row.home === 0 ? "away" : "home";
  const league = valuesFor(run, record, side, season);
  if (!league) return;
  const set: Record<string, string | number | null> = {};
  const changes: [string, unknown, unknown][] = [];
  const held = new Set(edited);
  for (const field of HELD_FIELDS) {
    if (field === "rink" && league.rink === "") continue;
    if (!held.has(field)) continue;
    // A local cancel is raised once the league changes something, not on every sync.
    if (
      field === "status" &&
      row.league_hash === hash &&
      !openRow(run.sql, "edited", `game:${row.id}`, field)
    )
      continue;
    const agreed = review(
      run,
      {
        kind: "edited",
        subject: `game:${row.id}`,
        field,
        gameId: row.id,
        teamId: row.team_id,
      },
      heldValue(league, field),
      heldValue(row, field),
    );
    if (agreed === "agree") held.delete(field);
  }
  if (
    !held.has("time") &&
    heldValue(league, "time") !== heldValue(row, "time")
  ) {
    // Moved: the same game, so answers and the lineup stay attached (5.6 step 3).
    set.starts_at = league.starts_at;
    set.ends_at = league.starts_at + (row.ends_at - row.starts_at);
    set.local_date = league.local_date;
    set.local_time = league.local_time;
    set.time_issue = league.time_issue;
    set.previous_starts_at = row.starts_at;
    set.moved_at = run.now;
    changes.push(["time", row.starts_at, league.starts_at]);
  }
  if (!held.has("rink") && league.rink !== "" && league.rink !== row.rink) {
    set.rink = league.rink;
    changes.push(["rink", row.rink, league.rink]);
  }
  if (!held.has("opponent")) {
    if (league.opponent !== row.opponent) {
      set.opponent = league.opponent;
      changes.push(["opponent", row.opponent, league.opponent]);
    }
    if (league.opponent_ref && league.opponent_ref !== row.opponent_ref)
      set.opponent_ref = league.opponent_ref;
    if (league.opponent_team_id !== row.opponent_team_id)
      set.opponent_team_id = league.opponent_team_id;
  }
  if (league.home !== row.home) set.home = league.home;
  if (league.kind !== row.kind) {
    set.kind = league.kind;
    changes.push(["kind", row.kind, league.kind]);
  }
  // A rolling window says nothing about a game that is not over; a finished game is never made scheduled again.
  const keepStatus =
    league.status === "scheduled" &&
    (rolling || row.status === "final" || row.status === "forfeit");
  if (!keepStatus && !held.has("status") && league.status !== row.status) {
    set.status = league.status;
    changes.push(["status", row.status, league.status]);
  }
  if (league.goals_for !== null) {
    const leagueScore = scoreOf(league);
    if (row.result_source === "ca") {
      // An Unofficial result: equal becomes the league's silently, different is held (5.6 step 8, 5.8).
      const agreed = review(
        run,
        {
          kind: "result",
          subject: `game:${row.id}`,
          gameId: row.id,
          teamId: row.team_id,
        },
        leagueScore,
        scoreOf(row),
      );
      if (agreed === "agree") {
        set.result_source = "league";
        set.result_by = null;
      }
    } else if (!same(leagueScore, scoreOf(row))) {
      set.goals_for = league.goals_for;
      set.goals_against = league.goals_against;
      set.decided_in = league.decided_in;
      set.result = league.result;
      set.result_source = "league";
      set.result_by = null;
      changes.push([
        "result",
        row.goals_for === null ? null : `${row.goals_for}-${row.goals_against}`,
        `${league.goals_for}-${league.goals_against}`,
      ]);
    }
  }
  if (row.missing_syncs !== 0) {
    set.missing_syncs = 0;
    review(
      run,
      { kind: "missing", subject: `game:${row.id}` },
      "present",
      "present",
    );
  }
  const nextEdited = JSON.stringify(edited.filter((field) => held.has(field)));
  if (nextEdited !== row.edited) set.edited = nextEdited;
  if (row.league_hash !== hash) set.league_hash = hash;
  const visible = changes.length > 0 || "result_source" in set;
  if (!Object.keys(set).length) return;
  if (visible) {
    set.revision = row.revision + 1;
    set.updated_at = run.now;
  }
  const columns = Object.keys(set);
  run.sql.exec(
    `UPDATE games SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE id = ?`,
    ...columns.map((column) => set[column] ?? null),
    row.id,
  );
  for (const [field, before, after] of changes)
    change(run.sql, row.id, run.now, field, before, after);
  if (visible) {
    onChanged(run.sql, row.id, row, run.now);
    run.result.changed.push(row.id);
  }
}

const leagueColumns = (
  run: Run,
  record: LeagueGameRecord,
  season: string,
  league: Values,
) => ({
  provider: run.provider,
  league_ref: run.league,
  season_ref: season,
  game_ref: record.gameRef,
  local_date: league.local_date,
  local_time: league.local_time,
  starts_at: league.starts_at,
  time_issue: league.time_issue,
  rink: league.rink,
  opponent: league.opponent,
  opponent_ref: league.opponent_ref,
  opponent_team_id: league.opponent_team_id,
  home: league.home,
  kind: league.kind,
  status: league.status,
  goals_for: league.goals_for,
  goals_against: league.goals_against,
  decided_in: league.decided_in,
  result: league.result,
  result_source: league.goals_for === null ? null : "league",
  source: "league",
  edited: "[]",
  league_hash: hashOf(record, season),
  missing_syncs: 0,
});

/** A new game, or a manual game adopted by it (5.6 step 6). */
function addLeagueGame(
  run: Run,
  teamId: string,
  record: LeagueGameRecord,
  side: Side,
  season: string,
) {
  const league = valuesFor(run, record, side, season);
  if (!league) return;
  const candidates = run.sql
    .exec<GameRow>(
      "SELECT * FROM games WHERE team_id = ? AND source = 'manual' AND local_date = ? AND status IN ('scheduled','postponed') AND archived_at IS NULL ORDER BY starts_at",
      teamId,
      league.local_date,
    )
    .toArray();
  const strong = candidates.filter(
    (game) =>
      Math.abs(game.starts_at - league.starts_at) <= ADOPT_SECONDS &&
      (game.opponent === "" ||
        normalizeName(game.opponent) === normalizeName(league.opponent) ||
        (game.opponent_team_id !== null &&
          game.opponent_team_id === league.opponent_team_id)),
  );
  const columns = leagueColumns(run, record, season, league);
  const [only] = strong;
  if (candidates.length === 1 && only) {
    const set: Record<string, string | number | null> = {
      ...columns,
      rink: league.rink || only.rink,
      ends_at: league.starts_at + (only.ends_at - only.starts_at),
      revision: only.revision + 1,
      updated_at: run.now,
    };
    if (league.starts_at !== only.starts_at) {
      set.previous_starts_at = only.starts_at;
      set.moved_at = run.now;
    }
    const keys = Object.keys(set);
    run.sql.exec(
      `UPDATE games SET ${keys.map((key) => `${key} = ?`).join(", ")} WHERE id = ?`,
      ...keys.map((key) => set[key] ?? null),
      only.id,
    );
    change(run.sql, only.id, run.now, "adopted", null, record.gameRef);
    onChanged(run.sql, only.id, only, run.now);
    run.result.adopted.push(only.id);
    return;
  }
  const id = crypto.randomUUID();
  const minutes = gameSettings(run.sql, teamId).game_minutes ?? DEFAULT_MINUTES;
  const row: Record<string, string | number | null> = {
    id,
    team_id: teamId,
    ...columns,
    ends_at: league.starts_at + minutes * 60,
    time_zone: LEAGUE_ZONE,
    created_at: run.now,
    updated_at: run.now,
  };
  if (isFinalStatus(league.status))
    row.final_at = finalAt(run.now, row.ends_at as number);
  const keys = Object.keys(row);
  run.sql.exec(
    `INSERT INTO games (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
    ...keys.map((key) => row[key] ?? null),
  );
  run.result.inserted.push(id);
  // A game that arrives already played counts for a suspension (18.6).
  if (league.status !== "scheduled") recountGame(run.sql, id, run.now);
  if (candidates.length)
    review(
      run,
      { kind: "adopt", subject: `game:${id}`, gameId: id, teamId },
      record.gameRef,
      candidates.map((game) => game.id),
    );
}

/** A template row has no league reference of its own; the upload invents one, which is never stored. */
const synthetic = (ref: string) => ref.startsWith("upload:");

/** An uploaded game is a manual game the league's own data adopts later (5.8); it never touches or duplicates a game that is already there. */
function addUploadedGame(
  run: Run,
  teamId: string,
  record: LeagueGameRecord,
  side: Side,
  season: string,
) {
  const values = valuesFor(run, record, side, season);
  if (!values) return;
  const present = run.sql
    .exec<GameRow>(
      "SELECT * FROM games WHERE team_id = ? AND local_date = ? AND status IN ('scheduled','postponed') AND archived_at IS NULL",
      teamId,
      values.local_date,
    )
    .toArray()
    .some(
      (game) =>
        Math.abs(game.starts_at - values.starts_at) <= ADOPT_SECONDS &&
        (game.opponent === "" ||
          normalizeName(game.opponent) === normalizeName(values.opponent)),
    );
  if (present) return;
  const id = crypto.randomUUID();
  const minutes = gameSettings(run.sql, teamId).game_minutes ?? DEFAULT_MINUTES;
  run.sql.exec(
    `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, time_issue, rink, opponent,
       opponent_team_id, home, kind, source, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?)`,
    id,
    teamId,
    values.starts_at,
    values.starts_at + minutes * 60,
    LEAGUE_ZONE,
    values.local_date,
    values.local_time,
    values.time_issue,
    values.rink,
    values.opponent,
    values.opponent_team_id,
    values.home,
    values.kind,
    run.now,
    run.now,
  );
  run.result.inserted.push(id);
}

function applyGames(run: Run, batch: SyncBatch, season: string) {
  for (const record of batch.games ?? []) {
    const recordSeason = record.seasonRef || season;
    if (!recordSeason) {
      // A rolling window (the ticker) updates the games it already knows.
      const rows = run.sql
        .exec<GameRow>(
          "SELECT * FROM games WHERE provider = ? AND league_ref = ? AND game_ref = ?",
          run.provider,
          run.league,
          record.gameRef,
        )
        .toArray();
      for (const row of rows)
        applyToRow(run, row, record, row.season_ref ?? "", true);
      continue;
    }
    ensureSeason(run, recordSeason);
    for (const side of ["home", "away"] as const) {
      const team = record[side];
      if (team.ref) seeTeam(run, recordSeason, team.ref, team.name);
    }
    for (const side of ["home", "away"] as const) {
      const ref =
        record[side].ref ?? teamRefByName(run, recordSeason, record[side].name);
      const teamId = ref ? linkedTeam(run, recordSeason, ref) : null;
      if (!teamId) continue;
      const row = run.sql
        .exec<GameRow>(
          "SELECT * FROM games WHERE provider = ? AND league_ref = ? AND game_ref = ? AND team_id = ?",
          run.provider,
          run.league,
          record.gameRef,
          teamId,
        )
        .toArray()[0];
      if (synthetic(record.gameRef)) {
        addUploadedGame(run, teamId, record, side, recordSeason);
        continue;
      }
      if (row) applyToRow(run, row, record, recordSeason, false);
      else addLeagueGame(run, teamId, record, side, recordSeason);
    }
  }
}

/** Step 5: a future game absent from a complete batch counts a miss; two in a row hold it, or cancel it before the season starts (7.5). */
function countMisses(run: Run, batch: SyncBatch, season: string) {
  if (!batch.coverage.complete || !season || !batch.games) return;
  // A template lists what a person typed, not what the league published: it proves no game missing.
  if (batch.games.some((game) => synthetic(game.gameRef))) return;
  const present = new Set(batch.games.map((game) => game.gameRef));
  const teamRef = batch.coverage.team;
  const teams = teamRef
    ? [linkedTeam(run, season, teamRef)].filter(
        (team): team is string => team !== null,
      )
    : run.sql
        .exec<{ team_id: string }>(
          `SELECT l.team_id FROM ${ACTIVE_FROM} WHERE l.provider = ? AND l.league_ref = ? AND l.season_ref = ? AND ${activeWhere()}`,
          run.provider,
          run.league,
          season,
        )
        .toArray()
        .map((row) => row.team_id);
  const hold = started(run, season);
  for (const team of teams) {
    const rows = run.sql
      .exec<GameRow>(
        "SELECT * FROM games WHERE team_id = ? AND provider = ? AND league_ref = ? AND season_ref = ? AND source = 'league' AND status IN ('scheduled','postponed') AND archived_at IS NULL AND starts_at > ?",
        team,
        run.provider,
        run.league,
        season,
        run.now,
      )
      .toArray();
    for (const row of rows) {
      if (row.game_ref && present.has(row.game_ref)) continue;
      const misses = row.missing_syncs + 1;
      run.sql.exec(
        "UPDATE games SET missing_syncs = ? WHERE id = ?",
        misses,
        row.id,
      );
      if (misses < MISSES_HELD) continue;
      if (hold) {
        review(
          run,
          {
            kind: "missing",
            subject: `game:${row.id}`,
            gameId: row.id,
            teamId: team,
          },
          "missing",
          "present",
        );
        continue;
      }
      run.sql.exec(
        "UPDATE games SET status = 'cancelled', revision = revision + 1, updated_at = ? WHERE id = ?",
        run.now,
        row.id,
      );
      change(run.sql, row.id, run.now, "status", row.status, "cancelled");
      onChanged(run.sql, row.id, row, run.now);
      run.result.changed.push(row.id);
    }
  }
}

function seasonSpan(run: Run, season: string) {
  const span = run.sql
    .exec<{ first: number | null; last: number | null }>(
      "SELECT MIN(starts_at) AS first, MAX(starts_at) AS last FROM games WHERE provider = ? AND league_ref = ? AND season_ref = ?",
      run.provider,
      run.league,
      season,
    )
    .toArray()[0];
  if (!span || span.first === null) return;
  run.sql.exec(
    `UPDATE league_seasons SET first_game_at = ?, last_game_at = ?,
       state = CASE WHEN state = 'discovered' THEN 'imported' ELSE state END
     WHERE provider = ? AND league_ref = ? AND season_ref = ?
       AND (first_game_at IS NOT ? OR last_game_at IS NOT ? OR state = 'discovered')`,
    span.first,
    span.last,
    run.provider,
    run.league,
    season,
    span.first,
    span.last,
  );
}

/** A found season has no games here until a team links to it: its dates come from the probe's records. */
function probeSpan(run: Run, batch: SyncBatch) {
  for (const record of batch.seasons ?? []) {
    const times = (batch.games ?? [])
      .filter((game) => game.seasonRef === record.seasonRef)
      .map((game) => leagueInstant(game.localDate, game.localTime)?.at)
      .filter((at): at is number => at !== undefined);
    if (!times.length) continue;
    const [first, last] = [Math.min(...times), Math.max(...times)];
    run.sql.exec(
      `UPDATE league_seasons SET first_game_at = ?, last_game_at = ?
       WHERE provider = ? AND league_ref = ? AND season_ref = ?
         AND NOT EXISTS (SELECT 1 FROM games WHERE provider = ? AND league_ref = ? AND season_ref = ?)`,
      first,
      last,
      run.provider,
      run.league,
      record.seasonRef,
      run.provider,
      run.league,
      record.seasonRef,
    );
  }
}

/** Step 9: the job is done and the log keeps its last 500 rows. Planning the next jobs is `planJobs` (T28b). */
function finish(run: Run, job: ApplyJob, batch: SyncBatch, season: string) {
  const team = batch.coverage.team
    ? linkedTeam(run, season, batch.coverage.team)
    : null;
  // A logo that cannot be used settles as done with the reason: the tile shows "No image", not a failure.
  const unusable =
    batch.logo && "unusable" in batch.logo
      ? `unusable: ${batch.logo.unusable}`
      : null;
  if (job.id)
    run.sql.exec(
      "UPDATE league_jobs SET state = 'done', last_error = ?, updated_at = ? WHERE id = ?",
      unusable,
      run.now,
      job.id,
    );
  run.sql.exec(
    "INSERT INTO league_sync_log (job_id, team_id, kind, outcome, detail, at) VALUES (?, ?, ?, 'applied', ?, ?)",
    job.id ?? null,
    team,
    job.kind,
    JSON.stringify({
      season,
      complete: batch.coverage.complete,
      inserted: run.result.inserted.length,
      changed: run.result.changed.length,
      adopted: run.result.adopted.length,
      held: run.result.held.length,
      warnings: batch.warnings.length + run.result.warnings.length,
    }),
    run.now,
  );
  run.sql.exec(
    "DELETE FROM league_sync_log WHERE id <= (SELECT id FROM league_sync_log ORDER BY id DESC LIMIT 1 OFFSET ?)",
    LOG_ROWS,
  );
}

/**
 * Applies one parsed batch in one transaction (design 5.6). League-published
 * values win; a value a person entered is held for review instead (5.8). The
 * same batch twice changes nothing, and a job already done is a no-op.
 */
export function applyBatch(
  core: Core,
  job: ApplyJob,
  batch: SyncBatch,
  now: number,
): ApplyResult {
  return core.storage.transactionSync(() =>
    recountOnce(core.storage.sql, now, () => {
      const result: ApplyResult = {
        applied: true,
        inserted: [],
        changed: [],
        adopted: [],
        held: [],
        warnings: [],
      };
      const sql = core.storage.sql;
      if (job.id) {
        const state = sql
          .exec<{ state: string }>(
            "SELECT state FROM league_jobs WHERE id = ?",
            job.id,
          )
          .toArray()[0]?.state;
        if (state === "done") return { ...result, applied: false };
      }
      const run: Run = {
        sql,
        provider: job.provider,
        league: job.leagueRef,
        now,
        result,
        upload: job.kind === "upload",
      };
      // A probe asks for later seasons: it never counts misses for, or widens, the season it was planned from.
      const season =
        job.kind === "season-probe"
          ? ""
          : batch.coverage.season || job.seasonRef || "";
      if (batch.logo && "hash" in batch.logo)
        core.storage.kv.put(
          `league-logo-mime:${batch.logo.hash}`,
          batch.logo.mime,
        );
      applySeasons(run, batch, season);
      applyPreview(run, batch, job, season);
      applyRoster(run, batch, season);
      applyGames(run, batch, season);
      countMisses(run, batch, season);
      if (season) seasonSpan(run, season);
      if (job.kind === "season-probe") probeSpan(run, batch);
      finish(run, job, batch, season);
      return result;
    }),
  );
}

// Decisions (Use league, Keep mine and their per-kind names).

function gameOf(sql: Sql, id: string | null): GameRow {
  const game = id
    ? sql.exec<GameRow>("SELECT * FROM games WHERE id = ?", id).toArray()[0]
    : undefined;
  if (!game) throw new InputError("Game not found.");
  return game;
}

function allowDecision(who: Who, row: ReviewRow, teamId: string | null) {
  if (who.access.manager) return;
  const rank = teamId ? who.rank(teamId) : null;
  if (
    GAME_KINDS.includes(row.kind) &&
    (rank === "captain" || rank === "alternate")
  )
    return;
  throw new InputError(
    GAME_KINDS.includes(row.kind)
      ? "Only a Captain, an Alternate or a manager can decide this."
      : "Only a manager can decide this.",
  );
}

function updateGame(
  sql: Sql,
  game: GameRow,
  now: number,
  set: Record<string, string | number | null>,
) {
  const values = { ...set, revision: game.revision + 1, updated_at: now };
  const keys = Object.keys(values);
  sql.exec(
    `UPDATE games SET ${keys.map((key) => `${key} = ?`).join(", ")} WHERE id = ?`,
    ...keys.map((key) => values[key as keyof typeof values] ?? null),
    game.id,
  );
}

/** Use league for an edited field: the league's value applies and the field leaves `edited`, so later league values apply on their own (5.8 rule 2). */
function takeLeagueField(
  sql: Sql,
  game: GameRow,
  field: string,
  value: string,
  now: number,
  actor: string,
) {
  const edited = (JSON.parse(game.edited) as string[]).filter(
    (name) => name !== field,
  );
  // A cleared hash makes the next batch compare every field again.
  const set: Record<string, string | number | null> = {
    edited: JSON.stringify(edited),
    league_hash: null,
  };
  if (field === "time") {
    const [date = "", time = ""] = value.split(" ");
    const at = leagueInstant(date, time);
    if (!at) throw new InputError("That time can't be used.");
    Object.assign(set, {
      starts_at: at.at,
      ends_at: at.at + (game.ends_at - game.starts_at),
      local_date: date,
      local_time: time,
      time_issue: at.issue,
      previous_starts_at: game.starts_at,
      moved_at: now,
    });
    change(sql, game.id, now, "time", game.starts_at, at.at, actor);
  } else if (field === "status") {
    set.status = value;
    change(sql, game.id, now, "status", game.status, value, actor);
  } else if (field === "rink" || field === "opponent") {
    set[field] = value;
    if (field === "opponent") set.opponent_team_id = null;
    change(sql, game.id, now, field, game[field], value, actor);
  }
  updateGame(sql, game, now, set);
  onChanged(sql, game.id, game, now);
}

/** Answers, their log, nudges, roll call, MVP and notices follow the game that survives; where both have an answer for a person, the one set last stays. */
export function moveDependents(sql: Sql, from: string, to: string) {
  moveGamePenalties(sql, from, to);
  sql.exec(
    "DELETE FROM availability WHERE game_id = ? AND EXISTS (SELECT 1 FROM availability l WHERE l.game_id = ? AND l.person_id = availability.person_id AND l.set_at > availability.set_at)",
    to,
    from,
  );
  sql.exec(
    "DELETE FROM availability WHERE game_id = ? AND person_id IN (SELECT person_id FROM availability WHERE game_id = ?)",
    from,
    to,
  );
  sql.exec("UPDATE availability SET game_id = ? WHERE game_id = ?", to, from);
  sql.exec(
    "UPDATE availability_log SET game_id = ? WHERE game_id = ?",
    to,
    from,
  );
  sql.exec(
    "UPDATE OR IGNORE nudges SET game_id = ? WHERE game_id = ?",
    to,
    from,
  );
  sql.exec("DELETE FROM nudges WHERE game_id = ?", from);
  moveRoster(sql, from, to);
  sql.exec("UPDATE ca_alerts SET game_id = ? WHERE game_id = ?", to, from);
  // Where both games have a row, a real mark beats a cleared one whichever side it is on, then the higher version; a tie keeps the surviving game's.
  for (const [table, key, value] of [
    ["attendance", "person_id", "status"],
    ["game_awards", "award", "person_id"],
  ]) {
    sql.exec(
      `DELETE FROM ${table} WHERE game_id = ?1 AND EXISTS (
         SELECT 1 FROM ${table} f WHERE f.game_id = ?2 AND f.${key} = ${table}.${key}
           AND (((${table}.${value} IS NULL) AND (f.${value} IS NOT NULL))
             OR (((${table}.${value} IS NULL) = (f.${value} IS NULL)) AND f.version > ${table}.version)))`,
      to,
      from,
    );
    sql.exec(
      `UPDATE OR IGNORE ${table} SET game_id = ? WHERE game_id = ?`,
      to,
      from,
    );
    sql.exec(`DELETE FROM ${table} WHERE game_id = ?`, from);
  }
  // Served rows: a C/A mark follows the surviving game unless it has one; the recount in onChanged rebuilds the rest.
  sql.exec(
    "DELETE FROM suspension_games WHERE game_id = ? AND source = 'system'",
    from,
  );
  sql.exec(
    "DELETE FROM suspension_games WHERE game_id = ? AND source = 'system' AND person_id IN (SELECT person_id FROM suspension_games WHERE game_id = ?)",
    to,
    from,
  );
  sql.exec(
    "UPDATE OR IGNORE suspension_games SET game_id = ? WHERE game_id = ?",
    to,
    from,
  );
  sql.exec("DELETE FROM suspension_games WHERE game_id = ?", from);
  // Ops a device still has queued for the absorbed id follow the game that survives, for as long as the ledger keeps rows (7 days).
  sql.exec(
    "UPDATE gameday_ops SET result = ? WHERE id LIKE 'redirect:%' AND result = ?",
    JSON.stringify({ to }),
    JSON.stringify({ to: from }),
  );
  sql.exec(
    "INSERT OR REPLACE INTO gameday_ops (id, result, created_at) VALUES (?, ?, ?)",
    `redirect:${from}`,
    JSON.stringify({ to }),
    Date.now(),
  );
  sql.exec(
    "UPDATE OR IGNORE sharpen_offers SET game_id = ? WHERE game_id = ?",
    to,
    from,
  );
  for (const prefix of ["game", "lineup", "ca"]) {
    sql.exec(
      "UPDATE OR IGNORE notices SET id = ? || substr(id, ?) WHERE id LIKE ?",
      `${prefix}:${to}`,
      prefix.length + from.length + 2,
      `${prefix}:${from}:%`,
    );
    sql.exec("DELETE FROM notices WHERE id LIKE ?", `${prefix}:${from}:%`);
  }
}

/** A manual game takes the league game's identity; the league row goes (Merge, 5.6 step 6). */
function merge(sql: Sql, leagueGame: GameRow, manual: GameRow, now: number) {
  touchPosts(sql, leagueGame.id, true);
  sql.exec(
    "UPDATE posts SET active = 0 WHERE module = 'team' AND (id LIKE ? OR id LIKE ?)",
    `game:${leagueGame.id}:%`,
    `ca:${leagueGame.id}:%`,
  );
  moveDependents(sql, leagueGame.id, manual.id);
  sql.exec("DELETE FROM game_changes WHERE game_id = ?", leagueGame.id);
  sql.exec("DELETE FROM games WHERE id = ?", leagueGame.id);
  withdrawGameOffers(sql, leagueGame.id, now);
  const set: Record<string, string | number | null> = {};
  for (const key of [
    "provider",
    "league_ref",
    "season_ref",
    "game_ref",
    "local_date",
    "local_time",
    "starts_at",
    "time_issue",
    "opponent",
    "opponent_ref",
    "opponent_team_id",
    "home",
    "kind",
    "status",
    "goals_for",
    "goals_against",
    "decided_in",
    "result",
    "result_source",
    "source",
    "league_hash",
  ] as const)
    set[key] = leagueGame[key];
  set.rink = leagueGame.rink || manual.rink;
  set.edited = "[]";
  set.missing_syncs = 0;
  set.ends_at = leagueGame.starts_at + (manual.ends_at - manual.starts_at);
  if (leagueGame.starts_at !== manual.starts_at) {
    set.previous_starts_at = manual.starts_at;
    set.moved_at = now;
  }
  updateGame(sql, manual, now, set);
  evaluateGame(sql, manual.id, now);
  onChanged(sql, manual.id, manual, now);
}

/**
 * Decides a held row: "apply" is Use league (Merge, Remove), "keep" is Keep
 * mine (Keep both, Keep). Keep records the league value it was kept against,
 * so the same value is never raised again (5.8 rules 2 and 3). Runs in the
 * caller's transaction.
 */
export function decideReview(
  sql: Sql,
  who: Who,
  now: number,
  id: string,
  decision: "apply" | "keep",
  target?: string,
  core?: Core,
): ReviewRow {
  const row = sql
    .exec<ReviewRow>("SELECT * FROM league_review WHERE id = ?", id)
    .toArray()[0];
  if (!row) throw new InputError("Change not found.");
  // Suspension rows are decided with the suspension (`susp-review`, design 18.6).
  if (row.kind === "suspension")
    throw new InputError("That change can't be decided here.");
  allowDecision(who, row, row.team_id);
  if (row.decision) throw new InputError("Already decided.");
  const detail = JSON.parse(row.detail) as Detail;
  if (decision === "apply") {
    if (row.kind === "edited") {
      takeLeagueField(
        sql,
        gameOf(sql, row.game_id),
        row.field,
        String(detail.league),
        now,
        who.actorId,
      );
    } else if (row.kind === "result") {
      const game = gameOf(sql, row.game_id);
      const league = detail.league as ReturnType<typeof scoreOf>;
      updateGame(sql, game, now, {
        goals_for: league.for,
        goals_against: league.against,
        decided_in: league.decidedIn,
        result: league.result,
        result_source: "league",
        result_by: null,
      });
      change(
        sql,
        game.id,
        now,
        "result",
        `${game.goals_for}-${game.goals_against}`,
        `${league.for}-${league.against}`,
        who.actorId,
      );
      onChanged(sql, game.id, game, now);
    } else if (row.kind === "missing") {
      const game = gameOf(sql, row.game_id);
      updateGame(sql, game, now, { status: "cancelled" });
      change(
        sql,
        game.id,
        now,
        "status",
        game.status,
        "cancelled",
        who.actorId,
      );
      onChanged(sql, game.id, game, now);
    } else if (row.kind === "adopt") {
      const candidates = detail.yours as string[];
      const pick = target ?? (candidates.length === 1 ? candidates[0] : "");
      if (!pick || !candidates.includes(pick))
        throw new InputError("Choose a game.", "target");
      const leagueGame = gameOf(sql, row.game_id);
      const manual = gameOf(sql, pick);
      // The picked game may have changed since the row was raised.
      if (
        manual.source !== "manual" ||
        manual.team_id !== leagueGame.team_id ||
        manual.archived_at !== null ||
        !["scheduled", "postponed"].includes(manual.status)
      )
        throw new InputError("That game can't be merged any more.", "target");
      merge(sql, leagueGame, manual, now);
    } else if (row.kind === "roster_removed") {
      sql.exec(
        "UPDATE league_roster SET removed_at = ? WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ? AND player_ref = ? AND removed_at IS NULL",
        now,
        String(detail.provider),
        String(detail.leagueRef),
        String(detail.season),
        String(detail.leagueTeamRef),
        row.player_ref,
      );
    } else if (row.kind === "sheet") {
      // The league's sheet replaces the upload's statistics and goals.
      if (!core) throw new InputError("That change can't be decided here.");
      takeLeagueSheet(
        core,
        row.game_id,
        detail.sheet as LeagueSheetRecord,
        detail.complete !== false,
        now,
      );
    } else if (row.kind === "penalties") {
      // The league's penalties replace the upload's.
      if (!row.game_id)
        throw new InputError("That change can't be decided here.");
      // Held at adoption: the league's rows are already stored, with no sheet to apply.
      if (!detail.sheet) takeStoredPenalties(sql, row.game_id, now);
      else if (!core)
        throw new InputError("That change can't be decided here.");
      else
        takeLeaguePenalties(
          core,
          row.game_id,
          detail.sheet as LeagueSheetRecord,
          detail.side as Side,
          now,
        );
    } else if (row.kind === "dressed") {
      takeDressed(sql, row.game_id, row.team_id, target, now);
    } else throw new InputError("That change can't be decided here.");
  }
  const kept =
    decision === "keep"
      ? JSON.stringify({ ...detail, kept: detail.league })
      : row.detail;
  sql.exec(
    "UPDATE league_review SET decision = ?, decided_by = ?, decided_at = ?, updated_at = ?, detail = ? WHERE id = ?",
    decision,
    who.actorId,
    now,
    now,
    kept,
    id,
  );
  return sql
    .exec<ReviewRow>("SELECT * FROM league_review WHERE id = ?", id)
    .toArray()[0] as ReviewRow;
}

// Planning (design 5.5). Times are seconds; league days and hours are league time.

const MINUTE_S = 60;
const HOUR_S = 60 * MINUTE_S;
const DAY_S = 24 * HOUR_S;
/** Pre-game checks and results are planned only for games inside this window, like posts (8.4). */
export const JOB_HORIZON = 2 * DAY_S;
/** The daily check keeps running while a game this recent has no final result. */
const LATE_RESULT_DAYS = 14;
/** The ticker after a game's scheduled end, until it shows the game final. */
const TICKER_STEPS = [30 * MINUTE_S, 90 * MINUTE_S, 3 * HOUR_S] as const;
const CORRECTION_AFTER = 48 * HOUR_S;
const PRE_GAME = 6 * HOUR_S;
const CHECK_HOUR = 6;
/** Sheets of games played before the link, fetched at class 0: the feed sheds the rest to later days. */
const SHEET_BACKFILL_DAY = 40;

/** What planning may use: the effective fetch scope and the page kinds robots.txt disallows. */
export type PlanGate = { scope: Scope; disallowed: readonly PageKind[] };
/** `league_jobs.payload`. */
export type JobPayload = {
  provider: string;
  leagueRef: string;
  seasonRef: string;
  leagueTeamRef: string;
  /** results: which request this step sends. */
  step?: "ticker" | "csv";
  gameId?: string;
  /** logo: the filename on the league site; preview: the league's game id. */
  file?: string;
  gameRef?: string;
  /** Sync Now: the TTL is skipped; a copy under 10 minutes old serves it. */
  syncNow?: true;
  /** season-probe: which season after `seasonRef` this job asks for (1 to 3). */
  probe?: number;
  /** game-sheet and sheet-backfill: the page this job reads, and which check it is (final, r12, r48, late-<date>, backfill). */
  page?: "summary" | "scoresheet" | "team-stats";
  round?: string;
  /** suspensions: the page of the list, from 1, and the newest Date stored when the run began. */
  pageNumber?: number;
  newest?: string;
};
type PlanGame = {
  id: string;
  starts_at: number;
  ends_at: number;
  status: GameRow["status"];
};

/** The next instant after `now` at `hour`:00 league time, on `weekday` (1 Monday) when given. */
export function nextLeagueTime(
  now: number,
  hour: number,
  weekday?: number,
): number {
  let date = Temporal.Instant.fromEpochMilliseconds(now * 1000)
    .toZonedDateTimeISO(LEAGUE_ZONE)
    .toPlainDate();
  for (;;) {
    const at =
      date.toZonedDateTime({
        timeZone: LEAGUE_ZONE,
        plainTime: Temporal.PlainTime.from({ hour }),
      }).epochMilliseconds / 1000;
    if (at > now && (weekday === undefined || date.dayOfWeek === weekday))
      return at;
    date = date.add({ days: 1 });
  }
}
/** Probing for the next season starts this long before the current one's last game. */
const PROBE_BEFORE = 14 * DAY_S;
/** Weekly probes for this long after the last game; monthly after that. */
const PROBE_WEEKLY = 56 * DAY_S;
/** Games this far ahead get their opponent's logo and preview. */
const LOGO_HORIZON = 8 * DAY_S;
const leagueDate = (at: number) =>
  Temporal.Instant.fromEpochMilliseconds(at * 1000)
    .toZonedDateTimeISO(LEAGUE_ZONE)
    .toPlainDate()
    .toString();

/** Consecutive failures after which a job is failed until a person or the daily retry asks again. */
export const FAILED_AFTER = 5;
/** The failure streak of a logo or preview job: its own, so another file's failures never count against it. */
export const jobStreakKey = (id: string) => `league-fail:job:${id}`;
export const triedKey = (id: string) => `league-logo-try:${id}`;
/** A team's Sync Now count for the day. */
export const syncNowKey = (teamId: string) => `league-sync-now:${teamId}`;

/**
 * Gives a failed logo job one more attempt, at most one league day, whether the planner or
 * Retry asks: a file that keeps failing is requested once a day after its five tries, not
 * five times every cycle. False when today's attempt was already used or the job is not failed.
 */
export function reviveLogo(core: Core, id: string, now: number): boolean {
  const day = leagueDate(now);
  if (core.storage.kv.get(triedKey(id)) === day) return false;
  const revived = core.storage.sql.exec(
    "UPDATE league_jobs SET state = 'due', attempts = ?, due_at = ?, last_error = NULL, request_key = NULL, updated_at = ? WHERE id = ? AND kind = 'logo' AND state = 'failed'",
    FAILED_AFTER - 1,
    now,
    now,
    id,
  ).rowsWritten;
  if (!revived) return false;
  core.storage.kv.put(triedKey(id), day);
  core.storage.kv.put(jobStreakKey(id), FAILED_AFTER - 1);
  return true;
}

/**
 * Plans the league jobs of every linked team-season, or of one team (design
 * 5.5). Ids are derived from what they are for, so planning twice adds
 * nothing and a job that already ran is never planned again. A job outside
 * the scope or on a page robots.txt disallows is not planned, and a planned
 * one that is no longer wanted is removed before it is due.
 */
export function planJobs(
  core: Core,
  now: number,
  gate: PlanGate,
  teamId?: string,
): void {
  if (gate.scope === "off") return;
  const sql = core.storage.sql;
  const may = (page: PageKind) =>
    ([
      "roster",
      "preview",
      "summary",
      "scoresheet",
      "team-stats",
      "suspensions",
    ].includes(page)
      ? gate.scope === "full"
      : true) && !gate.disallowed.includes(page);
  const links = activeLinks(core, teamId);
  const wanted = new Set<string>();
  const states = new Map<string, string>();
  const stateOf = (id: string) => {
    if (!states.has(id))
      states.set(
        id,
        sql
          .exec<{ state: string }>(
            "SELECT state FROM league_jobs WHERE id = ?",
            id,
          )
          .toArray()[0]?.state ?? "",
      );
    return states.get(id) ?? "";
  };
  // A failed ticker step also lets the chain, and the results CSV, go on.
  const settled = (id: string) =>
    ["done", "skipped", "failed"].includes(stateOf(id));
  const today = Temporal.Instant.fromEpochMilliseconds(now * 1000)
    .toZonedDateTimeISO(LEAGUE_ZONE)
    .startOfDay().epochMilliseconds;
  // A job skipped on an earlier day (budget, robots) that may be sent again today is retried (5.5).
  const retry = (id: string) => {
    sql.exec(
      "UPDATE league_jobs SET state = 'due', due_at = ?, request_key = NULL, last_error = NULL, updated_at = ? WHERE id = ? AND state = 'skipped' AND updated_at < ?",
      now,
      now,
      id,
      today / 1000,
    );
    states.delete(id);
  };
  // The server's backfill for today: the jobs waiting or already tried since the league day began (at most 40 a day).
  let backfillUsed = sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM league_jobs WHERE kind = 'sheet-backfill' AND (state IN ('due', 'waiting') OR updated_at >= ?)",
      today / 1000,
    )
    .one().n;
  const triedToday = (id: string) =>
    sql
      .exec(
        "SELECT 1 FROM league_jobs WHERE id = ? AND updated_at >= ?",
        id,
        today / 1000,
      )
      .toArray().length > 0;
  for (const link of links) {
    const base: JobPayload = {
      provider: link.provider,
      leagueRef: link.league_ref,
      seasonRef: link.season_ref,
      leagueTeamRef: link.league_team_ref,
    };
    const add = (
      id: string,
      kind: JobKind,
      due: number,
      cls: number,
      extra: Partial<JobPayload> = {},
    ) => {
      wanted.add(id);
      sql.exec(
        "INSERT OR IGNORE INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'due', ?)",
        id,
        link.team_id,
        kind,
        JSON.stringify({ ...base, ...extra }),
        due,
        cls,
        now,
      );
      states.delete(id);
    };
    const key = `${link.team_id}:${link.season_ref}`;
    // On confirming the link: the season at once, and its roster at full scope.
    if (may("schedule")) {
      retry(`season-import:${key}:${link.confirmed_at}`);
      add(`season-import:${key}:${link.confirmed_at}`, "season-import", now, 5);
    }
    if (may("roster")) {
      retry(`roster:${key}:${link.confirmed_at}`);
      add(`roster:${key}:${link.confirmed_at}`, "roster", now, 3);
    }
    if (link.sync !== "auto") continue;
    // The next season: from 14 days before the last game, each Monday at 06:00, then monthly 8 weeks after it (5.5).
    if (may("schedule") && /^\d+$/.test(link.season_ref)) {
      const span = sql
        .exec<{ last: number | null }>(
          `SELECT s.last_game_at AS last FROM league_seasons s WHERE s.provider = ? AND s.league_ref = ? AND s.season_ref = ?
             AND NOT EXISTS (SELECT 1 FROM league_seasons n WHERE n.provider = s.provider AND n.league_ref = s.league_ref
               AND CAST(n.season_ref AS INTEGER) > CAST(s.season_ref AS INTEGER)
               AND (n.started_at IS NOT NULL OR EXISTS (SELECT 1 FROM league_teams t WHERE t.provider = n.provider AND t.league_ref = n.league_ref AND t.season_ref = n.season_ref AND t.league_team_ref = ?)))`,
          link.provider,
          link.league_ref,
          link.season_ref,
          link.league_team_ref,
        )
        .toArray()[0];
      if (span?.last != null && now >= span.last - PROBE_BEFORE) {
        let at = nextLeagueTime(now, CHECK_HOUR, 1);
        if (now >= span.last + PROBE_WEEKLY)
          while (Number(leagueDate(at).slice(8)) > 7)
            at = nextLeagueTime(at, CHECK_HOUR, 1);
        for (const probe of [1, 2, 3])
          add(
            `season-probe:${key}:+${probe}:${leagueDate(at)}`,
            "season-probe",
            at,
            1,
            { probe },
          );
      }
    }
    const games = sql
      .exec<PlanGame>(
        "SELECT id, starts_at, ends_at, status FROM games WHERE team_id = ? AND provider = ? AND league_ref = ? AND season_ref = ? AND archived_at IS NULL",
        link.team_id,
        link.provider,
        link.league_ref,
        link.season_ref,
      )
      .toArray();
    const future = games.some(
      (game) =>
        game.starts_at > now &&
        (game.status === "scheduled" || game.status === "postponed"),
    );
    const late = games.some(
      (game) =>
        game.status === "scheduled" &&
        game.starts_at <= now &&
        game.starts_at >= now - LATE_RESULT_DAYS * DAY_S,
    );
    if (may("schedule") && (future || late)) {
      const at = nextLeagueTime(now, CHECK_HOUR);
      add(
        `schedule-check:${key}:d${leagueDate(at)}`,
        "schedule-check",
        at,
        future ? 5 : 2,
      );
    }
    if (may("roster") && future) {
      const at = nextLeagueTime(now, CHECK_HOUR, 1);
      add(`roster:${key}:w${leagueDate(at)}`, "roster", at, 3);
    }
    // Logos: each team's file once (a 404 settles as "no image"), the own team's again weekly with a conditional request (5.5).
    if (may("logo")) {
      const near = sql
        .exec<{ ref: string }>(
          "SELECT DISTINCT opponent_ref AS ref FROM games WHERE team_id = ? AND provider = ? AND league_ref = ? AND season_ref = ? AND archived_at IS NULL AND opponent_ref IS NOT NULL AND starts_at BETWEEN ? AND ?",
          link.team_id,
          link.provider,
          link.league_ref,
          link.season_ref,
          now - DAY_S,
          now + LOGO_HORIZON,
        )
        .toArray()
        .map((row) => row.ref);
      for (const ref of new Set([link.league_team_ref, ...near])) {
        const row = sql
          .exec<{ logo_file: string | null; logo_hash: string | null }>(
            "SELECT logo_file, logo_hash FROM league_teams WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ?",
            link.provider,
            link.league_ref,
            link.season_ref,
            ref,
          )
          .toArray()[0];
        if (!row?.logo_file) continue;
        const extra = { leagueTeamRef: ref, file: row.logo_file };
        const id = `logo:${link.provider}:${link.league_ref}:${ref}:${row.logo_file}`;
        if (!row.logo_hash) {
          // A job that failed on an earlier day gets its one daily attempt.
          if (
            sql
              .exec(
                "SELECT 1 FROM league_jobs WHERE id = ? AND state = 'failed' AND updated_at < ?",
                id,
                today / 1000,
              )
              .toArray().length
          )
            reviveLogo(core, id, now);
          states.delete(id);
          retry(id);
          add(id, "logo", now, 1, extra);
        } else if (ref === link.league_team_ref && future) {
          const at = nextLeagueTime(now, CHECK_HOUR, 1);
          add(`${id}:w${leagueDate(at)}`, "logo", at, 1, extra);
        }
      }
    }
    // A preview names both teams for a coming game that still lacks the opponent's id or a logo file (full scope).
    if (may("preview"))
      for (const game of sql
        .exec<{ id: string; game_ref: string }>(
          "SELECT g.id, g.game_ref FROM games g WHERE g.team_id = ? AND g.provider = ? AND g.league_ref = ? AND g.season_ref = ? AND g.archived_at IS NULL AND g.status IN ('scheduled', 'postponed') AND g.starts_at > ? AND g.starts_at <= ? AND g.game_ref IS NOT NULL AND (g.opponent_ref IS NULL OR NOT EXISTS (SELECT 1 FROM league_teams t WHERE t.provider = g.provider AND t.league_ref = g.league_ref AND t.season_ref = g.season_ref AND t.league_team_ref = g.opponent_ref AND t.logo_file IS NOT NULL))",
          link.team_id,
          link.provider,
          link.league_ref,
          link.season_ref,
          now,
          now + LOGO_HORIZON,
        )
        .toArray()) {
        const id = `preview:${game.id}`;
        retry(id);
        add(id, "preview", now, 1, { gameId: game.id, gameRef: game.game_ref });
      }
    for (const game of games) {
      if (
        may("schedule") &&
        game.status === "scheduled" &&
        game.starts_at > now &&
        game.starts_at <= now + JOB_HORIZON
      ) {
        const id = `schedule-check:${key}:pre:${game.id}:${game.starts_at}`;
        // Inside the 6 hours already (a new or moved game): the apply that brought it is fresher.
        if (game.starts_at - PRE_GAME >= now)
          add(id, "schedule-check", game.starts_at - PRE_GAME, 5);
        else wanted.add(id);
      }
      if (
        (game.status !== "scheduled" && game.status !== "final") ||
        game.ends_at < now - 3 * DAY_S ||
        game.ends_at > now + JOB_HORIZON
      )
        continue;
      const results = `results:${game.id}:${game.ends_at}`;
      // An edit of a game that just ended starts a new chain only when no other chain ran in the last day.
      if (
        sql
          .exec(
            "SELECT 1 FROM league_jobs WHERE id LIKE ? AND id != ? AND state != 'due' AND updated_at >= ? LIMIT 1",
            `results:${game.id}:%:t1`,
            `${results}:t1`,
            now - DAY_S,
          )
          .toArray().length
      )
        continue;
      const ticker = TICKER_STEPS.map((_, i) => `${results}:t${i + 1}`);
      if (may("ticker")) for (const id of ticker) wanted.add(id);
      if (may("schedule"))
        for (const id of [`${results}:csv`, `${results}:late`]) wanted.add(id);
      if (
        game.status === "scheduled" &&
        game.ends_at >= now - DAY_S &&
        may("ticker")
      )
        for (const [i, id] of ticker.entries()) {
          if (!stateOf(id)) {
            if (i === 0 || settled(ticker[i - 1] as string))
              add(id, "results", game.ends_at + (TICKER_STEPS[i] ?? 0), 5, {
                step: "ticker",
                gameId: game.id,
              });
            break;
          }
          if (!settled(id)) break;
        }
      // The CSV once, when the ticker shows the game final or after its last attempt; then +48 h for corrections.
      if (
        may("schedule") &&
        settled(ticker[0] as string) &&
        (game.status === "final" || settled(ticker[2] as string))
      ) {
        add(`${results}:csv`, "results", now, 5, {
          step: "csv",
          gameId: game.id,
        });
        if (settled(`${results}:csv`))
          add(
            `${results}:late`,
            "results",
            game.ends_at + CORRECTION_AFTER,
            2,
            {
              step: "csv",
              gameId: game.id,
            },
          );
      }
    }
    // Game sheets (5.7): at the final result, again at 12 h and 48 h, then daily for 14 days while none is in.
    if (may("summary") && may("scoresheet") && may("team-stats")) {
      const finals = sql
        .exec<{ id: string; game_ref: string; ends_at: number }>(
          "SELECT id, game_ref, ends_at FROM games WHERE team_id = ? AND provider = ? AND league_ref = ? AND season_ref = ? AND archived_at IS NULL AND status = 'final' AND game_ref IS NOT NULL ORDER BY ends_at DESC",
          link.team_id,
          link.provider,
          link.league_ref,
          link.season_ref,
        )
        .toArray();
      const fetched = (ref: string) =>
        sql
          .exec(
            "SELECT 1 FROM game_player_stats WHERE provider = ? AND league_ref = ? AND game_ref = ? AND source = 'league' LIMIT 1",
            link.provider,
            link.league_ref,
            ref,
          )
          .toArray().length > 0;
      for (const game of finals) {
        const extra = { gameId: game.id, gameRef: game.game_ref };
        if (game.ends_at <= link.confirmed_at) {
          // Games played before the link, oldest season first and the newest game first within it: at most 40 sheet
          // requests a day for the server, at class 0. A settled page, or a game whose league sheet is in, is never asked for again.
          if (fetched(game.game_ref)) continue;
          for (const page of SHEET_PAGES) {
            const id = `sheet-backfill:${game.id}:${link.confirmed_at}:${page}`;
            const state = stateOf(id);
            if (state === "done" || state === "failed") continue;
            const counted =
              state === "due" ||
              state === "waiting" ||
              (state === "skipped" && triedToday(id));
            if (!counted) {
              if (backfillUsed >= SHEET_BACKFILL_DAY) continue;
              backfillUsed++;
              retry(id);
            }
            add(id, "sheet-backfill", now, 0, {
              ...extra,
              page,
              round: "backfill",
            });
          }
          continue;
        }
        if (game.ends_at < now - LATE_RESULT_DAYS * DAY_S) continue;
        const job = `game-sheet:${game.id}`;
        for (const page of SHEET_PAGES) {
          retry(`${job}:final:${page}`);
          add(
            `${job}:final:${page}`,
            "game-sheet",
            now,
            page === "team-stats" ? 4 : 5,
            {
              ...extra,
              page,
              round: "final",
            },
          );
        }
        for (const [round, after] of [
          ["r12", 12 * HOUR_S],
          ["r48", CORRECTION_AFTER],
        ] as const)
          add(
            `${job}:${round}:summary`,
            "game-sheet",
            game.ends_at + after,
            2,
            {
              ...extra,
              page: "summary",
              round,
            },
          );
        // A sheet published after 48 h is still picked up: the daily check runs until one is in.
        if (
          settled(`${job}:r48:summary`) &&
          !sql
            .exec(
              "SELECT 1 FROM game_player_stats WHERE provider = ? AND league_ref = ? AND game_ref = ? AND source = 'league' LIMIT 1",
              link.provider,
              link.league_ref,
              game.game_ref,
            )
            .toArray().length &&
          // A league sheet held against an upload is waiting for a person, not for another fetch.
          !sql
            .exec(
              "SELECT 1 FROM league_review WHERE kind = 'sheet' AND game_id = ? AND decision IS NULL LIMIT 1",
              game.id,
            )
            .toArray().length
        ) {
          const at = nextLeagueTime(now, CHECK_HOUR);
          if (at < game.ends_at + LATE_RESULT_DAYS * DAY_S) {
            const round = `late-${leagueDate(at)}`;
            add(`${job}:${round}:summary`, "game-sheet", at, 2, {
              ...extra,
              page: "summary",
              round,
            });
          }
        }
      }
    }
  }
  // The league's suspensions list (5.5), league-wide: daily at 06:00 while a linked season has games; the first run reads further back at class 0.
  if (may("suspensions"))
    for (const league of sql
      .exec<{
        provider: string;
        league_ref: string;
        team_id: string;
        season_ref: string;
      }>(
        `SELECT l.provider, l.league_ref, MIN(l.team_id) AS team_id, MAX(l.season_ref) AS season_ref FROM ${ACTIVE_FROM}
          WHERE ${activeWhere(core.env)} AND l.sync = 'auto' GROUP BY l.provider, l.league_ref`,
      )
      .toArray()) {
      const active = sql
        .exec(
          `SELECT 1 FROM games g WHERE g.provider = ? AND g.league_ref = ? AND g.archived_at IS NULL
             AND EXISTS (SELECT 1 FROM ${ACTIVE_FROM} WHERE l.team_id = g.team_id AND l.provider = g.provider AND l.league_ref = g.league_ref AND l.season_ref = g.season_ref AND ${activeWhere(core.env)})
           LIMIT 1`,
          league.provider,
          league.league_ref,
        )
        .toArray().length;
      if (!active) continue;
      const base = `suspensions:${league.provider}:${league.league_ref}`;
      const plan = (
        id: string,
        due: number,
        cls: number,
        round: string,
        pageNumber = 1,
      ) => {
        wanted.add(id);
        sql.exec(
          "INSERT OR IGNORE INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, ?, 'suspensions', ?, ?, ?, 'due', ?)",
          id,
          league.team_id,
          JSON.stringify({
            provider: league.provider,
            leagueRef: league.league_ref,
            seasonRef: league.season_ref,
            leagueTeamRef: "",
            pageNumber,
            round,
          } satisfies JobPayload),
          due,
          cls,
          now,
        );
      };
      const stored = sql
        .exec(
          "SELECT 1 FROM league_suspension_rows WHERE provider = ? AND league_ref = ? LIMIT 1",
          league.provider,
          league.league_ref,
        )
        .toArray().length;
      const at = nextLeagueTime(now, CHECK_HOUR);
      // The first run is its jobs: a page that was refused or failed is read again where it stopped, never from page 1.
      const first = sql
        .exec<{ id: string; state: string; updated_at: number; page: number }>(
          "SELECT id, state, updated_at, COALESCE(json_extract(payload, '$.pageNumber'), 1) AS page FROM league_jobs WHERE id GLOB ?",
          `${base}:first:*`,
        )
        .toArray();
      const running = first.filter((job) =>
        ["due", "waiting"].includes(job.state),
      );
      for (const job of running) wanted.add(job.id);
      const stopped = first.filter((job) =>
        ["skipped", "failed"].includes(job.state),
      );
      if (!first.length && !stored) plan(`${base}:first:p1`, now, 0, "first");
      else if (!running.length && stopped.length) {
        const next =
          Math.max(
            0,
            ...first
              .filter((job) => job.state === "done")
              .map((job) => job.page),
          ) + 1;
        const failed = stopped.some((job) => job.state === "failed");
        // Refused by the budget: asked again in an hour. Failed five times: once more at the next daily time, with a fresh count.
        const due = failed
          ? at
          : Math.max(
              now,
              Math.max(...stopped.map((job) => job.updated_at)) + HOUR_S,
            );
        sql.exec(
          "DELETE FROM league_jobs WHERE id GLOB ? AND state IN ('skipped','failed')",
          `${base}:first:*`,
        );
        if (failed)
          core.storage.kv.delete(
            `league-fail:${league.team_id}:${league.season_ref}:suspensions`,
          );
        plan(`${base}:first:p${next}`, due, 0, "first", next);
      }
      // The daily run waits for the first page of the first run.
      const read = first.some((job) => job.state === "done");
      if (read || stored) {
        plan(`${base}:d${leagueDate(at)}:p1`, at, 5, `d${leagueDate(at)}`);
        // An early warning is answered by the league's list: one more read of its first page, 2 h after the warning opened (18.6).
        for (const warning of warningFetches(
          sql,
          league.provider,
          league.league_ref,
        ))
          plan(
            `${base}:w:${warning.game}:${warning.at}:p1`,
            Math.max(now, warning.at),
            2,
            "warn",
          );
      }
    }
  // A planned job no longer wanted (a moved game, a lower scope, a disallowed page) goes before it is due; retries and Sync Now stay.
  const teams = new Set(links.map((link) => link.team_id));
  for (const row of sql
    .exec<{ id: string; team_id: string | null }>(
      "SELECT id, team_id FROM league_jobs WHERE state = 'due' AND attempts = 0 AND due_at > ? AND id NOT LIKE 'sync:%'",
      now,
    )
    .toArray())
    if (
      (teamId ? row.team_id === teamId : true) &&
      (!row.team_id || !teams.has(row.team_id) || !wanted.has(row.id))
    )
      sql.exec("DELETE FROM league_jobs WHERE id = ?", row.id);
}
