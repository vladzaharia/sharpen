import { fixtureSide } from "../../core/jerseys";
import type { Core } from "../../core/module";
import { filmReference } from "../../credits/film";
import { settleCredits } from "../../credits/ledger";
import type { Env } from "../../env";
import { InputError } from "../../errors";
import { iceEvents } from "../../stick-puck/film-calendar";
import type { GameRow } from "../games";
import { refreshHone } from "../hone";
import { lineupSettings } from "../smartmatch/method";
import { teamMarks } from "../team-marks";
import { saveAdvice } from "./advice";
import {
  type BudgetQuote,
  type BudgetUsage,
  budgetMonth,
  recordBudgetUsage,
  settleBudget,
} from "./budget";
import { emptyUsage } from "./budget-pricing";
import { expectVideo, jobKey, saveEvidence } from "./evidence";
import { filmHints } from "./film-hints";
import { askedLast, type Span } from "./film-standing";
import { gameJerseys, visiblePlayers } from "./game-jerseys";
import { goalieAsks } from "./goalie-camera";
import { settleIcePrints } from "./ice-prints";
import { iceRink } from "./ice-rinks";
import { assignedNumbers, linked } from "./identity";
import { nameScrimmage } from "./name-scrimmage";
import type { NumberRow } from "./record/carry";
import type { Head, PathRow, Shift } from "./record/form";
import { type CountedFor, countedFor } from "./record/grant";
import { filmRevision, writeNumbers } from "./record/numbers";
import {
  cachedClipCount,
  replayPartLimit,
  scoutCacheLimit,
} from "./replay-format";
import { pinParent, retainParent, type StoredRequest } from "./replay-parent";
import { printColor, printNumber, validColor } from "./replay-print";
import type { Sighting } from "./replay-sightings";
import { keysForReplay, type ReplayStored } from "./replay-transfer";
import { archivePrefix } from "./replays";
import {
  cachePath,
  clipPath,
  filmReady,
  keyOf,
  mediaPermission,
  type Runtime,
  stillsPath,
  uploadPath,
  videoUsage,
} from "./resources";
import { type RunReceipt, saveRun } from "./run-evidence";
import { scoutTeams } from "./scout";
import { checkedScreening } from "./screening";
import { recordOnly } from "./storage";
import type {
  AnalysisResult,
  Coverage,
  NumberHint,
  RunRequest,
  RunStatus,
  VideoDispatch,
  VideoJob,
  VideoOptions,
} from "./video-api";
import { runDetail, runDetailSql } from "./video-status";
import { type CoachingActor, gameTitle } from "./view";

type Sql = Pick<SqlStorage, "exec">;
type Job = {
  id: string;
  owner: string;
  team_id: string;
  game_id: string | null;
  kind: string;
  state: RunStatus;
  coverage?: string | null;
  fixture: string;
  created: number;
  starts_at: number;
  ends_at: number | null;
  request: string;
  quote: string;
  home_name: string;
  away_name: string;
  home_ref: string;
  away_ref: string;
  our_side: "home" | "away" | null;
  level: RunRequest["level"];
  team_changed?: number;
};
export type Ticket = { guildId: string; teamId: string; id: string };
export type Dispatch = VideoDispatch;
export type Update =
  | { action: "begin" }
  | { action: "check"; delivery?: true }
  | { action: "wait"; waiting: boolean }
  | { action: "meter"; usage: BudgetUsage }
  | {
      action: "failed";
      uncertain: boolean;
      usage?: BudgetUsage;
      error?: string;
      archive?: ReplayStored;
      numbers?: FilmNumbers;
    }
  | {
      action: "complete";
      result: AnalysisResult;
      ice?: Sighting[];
      iceConflicts?: number[];
      cache: boolean;
      cachedClips?: number;
      replay?: ReplayStored;
      // The record of a reading without plays, which has no replay, is kept.
      record?: true;
      receipt?: RunReceipt;
      numbers?: FilmNumbers;
    };
export type FilmNumbers = {
  /** The film as it was before its record was read. */
  revision?: string;
  rows: NumberRow[];
  paths?: PathRow[];
  shifts?: Shift[];
  sides?: Head["sides"];
};
export type Reply = {
  state: RunStatus | "missing";
  dispatch?: Dispatch;
  numbers?: NumberHint[];
  allowed?: boolean;
  archived?: true;
  discard?: string[];
  revision?: string;
  // The record handed over is kept.
  record?: true;
  // Whom it is counted for, where that is known and Hone+ is on.
  own?: CountedFor;
};

/** Whom a film is counted for. What cannot be read costs the tally, never the review. */
function worn(sql: Sql, j: Pick<Job, "id" | "team_id">) {
  try {
    return lineupSettings(sql, j.team_id).honePlusEnabled
      ? { own: countedFor(sql, `game-${j.id}`) }
      : {};
  } catch {
    return {};
  }
}

