import { Temporal } from "@js-temporal/polyfill";
import { CHANGE_DECIDED, CHOOSE_GAME } from "../../copy";
import type { Core } from "../../core/module";
import { InputError } from "../../errors";
import { sha256Hex } from "../../sha256";
import { recountGame, recountOnce } from "../discipline";
import { touchGame } from "../gameday";
import { type GameRow, onChanged, type Who } from "../games";
import { withdrawGameOffers } from "../offer-store";
import {
  evaluateGame,
  takeLeaguePenalties,
  takeStoredPenalties,
} from "../penalties";
import { playoffAlerts } from "../playoff";
import { currentPosting } from "../rink/assignment";
import {
  ANSWER_SECONDS,
  AT,
  BY,
  type Field,
  questionSubject,
  seen,
} from "../rink/provenance";
import { gameSettings } from "../settings";
import {
  ACTIVE_FROM,
  activeLinks,
  activeWhere,
  autoLeagues,
  teamZone,
} from "./active";
import { planDivisions } from "./division";
import { onGameMerged, runGameMerged } from "./game-merged";
import { hideLeaguePlayer, isHiddenPlayer } from "./hidden";
import {
  leagueDate,
  planLink,
  planner,
  planSheets,
  planSuspensions,
  sheetBackfill,
} from "./plan";
import type {
  LeagueGameRecord,
  LeagueRosterRecord,
  LeagueSheetRecord,
  Scope,
  Side,
  SyncBatch,
  SyncJob,
} from "./provider";
import { retireLeagueJobs } from "./retire";
import { planRulesFile } from "./rules-file";
import { rekeySheet, takeDressed, takeLeagueSheet } from "./sheet";
import { leagueSource } from "./source";
import { DEFAULT_ZONE } from "./sources";
import { normalizeName } from "./util";

type Sql = Pick<SqlStorage, "exec">;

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
  /** The team the job was planned for: its link's zone reads the league's times. */
  teamId?: string;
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
  removed?: Set<string>;
  sql: Sql;
  provider: string;
  league: string;
  now: number;
  /** The zone the league's dates and times are read in: the link's. */
  zone: string;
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
  zone: string,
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
      at: seconds(local.toZonedDateTime(zone, { disambiguation: "reject" })),
      issue: null,
    };
  } catch {
    return {
      at: seconds(
        local.toZonedDateTime(zone, { disambiguation: "compatible" }),
      ),
      issue: "ambiguous",
    };
  }
}

/** What the league said of a game, and the zone it was read in: a changed zone is a changed game. */
function hashOf(
  record: LeagueGameRecord,
  season: string,
  zone: string,
): string {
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
    // Added only when set, so a game hashed before these existed keeps its hash.
    ...(record.homeKnown === false ? ["home unknown"] : []),
    ...(zone === DEFAULT_ZONE ? [] : [zone]),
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
    "INSERT OR IGNORE INTO league_seasons (provider, league_ref, season_ref, source_name, discovered_at) VALUES (?, ?, ?, ?, ?)",
    run.provider,
    run.league,
    season,
    name,
    run.now,
  );
  if (name)
    run.sql.exec(
      "UPDATE league_seasons SET source_name = ? WHERE provider = ? AND league_ref = ? AND season_ref = ? AND source_name <> ? AND removed_at IS NULL",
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
  division?: string,
) {
  run.sql.exec(
    `INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, logo_file, division, seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (provider, league_ref, season_ref, league_team_ref) DO UPDATE SET
       name = excluded.name, division = COALESCE(NULLIF(excluded.division, ''), division),
       logo_hash = CASE WHEN excluded.logo_file IS NOT NULL AND excluded.logo_file IS NOT logo_file THEN NULL ELSE logo_hash END,
       logo_file = COALESCE(excluded.logo_file, logo_file), seen_at = excluded.seen_at`,
    run.provider,
    run.league,
    season,
    ref,
    name.trim(),
    logoFile ?? null,
    division ?? "",
    run.now,
  );
}

