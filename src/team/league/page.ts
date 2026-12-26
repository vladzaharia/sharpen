import { answeredBy, LEAGUE_UNREADABLE } from "../../copy";
import type { Core } from "../../core/module";
import { accountNames } from "../../people/facts";
import { toldBy } from "../games";
import { leagueSeasons, seasonName } from "../season";
import { ACTIVE_FROM, activeWhere, teamZone } from "./active";
import { providerHost } from "./alerts";
import type { FeedStatus } from "./feed";
import { HIDDEN_PLAYER, hiddenSql, hiddenText } from "./hidden";
import { effectiveScope, syncOpensAt } from "./jobs";
import { featuresOf, offers, sourceCapabilities, teamOffers } from "./offer";

const DAY = 24 * 60 * 60;
const RUNS = 50;
const REVIEWS = 200;
/** The kinds a manager decides on the League page; the others belong to their own pages. */
const HELD_KINDS = ["edited", "result", "missing", "adopt", "roster_removed"];
const heldWhere = `r.decision IS NULL AND r.kind IN (${HELD_KINDS.map(() => "?").join(",")})`;

/** The most decisions already taken that the page lists. */
const DECIDED = 50;
/** `decided_by` of an answer the system gave by itself. */
const SHARPEN_ACTOR = "Sharpen";

/**
 * The latest decisions on the League page's own kinds (never a suspension): what was chosen, when,
 * and the name of who chose. Only named fields leave: not the stored detail, not an account id.
 */
function decidedRows(sql: Pick<SqlStorage, "exec">) {
  const rows = sql
    .exec<{
      id: string;
      kind: string;
      field: string;
      detail: string;
      decision: "apply" | "keep";
      decided_by: string;
      decided_at: number;
      team: string | null;
      opponent: string | null;
      starts_at: number | null;
      player: string | null;
    }>(
      `SELECT r.id, r.kind, r.field, r.detail, r.decision, r.decided_by, r.decided_at, t.name AS team, g.opponent, g.starts_at,
         (SELECT CASE WHEN ${hiddenSql(sql, "p.provider", "p.league_ref", "p.player_ref")} THEN '${HIDDEN_PLAYER}' ELSE p.name END
            FROM league_players p WHERE r.player_ref IS NOT NULL AND p.player_ref = r.player_ref LIMIT 1) AS player
       FROM league_review r LEFT JOIN games g ON g.id = r.game_id LEFT JOIN teams t ON t.id = r.team_id
       WHERE r.decision IN ('apply','keep') AND r.decided_by IS NOT NULL AND r.kind IN (${HELD_KINDS.map(() => "?").join(",")})
       ORDER BY r.decided_at DESC, r.rowid DESC LIMIT ${DECIDED}`,
      ...HELD_KINDS,
    )
    .toArray();
  const names = accountNames(
    sql as SqlStorage,
    rows.map((row) => row.decided_by),
  );
  const scrub = hiddenText(sql);
  return rows.map((row) => {
    const detail = JSON.parse(row.detail) as {
      league?: unknown;
      yours?: unknown;
      key?: unknown;
      source?: string;
      answeredAs?: string;
    };
    const chosen = scrub(
      row.decision === "apply" ? detail.league : detail.yours,
    );
    const score = chosen as { for?: unknown; against?: unknown } | null;
    const offered = Number(detail.key);
    return {
      id: row.id,
      kind: row.kind,
      field: row.field,
      team: row.team,
      opponent: row.opponent,
      player: row.player,
      rink: detail.source === "rink",
      decision: row.decision,
      /** The game's time, or the offered one when it was taken. */
      startsAt:
        row.field === "time" &&
        row.decision === "apply" &&
        Number.isSafeInteger(offered)
          ? offered
          : row.starts_at,
      /** The score or the word that stands; a time is in `startsAt`. */
      value:
        row.kind === "result"
          ? typeof score?.for === "number" && typeof score.against === "number"
            ? `${score.for}–${score.against}`
            : null
          : row.kind === "edited" &&
              row.field !== "time" &&
              typeof chosen === "string"
            ? chosen
            : null,
      by:
        row.decided_by === SHARPEN_ACTOR
          ? SHARPEN_ACTOR
          : (names.get(row.decided_by) ?? answeredBy(detail.answeredAs)),
      at: row.decided_at,
    };
  });
}

/** Count all pending decisions, including any beyond the first page. */
export function heldCount(sql: Pick<SqlStorage, "exec">) {
  return sql
    .exec<{ total: number }>(
      `SELECT COUNT(*) AS total FROM league_review r WHERE ${heldWhere}`,
      ...HELD_KINDS,
    )
    .one().total;
}

type Held = string | string[] | Record<string, string | number | null>;
export type LeagueNotice = { tone: "warning" | "error"; text: string };