const recorded = (sql: Sql, j: Pick<Job, "id" | "team_id" | "coverage">) =>
  j.coverage && JSON.parse(j.coverage)?.replay?.record
    ? { record: true as const, ...worn(sql, j) }
    : {};

/** The numbers go into the table with their record, and the record stays only if
 * they did. They do not when the film changed since it was read: somebody may
 * have asked to be forgotten. Without a record the film's files keep them. */
function keepNumbers(
  sql: Sql,
  j: Job,
  numbers: FilmNumbers | undefined,
  changed: boolean,
) {
  let written = false;
  if (numbers?.paths && !changed)
    try {
      written = writeNumbers(sql, j.team_id, `game-${j.id}`, numbers.rows, {
        paths: numbers.paths,
        shifts: numbers.shifts ?? [],
      });
    } catch {
      // Rows out of form cost the record, never the review.
    }
  if (!written)
    sql.exec(
      "UPDATE hone_jobs SET coverage=json_remove(coverage,'$.replay.record') WHERE id=?",
      j.id,
    );
  return written ? recorded(sql, { ...j, coverage: stored(sql, j.id) }) : {};
}
/** Advice never holds a paid review up: what cannot be kept is dropped, and said. */
function keepAdvice(
  sql: Sql,
  j: Job,
  advice: AnalysisResult["advice"],
  { paths, shifts, sides }: Partial<FilmNumbers>,
  now: number,
) {
  if (!advice?.length) return;
  try {
    if (paths && shifts && sides && j.ends_at !== null)
      return saveAdvice(
        sql,
        j.id,
        advice,
        { paths, shifts, sides },
        j.ends_at - j.starts_at,
        now,
      );
  } catch {
    // Said below.
  }
  console.warn(JSON.stringify({ event: "film_advice_dropped" }));
}

const stored = (sql: Sql, id: string) =>
  sql
    .exec<{ coverage: string | null }>(
      "SELECT coverage FROM hone_jobs WHERE id=?",
      id,
    )
    .one().coverage;

// A jersey can be corrected between staging and publication. The Workshop
// decides which clips survived and can reproduce that receipt after eviction.
function completed(sql: Sql, j: Job, update: Update): Reply {
  const done = {
    state: "complete" as const,
    ...recorded(sql, { ...j, coverage: stored(sql, j.id) }),
  };
  if (
    update.action !== "complete" ||
    j.level !== "own" ||
    !update.result.clips.length
  )
    return done;
  const retained = new Set(
    sql
      .exec<{ source: string }>(
        "SELECT source FROM hone_clips WHERE job=?",
        j.id,
      )
      .toArray()
      .map((c) => c.source),
  );
  const discard = update.result.clips
    .map((c) => c.id)
    .filter((source) => !retained.has(source));
  return { ...done, ...(discard.length && { discard }) };
}

