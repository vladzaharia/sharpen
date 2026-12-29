import { Temporal } from "@js-temporal/polyfill";
import {
  CHOOSE_GAME,
  LEAGUE_NOT_FOLLOWING,
  LEAGUE_NOT_OFFERED,
  LEAGUE_UNREADABLE,
} from "../../copy";
import { clock } from "../../core/game-clock";
import type { Core } from "../../core/module";
import { InputError } from "../../errors";
import { applySuspensions } from "../discipline";
import type { Who } from "../games";
import type { SeasonRow } from "../season";
import { markSeasonDirty } from "../smartmatch/store";
import {
  ACTIVE_FROM,
  activeLinks,
  activeSources,
  activeWhere,
  fetchChoiceOpen,
  seasonRemoved,
  teamSource,
  teamZone,
} from "./active";
import {
  raiseSyncFailed,
  resolveSyncAlerts,
  syncStoppedAlerts,
} from "./alerts";
import {
  applyDirectoryLogos,
  directoryData,
  directoryResponse,
  directoryWake,
  requestDirectory,
} from "./directory";
import {
  applyDivision,
  divisionJobKey,
  dropMissingStandings,
  finishDivisionRead,
  seasonOpen,
  startsMissing,
} from "./division";
import { type FeedStatus, type LeagueFeed, leagueDay } from "./feed";
import { linkHash, linkKeys, linkServers } from "./link-secret";
import { offers, teamOffers } from "./offer";
import { autoPlanned, stagedMissing } from "./plan";
import {
  type FeedRequest,
  type FeedResponse,
  LINK_FAILURE_FINAL,
  type LinkFailure,
  type Scope,
  type SyncBatch,
} from "./provider";
import { retired } from "./retire";
import { rulesFileResponse } from "./rules-file";
import { sheetGame, sheetResponse, uploadSheet } from "./sheet";
import {
  type JobSpec,
  jobId,
  type LeagueSource,
  leagueSource,
  type ParseCtx,
  type SourceJob,
  stageKey,
} from "./source";
import { LEAGUE_SOURCE_IDS, sourceOf } from "./sources";
import {
  forgetDue,
  KEPT_DONE,
  LEAGUE_WIDE,
  queueForget,
  settleFeed,
} from "./stop";
import { readStoredLink } from "./stored-link";
import {
  type ApplyResult,
  applyBatch,
  FAILED_AFTER,
  type JobPayload,
  jobStreakKey,
  type PlanGate,
  planJobs,
  syncNowKey as syncKey,
  triedKey,
} from "./sync";
import { uploadProvider } from "./upload";
import {
  confirmedMoves,
  plural,
  uploadForTeam,
  uploadSummary,
} from "./upload-team";

/** Running the planned league jobs (design 5.3, 5.5): send what is due through `LeagueFeed`, apply what it delivers, Sync Now and uploads. */

/** The Workshop's way to `LeagueFeed`; absent where a hook runs without it. */
export type LeaguePort = {
  guildId: string;
  /** `LEAGUE_FETCH`, the global kill switch. */
  fetch: string;
  feed(
    provider: string,
  ): Pick<
    LeagueFeed,
    "request" | "reserve" | "scope" | "status" | "image" | "forget"
  >;
};

type JobRow = {
  id: string;
  team_id: string | null;
  kind: string;
  payload: string;
  due_at: number;
  cls: number;
  state: string;
  request_key: string | null;
  attempts: number;
};
/** What the last tick learned from the feed, for the league hook and wake(), which cannot ask. */
type PlanState = PlanGate & { day: string };

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const RETRY_BASE = 5 * MINUTE;
const RETRY_CAP = 6 * HOUR;
/** A request the feed has not answered in this long is asked for again; the feed keeps one per page, so this never adds a fetch. */
const RE_REQUEST = HOUR;
/** The same for a past game's sheet, which is read in the quiet. */
const BACKFILL_WAIT = DAY;
const PRUNE_AFTER = 30 * DAY;
/** A division read is tried this often in all: once, and once more a day later. */
const DIVISION_ATTEMPTS = 2;
const GONE = "season gone";
const DISPATCH_BATCH = 20;
const SYNC_COOLDOWN = 15 * MINUTE;
const SYNC_PER_DAY = 6;
const UPLOAD_GAMES = 500;
const UPLOAD_PLAYERS = 100;
const SCOPES: Scope[] = ["off", "schedule", "full"];
const PLAN_KEY = "league-plan";
const RESERVE_KEY = "league-reserve";
const REPLAN_KEY = "league-replan";

/** The fetch scope changed: the next tick tells the feed, even from Off. */
export function requestReplan(core: Core, now = Math.floor(Date.now() / 1000)) {
  core.storage.kv.put(REPLAN_KEY, now);
}

export const SYNC_PAUSED = LEAGUE_UNREADABLE;

const seconds = () => Math.floor(Date.now() / 1000);
const payloadOf = (row: JobRow) => JSON.parse(row.payload) as JobPayload;
/** The page a stored job reads, as its source names it; a job of no source reads its own kind. */
const pageOf = (row: JobRow) => {
  const payload = payloadOf(row);
  return (
    leagueSource(payload.provider)?.pageOf({ kind: row.kind, payload }) ?? {
      page: row.kind,
      leagueWide: false,
    }
  );
};
const lower = (a: Scope, b: Scope) =>
  SCOPES[Math.min(SCOPES.indexOf(a), SCOPES.indexOf(b))] as Scope;

/** The lower of the server's `settings.team.fetchScope` (default full) and `LEAGUE_FETCH` (5.1). */
export function effectiveScope(core: Core, fetch: string): Scope {
  const global = (SCOPES as string[]).includes(fetch)
    ? (fetch as Scope)
    : "off";
  const stored = core.storage.kv.get<{ team?: { fetchScope?: string } }>(
    "settings",
  )?.team?.fetchScope;
  // A server's choice only means something while a team follows a source that has one to make.
  const own =
    (SCOPES as string[]).includes(stored ?? "") &&
    (stored === "off" || fetchChoiceOpen(core))
      ? (stored as Scope)
      : "full";
  return lower(own, global);
}

const planState = (core: Core) => core.storage.kv.get<PlanState>(PLAN_KEY);

function log(
  core: Core,
  row: JobRow,
  outcome: string,
  detail: Record<string, unknown>,
  now: number,
) {
  core.storage.sql.exec(
    "INSERT INTO league_sync_log (job_id, team_id, kind, outcome, detail, at) VALUES (?, ?, ?, ?, ?, ?)",
    row.id,
    row.team_id,
    row.kind,
    outcome,
    JSON.stringify(detail),
    now,
  );
  core.storage.sql.exec(
    "DELETE FROM league_sync_log WHERE id <= (SELECT id FROM league_sync_log ORDER BY id DESC LIMIT 1 OFFSET 500)",
  );
}

/** Settles a job that may not be sent: outside the scope, disallowed by robots.txt or shed by the budget. Never a failure. */
function skip(core: Core, row: JobRow, reason: string, now: number) {
  core.storage.sql.exec(
    "UPDATE league_jobs SET state = 'skipped', last_error = ?, updated_at = ? WHERE id = ?",
    reason,
    now,
    row.id,
  );
  log(core, row, "skipped", { reason }, now);
}

/** Consecutive failures of one team, season and page, shared by that page's jobs from day to day (5.5), so a page that fails for good is not tried five times again by every new job. */
const streakKey = (row: JobRow) => {
  // A logo or preview is one file or game: its failures are its own, never the team's.
  if (row.kind === "logo" || row.kind === "preview")
    return jobStreakKey(row.id);
  const payload = payloadOf(row);
  // A probe asks for a season that may not exist yet: its misses never stop the team's own page.
  if (row.kind === "season-probe")
    return `league-fail:${row.team_id}:${payload.seasonRef}+${payload.probe ?? 1}:probe`;
  // A game sheet page fails per game: one page that never parses does not stop the team's other games.
  const game =
    row.kind === "game-sheet" || row.kind === "sheet-backfill"
      ? `:${payload.gameId}`
      : "";
  return `league-fail:${row.team_id}:${payload.seasonRef}:${pageOf(row).page}${game}`;
};
const streakOf = (core: Core, row: JobRow) =>
  core.storage.kv.get<number>(streakKey(row)) ?? 0;