/** Posts of a game re-render; a cancelled game's unposted ones stop (design 7.6). */
function touchPosts(sql: Sql, gameId: string, stop: boolean) {
  sql.exec(
    `UPDATE posts SET revision = revision + 1${stop ? ", active = 0" : ""} WHERE module = 'team' AND (substr(id, 1, length(?1)) = ?1 OR substr(id, 1, length(?2)) = ?2)${stop ? " AND message_id IS NULL" : ""}`,
    `game:${gameId}:`,
    `ca:${gameId}:`,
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
  source: "league" | "rink" = "league",
) {
  sql.exec(
    "INSERT INTO game_changes (game_id, at, source, field, before, after, actor_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
    gameId,
    now,
    source,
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
  /** What `Keep ours` is remembered against, where the shown `league` text is not enough to tell values apart. */
  key?: unknown;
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
  if (row.game_id) touchGame(run.sql, row.game_id);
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
  const key = held.key ?? league;
  const kept =
    last?.decision === "keep"
      ? (JSON.parse(last.detail) as Detail).kept
      : undefined;
  // Provenance markers used to be numbers. Whole scores and sheet lines retain their structure.
  if (
    kept !== undefined &&
    (same(kept, key) ||
      (held.key !== undefined && String(kept) === String(key)))
  ) {
    if (open) closeRow(run, open);
    return "kept";
  }
  // A person typed over this source's value as it is now: it asks again only when the source changes.
  const source = held.extra?.source;
  if (
    held.gameId &&
    (source === "league" || source === "rink") &&
    run.sql
      .exec(
        "SELECT 1 FROM game_field_values WHERE game_id = ? AND field = ? AND source = ? AND kept = ?",
        held.gameId,
        field,
        source,
        String(key),
      )
      .toArray().length
  ) {
    if (open) closeRow(run, open);
    return "kept";
  }
  const detail = JSON.stringify({
    ...held.extra,
    ...(held.key === undefined ? {} : { key: held.key }),
    league,
    yours,
  });
  if (open) {
    if (open.detail !== detail) {
      run.sql.exec(
        "UPDATE league_review SET detail = ?, updated_at = ? WHERE id = ?",
        detail,
        run.now,
        open.id,
      );
      if (held.gameId) touchGame(run.sql, held.gameId);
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
  if (held.gameId) touchGame(run.sql, held.gameId);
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
    seeTeam(
      run,
      season,
      team.leagueTeamRef,
      team.name,
      team.logoFile,
      team.division,
    );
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
      "UPDATE league_teams SET logo_hash = ? WHERE provider = ? AND league_ref = ? AND league_team_ref = ? AND logo_file = ? AND NOT EXISTS (SELECT 1 FROM league_seasons s WHERE s.provider=league_teams.provider AND s.league_ref=league_teams.league_ref AND s.season_ref=league_teams.season_ref AND s.removed_at IS NOT NULL)",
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
  const at = { provider: run.provider, league: run.league };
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
  // An id that already has its row was hidden or shown by itself.
  if (!taken.length) {
    // Hidden under the name, hidden under the id. The name's row stays for the sheets that keep it.
    if (isHiddenPlayer(run.sql, { ...at, player: byName }))
      hideLeaguePlayer(run.sql, {
        provider: run.provider,
        leagueRef: run.league,
        playerRef: record.playerRef,
      });
    run.sql.exec(
      "UPDATE league_roster SET player_ref = ? WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ? AND player_ref = ?",
      record.playerRef,
      run.provider,
      run.league,
      season,
      record.leagueTeamRef,
      byName,
    );
  }
  const linked = run.sql
    .exec(
      "SELECT 1 FROM player_league_links WHERE provider = ? AND league_ref = ? AND player_ref = ?",
      run.provider,
      run.league,
      record.playerRef,
    )
    .toArray();
  if (linked.length) return;
  const moved = run.sql
    .exec(
      "UPDATE player_league_links SET player_ref = ? WHERE provider = ? AND league_ref = ? AND player_ref = ? RETURNING 1",
      record.playerRef,
      run.provider,
      run.league,
      byName,
    )
    .toArray();
  if (!moved.length) return;
  // The sheets already read follow the link, on this team only: a namesake elsewhere may be someone else.
  const where =
    "provider = ?2 AND league_ref = ?3 AND league_team_ref = ?4 AND";
  const keys = [
    record.playerRef,
    run.provider,
    run.league,
    record.leagueTeamRef,
    byName,
  ];
  run.sql.exec(
    `UPDATE OR IGNORE game_player_stats SET player_ref = ?1 WHERE ${where} player_ref = ?5`,
    ...keys,
  );
  for (const column of ["scorer_ref", "assist1_ref", "assist2_ref"])
    run.sql.exec(
      `UPDATE game_goals SET ${column} = ?1 WHERE ${where} ${column} = ?5`,
      ...keys,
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
  home: number | null;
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
  const time = leagueInstant(run.zone, record.localDate, record.localTime);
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
    home: record.homeKnown === false ? null : side === "home" ? 1 : 0,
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
function leagueLocal(run: Run, row: GameRow | Values) {
  if (!("time_zone" in row) || row.time_zone === run.zone)
    return `${row.local_date} ${row.local_time}`;
  const local = Temporal.Instant.fromEpochMilliseconds(
    row.starts_at * 1000,
  ).toZonedDateTimeISO(run.zone);
  return `${local.toPlainDate().toString()} ${local.toPlainTime().toString({ smallestUnit: "minute" })}`;
}

const heldValue = (run: Run, row: GameRow | Values, field: string) =>
  field === "time"
    ? leagueLocal(run, row)
    : field === "rink"
      ? row.rink
      : field === "status"
        ? row.status
        : row.opponent;

/** The side of a stored game's team in a record: the stored side, or for a game whose home was unknown, the side whose team ref is the team's. */
function sideOfRow(
  run: Run,
  row: GameRow,
  record: LeagueGameRecord,
  season: string,
): Side {
  if (row.home !== null) return row.home === 0 ? "away" : "home";
  for (const side of ["home", "away"] as const) {
    const ref =
      record[side].ref ?? teamRefByName(run, season, record[side].name);
    if (ref && linkedTeam(run, season, ref) === row.team_id) return side;
  }
  return "home";
}

/** Writes one league record onto a stored game of one team (5.6 steps 2 to 8). */
function applyToRow(
  run: Run,
  row: GameRow,
  record: LeagueGameRecord,
  season: string,
  rolling: boolean,
) {
  const hash = hashOf(record, season, run.zone);
  const edited = JSON.parse(row.edited) as string[];
  if (
    row.league_hash === hash &&
    row.missing_syncs === 0 &&
    edited.length === 0 &&
    row.result_source !== "ca"
  )
    return;
  const side: Side = sideOfRow(run, row, record, season);
  const league = valuesFor(run, record, side, season);
  if (!league) return;
  const set: Record<string, string | number | null> = {};
  const changes: [string, unknown, unknown][] = [];
  const held = new Set(edited);
  // What the league says of time and rink. The later of the two sources' stored times decides, a tie goes to the league.
  const leagueSaw = {
    time: seen(
      run.sql,
      row.id,
      "time",
      "league",
      String(league.starts_at),
      run.now,
      null,
    ),
    rink:
      league.rink === ""
        ? null
        : seen(run.sql, row.id, "rink", "league", league.rink, run.now, null),
  };
  const rinkSeen = (field: "time" | "rink") =>
    run.sql
      .exec<{ seen_at: number }>(
        "SELECT seen_at FROM game_field_values WHERE game_id = ? AND field = ? AND source = 'rink'",
        row.id,
        field,
      )
      .toArray()[0]?.seen_at;
  const leagueMoved = (field: "time" | "rink") => {
    const saw = leagueSaw[field];
    const rinkAt = rinkSeen(field);
    return (
      row[BY[field]] !== "rink" ||
      rinkAt === undefined ||
      (saw !== null && saw.seenAt >= rinkAt)
    );
  };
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
        ...(field === "time" || field === "rink"
          ? {
              extra: {
                source: "league",
                seenAt: leagueSaw[field]?.seenAt,
              },
              key: field === "time" ? String(league.starts_at) : league.rink,
            }
          : {}),
      },
      heldValue(run, league, field),
      heldValue(run, row, field),
    );
    if (agreed === "agree") held.delete(field);
  }
  if (
    !held.has("time") &&
    leagueMoved("time") &&
    heldValue(run, league, "time") !== heldValue(run, row, "time")
  ) {
    // Moved: the same game, so answers and the lineup stay attached (5.6 step 3).
    set.starts_at = league.starts_at;
    set.ends_at = league.starts_at + (row.ends_at - row.starts_at);
    set.local_date = league.local_date;
    set.local_time = league.local_time;
    set.time_zone = run.zone;
    set.time_issue = league.time_issue;
    set.previous_starts_at = row.starts_at;
    set.moved_at = run.now;
    set.time_by = "league";
    set.time_at = run.now;
    changes.push(["time", row.starts_at, league.starts_at]);
  }
  if (
    !held.has("rink") &&
    league.rink !== "" &&
    league.rink !== row.rink &&
    leagueMoved("rink")
  ) {
    set.rink = league.rink;
    set.rink_by = "league";
    set.rink_at = run.now;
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
  // A field that left `edited` agreed with the league: it is the league's again.
  for (const field of ["time", "rink"] as const)
    if (edited.includes(field) && !held.has(field)) {
      set[BY[field]] = "league";
      set[AT[field]] = run.now;
    }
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
  time_by: "league",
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
  league_hash: hashOf(record, season, run.zone),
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
      rink_by: league.rink ? "league" : only.rink_by,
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
    if (rekeySheet(run.sql, only.id, only.id, run.now))
      recountGame(run.sql, only.id, run.now);
    seen(
      run.sql,
      only.id,
      "time",
      "league",
      String(league.starts_at),
      run.now,
      null,
    );
    if (league.rink)
      seen(run.sql, only.id, "rink", "league", league.rink, run.now, null);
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
    time_zone: run.zone,
    created_at: run.now,
    updated_at: run.now,
  };
  const keys = Object.keys(row);
  run.sql.exec(
    `INSERT INTO games (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
    ...keys.map((key) => row[key] ?? null),
  );
  run.result.inserted.push(id);
  seen(run.sql, id, "time", "league", String(league.starts_at), run.now, null);
  if (league.rink)
    seen(run.sql, id, "rink", "league", league.rink, run.now, null);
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
       opponent_team_id, home, kind, source, time_by, rink_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', 'person', 'person', ?, ?)`,
    id,
    teamId,
    values.starts_at,
    values.starts_at + minutes * 60,
    run.zone,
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
        if (!run.removed?.has(row.season_ref ?? ""))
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
      if (row?.season_ref && run.removed?.has(row.season_ref)) continue;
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
      .map(
        (game) => leagueInstant(run.zone, game.localDate, game.localTime)?.at,
      )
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
        zone: teamZone(sql, job.teamId, job.provider),
        result,
        upload: job.kind === "upload",
      };
      // A probe asks for later seasons: it never counts misses for, or widens, the season it was planned from.
      let season =
        job.kind === "season-probe"
          ? ""
          : batch.coverage.season || job.seasonRef || "";
      // A shared schedule or probe may carry several seasons. Never treat a
      // removed row as a missing game or widen coverage to another season.
      const removed = new Set(
        sql
          .exec<{ season_ref: string }>(
            "SELECT season_ref FROM league_seasons WHERE provider = ? AND league_ref = ? AND removed_at IS NOT NULL",
            job.provider,
            job.leagueRef,
          )
          .toArray()
          .map((row) => row.season_ref),
      );
      if (removed.size) {
        run.removed = removed;
        if (removed.has(job.seasonRef ?? ""))
          return { ...result, applied: false };
        const keep = (record: { seasonRef: string }) =>
          !removed.has(record.seasonRef || season);
        const games = batch.games?.filter(keep);
        const roster = batch.roster?.filter(keep);
        const partial =
          games?.length !== batch.games?.length ||
          roster?.length !== batch.roster?.length;
        batch = {
          ...batch,
          games,
          roster,
          seasons: batch.seasons?.filter(keep),
          coverage: partial
            ? { ...batch.coverage, complete: false }
            : batch.coverage,
        };
        if (removed.has(season)) season = "";
      }
      if (batch.logo && "hash" in batch.logo)
        core.storage.kv.put(
          `league-logo-mime:${batch.logo.hash}`,
          batch.logo.mime,
        );
      applySeasons(run, batch, season);
      applyPreview(run, batch, job, season);
      applyRoster(run, batch, season);
      applyGames(run, batch, season);
      // Only a full read of the schedule can show a game gone: a round after a game reads some games (the ticker) or
      // answers for one, and never counts a miss for a game it did not ask about.
      if (job.kind !== "results") countMisses(run, batch, season);
      if (season) seasonSpan(run, season);
      if (job.kind === "season-probe") probeSpan(run, batch);
      finish(run, job, batch, season);
      if (job.teamId && (job.kind === "roster" || job.kind === "results"))
        playoffAlerts(core, now, job.teamId);
      settleDueReviews(sql, now);
      return result;
    }),
  );
}