function standalone(j: Job) {
  if (
    j.level !== "own" ||
    !(j.state === "failed" || j.state === "uncertain") ||
    !j.coverage
  )
    return false;
  return (
    (JSON.parse(j.coverage) as { replayOnly?: boolean })?.replayOnly === true
  );
}
function cameraJob(j: Job) {
  return (
    j.level === "own" &&
    !!(JSON.parse(j.request) as Dispatch["request"]).goalieCamera
  );
}
function archivedCopy(j: Job, saved?: ReplayStored) {
  if (
    !saved ||
    cameraJob(j) ||
    j.level !== "own" ||
    !(j.game_id
      ? ["game", "playoff", "scrimmage"].includes(j.kind)
      : ["practice", "scrimmage"].includes(j.kind) &&
        !!(JSON.parse(j.request) as VideoDispatch["request"]).sessionId)
  )
    return;
  expectVideo(
    Number.isInteger(saved.parts) &&
      saved.parts > 0 &&
      saved.parts <= replayPartLimit &&
      typeof saved.mapped === "boolean" &&
      (saved.master === undefined ||
        (saved.master === true && !saved.mapped)) &&
      (saved.record === undefined || saved.record === true),
  );
  return { replayOnly: true, replay: saved };
}
export function jobs(sql: Sql, teamId: string) {
  const rows = sql
    .exec<
      Job & {
        coverage: string | null;
        error: string | null;
        paid: number | null;
        camera_session: string | null;
        waiting: number;
        partial: number;
      }
    >(
      `SELECT j.*,json_extract(b.actual,'$.totalMicros') paid,
      CASE WHEN j.game_id IS NULL AND j.level='own' THEN j.request->>'$.cameraSession.id' END camera_session,
      ${runDetailSql}
      FROM hone_jobs j JOIN hone_budget_jobs b ON b.team_id=j.team_id AND b.job_id=j.id
      WHERE j.team_id=? AND NOT ${recordOnly("j")} ORDER BY j.created DESC,j.id DESC LIMIT 40`,
      teamId,
    )
    .toArray();
  return rows.map((r) => ({
    id: r.id,
    gameId: r.game_id,
    startsAt: r.starts_at,
    created: r.created,
    level: r.level,
    state: r.state,
    title:
      r.our_side === "home"
        ? r.away_name
        : r.our_side === "away"
          ? r.home_name
          : `${r.away_name} at ${r.home_name}`,
    ...runDetail(r),
    ...(cameraJob(r) && { goalieCamera: true as const }),
    ...(r.camera_session && { cameraSessionId: r.camera_session }),
    ...(standalone(r) && { replayOnly: true as const }),
    coverage:
      r.coverage && r.state === "complete"
        ? (JSON.parse(r.coverage) as Coverage)
        : null,
    error: r.error,
    paidMicros: r.paid,
    heldMicros:
      r.paid === null ? (JSON.parse(r.quote) as BudgetQuote).totalMicros : 0,
  }));
}
/** Whitelist client fields, including for old jobs with accounting messages. */
export function videoJobs(sql: Sql, teamId: string): VideoJob[] {
  return jobs(sql, teamId).map(
    ({
      id,
      gameId,
      title,
      state,
      waiting,
      partial,
      level,
      startsAt,
      created,
      replayOnly,
      goalieCamera,
      cameraSessionId,
      coverage,
      error,
    }) => ({
      id,
      gameId,
      title,
      state,
      ...(waiting && { waiting }),
      ...(partial && { partial }),
      level,
      startsAt,
      created,
      ...(replayOnly && { replayOnly }),
      ...(goalieCamera && { goalieCamera }),
      ...(cameraSessionId && { cameraSessionId }),
      coverage: coverage?.cut === undefined ? null : { cut: coverage.cut },
      error:
        state === "uncertain"
          ? "Analysis needs review."
          : state === "failed"
            ? error && publicFailures.has(error)
              ? error
              : "Analysis failed."
            : null,
    }),
  );
}
export function videoGames(sql: Sql, a: CoachingActor) {
  mediaPermission(sql, a);
  return sql
    .exec<GameRow>(
      `SELECT * FROM games WHERE team_id=? AND status IN ('scheduled','final')
    AND archived_at IS NULL AND ends_at<=? AND starts_at>=? AND ends_at>starts_at ORDER BY starts_at DESC,id LIMIT 80`,
      a.teamId,
      a.now,
      a.now - 180 * 86400,
    )
    .toArray();
}
export function videoOptions(
  sql: Sql,
  a: CoachingActor,
  env: Runtime & { LEAGUE_SOURCES_OFF?: string },
): VideoOptions {
  const rows = videoGames(sql, a);
  const suggestions = gameJerseys(
    sql,
    a,
    rows.map((g) => g.id),
  );
  const games = rows.map((g) => {
    const players = suggestions.get(g.id)?.map(({ player }) => player);
    return {
      id: g.id,
      opponent: gameTitle(g),
      startsAt: g.starts_at,
      endsAt: g.ends_at,
      rink: g.rink,
      kind: g.kind,
      ...(fixtureSide(g) && { side: fixtureSide(g) }),
      ...(players && { players }),
    };
  });
  const colors = teamMarks(sql, [a.teamId]).get(a.teamId)?.jerseyColors;
  const asks = goalieAsks(sql, a);
  return {
    ...videoUsage(sql, a, env),
    ...(colors && { colors }),
    ...(asks.length && { asks }),
    games,
    teams: scoutTeams(sql, a.teamId, env),
    jobs: videoJobs(sql, a.teamId),
  };
}

export function privateSession(kind: string) {
  return kind === "practice" || kind === "scrimmage";
}

// Only current, undisputed links may recover a color. Never use a stored
// label as a roster or infer a color for a reservation made before this check.
function dispatchNumbers(sql: Sql, j: Job): NumberHint[] {
  if (j.level !== "own") return [];
  const links = sql
    .exec<{ number: number; goalie: number; person_id: string }>(
      // What we linked by ourselves in a scrimmage stays here: a part of the team would steer the film to them.
      `${assignedNumbers()} AND n.job=? AND NOT (j.kind='scrimmage' AND n.sheet=1) ORDER BY n.number,n.color`,
      j.id,
    )
    .toArray();
  const visible = visiblePlayers(
    sql,
    j.owner,
    links.map((n) => n.person_id),
  );
  // The lineup's numbers only help the reading. They name nobody.
  const hints = privateSession(j.kind)
    ? []
    : filmHints(sql, j.id).filter(
        (h) => !links.some((l) => printNumber(l.number) === h.number),
      );
  const named = links.flatMap(
    ({ number: key, goalie: role, person_id }): NumberHint[] => {
      if (!visible.has(person_id)) return [];
      const number = printNumber(key),
        color = printColor(key),
        goalie = !!role;
      if (privateSession(j.kind))
        return validColor(color) ? [{ number, goalie, color }] : [];
      return color === 0 ? [{ number, goalie }] : [];
    },
  );
  return [...named, ...hints];
}