/** After marking the season deleted, leave shared requests with their remaining owners. */
export function stopSeasonJobs(
  core: Core,
  season: SeasonRow,
  games: { id: string; game_ref: string | null }[],
  teams: { id: string }[],
) {
  const { sql, kv } = core.storage;
  const { provider, league_ref: league, season_ref: ref } = season;
  const remaining = activeLinks(core).filter(
    (link) => link.provider === provider,
  );
  const heir = remaining.find(
    (link) => link.league_ref === league && link.sync === "auto",
  );
  const idle = !remaining.length && Boolean(sourceOf(provider));
  const ids = new Set(games.map((game) => game.id));
  const sent = new Set<string>();
  for (const job of sql
    .exec<JobRow>(
      "SELECT * FROM league_jobs WHERE state <> 'done' AND json_extract(payload,'$.provider')=? AND json_extract(payload,'$.leagueRef')=?",
      provider,
      league,
    )
    .toArray()) {
    const p = payloadOf(job);
    const probe =
      job.kind === "season-probe" &&
      leagueSource(provider)?.seasons?.target?.(p.seasonRef, p.probe ?? 1) ===
        ref;
    if (p.seasonRef !== ref && !ids.has(p.gameId ?? "") && !probe) continue;
    if (heir && LEAGUE_WIDE.includes(job.kind)) {
      sql.exec(
        "UPDATE league_jobs SET team_id=?, payload=? WHERE id=?",
        heir.team_id,
        JSON.stringify({ ...p, seasonRef: heir.season_ref }),
        job.id,
      );
      continue;
    }
    sql.exec("DELETE FROM league_jobs WHERE id=?", job.id);
    kv.delete(streakKey(job));
    kv.delete(triedKey(job.id));
    if (job.kind === "suspensions") kv.delete(listedKey(p));
    if (job.request_key && job.state === "waiting") sent.add(job.request_key);
  }
  for (const game of games) {
    if (!game.game_ref) continue;
    const key = stageKey(provider, league, game.game_ref);
    if (
      key &&
      !sql
        .exec(
          "SELECT 1 FROM games WHERE provider=? AND league_ref=? AND game_ref=? AND season_ref IS NOT ? LIMIT 1",
          provider,
          league,
          game.game_ref,
          ref,
        )
        .toArray().length
    )
      kv.delete(key);
  }
  for (const { id } of teams)
    if (
      !sql
        .exec(
          "SELECT 1 FROM league_jobs WHERE team_id=? AND state='failed' LIMIT 1",
          id,
        )
        .toArray().length
    )
      resolveSyncAlerts(core, id, idle ? [provider] : []);
  queueForget(
    kv,
    provider,
    [...sent].filter(
      (key) =>
        !sql
          .exec(
            "SELECT 1 FROM league_jobs WHERE state='waiting' AND request_key=? LIMIT 1",
            key,
          )
          .toArray().length,
    ),
    idle,
  );
}

/** Keeps why the last read of a team's calendar link failed with the link, or forgets it (null); never the link itself. */
export function setLinkFailure(
  core: Core,
  teamId: string | null,
  provider: string,
  failure: LinkFailure | null,
) {
  if (!teamId) return;
  const sql = core.storage.sql;
  const stored = sql
    .exec<{ link_json: string | null }>(
      "SELECT link_json FROM team_league_sources WHERE team_id = ? AND source = ? AND secret IS NOT NULL",
      teamId,
      provider,
    )
    .toArray()[0]?.link_json;
  if (!stored) return;
  const link = JSON.parse(stored) as { failure?: LinkFailure };
  if ((link.failure ?? null) === failure) return;
  const { failure: _old, ...rest } = link;
  sql.exec(
    "UPDATE team_league_sources SET link_json = ? WHERE team_id = ? AND source = ?",
    JSON.stringify(failure ? { ...rest, failure } : rest),
    teamId,
    provider,
  );
}

/** Attempts +1 and `due_at = now + min(6 h, 5 min × 2^attempts)`; the fifth failure in a row is final until Sync Now. A `reason` that no new read can cure is final at once. */
function fail(
  core: Core,
  row: JobRow,
  error: string,
  now: number,
  reason?: LinkFailure,
) {
  if (row.kind === "division-stats") {
    // An invisible read: one retry a day later, then it is let go until next week. It never pages the team.
    const attempts = row.attempts + 1;
    const gone = attempts >= DIVISION_ATTEMPTS;
    core.storage.sql.exec(
      "UPDATE league_jobs SET state = ?, attempts = ?, last_error = ?, request_key = NULL, due_at = ?, updated_at = ? WHERE id = ?",
      gone ? "skipped" : "due",
      attempts,
      error,
      gone ? row.due_at : now + DAY,
      now,
      row.id,
    );
    log(core, row, gone ? "skipped" : "retry", { error, attempts }, now);
    return;
  }
  const attempts =
    reason && LINK_FAILURE_FINAL.includes(reason)
      ? FAILED_AFTER
      : streakOf(core, row) + 1;
  core.storage.kv.put(streakKey(row), attempts);
  const failed = attempts >= FAILED_AFTER;
  const provider = payloadOf(row).provider;
  if (failed && leagueSource(provider)?.guard)
    setLinkFailure(core, row.team_id, provider, reason ?? "unreachable");
  core.storage.sql.exec(
    "UPDATE league_jobs SET state = ?, attempts = ?, last_error = ?, request_key = NULL, due_at = ?, updated_at = ? WHERE id = ?",
    failed ? "failed" : "due",
    attempts,
    error,
    failed
      ? row.due_at
      : now + Math.min(RETRY_CAP, RETRY_BASE * 2 ** (attempts - 1)),
    now,
    row.id,
  );
  log(core, row, failed ? "failed" : "retry", { error, attempts }, now);
  // A picture, a probe or a past game's sheet that cannot be fetched never pages the team.
  if (
    failed &&
    row.kind !== "sheet-backfill" &&
    row.kind !== "logo" &&
    row.kind !== "preview" &&
    row.kind !== "season-probe"
  )
    raiseSyncFailed(core, row.team_id, now);
}

/** A stored job as its source reads it. */
const sourceJob = (row: JobRow): SourceJob => ({
  id: row.id,
  kind: row.kind,
  payload: payloadOf(row),
});

/** The one request a job sends, asked of the job's source. */
async function requestFor(
  core: Core,
  row: JobRow,
  scope: Scope,
  guildId: string,
): Promise<FeedRequest | null> {
  const provider = payloadOf(row).provider;
  const source = leagueSource(provider);
  if (!source || row.kind === "upload") return null;
  // A server taken off the operator's allow list stops being read at once; its stored link stays sealed.
  if (source.guard && !linkServers(core.env ?? {}).includes(guildId))
    return null;
  if (row.kind === "logo" && !payloadOf(row).file)
    return source.directory?.request ?? null;
  let stored: Awaited<ReturnType<typeof readStoredLink>> = null;
  const secret = async () => {
    stored = row.team_id
      ? await readStoredLink(core.storage.sql, core.env, row.team_id, provider)
      : null;
    return stored?.url ?? null;
  };
  const linkName = async (url: string) =>
    stored?.url === url && stored.hash
      ? stored.hash
      : linkHash(linkKeys(core.env)?.active, guildId, url);
  return source.request(sourceJob(row), { scope, guildId, secret, linkName });
}

function teamName(core: Core, teamId: string | null): string | undefined {
  if (!teamId) return undefined;
  return core.storage.sql
    .exec<{ name: string }>("SELECT name FROM teams WHERE id = ?", teamId)
    .toArray()[0]?.name;
}

/** What a source's parse reads besides the response: the job's link and its source's staged pages. */
function parseCtx(core: Core, row: JobRow): ParseCtx {
  const payload = payloadOf(row);
  const source = leagueSource(payload.provider);
  return {
    link: {
      teamId: row.team_id ?? "",
      provider: payload.provider,
      leagueRef: payload.leagueRef,
      seasonRef: payload.seasonRef,
      leagueTeamRef: payload.leagueTeamRef,
      zone: teamZone(core.storage.sql, row.team_id, payload.provider),
      ...(source?.guard ? { teamName: teamName(core, row.team_id) } : {}),
    },
    stage: {
      get<T>(gameRef: string) {
        const key = stageKey(payload.provider, payload.leagueRef, gameRef);
        return key ? core.storage.kv.get<T>(key) : undefined;
      },
    },
  };
}