type TeamRow = {
  id: string;
  name: string;
  logo_emoji_id: string | null;
  provider: string;
  season_ref: string;
  league_team: string | null;
  season: string | null;
  season_first: number | null;
  sync: string;
  last_sync: number | null;
  failed: number;
  retry_at: number | null;
  upcoming: number;
};

/** Every state the page shows is read here; the feed's counts come in as `status`, read before. */
export function leagueView(
  core: Core,
  status: FeedStatus | null,
  admin: boolean,
  now: number,
) {
  const sql = core.storage.sql;
  const settings = core.storage.kv.get<{ team?: { fetchScope?: string } }>(
    "settings",
  );
  const own = settings?.team?.fetchScope ?? "full";
  const globalScope = core.league?.fetch ?? "off";
  const effective = effectiveScope(core, globalScope);
  const rows = sql
    .exec<TeamRow>(
      `SELECT t.id, t.name, t.logo_emoji_id, l.provider, l.season_ref, l.sync,
         (SELECT name FROM league_teams x WHERE x.provider = l.provider AND x.league_ref = l.league_ref AND x.season_ref = l.season_ref AND x.league_team_ref = l.league_team_ref) AS league_team,
         (SELECT COALESCE(NULLIF(TRIM(name), ''), source_name) FROM league_seasons s WHERE s.provider = l.provider AND s.league_ref = l.league_ref AND s.season_ref = l.season_ref) AS season,
         (SELECT first_game_at FROM league_seasons s WHERE s.provider = l.provider AND s.league_ref = l.league_ref AND s.season_ref = l.season_ref) AS season_first,
         (SELECT MAX(at) FROM league_sync_log g WHERE g.team_id = t.id AND g.outcome = 'applied') AS last_sync,
         EXISTS (SELECT 1 FROM league_jobs j WHERE j.team_id = t.id AND j.state = 'failed' AND j.kind != 'season-probe') AS failed,
         (SELECT MIN(due_at) FROM league_jobs j WHERE j.team_id = t.id AND j.state = 'due' AND j.attempts > 0) AS retry_at,
         EXISTS (SELECT 1 FROM games g WHERE g.team_id = t.id AND g.status = 'scheduled' AND g.starts_at BETWEEN ? AND ?) AS upcoming
       FROM ${ACTIVE_FROM} JOIN teams t ON t.id = l.team_id
       WHERE t.archived_at IS NULL AND ${activeWhere(core.env)}
         AND l.confirmed_at = (SELECT MAX(confirmed_at) FROM available_league_links m WHERE m.team_id = t.id AND m.provider = l.provider AND m.conflict IS NULL)
       ORDER BY t.name COLLATE NOCASE`,
      now,
      now + 14 * DAY,
    )
    .toArray();
  const teams = rows.map((row) => ({
    id: row.id,
    name: row.name,
    logo_emoji_id: row.logo_emoji_id,
    canSync: sourceCapabilities(row.provider).includes("schedule"),
    leagueTeam: row.league_team,
    season:
      row.season === null
        ? null
        : seasonName({
            provider: row.provider,
            name: row.season,
            first_game_at: row.season_first,
            season_ref: row.season_ref,
          }),
    lastSync: row.last_sync,
    /** Seconds when Sync Now opens again, or null while it is open. */
    syncOpensAt:
      Math.ceil((syncOpensAt(core, row.id, now * 1000) ?? 0) / 1000) || null,
    problem: row.failed
      ? { kind: "failed" as const }
      : row.retry_at !== null
        ? { kind: "retrying" as const, at: row.retry_at }
        : effective !== "off" &&
            row.sync === "auto" &&
            row.upcoming &&
            row.last_sync !== null &&
            row.last_sync < now - 2 * DAY
          ? { kind: "stale" as const }
          : null,
  }));
  const names = new Map(rows.map((row) => [row.id, row.name]));
  const scrub = hiddenText(sql);
  const held = sql
    .exec<{
      id: string;
      kind: string;
      team_id: string | null;
      field: string;
      detail: string;
      created_at: number;
      opponent: string | null;
      starts_at: number | null;
      provider: string | null;
      player: string | null;
      game_id: string | null;
    }>(
      `SELECT r.id, r.kind, r.team_id, r.field, r.detail, r.created_at, g.id AS game_id, g.opponent, g.starts_at, g.provider,
         (SELECT CASE WHEN ${hiddenSql(sql, "p.provider", "p.league_ref", "p.player_ref")} THEN '${HIDDEN_PLAYER}' ELSE p.name END
            FROM league_players p WHERE r.player_ref IS NOT NULL AND p.player_ref = r.player_ref LIMIT 1) AS player
       FROM league_review r LEFT JOIN games g ON g.id = r.game_id
       WHERE ${heldWhere}
       ORDER BY r.created_at, r.id LIMIT ${REVIEWS}`,
      ...HELD_KINDS,
    )
    .toArray()
    .map((row) => {
      const detail = JSON.parse(row.detail) as {
        league: Held;
        yours: Held;
        source?: "league" | "rink";
        seenAt?: number;
        key?: string;
      };
      // Modern time reviews carry the exact offered instant, including across a clock change.
      const offered =
        row.field === "time" && detail.key ? Number(detail.key) : null;
      const leagueAt = Number.isSafeInteger(offered) ? offered : null;
      const candidates =
        row.kind === "adopt" && Array.isArray(detail.yours)
          ? detail.yours.flatMap((id) => {
              const game = sql
                .exec<{ starts_at: number; opponent: string }>(
                  "SELECT starts_at, opponent FROM games WHERE id = ?",
                  id,
                )
                .toArray()[0];
              return game
                ? [{ id, startsAt: game.starts_at, opponent: game.opponent }]
                : [];
            })
          : [];
      // Taking the league's side is a game change: the game's own rule says who hears.
      const by =
        row.game_id && !["result", "adopt", "roster_removed"].includes(row.kind)
          ? toldBy(sql, row.game_id, now, {
              // A time held without its instant still moves the game to one to come.
              startsAt:
                row.field === "time"
                  ? (leagueAt ?? Math.max(row.starts_at ?? 0, now) + 1)
                  : undefined,
              status:
                row.kind === "missing"
                  ? "cancelled"
                  : row.field === "status"
                    ? String(detail.league)
                    : undefined,
            })
          : null;
      return {
        tells: by,
        id: row.id,
        kind: row.kind,
        candidates,
        team: row.team_id ? (names.get(row.team_id) ?? null) : null,
        field: row.field,
        opponent: row.opponent,
        startsAt: row.starts_at,
        leagueAt,
        sourceZone:
          row.field === "time" && (leagueAt === null || row.starts_at === null)
            ? teamZone(sql, row.team_id, row.provider ?? "")
            : null,
        player: row.player,
        league: scrub(detail.league),
        yours: scrub(detail.yours),
        /** Which source the difference came from; a held change of an older kind has none. */
        source: detail.source ?? null,
        seenAt: detail.seenAt ?? null,
      };
    });
  const runs = sql
    .exec<{
      at: number;
      team_id: string | null;
      kind: string;
      outcome: string;
      detail: string;
      requested_by: string | null;
    }>(
      `SELECT g.at, g.team_id, g.kind, g.outcome, g.detail, j.requested_by
       FROM league_sync_log g LEFT JOIN league_jobs j ON j.id = g.job_id
       ORDER BY g.id DESC LIMIT ?`,
      RUNS,
    )
    .toArray()
    .map((row) => {
      const detail = JSON.parse(row.detail) as {
        inserted?: number;
        changed?: number;
        adopted?: number;
        held?: number;
      };
      return {
        at: row.at,
        team: row.team_id ? (names.get(row.team_id) ?? null) : null,
        trigger:
          row.kind === "upload"
            ? "Upload"
            : row.requested_by
              ? "Sync now"
              : "Automatic",
        outcome: row.outcome,
        changes:
          (detail.inserted ?? 0) +
          (detail.changed ?? 0) +
          (detail.adopted ?? 0),
        held: detail.held ?? 0,
      };
    });
  const notices: LeagueNotice[] = [];
  if (globalScope === "off")
    notices.push({
      tone: "warning",
      text: "League updates are off",
    });
  if (
    status?.hold?.reason === "refused" ||
    status?.disallowed.length ||
    status?.paused
  )
    notices.push({ tone: "error", text: LEAGUE_UNREADABLE });
  const sources = teamOffers(core);
  const uploadTeams = sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM teams WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE",
    )
    .toArray()
    .flatMap((team) => {
      const source = sources.get(team.id);
      // Teams without a source can upload either kind. A linked source
      // accepts only the file types allowed by the import transaction.
      const schedule = !source || offers(source, "schedule");
      const roster = !source || offers(source, "roster");
      return schedule || roster ? [{ ...team, schedule, roster }] : [];
    });
  const { seasons, newSeason, deletedSeasons } = leagueSeasons(sql, admin);
  const provider = rows[0]?.provider ?? null;
  return {
    now,
    connection: {
      host: provider ? providerHost(provider) : null,
      scope: own,
      global: globalScope,
      effective,
      admin,
    },
    requests: status
      ? {
          server: { sent: status.server.sent, budget: status.server.budget },
          all: { sent: status.all.sent, budget: status.all.budget },
        }
      : null,
    notices,
    features: featuresOf(sources.values()),
    paused: Boolean(status?.paused),
    teams,
    uploadTeams,
    held,
    heldTotal: held.length < REVIEWS ? held.length : heldCount(sql),
    decided: decidedRows(sql),
    runs,
    seasons,
    deletedSeasons,
    newSeason,
  };
}

export type LeagueView = ReturnType<typeof leagueView>;