function restore(sql: Sql, t: Ticket, j: Job, quote: BudgetQuote): Dispatch {
  const {
    previous: pinned,
    replayParent: _replayParent,
    waiting: _waiting,
    ...request
  } = JSON.parse(j.request) as StoredRequest & VideoDispatch["request"];
  // A reservation can outlive the client that requested provider Auto.
  // Restore it on the same rink and clock, with the full field of view.
  if (request.recording?.view === "auto")
    request.recording = { ...request.recording, view: "pano" };
  const numbers = request.sessionId ? [] : dispatchNumbers(sql, j);
  const candidates = quote.upgrade
    ? sql
        .exec<{ id: string }>(
          `SELECT id FROM hone_jobs WHERE team_id=? AND fixture=?
    AND level='medium' AND state='complete' AND active=1
    AND typeof(cache)='integer' AND cache BETWEEN 1 AND ${scoutCacheLimit} LIMIT 2`,
          t.teamId,
          j.fixture,
        )
        .toArray()
    : [];
  const previous = candidates.length === 1 ? candidates[0]?.id : undefined;
  expectVideo(
    !quote.upgrade || (previous && (!pinned || pinned.id === previous)),
  );
  const endsAt = j.game_id
    ? sql
        .exec<{ ends_at: number }>(
          "SELECT ends_at FROM games WHERE id=?",
          j.game_id,
        )
        .one().ends_at
    : (request.sessionId || request.cameraSession) && j.ends_at !== null
      ? j.ends_at
      : j.starts_at + 60 * (request.fixture?.minutes ?? 0);
  return {
    ...t,
    level: j.level,
    startsAt: j.starts_at,
    endsAt,
    kind: j.kind,
    quote,
    request: { ...request, assignment: { ...request.assignment, numbers } },
    ...(previous && { previous }),
  };
}
const failures = new Map([
  ["invalid_cache", "Additional clips are unavailable."],
  ["no_evidence", "No additional clips qualified."],
  ["recording_conflict", "Recording already used or awaiting confirmation."],
  ["no_recording", "No recording found."],
  ["no_blocks", "No recording found."],
  ["insufficient_allowance", "Insufficient recording time."],
  ["login_failed", "Recording access failed."],
  ["unauthorized", "Recording access failed."],
  ["authentication", "Recording access failed."],
  // LiveBarn refused our sign-in, or a refusal still holds.
  ["sign_in_refused", "LiveBarn is unavailable."],
  ["sign_in_unanswered", "LiveBarn is unavailable."],
  ["login_held", "LiveBarn is unavailable."],
  ["input", "Check the recording and its duration."],
  ["invalid_media", "Check the recording and its duration."],
  ["duration", "Check the recording and its duration."],
  [
    "invalid_video",
    "This film can’t be read. Export it as MP4 and upload it again.",
  ],
  [
    "too_long",
    "This rink’s film is too large for a session this long. Choose a shorter session.",
  ],
  // The job never started.
  ["expired", "Analysis time ran out."],
]);
/** Time ended in the search: nothing was reviewed. */
const unfinished = (ice: boolean) =>
  `This film was too long to finish. No credits were used. ${ice ? "Choose a shorter session." : "Upload a shorter part."}`;
const failure = (code?: string, recording = false) =>
  // A LiveBarn recording is nobody's file to export again.
  failures.get(
    recording && code === "invalid_video" ? "invalid_media" : (code ?? ""),
  ) ?? "Couldn’t complete the review.";
// Stored details can also include old operator messages. Only send recognized copy.
const publicFailures = new Set([
  ...failures.values(),
  failure(),
  unfinished(true),
  unfinished(false),
  // As stored before.
  "This rink’s film is too large for a session this long. The limit is 35 minutes.",
  "This rink’s film is too large for a session this long. Choose 35 minutes or less.",
]);

const paidWork = (usage?: BudgetUsage) =>
  !!usage &&
  usage.openaiMicros + usage.anthropicMicros + usage.recordingMicros > 0;