/** Queues the follow-up jobs a response asks for, on the job's team and link; a job already planned is kept. */
function queueNext(core: Core, row: JobRow, next: JobSpec[], now: number) {
  const division = row.kind === "division-stats";
  const week = payloadOf(row).week;
  for (const spec of next)
    core.storage.sql.exec(
      "INSERT OR IGNORE INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'due', ?)",
      // A later page of a division read is named for its division and week, so last week's page never stands in for it.
      division
        ? jobId(
            "division-stats",
            divisionJobKey(payloadOf(row)),
            week,
            spec.part,
          )
        : jobId(spec.kind, spec.key, undefined, spec.part),
      row.team_id,
      spec.kind,
      JSON.stringify({
        ...payloadOf(row),
        ...spec.payload,
        ...(division ? { next: true } : {}),
      }),
      now,
      spec.cls,
      now,
    );
}

/** A response that holds nothing to write: the job is done. */
function settle(
  core: Core,
  row: JobRow,
  detail: Record<string, unknown>,
  now: number,
) {
  core.storage.sql.exec(
    "UPDATE league_jobs SET state = 'done', last_error = NULL, request_key = NULL, updated_at = ? WHERE id = ?",
    now,
    row.id,
  );
  log(core, row, "applied", detail, now);
  core.storage.kv.delete(streakKey(row));
}

/** Parses a 200 with the job's source. */
function parsed(
  core: Core,
  source: LeagueSource,
  row: JobRow,
  response: FeedResponse,
) {
  const ctx = parseCtx(core, row);
  const result = source.parse(sourceJob(row), response, ctx);
  // A link that was read is not failing now.
  if (source.guard) setLinkFailure(core, row.team_id, ctx.link.provider, null);
  // A link a person supplies names its own zone: it is adopted once, on the first read, and read again in that zone
  // before anything is written. A later zone is never taken over a person's choice (design L10b zone rule).
  const zone = result.link?.zone;
  const key = `league-zone-first:${row.team_id}`;
  if (!source.guard || !row.team_id || core.storage.kv.get(key)) return result;
  core.storage.kv.put(key, 1);
  if (!zone || zone === ctx.link.zone) return result;
  core.storage.sql.exec(
    "UPDATE team_league_sources SET zone = ? WHERE team_id = ? AND source = ?",
    zone,
    row.team_id,
    ctx.link.provider,
  );
  return source.parse(sourceJob(row), response, {
    ...ctx,
    link: { ...ctx.link, zone },
  });
}

/** A menu can list hundreds of other seasons. Only label known seasons in this league. */
function rememberSeasonNames(
  sql: Pick<SqlStorage, "exec">,
  { provider, leagueRef }: JobPayload,
  names?: Record<string, string>,
) {
  if (!names || !Object.keys(names).length) return;
  for (const row of sql
    .exec<{ season_ref: string; source_name: string }>(
      "SELECT season_ref, source_name FROM league_seasons WHERE provider = ? AND league_ref = ? AND removed_at IS NULL",
      provider,
      leagueRef,
    )
    .toArray()) {
    const name = names[row.season_ref];
    if (typeof name === "string" && name && name !== row.source_name)
      sql.exec(
        "UPDATE league_seasons SET source_name = ? WHERE provider = ? AND league_ref = ? AND season_ref = ?",
        name,
        provider,
        leagueRef,
        row.season_ref,
      );
  }
}

/**
 * The league hook: one response for every job of this server waiting on that
 * page. A job applies it only while it is `waiting` with that request key, so
 * a duplicate or late delivery is a no-op; the next jobs are planned in the
 * same transaction.
 */
export function leagueJobResponse(
  core: Core,
  first: string,
  response: FeedResponse,
  now = seconds(),
): void {
  // The feed coalesces a directory refresh and a logo lookup under the same key.
  let directory = first.startsWith("directory:")
    ? directoryResponse(core, first, response, now * 1000)
    : undefined;
  if (first.startsWith("directory:") && !directory) return;
  const sql = core.storage.sql;
  const rows = sql
    .exec<JobRow>(
      "SELECT * FROM league_jobs WHERE state = 'waiting' AND request_key = ? ORDER BY id = ? DESC, id",
      response.key,
      first,
    )
    .toArray();
  for (const row of rows) {
    // Another ask for the page may be handed an older copy. The round waits for its own.
    if (response.fetchedAt < (notBefore(row) ?? 0)) continue;
    if (response.reason && leagueSource(payloadOf(row).provider)?.guard) {
      // A link a person supplies could not be read: the reason is kept with the link, and one that no new read can cure is final.
      fail(core, row, `calendar ${response.reason}`, now, response.reason);
      continue;
    }
    if (response.refused || response.status === 0) {
      skip(core, row, response.refused ?? "not sent", now);
      continue;
    }
    const source = leagueSource(payloadOf(row).provider);
    if (!source) {
      skip(core, row, "no source", now);
      continue;
    }
    if (
      row.kind === "logo" &&
      !payloadOf(row).file &&
      source.directory &&
      response.status === 200
    ) {
      if (!directory) {
        const waiting = directoryData(core, source.id).waiting;
        if (waiting)
          directory = directoryResponse(core, waiting, response, now * 1000);
        if (!directory) {
          directory = source.directory.parse(response.body);
          applyDirectoryLogos(core, source.id, directory, now);
        }
      }
      if (directory.length) settle(core, row, {}, now);
      else fail(core, row, "incomplete", now);
      continue;
    }
    if (row.kind === "division-stats" && [404, 410].includes(response.status)) {
      const payload = payloadOf(row);
      if (!payload.leagueTeamRef) dropMissingStandings(sql, payload);
      skip(core, row, `division page missing (status ${response.status})`, now);
      continue;
    }
    const error = [404, 410].includes(response.status)
      ? source.notFound(sourceJob(row))
      : null;
    if (error !== null) {
      // The source says the page is missing for good: settled, not a failure.
      sql.exec(
        "UPDATE league_jobs SET state = 'done', last_error = ?, request_key = NULL, updated_at = ? WHERE id = ?",
        error,
        now,
        row.id,
      );
      log(core, row, "applied", { error }, now);
      continue;
    }
    if (
      (row.kind === "game-sheet" || row.kind === "sheet-backfill") &&
      [200, 404, 410].includes(response.status)
    ) {
      // A sheet not published yet settles the job; a later re-check asks again (5.7).
      try {
        // Its own savepoint: a sheet that cannot be applied leaves nothing half written.
        const error = core.storage.transactionSync(() =>
          sheetResponse(core, row.kind, payloadOf(row), response, now),
        );
        sql.exec(
          "UPDATE league_jobs SET state = 'done', last_error = ?, request_key = NULL, updated_at = ? WHERE id = ?",
          error,
          now,
          row.id,
        );
        log(core, row, "applied", error ? { error } : {}, now);
        core.storage.kv.delete(streakKey(row));
      } catch (error) {
        fail(
          core,
          row,
          error instanceof Error ? error.message : String(error),
          now,
        );
      }
      continue;
    }
    if (row.kind === "suspensions" && response.status === 200) {
      try {
        const { batch, next, link, seasonNames } = parsed(
          core,
          source,
          row,
          response,
        );
        if (next?.length) queueNext(core, row, next, now);
        if (!batch) {
          settle(core, row, link ? { link } : {}, now);
          continue;
        }
        const error = core.storage.transactionSync(() => {
          const failure = suspensionsResponse(core, row, batch, now);
          if (!failure && batch.coverage.complete)
            rememberSeasonNames(sql, payloadOf(row), seasonNames);
          return failure;
        });
        if (error) {
          fail(core, row, error, now);
          continue;
        }
        sql.exec(
          "UPDATE league_jobs SET state = 'done', last_error = NULL, request_key = NULL, updated_at = ? WHERE id = ?",
          now,
          row.id,
        );
        core.storage.kv.delete(streakKey(row));
      } catch (error) {
        fail(
          core,
          row,
          error instanceof Error ? error.message : String(error),
          now,
        );
      }
      continue;
    }
    if (row.kind === "rules-file" && [200, 304].includes(response.status)) {
      try {
        const payload = payloadOf(row);
        const { changed } = core.storage.transactionSync(() =>
          rulesFileResponse(
            core,
            payload.provider,
            payload.leagueRef,
            response,
          ),
        );
        settle(core, row, { changed }, now);
      } catch (error) {
        fail(
          core,
          row,
          error instanceof Error ? error.message : String(error),
          now,
        );
      }
      continue;
    }
    if (row.kind === "division-stats" && response.status === 200) {
      try {
        const { batch, next, seasonNames } = parsed(
          core,
          source,
          row,
          response,
        );
        // A page that did not parse whole stores nothing and is tried once more a day later.
        const error = core.storage.transactionSync(() => {
          if (!seasonOpen(sql, payloadOf(row))) return GONE;
          if (!batch) return "no division";
          if (!batch.division) return "no division";
          if (!batch.coverage.complete)
            return batch.warnings[0] ?? "incomplete";
          const stored = applyDivision(
            sql,
            payloadOf(row),
            batch.division,
            now,
          );
          if (stored) return stored;
          rememberSeasonNames(sql, payloadOf(row), seasonNames);
          if (next?.length) queueNext(core, row, next, now);
          settle(core, row, {}, now);
          if (finishDivisionRead(sql, payloadOf(row), now))
            markSeasonDirty(sql, payloadOf(row), now);
          return null;
        });
        if (error === GONE) {
          skip(core, row, "season gone", now);
          continue;
        }
        if (error) {
          fail(core, row, error, now);
          continue;
        }
      } catch (error) {
        fail(
          core,
          row,
          error instanceof Error ? error.message : String(error),
          now,
        );
      }
      continue;
    }
    if (
      response.status !== 200 &&
      !(row.kind === "logo" && response.status === 304)
    ) {
      fail(core, row, `status ${response.status}`, now);
      continue;
    }
    const payload = payloadOf(row);
    const job = {
      kind: row.kind,
      seasonRef: payload.seasonRef,
      leagueTeamRef: payload.leagueTeamRef,
      file: payload.file,
      gameRef: payload.gameRef,
      provider: payload.provider,
      leagueRef: payload.leagueRef,
      teamId: row.team_id ?? undefined,
    };
    try {
      const { batch, next, link } = parsed(core, source, row, response);
      if (next?.length) queueNext(core, row, next, now);
      if (!batch) {
        // Nothing to write: settled, never retried.
        settle(core, row, link ? { link } : {}, now);
        continue;
      }
      if (!batch.coverage.complete) {
        // What parsed still applies (an incomplete batch never counts a miss); the job retries.
        applyBatch(core, job, batch, now);
        fail(core, row, batch.warnings[0] ?? "incomplete", now);
        continue;
      }
      applyBatch(core, { ...job, id: row.id }, batch, now);
      core.storage.kv.delete(streakKey(row));
    } catch (error) {
      // A response that cannot be applied counts like a failed fetch: backoff, then failed.
      fail(
        core,
        row,
        error instanceof Error ? error.message : String(error),
        now,
      );
    }
  }
  const state = planState(core);
  if ((rows.length || directory?.length) && state) planJobs(core, now, state);
}