// Decisions (Use league, Keep ours and their per-kind names).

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
  // A difference between a person's time, rink or locker room and what a source says is the team's to answer.
  const ownGame =
    row.kind === "edited" &&
    ["time", "rink", "locker_room"].includes(row.field) &&
    (JSON.parse(row.detail) as Detail).source !== undefined;
  if (
    (ownGame || GAME_KINDS.includes(row.kind)) &&
    (rank === "captain" || rank === "alternate")
  )
    return;
  throw new InputError(
    GAME_KINDS.includes(row.kind)
      ? "Only a Captain, an Alternate or a manager can decide this."
      : "Only a manager can decide this.",
  );
}

function staleRoom(sql: Sql, row: ReviewRow, detail: Detail) {
  return (
    row.kind === "edited" &&
    row.field === "locker_room" &&
    detail.source === "rink" &&
    (!row.game_id ||
      !detail.value ||
      currentPosting(sql, row.game_id, row.team_id) !==
        String(detail.value).trim())
  );
}

/** Withdrawal of a posting doesn't withdraw a separate venue or time change. */
export function closeStaleRoomReview(sql: Sql, gameId: string, now: number) {
  const row = openRow(
    sql,
    "edited",
    questionSubject(gameId, "rink"),
    "locker_room",
  );
  if (row && staleRoom(sql, row, JSON.parse(row.detail) as Detail))
    closeRow({ sql, now }, row, "rink");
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
    const at = leagueInstant(
      teamZone(sql, game.team_id, game.provider ?? ""),
      date,
      time,
    );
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
    set.time_by = "league";
    set.time_at = now;
    change(sql, game.id, now, "time", game.starts_at, at.at, actor);
  } else if (field === "status") {
    set.status = value;
    change(sql, game.id, now, "status", game.status, value, actor);
  } else if (field === "rink" || field === "opponent") {
    set[field] = value;
    if (field === "rink") {
      set.rink_by = "league";
      set.rink_at = now;
    }
    if (field === "opponent") set.opponent_team_id = null;
    change(sql, game.id, now, field, game[field], value, actor);
  }
  updateGame(sql, game, now, set);
  onChanged(sql, game.id, game, now);
}