// Called only by the team's Workshop in a synchronous transaction. The runner
// receives jersey labels, never the list of person ids or a provider secret.
export function commitReceipt(
  storage: DurableObjectStorage,
  ticket: Ticket,
  env: Runtime,
  now: number,
  enabled: boolean,
  update: Update,
  switchedOff = false,
): Reply {
  const commit = (receipt: Update) =>
    storage.transactionSync(() =>
      lifecycle(
        storage.sql,
        ticket,
        env,
        now,
        enabled,
        receipt,
        storage,
        switchedOff,
      ),
    );
  try {
    return commit(update);
  } catch (error) {
    // The transaction has rolled back. Redelivering invalid observations
    // cannot repair them. Keep independently valid team film and the
    // confirmed debit. A budget rejection never releases an uncertain hold.
    if (!(error instanceof InputError)) throw error;
    if (
      error.name === "BudgetError" &&
      update.action === "failed" &&
      !update.uncertain
    )
      return commit({
        action: "failed",
        uncertain: true,
        error: update.error,
        archive: update.archive,
      });
    if (update.action !== "complete") throw error;
    return commit({
      action: "failed",
      error: "delivery",
      uncertain: error.name === "BudgetError",
      usage: update.result.usage,
      archive: update.replay,
    });
  }
}

// A posted session can be moved or cancelled between confirmation, container
// startup and the LiveBarn quote. Once recording is authorized, settlement and
// playback use the frozen receipt and survive normal calendar expiration.
function scheduledIce(
  j: Job,
  storage: DurableObjectStorage | undefined,
  now: number,
) {
  if (j.level !== "own" || j.game_id !== null) return true;
  if (!storage) return false;
  const { sessionId, sessionKind, recording, cameraSession } = JSON.parse(
    j.request,
  ) as VideoDispatch["request"];
  return iceEvents({ storage }, j.owner, now).some(
    (e) =>
      e.id === (cameraSession?.id ?? sessionId) &&
      e.kind === (cameraSession?.kind ?? sessionKind) &&
      e.startsAt === j.starts_at &&
      e.endsAt === j.ends_at &&
      e.venue === (cameraSession ?? recording)?.venue &&
      e.surface === (cameraSession ?? recording)?.surface &&
      (!!cameraSession || !!iceRink(e)),
  );
}