/** Rows on a full page of the league's suspensions list. */
const SUSPENSIONS_PAGE_ROWS = 25;
/** Pages one daily run reads at most, and the first run; Sync Now reads one extra page. */
const SUSPENSIONS_PAGES = 5;
const SUSPENSIONS_FIRST_PAGES = 20;
/** A stored row this many days before the newest stored Date: older pages are already known. */
const SUSPENSIONS_OVERLAP_DAYS = 7;

const listedKey = (payload: JobPayload) =>
  `league-susp-listed:${payload.provider}:${payload.leagueRef}:${payload.round ?? ""}`;

/**
 * One page of the league's suspensions list (5.5), inside the job's transaction: applies it, then plans the next
 * page unless a stop rule holds or that page is already queued. Returns the warning of a page that did not parse whole.
 */
function suspensionsResponse(
  core: Core,
  row: JobRow,
  batch: SyncBatch,
  now: number,
): string | null {
  const sql = core.storage.sql;
  const payload = payloadOf(row);
  const league = { provider: payload.provider, leagueRef: payload.leagueRef };
  const page = payload.pageNumber ?? 1;
  const first = payload.round === "first";
  const parsed = { ...batch, suspensions: batch.suspensions ?? [] };
  const listed =
    page === 1 ? [] : (core.storage.kv.get<string[]>(listedKey(payload)) ?? []);
  // The newest Date stored before this run began.
  const newest =
    page === 1
      ? (sql
          .exec<{ newest: string | null }>(
            "SELECT MAX(on_date) AS newest FROM league_suspension_rows WHERE provider = ? AND league_ref = ?",
            league.provider,
            league.leagueRef,
          )
          .one().newest ?? undefined)
      : payload.newest;
  const overlap =
    newest &&
    Temporal.PlainDate.from(newest)
      .subtract({ days: SUSPENSIONS_OVERLAP_DAYS })
      .toString();
  const known =
    overlap !== undefined &&
    parsed.suspensions.some(
      (record) =>
        record.onDate <= overlap &&
        sql
          .exec(
            "SELECT 1 FROM league_suspension_rows WHERE provider = ? AND league_ref = ? AND league_key = ?",
            league.provider,
            league.leagueRef,
            record.leagueKey,
          )
          .toArray().length > 0,
    );
  applySuspensions(
    sql,
    league,
    {
      coverage: parsed.coverage,
      suspensions: parsed.suspensions,
      listed,
    },
    now,
  );
  // A page past the last one lists no rows: the list ended on a full page.
  const ended =
    page > 1 &&
    parsed.suspensions.length === 0 &&
    parsed.warnings.every((warning) => warning === "suspensions: no rows");
  if (!parsed.coverage.complete && !ended)
    return parsed.warnings[0] ?? "incomplete";
  const oldest = parsed.suspensions.reduce<string | null>(
    (min, record) =>
      min === null || record.onDate < min ? record.onDate : min,
    null,
  );
  // The first run reads back to the earliest linked season's first game.
  const start = first
    ? sql
        .exec<{ start: string | null }>(
          `SELECT MIN(g.local_date) AS start FROM games g WHERE g.provider = ? AND g.league_ref = ?
             AND EXISTS (SELECT 1 FROM ${ACTIVE_FROM} WHERE l.team_id = g.team_id AND l.provider = g.provider AND l.league_ref = g.league_ref AND l.season_ref = g.season_ref AND ${activeWhere()})`,
          league.provider,
          league.leagueRef,
        )
        .one().start
    : null;
  const stop =
    parsed.suspensions.length < SUSPENSIONS_PAGE_ROWS
      ? "short"
      : !first && known
        ? "known"
        : first && start !== null && oldest !== null && oldest < start
          ? "season"
          : page >=
              (first
                ? SUSPENSIONS_FIRST_PAGES
                : payload.round?.startsWith("now") ||
                    payload.round?.startsWith("warn")
                  ? 1
                  : SUSPENSIONS_PAGES)
            ? "limit"
            : null;
  log(
    core,
    row,
    "applied",
    { page, rows: parsed.suspensions.length, stop },
    now,
  );
  if (stop) {
    core.storage.kv.delete(listedKey(payload));
    return null;
  }
  core.storage.kv.put(listedKey(payload), [
    ...listed,
    ...parsed.suspensions.map((record) => record.leagueKey),
  ]);
  // One fetch for a page: none when a job for it is already queued.
  const queued = sql
    .exec(
      "SELECT 1 FROM league_jobs WHERE kind = 'suspensions' AND state IN ('due','waiting') AND json_extract(payload, '$.provider') = ? AND json_extract(payload, '$.leagueRef') = ? AND json_extract(payload, '$.pageNumber') = ? AND json_extract(payload, '$.round') = ? LIMIT 1",
      league.provider,
      league.leagueRef,
      page + 1,
      payload.round,
    )
    .toArray().length;
  if (!queued)
    sql.exec(
      "INSERT OR IGNORE INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, updated_at) VALUES (?, ?, 'suspensions', ?, ?, ?, 'due', ?)",
      row.id.replace(/:p\d+$/, `:p${page + 1}`),
      row.team_id,
      JSON.stringify({ ...payload, pageNumber: page + 1, newest }),
      now,
      row.cls,
      now,
    );
  return null;
}