/**
 * The rink's values apply: each field leaves `edited`, becomes the rink's, and later rink changes apply on their own.
 * The one writer of a game's time, rink and locker room from the rink, used by an answer and by the rink apply. Several
 * fields of one game are one change: one write and one `onChanged`.
 */
export function takeRinkFields(
  sql: Sql,
  game: GameRow,
  values: Partial<Record<Field, string | number>>,
  now: number,
  actor: string,
) {
  const fields = (Object.keys(values) as Field[]).filter(
    (field) => values[field] !== undefined,
  );
  const set: Record<string, string | number | null> = {
    edited: JSON.stringify(
      (JSON.parse(game.edited) as string[]).filter(
        (name) => !fields.includes(name as Field),
      ),
    ),
  };
  for (const field of fields) {
    set[BY[field]] = "rink";
    set[AT[field]] = now;
    const value = values[field] as string | number;
    if (field === "time") {
      const at = Number(value);
      if (!Number.isFinite(at) || at <= now)
        throw new InputError("That time has passed.");
      const local = Temporal.Instant.fromEpochMilliseconds(
        at * 1000,
      ).toZonedDateTimeISO(game.time_zone);
      Object.assign(set, {
        starts_at: at,
        ends_at: at + (game.ends_at - game.starts_at),
        local_date: local.toPlainDate().toString(),
        local_time: local.toPlainTime().toString({ smallestUnit: "minute" }),
        time_issue: null,
        previous_starts_at: game.starts_at,
        moved_at: now,
      });
      change(sql, game.id, now, "time", game.starts_at, at, actor, "rink");
    } else if (field === "rink") {
      set.rink = String(value);
      change(sql, game.id, now, "rink", game.rink, value, actor, "rink");
    } else {
      set.locker_room = String(value);
      change(
        sql,
        game.id,
        now,
        "lockerRoom",
        game.locker_room,
        value,
        actor,
        "rink",
      );
    }
  }
  if (!fields.length) return;
  updateGame(sql, game, now, set);
  onChanged(sql, game.id, game, now);
}