export function lifecycle(
  sql: Sql,
  t: Ticket,
  env: Runtime,
  now: number,
  enabled: boolean,
  update: Update,
  storage?: DurableObjectStorage,
  switchedOff = false,
): Reply {
  const j = sql
    .exec<Job>(
      "SELECT * FROM hone_jobs WHERE team_id=? AND id=?",
      t.teamId,
      t.id,
    )
    .toArray()[0];
  if (!j) return { state: "missing" };
  if (j.state === "complete") return completed(sql, j, update);
  if (j.state !== "reserved" && j.state !== "running")
    return {
      state: j.state,
      ...(standalone(j) && { archived: true as const, ...recorded(sql, j) }),
    };
  const quote = JSON.parse(j.quote) as BudgetQuote;
  const camera = cameraJob(j);
  const settings = lineupSettings(sql, j.team_id);
  const unchanged =
    linked(sql, j) &&
    (!camera || dispatchNumbers(sql, j).some((n) => n.goalie)) &&
    !!sql
      .exec("SELECT 1 FROM teams WHERE id=? AND archived_at IS NULL", j.team_id)
      .toArray().length;
  const allowed = enabled && settings.honePlusEnabled && unchanged;
  // The one rule for credits on every ending: a delivered review is charged, and
  // so is paid work that the team's own change during the run made useless.
  // A change seen once still counts after the team puts it back. Every other
  // failure gives them back, and a search that ran out of time always does.
  const changed =
    !!j.team_changed ||
    switchedOff ||
    !unchanged ||
    (settings.honePlusGranted && !settings.honePlusEnabled);
  if (changed && !j.team_changed && j.state === "running")
    sql.exec("UPDATE hone_jobs SET team_changed=1 WHERE id=?", j.id);
  const settle = (
    delivered: boolean,
    paid = false,
    part?: { done: number; of: number },
  ) =>
    settleCredits(
      sql,
      t.teamId,
      filmReference(j.id),
      delivered || (changed && paid),
      now,
      part,
    );
  const active =
    allowed &&
    quote.month === budgetMonth(now) &&
    filmReady(env) &&
    (!(
      update.action === "begin" ||
      (update.action === "check" && !update.delivery)
    ) ||
      scheduledIce(j, storage, now));
  const key = { teamId: t.teamId, jobId: j.id };
  // Recheck the credit month and provider access before new work. Already
  // produced media may finish uploading under the original reservation.
  if (update.action === "check")
    return {
      state: j.state,
      allowed: update.delivery ? allowed && j.state === "running" : active,
      ...(update.delivery &&
        j.level === "own" && {
          revision: filmRevision(sql, j.team_id, `game-${j.id}`),
        }),
      ...(!update.delivery &&
        active &&
        j.state === "running" &&
        j.level === "own" && {
          numbers: dispatchNumbers(sql, j),
        }),
    };
  if (update.action === "begin") {
    if (j.state === "reserved" && (!active || j.created < now - 1800)) {
      settleBudget(
        sql,
        { ...key, completed: false, actual: emptyUsage() },
        now,
      );
      settle(false);
      sql.exec(
        "UPDATE hone_jobs SET state='cancelled',updated=? WHERE id=?",
        now,
        j.id,
      );
      return { state: "cancelled" };
    }
    if (!active) return { state: j.state, allowed: false };
    sql.exec(
      "UPDATE hone_jobs SET state='running',updated=? WHERE id=?",
      now,
      j.id,
    );
    const dispatch = restore(sql, t, j, quote);
    if (j.state === "reserved" && dispatch.previous)
      pinParent(sql, t.teamId, j.id, dispatch.previous, now);
    return { state: "running", allowed: true, dispatch };
  }
  if (update.action === "wait") {
    sql.exec(
      `UPDATE hone_jobs SET request=${update.waiting ? "json_set(request,'$.waiting',1)" : "json_remove(request,'$.waiting')"} WHERE id=? AND state='running'`,
      j.id,
    );
    return { state: j.state };
  }
  expectVideo(j.state === "running");
  if (update.action === "meter") {
    recordBudgetUsage(sql, { ...key, actual: update.usage }, now);
    return { state: "running", allowed: active };
  }
  if (update.action === "failed") {
    const uncertain = update.uncertain || !update.usage;
    if (!uncertain)
      settleBudget(
        sql,
        { ...key, actual: update.usage, completed: false },
        now,
      );
    const { recording, sessionId, goalieCamera, personal } = JSON.parse(
      j.request,
    ) as Dispatch["request"];
    // A reading without plays is nobody's film: it limits no later order.
    const unfinishedSearch =
      update.error === "search_timeout" && !JSON.parse(j.request).recordOnly;
    if (unfinishedSearch && !uncertain)
      sql.exec(
        "UPDATE hone_budget_jobs SET unfinished=? WHERE team_id=? AND job_id=?",
        personal || goalieCamera === "player" ? 2 : 1,
        t.teamId,
        j.id,
      );
    // Without a confirmed cost, the provider work may already be paid for.
    settle(false, !unfinishedSearch && (uncertain || paidWork(update.usage)));
    // LiveBarn does not have the whole recording yet, or will not let us sign
    // in: the automatic order ends as if never made, without using one of its
    // attempts, and asks again. The last time a recording is still not there,
    // it ends as one that was never found.
    const lost =
      j.owner === "auto" &&
      update.error === "not_ready" &&
      j.game_id !== null &&
      askedLast(
        sql,
        { teamId: t.teamId, gameId: j.game_id },
        now,
        storage?.kv.get<Span>("film-hold"),
      );
    const early =
      !uncertain &&
      !lost &&
      [
        "not_ready",
        "sign_in_refused",
        "sign_in_unanswered",
        "login_held",
      ].includes(update.error ?? "") &&
      j.owner === "auto";
    if (early)
      sql.exec(
        "UPDATE hone_film_auto SET job=NULL,at=? WHERE team_id=? AND job=?",
        now,
        t.teamId,
        j.id,
      );
    const state = uncertain ? "uncertain" : early ? "cancelled" : "failed";
    // A valid team recording survives a missing coaching pass, separately
    // from its billing receipt. There is no completed analysis to score.
    const saved = allowed ? archivedCopy(j, update.archive) : undefined;
    const moved =
      update.numbers?.revision !== filmRevision(sql, j.team_id, `game-${j.id}`);
    sql.exec(
      "UPDATE hone_jobs SET state=?,coverage=?,error=?,updated=? WHERE id=?",
      state,
      saved ? JSON.stringify(saved) : null,
      uncertain
        ? "Cost unconfirmed. Funds held."
        : early
          ? (update.error ?? null)
          : unfinishedSearch
            ? unfinished(sessionId !== undefined)
            : failure(lost ? "no_recording" : update.error, !!recording),
      now,
      j.id,
    );
    return {
      state,
      ...(saved && {
        archived: true as const,
        ...keepNumbers(sql, j, update.numbers, moved),
      }),
    };
  }
  expectVideo(update.action === "complete");
  const { result } = update;
  // Validate the cumulative debit first. A malformed delivery with an
  // out-of-bounds meter must retain its hold even when screening is invalid.
  recordBudgetUsage(sql, { ...key, actual: result.usage }, now);
  // A reading without plays keeps its record and nothing else: no evidence, no
  // numbers, no run, and it is never active.
  if (JSON.parse(j.request).recordOnly) {
    const kept = allowed && !!update.record;
    settleBudget(
      sql,
      { ...key, actual: result.usage, completed: kept, clips: 0 },
      now,
    );
    const state = kept ? "complete" : allowed ? "failed" : "cancelled";
    sql.exec(
      "UPDATE hone_jobs SET state=?,coverage=?,error=?,updated=? WHERE id=?",
      state,
      kept ? JSON.stringify({ replay: { record: true } }) : null,
      state === "failed" ? failure("no_record") : null,
      now,
      j.id,
    );
    return kept ? completed(sql, j, update) : { state };
  }
  const usable = allowed && (!quote.upgrade || result.reviewed > 0);
  const state = usable ? "complete" : allowed ? "failed" : "cancelled";
  let coverage: Coverage | null = null;
  if (usable) {
    expectVideo(
      !camera ||
        (!update.replay &&
          Array.isArray(result.clips) &&
          result.clips.every((c) => c?.angle === "goalie")),
    );
    const dispatch =
      quote.upgrade && j.ends_at !== null
        ? undefined
        : restore(sql, t, j, quote);
    const end = dispatch?.endsAt ?? j.ends_at;
    expectVideo(end !== null);
    const screening = checkedScreening(
      quote,
      end - j.starts_at,
      result,
      result.usage,
      dispatch?.request,
    );
    const ice = dispatch?.request.sessionId !== undefined;
    expectVideo(
      (!update.ice && !update.iceConflicts) || (ice && update.replay?.mapped),
    );
    if (ice)
      expectVideo(
        update.replay &&
          update.replay.parts > 0 &&
          update.replay.parts <= replayPartLimit,
      );
    const icePrints = ice
      ? settleIcePrints(
          sql,
          j.team_id,
          j.id,
          end - j.starts_at,
          result,
          update.ice,
          update.iceConflicts,
        )
      : undefined;
    // A scrimmage that was ordered by itself comes without numbers, and nobody links a sweater afterwards.
    if (
      j.kind === "scrimmage" &&
      j.game_id &&
      j.level === "own" &&
      j.owner === "auto" &&
      !ice &&
      !camera
    )
      nameScrimmage(sql, j.team_id, j.id, j.game_id, {
        clips: result.clips,
        rows: update.numbers?.rows,
      });
    coverage = saveEvidence(
      sql,
      {
        job: j.id,
        maxClips: quote.clips,
        seconds: end - j.starts_at,
        side: j.our_side,
        skatersOnly: j.kind === "scrimmage" && !camera,
        practice: j.kind === "practice" || !!dispatch?.request.cameraSession,
        icePrints,
        goalieCamera: camera,
      },
      result,
      now,
    );
    if (screening) coverage.screening = screening;
    if (result.offered !== undefined) coverage.offered = result.offered;
  }
  settleBudget(
    sql,
    {
      ...key,
      actual: result.usage,
      completed: usable,
      clips: usable ? result.reviewed : 0,
      // Advice counts its second answers, but reads no clips to hold them against.
      ...(usable &&
        !quote.advice &&
        result.crossChecks !== undefined && {
          crossChecks: result.crossChecks,
        }),
      ...(usable && result.passedOver && { passedOver: result.passedOver }),
    },
    now,
  );
  settle(
    usable,
    paidWork(result.usage),
    result.offered === undefined
      ? undefined
      : { done: result.reviewed, of: result.offered },
  );
  const moved =
    update.numbers?.revision !== filmRevision(sql, j.team_id, `game-${j.id}`);
  sql.exec(
    `UPDATE hone_jobs SET state=?,active=?,updated=?,cache=?,coverage=?,error=? WHERE id=?`,
    state,
    Number(usable),
    now,
    usable && j.level === "medium" ? cachedClipCount(update) : 0,
    coverage
      ? JSON.stringify(
          !quote.upgrade && update.replay
            ? { ...coverage, replay: update.replay }
            : coverage,
        )
      : null,
    state === "failed" ? failure("no_evidence") : null,
    j.id,
  );
  // Only now is the film there for its numbers.
  if (usable && update.replay) keepNumbers(sql, j, update.numbers, moved);
  if (usable && quote.advice)
    keepAdvice(
      sql,
      j,
      result.advice,
      (update.replay && update.numbers) || {},
      now,
    );
  if (usable) {
    if (quote.upgrade) {
      retainParent(sql, t.teamId, j.id, now);
      sql.exec(
        "UPDATE hone_jobs SET cache=0 WHERE team_id=? AND fixture=?",
        t.teamId,
        j.fixture,
      );
    }
    saveRun(sql, j, quote.upgrade ? "reread" : "film", update.receipt, now);
    refreshHone(sql, now, t.teamId);
  }
  return usable ? completed(sql, j, update) : { state };
}