/**
 * The next round after a game ends, for each source with rounds: the engine plans a round only once its time has
 * passed, so the alarm must be there then. Each round hour has one nearest game, so this is a handful of queries.
 * A game that already has everything still wakes the alarm at its rounds: an empty wake plans nothing and costs no
 * request, and asking which parts are missing here would repeat the planner's own question.
 */
function nextRounds(core: Core, nowMs: number): number[] {
  const sql = core.storage.sql;
  const now = Math.floor(nowMs / 1000);
  const times: number[] = [];
  const providers = sql
    .exec<{ provider: string }>(
      `SELECT DISTINCT l.provider FROM ${ACTIVE_FROM} WHERE ${activeWhere(core.env)}`,
    )
    .toArray();
  for (const { provider } of providers)
    for (const hours of leagueSource(provider)?.cadence.postGame?.after ?? []) {
      const { ends } = sql
        .exec<{ ends: number | null }>(
          "SELECT MIN(ends_at) AS ends FROM games g WHERE provider = ? AND archived_at IS NULL AND status IN ('scheduled', 'final') AND ends_at > ? AND NOT EXISTS (SELECT 1 FROM league_seasons s WHERE s.provider=g.provider AND s.league_ref=g.league_ref AND s.season_ref=g.season_ref AND s.removed_at IS NOT NULL)",
          provider,
          now - hours * HOUR,
        )
        .one();
      if (ends !== null) times.push((ends + hours * HOUR) * 1000);
    }
  return times;
}

/** When the alarm must run for league work: the next due job, the next re-request, a new link or upload, and league midnight for the day's reserve. */
export function leagueWake(core: Core, nowMs = Date.now()): number[] {
  const sql = core.storage.sql;
  const state = planState(core);
  // Only an active link is ever planned, so only it may wake the alarm: with none, no league time is due.
  const linked =
    sql
      .exec(
        `SELECT 1 FROM ${ACTIVE_FROM} WHERE ${activeWhere(core.env)} LIMIT 1`,
      )
      .toArray().length > 0;
  // A stop the feed has not been told of yet is due, linked or not: at once, or after a failed call at its backoff.
  const forgetAt = forgetDue(core, nowMs);
  const forgetting = directoryWake(core, nowMs);
  if (forgetAt !== null) forgetting.push(forgetAt);
  if (!linked) return forgetting;
  if (state?.scope === "off")
    return linked
      ? [
          leagueDay(nowMs).endsAt,
          ...(core.storage.kv.get(REPLAN_KEY) !== undefined ? [nowMs] : []),
          ...forgetting,
        ]
      : [];
  const times: number[] = forgetting;
  const { due } = sql
    .exec<{ due: number | null }>(
      "SELECT MIN(due_at) AS due FROM league_jobs WHERE state = 'due'",
    )
    .one();
  if (due !== null) times.push(due * 1000);
  const { overdue } = sql
    .exec<{ overdue: number | null }>(
      "SELECT MIN(updated_at + CASE kind WHEN 'sheet-backfill' THEN ? ELSE ? END) AS overdue FROM league_jobs WHERE state = 'waiting'",
      BACKFILL_WAIT,
      RE_REQUEST,
    )
    .one();
  if (overdue !== null) times.push(overdue * 1000);
  if (linked) {
    times.push(leagueDay(nowMs).endsAt);
    times.push(...nextRounds(core, nowMs));
    // A deploy that has not retired the old cadence's jobs plans at once.
    if (!retired(core) || startsMissing(core.storage)) times.push(nowMs);
    if (core.storage.kv.get(REPLAN_KEY) !== undefined) times.push(nowMs);
    // A link with no import planned yet: planning has not seen it.
    else if (
      !state ||
      (!state.disallowed.includes("schedule") &&
        sql
          .exec(
            `SELECT 1 FROM ${ACTIVE_FROM} WHERE ${activeWhere(core.env)} AND NOT EXISTS (SELECT 1 FROM league_jobs j WHERE j.id = 'season-import:' || l.team_id || ':' || l.season_ref || ':' || l.confirmed_at) LIMIT 1`,
          )
          .toArray().length > 0)
    )
      times.push(nowMs);
  }
  return times;
}

/** A round after a game is not answered from a copy read before it was due, which may lack the sheet. In ms. */
const notBefore = (row: JobRow) =>
  row.kind === "game-sheet" && /^h\d+$/.test(payloadOf(row).round ?? "")
    ? row.due_at * 1000
    : undefined;

/** Sends one due job's request; it is `waiting` before the feed is asked, so an answer that comes back at once finds it. */
async function dispatch(
  core: Core,
  league: LeaguePort,
  row: JobRow,
  scope: Scope,
  disallowed: readonly string[],
  now: number,
) {
  const sql = core.storage.sql;
  const request = await requestFor(core, row, scope, league.guildId);
  if (streakOf(core, row) >= FAILED_AFTER) {
    // The page already failed five times in a row: a new job for it is not sent until Sync Now.
    core.storage.transactionSync(() => {
      sql.exec(
        "UPDATE league_jobs SET state = 'failed', attempts = ?, last_error = ?, request_key = NULL, updated_at = ? WHERE id = ?",
        FAILED_AFTER,
        "failed earlier",
        now,
        row.id,
      );
      log(core, row, "failed", { error: "failed earlier" }, now);
    });
    return;
  }
  if (!request || disallowed.includes(request.page)) {
    core.storage.transactionSync(() =>
      skip(
        core,
        row,
        request
          ? "disallowed"
          : leagueSource(payloadOf(row).provider)
            ? "scope"
            : "no source",
        now,
      ),
    );
    return;
  }
  const claimed = core.storage.transactionSync(
    () =>
      sql.exec(
        "UPDATE league_jobs SET state = 'waiting', request_key = ?, updated_at = ? WHERE id = ? AND state = ?",
        request.key,
        now,
        row.id,
        row.state,
      ).rowsWritten > 0,
  );
  if (!claimed) return;
  const payload = payloadOf(row);
  try {
    await league.feed(payload.provider).request(
      league.guildId,
      row.id,
      {
        ...request,
        cls: row.cls as 0 | 1 | 2 | 3 | 4 | 5,
        ...(payload.syncNow ? { bypassTtl: true } : {}),
        notBefore: notBefore(row),
        // A past game's sheet is read in the quiet, unless a person asked for it now.
        ...(row.kind === "sheet-backfill" && !payload.syncNow
          ? { background: true }
          : {}),
      },
      scope,
    );
    // A team that stopped while the feed was asked left this request's key pending (the job was waiting with it), and
    // `settleFeed` tells the feed once, from that key, and clears it.
    await settleFeed(core);
  } catch (error) {
    core.storage.transactionSync(() => {
      const current = sql
        .exec<JobRow>(
          "SELECT * FROM league_jobs WHERE id = ? AND state = 'waiting'",
          row.id,
        )
        .toArray()[0];
      if (current)
        fail(
          core,
          current,
          error instanceof Error ? error.message : String(error),
          now,
        );
    });
  }
}