export const takeRinkField = (
  sql: Sql,
  game: GameRow,
  field: Field,
  value: string | number,
  now: number,
  actor: string,
) => takeRinkFields(sql, game, { [field]: value }, now, actor);

const SHARPEN: Who = {
  access: { manager: true },
  rank: () => null,
  actorId: "Sharpen",
};

/**
 * The moment a question about a game's time, rink or locker room answers itself: three hours before the earlier of the
 * time shown and the time the source gives, so nobody learns of a move after the fact. A difference first seen inside
 * that window is due at once.
 */
export const answerAt = (
  startsAt: number,
  field: string,
  key: unknown,
): number =>
  Math.min(startsAt, field === "time" ? Number(key) || startsAt : startsAt) -
  ANSWER_SECONDS;

/**
 * Answers on its own every open question about a game's time, rink or locker room that has come due: the value it
 * shows applies. The league's question goes before the rink's, and once one value is taken the other is not.
 * Only for a team with a rink link; a team stops it by removing the link. A time that has already passed is left open,
 * never closed silently.
 */
export function settleDueReviews(sql: Sql, now: number): number {
  const rows = sql
    .exec<ReviewRow & { starts_at: number }>(
      `SELECT r.*, g.starts_at FROM league_review r JOIN games g ON g.id = r.game_id
       WHERE r.kind = 'edited' AND r.decision IS NULL AND r.field IN ('time','rink','locker_room')
         AND json_extract(r.detail, '$.source') IS NOT NULL AND g.archived_at IS NULL
         AND g.status IN ('scheduled','postponed') AND g.starts_at > ?1
         AND EXISTS (SELECT 1 FROM team_rink_teams t WHERE t.team_id = g.team_id)
       ORDER BY r.game_id, r.field, json_extract(r.detail, '$.source') = 'rink', r.created_at, r.id`,
      now,
    )
    .toArray();
  let answered = 0;
  const taken = new Set<string>();
  for (const row of rows) {
    const detail = JSON.parse(row.detail) as Detail;
    if (staleRoom(sql, row, detail)) {
      closeRow({ sql, now }, row, "rink");
      continue;
    }
    if (answerAt(row.starts_at, row.field, detail.key) > now) continue;
    if (row.field === "time" && Number(detail.key) <= now) continue;
    const slot = `${row.game_id}:${row.field}`;
    if (taken.has(slot)) continue;
    try {
      decideReview(
        sql,
        SHARPEN,
        now,
        row.id,
        "apply",
        undefined,
        undefined,
        detail.seenAt as number | undefined,
      );
      taken.add(slot);
      answered++;
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      // A value that can no longer be applied is closed, not retried every hour.
      sql.exec(
        "UPDATE league_review SET decision = 'closed', decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ? AND decision IS NULL",
        SHARPEN.actorId,
        now,
        now,
        row.id,
      );
    }
  }
  return answered;
}