export function withdraw(sql: Sql, a: CoachingActor, id: unknown) {
  mediaPermission(sql, a);
  expectVideo(jobKey(id));
  const job = sql
    .exec<Job>("SELECT * FROM hone_jobs WHERE team_id=? AND id=?", a.teamId, id)
    .toArray()[0];
  if (job && standalone(job)) {
    const { replay } = JSON.parse(job.coverage ?? "{}") as {
      replay: ReplayStored;
    };
    const paths = keysForReplay(
      archivePrefix(a.guildId, a.teamId, id, true),
      replay,
    );
    // Review and cost status are independent. Withdrawing the footage must
    // never relabel a pending charge or remove a later successful attempt.
    sql.exec(
      "UPDATE hone_jobs SET coverage=NULL,request=json_set(request,'$.replayWithdrawn',1) WHERE id=?",
      id,
    );
    sql.exec(
      "INSERT INTO team_audit(team_id,subject,actor_id,at,after) VALUES (?,?,?,?,?)",
      a.teamId,
      "film-withdrawal",
      a.userId,
      a.now * 1000,
      id,
    );
    return paths;
  }
  if (
    job &&
    (job.state === "failed" || job.state === "uncertain") &&
    (JSON.parse(job.request) as { replayWithdrawn?: number })
      .replayWithdrawn === 1
  )
    return [];
  expectVideo(
    job && (job.state === "complete" || job.state === "withdrawn"),
    "Choose a completed review.",
  );
  const rows = sql
    .exec<Job>(
      "SELECT * FROM hone_jobs WHERE team_id=? AND fixture=?",
      a.teamId,
      job.fixture,
    )
    .toArray();
  expectVideo(
    !rows.some(
      (r) =>
        r.state === "running" ||
        r.state === "reserved" ||
        r.state === "uncertain",
    ),
    "Wait for analysis to finish.",
  );
  const paths: string[] = [];
  for (const r of rows) {
    if (r.state !== "complete") continue;
    const clips = sql
      .exec<{ source: string }>(
        "DELETE FROM hone_clips WHERE job=? RETURNING source",
        r.id,
      )
      .toArray();
    paths.push(
      ...keysForReplay(
        archivePrefix(a.guildId, a.teamId, r.id, r.level === "own"),
        r.coverage
          ? (JSON.parse(r.coverage) as { replay?: ReplayStored }).replay
          : undefined,
      ),
      cachePath(a.guildId, a.teamId, r.id),
      ...clips.flatMap((c) => [
        clipPath(a.guildId, a.teamId, r.id, c.source),
        stillsPath(a.guildId, a.teamId, r.id, c.source),
      ]),
    );
    sql.exec("DELETE FROM hone_numbers WHERE job=?", r.id);
    sql.exec(
      "UPDATE hone_jobs SET active=0,cache=0,coverage=NULL,state='withdrawn',updated=? WHERE id=?",
      a.now,
      r.id,
    );
  }
  if (paths.length) {
    sql.exec(
      "INSERT INTO team_audit(team_id,subject,actor_id,at,after) VALUES (?,?,?,?,?)",
      a.teamId,
      "film-withdrawal",
      a.userId,
      a.now * 1000,
      id,
    );
    refreshHone(sql, a.now, a.teamId);
  }
  return paths;
}