/** The protected requests still planned today that are charged to this server (5.1 rule 8): due checks and first-round scores, and one first-round score for each game whose round falls today and has no job yet. */
export function leagueReserve(core: Core, now: number): number {
  const sql = core.storage.sql;
  const { endsAt } = leagueDay(now * 1000);
  const end = endsAt / 1000;
  const planned = sql
    .exec<JobRow>(
      // A season counts once the source has answered with games for it: a pasted ref alone holds nothing back.
      `SELECT * FROM league_jobs j WHERE state IN ('due','waiting') AND cls = 5 AND due_at < ? AND (json_extract(j.payload, '$.seasonRef') IS NULL OR EXISTS (
         SELECT 1 FROM league_seasons s WHERE s.provider = json_extract(j.payload, '$.provider') AND s.league_ref = json_extract(j.payload, '$.leagueRef') AND s.season_ref = json_extract(j.payload, '$.seasonRef') AND s.first_game_at IS NOT NULL))`,
      end,
    )
    .toArray()
    // A league-wide page is charged to the global ceiling only.
    .filter((row) => !pageOf(row).leagueWide).length;
  // Each game whose first round falls today and has no job yet: the source names the job, the engine counts it.
  const games = sql
    .exec<{
      id: string;
      ends_at: number;
      team_id: string;
      provider: string;
      league_ref: string;
      season_ref: string;
      league_team_ref: string;
      sync: "auto" | "manual";
    }>(
      `SELECT g.id, g.ends_at, g.team_id, g.provider, g.league_ref, g.season_ref, l.league_team_ref, l.sync FROM games g, ${ACTIVE_FROM} WHERE l.team_id = g.team_id AND l.provider = g.provider AND l.league_ref = g.league_ref AND l.season_ref = g.season_ref AND g.provider IS NOT NULL AND g.status = 'scheduled' AND g.archived_at IS NULL AND g.ends_at < ? AND g.ends_at >= ? AND ${activeWhere(core.env)}`,
      end,
      now - 72 * HOUR,
    )
    .toArray()
    .filter((game) => {
      const first = leagueSource(game.provider)?.cadence.postGame?.after[0];
      if (!autoPlanned(game) || first === undefined) return false;
      // The first round is due today, and not long past (the plan makes its job then).
      const due = game.ends_at + first * HOUR;
      if (due >= end || due < now - HOUR) return false;
      const round = `h${first}`;
      const source = leagueSource(game.provider);
      return source
        ?.jobsFor(
          {
            kind: "post",
            round,
            missing: ["score"],
            link: {
              teamId: game.team_id,
              provider: game.provider,
              leagueRef: game.league_ref,
              seasonRef: game.season_ref,
              leagueTeamRef: game.league_team_ref,
            },
            game: { id: game.id, endsAt: game.ends_at },
          },
          { scope: planState(core)?.scope ?? "schedule" },
        )
        .some(
          (spec) =>
            spec.reserve &&
            // A league-wide page is charged to the global ceiling only, as it is once its job exists.
            !source.pageOf({
              kind: spec.kind,
              payload: {
                provider: game.provider,
                leagueRef: game.league_ref,
                seasonRef: game.season_ref,
                leagueTeamRef: game.league_team_ref,
                ...spec.payload,
              },
            }).leagueWide &&
            !sql
              .exec(
                "SELECT 1 FROM league_jobs WHERE id = ?",
                jobId(spec.kind, spec.key, round, spec.part),
              )
              .toArray().length,
        );
    }).length;
  return planned + games;
}

/** The team tick's league work: prune, plan, send what is due, ask again for what the feed has not answered, and report the day's reserve. */
export async function runLeagueJobs(core: Core, nowMs = Date.now()) {
  const league = core.league;
  if (!league) return;
  const sql = core.storage.sql;
  const now = Math.floor(nowMs / 1000);
  // The import and roster of a link confirmation, and the first suspensions run, stay: their ids would be planned again.
  sql.exec(
    `DELETE FROM league_jobs WHERE state IN ('done','skipped','failed') AND updated_at < ? AND NOT ${KEPT_DONE}`,
    now - PRUNE_AFTER,
  );
  core.storage.kv.delete(REPLAN_KEY);
  await settleFeed(core, nowMs);
  const providers = [
    ...new Set(activeLinks(core).map((link) => link.provider)),
  ];
  const scope = effectiveScope(core, league.fetch);
  await requestDirectory(core, scope, nowMs);
  const previous = planState(core);
  const { day } = leagueDay(nowMs);
  if (!providers.length || scope === "off") {
    if (previous?.scope !== scope && previous)
      for (const provider of LEAGUE_SOURCE_IDS)
        await league.feed(provider).scope(league.guildId, scope);
    core.storage.kv.put(PLAN_KEY, {
      scope,
      disallowed: previous?.disallowed ?? [],
      day,
    } satisfies PlanState);
    return;
  }
  const disallowed = new Set<FeedStatus["disallowed"][number]>();
  let paused = false;
  for (const provider of providers) {
    const status = await league.feed(provider).status(league.guildId);
    paused ||= status.paused;
    syncStoppedAlerts(core, provider, status, now);
    for (const kind of status.disallowed) disallowed.add(kind);
  }
  const gate: PlanState = { scope, disallowed: [...disallowed], day };
  if (previous && previous.scope !== scope)
    for (const provider of providers)
      await league.feed(provider).scope(league.guildId, scope);
  core.storage.transactionSync(() => {
    core.storage.kv.put(PLAN_KEY, gate);
    planJobs(core, now, gate);
  });
  for (const row of sql
    .exec<JobRow>(
      "SELECT * FROM league_jobs WHERE state = 'due' AND due_at <= ? ORDER BY cls DESC, due_at, id LIMIT ?",
      now,
      DISPATCH_BATCH,
    )
    .toArray())
    await dispatch(core, league, row, scope, gate.disallowed, now);
  // The feed has not answered in an hour: that is an attempt, with the backoff of a failed fetch, never a free re-send.
  for (const row of paused
    ? []
    : sql
        .exec<JobRow>(
          // A background read goes one every few minutes, so its answer may be a day away.
          "SELECT * FROM league_jobs WHERE state = 'waiting' AND updated_at <= CASE kind WHEN 'sheet-backfill' THEN ? ELSE ? END ORDER BY updated_at LIMIT ?",
          now - BACKFILL_WAIT,
          now - RE_REQUEST,
          DISPATCH_BATCH,
        )
        .toArray()) {
    const over = core.storage.transactionSync(() => {
      const current = sql
        .exec<JobRow>(
          "SELECT * FROM league_jobs WHERE id = ? AND state = 'waiting' AND request_key IS ?",
          row.id,
          row.request_key,
        )
        .toArray()[0];
      if (!current) return false;
      fail(core, current, "no answer", now);
      return !!sql
        .exec(
          `SELECT 1 FROM league_jobs WHERE id = ? AND state <> 'due' AND NOT EXISTS (SELECT 1 FROM league_jobs WHERE state = 'waiting' AND request_key = ?)
           AND NOT EXISTS (SELECT 1 FROM hone_saved_sheets WHERE key = ? AND numbers IS NULL AND outcome IS NULL)`,
          current.id,
          current.request_key,
          current.request_key,
        )
        .toArray().length;
    });
    // A job given up takes its queued request with it, so nothing is read for nobody. A team's season numbers may wait
    // for the same page without a job.
    if (over && row.request_key)
      await league
        .feed(payloadOf(row).provider)
        .forget(league.guildId, [row.request_key]);
  }
  const count = leagueReserve(core, now);
  const reported = `${day}:${count}`;
  if (core.storage.kv.get(RESERVE_KEY) !== reported) {
    for (const provider of providers)
      await league.feed(provider).reserve(league.guildId, day, count);
    core.storage.kv.put(RESERVE_KEY, reported);
  }
}

type SyncState = { day: string; count: number; at: number };
type LinkRow = {
  provider: string;
  league_ref: string;
  season_ref: string;
  league_team_ref: string;
};

/** The team's active league link, the latest confirmed one when it has several seasons; none for a team that stopped. */
function linkOf(core: Core, teamId: string, season?: string): LinkRow | null {
  return (
    core.storage.sql
      .exec<LinkRow>(
        `SELECT l.provider, l.league_ref, l.season_ref, l.league_team_ref FROM ${ACTIVE_FROM} WHERE ${activeWhere(core.env)} AND l.team_id = ?${season ? " AND l.season_ref = ?" : ""} ORDER BY l.confirmed_at DESC LIMIT 1`,
        teamId,
        ...(season ? [season] : []),
      )
      .toArray()[0] ?? null
  );
}

/** Sync Now asks the feed for the day's counts before its transaction. */
export async function syncNowStatus(
  core: Core,
  teamId: string,
): Promise<FeedStatus | null> {
  const link = linkOf(core, teamId);
  if (!core.league || !link || !sourceOf(link.provider)) return null;
  return core.league.feed(link.provider).status(core.league.guildId);
}

/**
 * Sync Now for one team (5.5): the jobs its source takes for a sync, past
 * the page TTL. A 15-minute cooldown, at most 6
 * a day, and refused when its requests do not fit in what is left of the
 * server's budget.
 */