/** Every table that follows a game follows it through a handler its owner registered (`onGameMerged`); they run in the caller's transaction. */
export function moveDependents(
  sql: Sql,
  from: string,
  to: string,
  now = Math.floor(Date.now() / 1000),
) {
  runGameMerged(sql, from, to, now);
}

/** A review subject that names the absorbed game (`game:<id>`, `<id>` or `<id>:<detail>`) names the survivor instead. */
const reviewSubject = (subject: string, from: string, to: string) =>
  subject === from
    ? to
    : subject === `game:${from}`
      ? `game:${to}`
      : subject.startsWith(`game:${from}:`)
        ? `game:${to}:${subject.slice(from.length + 6)}`
        : subject.startsWith(`${from}:`)
          ? `${to}:${subject.slice(from.length + 1)}`
          : subject;

// A change held for the absorbed game is about the survivor now, decided or not. Where the survivor already holds the same open change, it stays and the absorbed one goes, so it is open once.
onGameMerged(
  "league_review",
  (sql, from, to) => {
    for (const row of sql
      .exec<{
        id: string;
        kind: string;
        subject: string;
        field: string;
        decision: string | null;
      }>(
        "SELECT id, kind, subject, field, decision FROM league_review WHERE game_id = ?",
        from,
      )
      .toArray()) {
      const subject = reviewSubject(row.subject, from, to);
      if (
        row.decision === null &&
        sql
          .exec(
            "SELECT 1 FROM league_review WHERE kind = ? AND subject = ? AND field = ? AND decision IS NULL AND id <> ?",
            row.kind,
            subject,
            row.field,
            row.id,
          )
          .toArray().length
      )
        sql.exec("DELETE FROM league_review WHERE id = ?", row.id);
      else
        sql.exec(
          "UPDATE league_review SET game_id = ?, subject = ? WHERE id = ?",
          to,
          subject,
          row.id,
        );
    }
  },
  { tables: ["league_review"] },
);