export function runner(env: Env, t: Ticket) {
  return env.HONE_RUNNERS.getByName(`${keyOf(t.guildId, t.teamId)}:${t.id}`);
}
export function reservedWake(sql: Sql) {
  const next = sql
    .exec<{ wake: number | null }>(
      "SELECT min(updated) wake FROM hone_jobs WHERE state='reserved'",
    )
    .one().wake;
  return next === null ? [] : [(next + 60) * 1000];
}

// Recover a lost dispatch after an eviction. A duplicate start for the same
// durable id has no effect and never replays a model call or a download.
export async function deliverReserved(core: Core) {
  const guildId = core.league?.guildId;
  if (!guildId || !core.env) return;
  const sql = core.storage.sql;
  const now = Math.floor(Date.now() / 1000);
  const pending = sql
    .exec<{ teamId: string; id: string }>(
      `UPDATE hone_jobs SET updated=? WHERE state='reserved' AND updated<=?
    RETURNING team_id teamId,id`,
      now,
      now - 60,
    )
    .toArray();
  // One start that throws must not hold back the others.
  let failure: unknown;
  for (const r of pending) {
    const ticket = { guildId, ...r };
    try {
      await runner(core.env, ticket).start(ticket);
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure) throw failure;
}

export function sources(job: Dispatch) {
  return job.request.feeds.map((f) =>
    uploadPath(job.guildId, job.teamId, f.id, f.held),
  );
}