export function syncNow(
  core: Core,
  who: Who,
  teamId: string,
  status: FeedStatus | null,
  timeZone: string,
  nowMs = Date.now(),
): { syncedAt: number } {
  if (
    !who.access.manager &&
    who.rank(teamId) !== "captain" &&
    who.rank(teamId) !== "alternate"
  )
    throw new InputError(
      "Only a Captain, an Alternate or a manager can sync this team.",
    );
  const link = linkOf(core, teamId);
  const offer = teamOffers(core, teamId).get(teamId);
  if (!link || !offer || !offers(offer, "schedule") || !offer.linked)
    throw new InputError(LEAGUE_NOT_FOLLOWING);
  const scope = effectiveScope(core, core.league?.fetch ?? "off");
  if (scope === "off" || !status || status.fetch === "off")
    throw new InputError("League sync is off.");
  const { day } = leagueDay(nowMs);
  const stored = core.storage.kv.get<SyncState>(syncKey(teamId));
  const today = stored?.day === day ? stored : { day, count: 0, at: 0 };
  if (stored && nowMs - stored.at < SYNC_COOLDOWN * 1000)
    throw new InputError(
      `Synced at ${clock(stored.at / 1000, timeZone, "context")}. Try again after ${clock(stored.at / 1000 + SYNC_COOLDOWN, timeZone, "context")}.`,
    );
  if (today.count >= SYNC_PER_DAY)
    throw new InputError(
      `Synced ${SYNC_PER_DAY} times today. Try again tomorrow.`,
    );
  const source = leagueSource(link.provider);
  if (!source) throw new InputError("League sync is off.");
  const disallowed = new Set<string>(status.disallowed);
  const base: JobPayload = {
    provider: link.provider,
    leagueRef: link.league_ref,
    seasonRef: link.season_ref,
    leagueTeamRef: link.league_team_ref,
    syncNow: true,
  };
  const kinds = source
    .jobsFor(
      {
        kind: "sync",
        link: {
          teamId,
          provider: link.provider,
          leagueRef: link.league_ref,
          seasonRef: link.season_ref,
          leagueTeamRef: link.league_team_ref,
        },
      },
      { scope },
    )
    .map((spec) => ({
      spec,
      page: source.pageOf({
        kind: spec.kind,
        payload: { ...base, ...spec.payload },
      }),
    }))
    .filter(({ page }) => !disallowed.has(page.page));
  // A league-wide page counts toward the global ceiling, not the server's budget.
  const charged = kinds.filter(({ page }) => !page.leagueWide).length;
  const left =
    status.server.budget - status.server.sent - status.server.reserve;
  // Every request counts toward the global ceiling, the ticker too.
  const globalLeft = status.all.budget - status.all.sent - status.all.reserve;
  if (status.paused || left < charged || globalLeft < kinds.length)
    throw new InputError(SYNC_PAUSED);
  const now = Math.floor(nowMs / 1000);
  for (const { spec } of kinds)
    core.storage.sql.exec(
      "INSERT OR IGNORE INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, requested_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'due', ?, ?)",
      jobId("sync", spec.key, String(nowMs), spec.part),
      teamId,
      spec.kind,
      JSON.stringify({ ...base, ...spec.payload }),
      now,
      spec.cls,
      who.actorId,
      now,
    );
  // At full scope, one extra page of the league's suspensions, at most once an hour.
  if (
    scope === "full" &&
    !disallowed.has("suspensions") &&
    status.all.budget - status.all.sent - status.all.reserve > kinds.length &&
    !core.storage.sql
      .exec(
        "SELECT 1 FROM league_jobs WHERE substr(id, 1, length(?1)) = ?1 AND due_at > ? LIMIT 1",
        `suspensions:${link.provider}:${link.league_ref}:now`,
        now - HOUR,
      )
      .toArray().length
  )
    core.storage.sql.exec(
      "INSERT OR IGNORE INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, requested_by, updated_at) VALUES (?, ?, 'suspensions', ?, ?, 2, 'due', ?, ?)",
      `suspensions:${link.provider}:${link.league_ref}:now${nowMs}:p1`,
      teamId,
      JSON.stringify({
        ...base,
        leagueTeamRef: "",
        pageNumber: 1,
        round: `now${nowMs}`,
      } satisfies JobPayload),
      now,
      who.actorId,
      now,
    );
  // Sync Now is also the person's Try again: a failed job of this season, or from the last week, runs again.
  core.storage.sql.exec(
    "UPDATE league_jobs SET state = 'due', attempts = 0, due_at = ?, updated_at = ? WHERE team_id = ? AND state = 'failed' AND (json_extract(payload, '$.seasonRef') = ? OR updated_at >= ?)",
    now,
    now,
    teamId,
    link.season_ref,
    now - 7 * DAY,
  );
  for (const key of core.storage.kv.list({ prefix: `league-fail:${teamId}:` }))
    core.storage.kv.delete(key[0]);
  core.storage.kv.put(syncKey(teamId), {
    day,
    count: today.count + 1,
    at: nowMs,
  } satisfies SyncState);
  return { syncedAt: nowMs };
}

/**
 * Check again on one finished game (cadence design 2.5): the source's jobs that re-read the game's sheet summary and
 * any page still missing; a changed summary asks for the rest. A manager's action, each page at most once a game a
 * day, inside the server's budget, and never for a game the league has no sheet for.
 */
export function checkAgain(
  core: Core,
  who: Who,
  gameId: string,
  status: FeedStatus | null,
  nowMs = Date.now(),
): { checkedAt: number } {
  if (!who.access.manager)
    throw new InputError("Only a manager can check a game again.");
  const sql = core.storage.sql;
  const game = sql
    .exec<{
      team_id: string;
      game_ref: string | null;
      provider: string | null;
      league_ref: string | null;
      season_ref: string | null;
      status: string;
    }>(
      "SELECT team_id, game_ref, provider, league_ref, season_ref, status FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0];
  if (!game) throw new InputError("Game not found.");
  if (
    game.provider &&
    game.league_ref &&
    game.season_ref &&
    seasonRemoved(sql, game.provider, game.league_ref, game.season_ref)
  )
    throw new InputError("Restore the season first.");
  const link = linkOf(core, game.team_id, game.season_ref ?? undefined);
  const source =
    link && link.provider === game.provider
      ? leagueSource(link.provider)
      : undefined;
  if (!link || !source || !game.game_ref || game.status !== "final")
    throw new InputError("This game has no league sheet to check.");
  const scope = effectiveScope(core, core.league?.fetch ?? "off");
  if (scope === "off" || !status || status.fetch === "off")
    throw new InputError("League sync is off.");
  const round = `again-${leagueDay(nowMs).day}`;
  const base: JobPayload = {
    provider: link.provider,
    leagueRef: link.league_ref,
    seasonRef: link.season_ref,
    leagueTeamRef: link.league_team_ref,
    syncNow: true,
  };
  const disallowed = new Set<string>(status.disallowed);
  const specs = source
    .jobsFor(
      {
        kind: "sync",
        link: {
          teamId: game.team_id,
          provider: link.provider,
          leagueRef: link.league_ref,
          seasonRef: link.season_ref,
          leagueTeamRef: link.league_team_ref,
        },
        again: {
          game: { id: gameId, ref: game.game_ref },
          round,
          missing: stagedMissing(core.storage.kv, link, source, game.game_ref),
        },
      },
      { scope },
    )
    .filter((spec) => spec.kind === "game-sheet")
    .filter(
      (spec) =>
        !disallowed.has(
          source.pageOf({
            kind: spec.kind,
            payload: { ...base, ...spec.payload },
          }).page,
        ),
    );
  if (!specs.length)
    throw new InputError("This game has no league sheet to check.");
  const idOf = (spec: (typeof specs)[number]) =>
    jobId(spec.kind, spec.key, round, spec.part);
  const fresh = specs.filter(
    (spec) =>
      !sql.exec("SELECT 1 FROM league_jobs WHERE id = ?", idOf(spec)).toArray()
        .length,
  );
  if (!fresh.length) throw new InputError("Checked today. Try again tomorrow.");
  // The counts were read before this turn: a person's jobs queued since and not yet sent count against them.
  const queued =
    sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM league_jobs WHERE state = 'due' AND requested_by IS NOT NULL",
      )
      .toArray()[0]?.n ?? 0;
  const left =
    status.server.budget - status.server.sent - status.server.reserve - queued;
  const globalLeft =
    status.all.budget - status.all.sent - status.all.reserve - queued;
  if (status.paused || left < fresh.length || globalLeft < fresh.length)
    throw new InputError(SYNC_PAUSED);
  const now = Math.floor(nowMs / 1000);
  for (const spec of fresh)
    sql.exec(
      "INSERT OR IGNORE INTO league_jobs (id, team_id, kind, payload, due_at, cls, state, requested_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'due', ?, ?)",
      idOf(spec),
      game.team_id,
      spec.kind,
      JSON.stringify({ ...base, ...spec.payload } satisfies JobPayload),
      now,
      spec.cls,
      who.actorId,
      now,
    );
  // Like Sync now, a person's ask clears this game's failure streaks, so these jobs are sent.
  for (const [key] of core.storage.kv.list({
    prefix: `league-fail:${game.team_id}:`,
  }))
    if (key.endsWith(`:${gameId}`)) core.storage.kv.delete(key);
  return { checkedAt: nowMs };
}