/** A manual game takes the league game's identity; the league row goes (Merge, 5.6 step 6). */
function merge(sql: Sql, leagueGame: GameRow, manual: GameRow, now: number) {
  touchPosts(sql, leagueGame.id, true);
  sql.exec(
    "UPDATE posts SET active = 0 WHERE module = 'team' AND (substr(id, 1, length(?1)) = ?1 OR substr(id, 1, length(?2)) = ?2)",
    `game:${leagueGame.id}:`,
    `ca:${leagueGame.id}:`,
  );
  moveDependents(sql, leagueGame.id, manual.id, now);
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
  set.time_by = "league";
  set.rink_by = leagueGame.rink ? "league" : manual.rink_by;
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

const scoresOf = ({ league, yours }: Detail) => {
  const [theirs, ours] = [league, yours] as {
    for?: number;
    against?: number;
  }[];
  return `${theirs?.for}-${theirs?.against}-${ours?.for}-${ours?.against}`;
};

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
  /** The `seenAt` of the question the person answered: an answer to one that has since changed does nothing. */
  seenAt?: number,
  /** The two scores a button named, theirs then ours: a row rewritten since is not decided by it. */
  shown?: string,
): ReviewRow {
  const row = sql
    .exec<ReviewRow>("SELECT * FROM league_review WHERE id = ?", id)
    .toArray()[0];
  if (!row) throw new InputError("Change not found.");
  // Suspension rows are decided with the suspension (`susp-review`, design 18.6).
  if (row.kind === "suspension")
    throw new InputError("That change can't be decided here.");
  allowDecision(who, row, row.team_id);
  if (row.decision) throw new InputError(CHANGE_DECIDED);
  const detail = JSON.parse(row.detail) as Detail;
  // An answer says what it saw: a question about a source's value is rewritten when that value changes.
  if (
    ((detail.source !== undefined || seenAt !== undefined) &&
      detail.seenAt !== seenAt) ||
    staleRoom(sql, row, detail) ||
    (shown !== undefined && shown !== scoresOf(detail))
  )
    throw new InputError("That changed. Look again.");
  if (decision === "apply") {
    if (row.kind === "edited" && detail.source === "rink") {
      takeRinkField(
        sql,
        gameOf(sql, row.game_id),
        row.field as Field,
        detail.value as string | number,
        now,
        who.actorId,
      );
    } else if (row.kind === "edited") {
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
        throw new InputError(CHOOSE_GAME, "target");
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
  // One value was taken for the field, so the other source's question about it is over.
  if (
    decision === "apply" &&
    row.kind === "edited" &&
    detail.source !== undefined &&
    row.game_id
  )
    sql.exec(
      "UPDATE league_review SET decision = 'closed', decided_by = ?, decided_at = ?, updated_at = ? WHERE kind = 'edited' AND game_id = ? AND field = ? AND id <> ? AND decision IS NULL AND json_extract(detail, '$.source') IS NOT NULL",
      who.actorId,
      now,
      now,
      row.game_id,
      row.field,
      row.id,
    );
  const kept =
    decision === "keep"
      ? JSON.stringify({ ...detail, kept: detail.key ?? detail.league })
      : row.detail;
  sql.exec(
    "UPDATE league_review SET decision = ?, decided_by = ?, decided_at = ?, updated_at = ?, detail = json_set(?, '$.answeredAs', ?) WHERE id = ?",
    decision,
    who.actorId,
    now,
    now,
    kept,
    who.access.manager ? "manager" : "captain",
    id,
  );
  if (row.game_id) {
    // Closing the last sheet difference can make absence conclusive, even when the Captain kept the upload.
    if (row.kind === "sheet" || row.kind === "dressed")
      recountGame(sql, row.game_id, now);
    touchGame(sql, row.game_id);
  }
  return sql
    .exec<ReviewRow>("SELECT * FROM league_review WHERE id = ?", id)
    .toArray()[0] as ReviewRow;
}

// Planning (design 5.5). Times are seconds; when each need is due is plan.ts, and league days and hours are in the link's zone.

/** What planning may use: the effective fetch scope and the page kinds robots.txt disallows. */
export type PlanGate = { scope: Scope; disallowed: readonly string[] };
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
  page?: string;
  round?: string;
  /** suspensions: the page of the list, from 1, and the newest Date stored when the run began. */
  pageNumber?: number;
  newest?: string;
  /** rules-file: the file the league's current rules were read from. */
  url?: string;
  /** division-stats: the league's label for the division, the week (the Monday's date) and whether the job is a later page of the read. */
  divisionRef?: string;
  week?: string;
  next?: true;
  /** division-stats: the id of the division's standings page, once the first page has named it. */
  standingsRef?: string;
};
/** Consecutive failures after which a job is failed until a person or the daily retry asks again. */
export const FAILED_AFTER = 5;
/** The failure streak of a logo or preview job: its own, so another file's failures never count against it. */
export const jobStreakKey = (id: string) => `league-fail:job:${id}`;
export const triedKey = (id: string) => `league-logo-try:${id}`;
/** A team's Sync Now count for the day. */
export const syncNowKey = (teamId: string) => `league-sync-now:${teamId}`;

/**
 * Gives a failed logo job one more attempt, at most one league day, whether the planner or
 * Try again asks: a file that keeps failing is requested once a day after its five tries, not
 * five times every cycle. False when today's attempt was already used or the job is not failed.
 */
export function reviveLogo(core: Core, id: string, now: number): boolean {
  const owner = core.storage.sql
    .exec<{ team_id: string | null; provider: string | null }>(
      "SELECT team_id, json_extract(payload, '$.provider') AS provider FROM league_jobs WHERE id = ?",
      id,
    )
    .toArray()[0];
  const day = leagueDate(
    now,
    teamZone(core.storage.sql, owner?.team_id, owner?.provider ?? ""),
  );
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
  retireLeagueJobs(core);
  if (gate.scope === "off") return;
  const sql = core.storage.sql;
  const links = activeLinks(core, teamId);
  const planning = planner(core, now, gate, (id) => reviveLogo(core, id, now));
  const backfill = sheetBackfill(planning);
  for (const link of links) {
    // What each need takes and when it is due: plan.ts and the link's source. Then its game sheets, and last the league's suspensions list.
    const source = leagueSource(link.provider);
    if (!source || !planLink(planning, link, source)) continue;
    planSheets(planning, link, source, backfill);
  }
  const leagues = autoLeagues(core);
  planSuspensions(core, planning, leagues);
  planRulesFile(planning, leagues);
  planDivisions(core, planning);
  const { wanted } = planning;
  // Remove future jobs the plan dropped. An automatic sheet round may already be due when the game moves.
  const teams = new Set(links.map((link) => link.team_id));
  for (const row of sql
    .exec<{ id: string; team_id: string | null }>(
      `SELECT id, team_id FROM league_jobs WHERE state = 'due' AND attempts = 0 AND id NOT LIKE 'sync:%' AND
        (due_at > ? OR (kind = 'game-sheet' AND json_extract(payload, '$.round') GLOB 'h[0-9]*'
          AND EXISTS (SELECT 1 FROM games g WHERE g.id = json_extract(payload, '$.gameId')
            AND g.ends_at + 3600 * CAST(substr(json_extract(payload, '$.round'), 2) AS INTEGER) <> due_at)))`,
      now,
    )
    .toArray())
    if (
      (teamId ? row.team_id === teamId : true) &&
      (!row.team_id || !teams.has(row.team_id) || !wanted.has(row.id))
    )
      sql.exec("DELETE FROM league_jobs WHERE id = ?", row.id);
}