/** Whether a game was checked again today. */
export function checkedToday(
  sql: Pick<SqlStorage, "exec">,
  gameId: string,
  nowMs = Date.now(),
): boolean {
  return (
    sql
      .exec(
        "SELECT 1 FROM league_jobs WHERE substr(id, 1, length(?1)) = ?1 LIMIT 1",
        `game-sheet:${gameId}:again-${leagueDay(nowMs).day}:`,
      )
      .toArray().length > 0
  );
}

/**
 * Applies an uploaded schedule (the KHL export or the schedule template) or
 * roster template to a linked team, through the same parser and apply
 * engine as a fetched page (5.8: the league's version replaces it later).
 * `rows` is how many the file holds, the ones that could not be read among them.
 */
export function uploadFile(
  core: Core,
  who: Who,
  payload: Record<string, unknown>,
  nowMs = Date.now(),
): Omit<ApplyResult, "applied"> & {
  complete: boolean;
  summary?: string;
  rows?: number;
  added?: number;
  updated?: number;
  skipped?: number;
} {
  if (payload.kind === "sheet")
    return uploadGameSheet(core, who, payload, nowMs);
  if (!who.access.manager) throw new InputError("Only a manager can upload.");
  const teamId = String(payload.teamId ?? "");
  const kind = payload.kind;
  if (kind !== "schedule" && kind !== "roster")
    throw new InputError("Choose a schedule or a roster.");
  const text = typeof payload.text === "string" ? payload.text : "";
  if (!text.trim()) throw new InputError("Choose a file.", "file");
  const team = core.storage.sql
    .exec<{ name: string }>("SELECT name FROM teams WHERE id = ?", teamId)
    .toArray()[0];
  if (!team) throw new InputError("Team not found.");
  const offer = teamOffers(core, teamId).get(teamId);
  if (offer && !offers(offer, kind)) throw new InputError(LEAGUE_NOT_OFFERED);
  const season =
    typeof payload.season === "string" && payload.season
      ? payload.season
      : undefined;
  const link = linkOf(core, teamId, season);
  if (season && !link) throw new InputError("Choose a linked season.");
  // A link that needs attention, of a team that still has a source. A team that stopped keeps its links and uploads as one with none.
  const source = teamSource(core.storage.sql, teamId);
  const linked =
    !!source &&
    activeSources(core.env).includes(source) &&
    core.storage.sql
      .exec(
        "SELECT 1 FROM available_league_links WHERE team_id = ? AND provider = ? LIMIT 1",
        teamId,
        source,
      )
      .toArray().length > 0;
  const now = Math.floor(nowMs / 1000);
  const batch = uploadProvider.parse(
    { kind: "upload", seasonRef: link?.season_ref ?? "" },
    [
      {
        key: "upload",
        status: 200,
        body: text,
        fetchedAt: nowMs,
        fromCache: false,
      },
    ],
    {
      seasonRef: link?.season_ref ?? "",
      leagueTeamRef: link?.league_team_ref,
      teamName: team.name,
    },
  );
  const fits =
    kind === "schedule"
      ? Array.isArray(batch.games)
      : Array.isArray(batch.roster);
  const rows = (kind === "schedule" ? batch.games : batch.roster)?.length ?? 0;
  const held = rows + batch.warnings.length;
  if (
    (batch.games?.length ?? 0) > UPLOAD_GAMES ||
    (batch.roster?.length ?? 0) > UPLOAD_PLAYERS
  )
    throw new InputError("That file has too many rows.", "file");
  if (!fits || batch.sheet)
    throw new InputError(
      kind === "schedule"
        ? "That file isn’t a schedule."
        : "That file isn’t a roster.",
      "file",
    );
  // No league link at all: the rows are kept as the team's own (design 3.5).
  if (!link) {
    if (linked)
      throw new InputError(
        "Check this team’s league link first. It needs attention.",
      );
    const out = uploadForTeam(
      core,
      teamId,
      team.name,
      kind,
      batch,
      now,
      confirmedMoves(payload.confirmMoves),
    );
    return { ...out, rows: held };
  }
  const { applied: _applied, ...result } = applyBatch(
    core,
    {
      kind: "upload",
      seasonRef: link.season_ref,
      leagueTeamRef: link.league_team_ref,
      provider: link.provider,
      leagueRef: link.league_ref,
      teamId,
    },
    batch,
    now,
  );
  core.storage.kv.put(REPLAN_KEY, now);
  const warnings = [...batch.warnings, ...result.warnings];
  return {
    ...result,
    warnings,
    complete: batch.coverage.complete,
    rows: held,
    // A linked roster is taken whole: its rows are not listed as added or changed.
    added: kind === "roster" ? rows : result.inserted.length,
    updated: result.changed.length,
    skipped: batch.warnings.length,
    summary:
      kind === "schedule"
        ? uploadSummary(
            "game",
            result.inserted.length,
            result.changed.length,
            Math.max(
              0,
              (batch.games?.length ?? 0) -
                result.inserted.length -
                result.changed.length,
            ),
            batch.warnings.length,
          )
        : `${plural(batch.roster?.length ?? 0, "player")} in the file`,
  };
}

/** When Sync Now opens again for a team after its last run, in ms, or null when it is open. */
export function syncOpensAt(core: Core, teamId: string, nowMs: number) {
  const stored = core.storage.kv.get<SyncState>(syncKey(teamId));
  const opens = stored ? stored.at + SYNC_COOLDOWN * 1000 : 0;
  return opens > nowMs ? opens : null;
}

/**
 * An uploaded game sheet (the sheet template) for one of the team's league games: its Captain, Alternate or a
 * manager. It stands until the league's own sheet appears, which replaces it (5.8).
 */
function uploadGameSheet(
  core: Core,
  who: Who,
  payload: Record<string, unknown>,
  nowMs: number,
): Omit<ApplyResult, "applied"> & { complete: boolean } {
  const teamId = String(payload.teamId ?? "");
  const rank = who.rank(teamId);
  if (!who.access.manager && rank !== "captain" && rank !== "alternate")
    throw new InputError("Only a Captain or Alternate can upload a sheet.");
  const text = typeof payload.text === "string" ? payload.text : "";
  if (!text.trim()) throw new InputError("Choose a file.", "file");
  const game = sheetGame(
    core.storage.sql,
    String(payload.gameId ?? ""),
    teamId,
  );
  if (!game) throw new InputError(CHOOSE_GAME, "gameId");
  // A game whose home was never given has no side to read the sheet for: the uploader says which.
  const side =
    game.side ??
    (payload.side === "home" || payload.side === "away" ? payload.side : null);
  if (!side) throw new InputError("Choose home or away.", "side");
  const link = linkOf(core, teamId);
  if (!link && !game.manual)
    throw new InputError("Link this team to a league season first.");
  const batch = uploadProvider.parse(
    { kind: "upload", seasonRef: link?.season_ref ?? "" },
    [
      {
        key: "upload",
        status: 200,
        body: text,
        fetchedAt: nowMs,
        fromCache: false,
      },
    ],
    {
      seasonRef: link?.season_ref ?? "",
      leagueTeamRef: link?.league_team_ref ?? "",
      gameRef: game.gameRef,
      side,
    },
  );
  if (!batch.sheet)
    throw new InputError("That file isn’t a game sheet.", "file");
  const { applied: _applied, ...result } = uploadSheet(
    core,
    String(payload.gameId),
    teamId,
    batch.sheet,
    Math.floor(nowMs / 1000),
    side,
  );
  return {
    ...result,
    warnings: [...batch.warnings, ...result.warnings],
    complete: batch.coverage.complete,
  };
}
