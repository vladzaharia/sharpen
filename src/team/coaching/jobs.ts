import { fixtureSide } from "../../core/jerseys";
import type { Core } from "../../core/module";
import type { Env } from "../../env";
import type { GameRow } from "../games";
import { refreshHone } from "../hone";
import { lineupSettings } from "../smartmatch/method";
import { teamMarks } from "../team-marks";
import {
  type BudgetQuote,
  type BudgetUsage,
  budgetMonth,
  monthConfig,
  recordBudgetUsage,
  settleBudget,
} from "./budget";
import { emptyUsage } from "./budget-pricing";
import { expectVideo, jobKey, saveEvidence } from "./evidence";
import { assignedNumbers, linked } from "./identity";
import {
  allocation,
  cachePath,
  clipPath,
  keyOf,
  mediaPermission,
  type Runtime,
  uploadPath,
  videoUsage,
} from "./resources";
import { scoutTeams } from "./scout";
import type {
  AnalysisResult,
  Coverage,
  RunRequest,
  RunStatus,
  VideoDispatch,
  VideoJob,
  VideoOptions,
} from "./video-api";
import { type CoachingActor, gameTitle } from "./view";

type Sql = Pick<SqlStorage, "exec">;
type Job = {
  id: string;
  team_id: string;
  game_id: string | null;
  kind: string;
  state: RunStatus;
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
};
export type Ticket = { guildId: string; teamId: string; id: string };
export type Dispatch = Omit<VideoDispatch, "request"> & {
  perDownloadMicros: number;
  request: Omit<RunRequest, "assignment"> & {
    assignment: Omit<RunRequest["assignment"], "numbers"> & {
      numbers: { number: number; goalie: boolean }[];
    };
  };
};
export type Update =
  | { action: "begin" | "check" }
  | { action: "meter"; usage: BudgetUsage }
  | {
      action: "failed";
      uncertain: boolean;
      usage?: BudgetUsage;
      error?: string;
    }
  | { action: "complete"; result: AnalysisResult; cache: boolean };
export type Reply = {
  state: RunStatus | "missing";
  dispatch?: Dispatch;
  allowed?: boolean;
};

export function jobs(sql: Sql, teamId: string) {
  const rows = sql
    .exec<
      Job & {
        coverage: string | null;
        error: string | null;
        paid: number | null;
        clips: number;
        seen: number;
      }
    >(
      `SELECT j.*,json_extract(b.actual,'$.totalMicros') paid,
      (SELECT count(*) FROM hone_clips WHERE job=j.id) clips,
      (SELECT count(*) FROM hone_clips c JOIN hone_reads r ON r.clip=c.id WHERE c.job=j.id AND r.observed IS NOT NULL) seen
      FROM hone_jobs j JOIN hone_budget_jobs b ON b.team_id=j.team_id AND b.job_id=j.id
      WHERE j.team_id=? ORDER BY j.created DESC,j.id DESC LIMIT 40`,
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
    coverage: r.coverage ? (JSON.parse(r.coverage) as Coverage) : null,
    error: r.error,
    paidMicros: r.paid,
    heldMicros:
      r.paid === null ? (JSON.parse(r.quote) as BudgetQuote).totalMicros : 0,
    clips: r.clips,
    seen: r.seen,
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
      level,
      startsAt,
      created,
      clips,
      seen,
      coverage,
      error,
    }) => ({
      id,
      gameId,
      title,
      state,
      level,
      startsAt,
      created,
      clips,
      seen,
      coverage,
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
export function videoOptions(
  sql: Sql,
  a: CoachingActor,
  env: Runtime & { LEAGUE_SOURCES_OFF?: string },
): VideoOptions {
  mediaPermission(sql, a);
  const games = sql
    .exec<GameRow>(
      `SELECT * FROM games WHERE team_id=? AND status IN ('scheduled','final')
    AND archived_at IS NULL AND ends_at<=? AND starts_at>=? AND ends_at>starts_at ORDER BY starts_at DESC LIMIT 80`,
      a.teamId,
      a.now,
      a.now - 180 * 86400,
    )
    .toArray()
    .map((g) => ({
      id: g.id,
      opponent: gameTitle(g),
      startsAt: g.starts_at,
      endsAt: g.ends_at,
      rink: g.rink,
      kind: g.kind,
      ...(fixtureSide(g) && { side: fixtureSide(g) }),
    }));
  const colors = teamMarks(sql, [a.teamId]).get(a.teamId)?.jerseyColors;
  return {
    ...videoUsage(sql, a, env),
    ...(colors && { colors }),
    games,
    teams: scoutTeams(sql, a.teamId, env),
    jobs: videoJobs(sql, a.teamId),
  };
}

function restore(sql: Sql, t: Ticket, j: Job, quote: BudgetQuote): Dispatch {
  const request = JSON.parse(j.request) as RunRequest;
  const numbers = sql
    .exec<{ number: number; goalie: number }>(
      `${assignedNumbers()} AND n.job=?`,
      j.id,
    )
    .toArray()
    .map((n) => ({ number: n.number, goalie: !!n.goalie }));
  const previous = quote.upgrade
    ? sql
        .exec<{ id: string }>(
          `SELECT id FROM hone_jobs WHERE team_id=? AND fixture=?
    AND level='medium' AND state='complete' AND active=1 AND cache=1`,
          t.teamId,
          j.fixture,
        )
        .toArray()[0]?.id
    : undefined;
  expectVideo(!quote.upgrade || previous);
  const endsAt = j.game_id
    ? sql
        .exec<{ ends_at: number }>(
          "SELECT ends_at FROM games WHERE id=?",
          j.game_id,
        )
        .one().ends_at
    : j.starts_at + 60 * (request.fixture?.minutes ?? 0);
  const rates = monthConfig(sql, t.teamId, quote.month);
  expectVideo(rates);
  return {
    ...t,
    perDownloadMicros: rates.perDownloadMicros,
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
  ["input", "Check the recording and its duration."],
  ["invalid_media", "Check the recording and its duration."],
  ["duration", "Check the recording and its duration."],
  ["timeout", "Analysis time ran out."],
]);
const failure = (code?: string) =>
  failures.get(code ?? "") ?? "Couldn’t complete the review.";
// Stored details can also include old operator messages. Only send recognized copy.
const publicFailures = new Set([...failures.values(), failure()]);

// Called only by the team's Workshop in a synchronous transaction. The runner
// receives jersey labels, never the list of person ids or a provider secret.
export function lifecycle(
  sql: Sql,
  t: Ticket,
  env: Runtime,
  now: number,
  enabled: boolean,
  update: Update,
): Reply {
  const j = sql
    .exec<Job>(
      "SELECT * FROM hone_jobs WHERE team_id=? AND id=?",
      t.teamId,
      t.id,
    )
    .toArray()[0];
  if (!j) return { state: "missing" };
  if (j.state !== "reserved" && j.state !== "running")
    return { state: j.state };
  const quote = JSON.parse(j.quote) as BudgetQuote;
  const allowed =
    enabled &&
    lineupSettings(sql, j.team_id).honePlusEnabled &&
    linked(sql, j) &&
    !!sql
      .exec("SELECT 1 FROM teams WHERE id=? AND archived_at IS NULL", j.team_id)
      .toArray().length;
  const active =
    allowed &&
    quote.month === budgetMonth(now) &&
    !!allocation(env, t.guildId, t.teamId, now);
  const key = { teamId: t.teamId, jobId: j.id };
  if (update.action === "check") return { state: j.state, allowed: active };
  if (update.action === "begin") {
    if (j.state === "reserved" && (!active || j.created < now - 1800)) {
      settleBudget(
        sql,
        { ...key, completed: false, actual: emptyUsage() },
        now,
      );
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
    return {
      state: "running",
      allowed: true,
      dispatch: restore(sql, t, j, quote),
    };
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
    const state = uncertain ? "uncertain" : "failed";
    sql.exec(
      "UPDATE hone_jobs SET state=?,error=?,updated=? WHERE id=?",
      state,
      uncertain ? "Cost unconfirmed. Funds held." : failure(update.error),
      now,
      j.id,
    );
    return { state };
  }
  expectVideo(update.action === "complete");
  const { result } = update;
  const usable = allowed && (!quote.upgrade || result.reviewed > 0);
  const state = usable ? "complete" : allowed ? "failed" : "cancelled";
  const coverage = usable
    ? saveEvidence(
        sql,
        {
          job: j.id,
          maxClips: quote.clips,
          seconds: restore(sql, t, j, quote).endsAt - j.starts_at,
          side: j.our_side,
          skatersOnly: j.kind === "scrimmage",
        },
        result,
        now,
      )
    : null;
  settleBudget(
    sql,
    {
      ...key,
      actual: result.usage,
      completed: usable,
      clips: usable ? result.reviewed : 0,
    },
    now,
  );
  sql.exec(
    `UPDATE hone_jobs SET state=?,active=?,updated=?,cache=?,coverage=?,error=? WHERE id=?`,
    state,
    Number(usable),
    now,
    Number(usable && update.cache && j.level === "medium"),
    coverage ? JSON.stringify(coverage) : null,
    state === "failed" ? failure("no_evidence") : null,
    j.id,
  );
  if (usable) {
    if (quote.upgrade)
      sql.exec(
        "UPDATE hone_jobs SET cache=0 WHERE team_id=? AND fixture=?",
        t.teamId,
        j.fixture,
      );
    refreshHone(sql, now, t.teamId);
  }
  return { state };
}

export function withdraw(sql: Sql, a: CoachingActor, id: unknown) {
  mediaPermission(sql, a);
  expectVideo(jobKey(id));
  const job = sql
    .exec<Job>("SELECT * FROM hone_jobs WHERE team_id=? AND id=?", a.teamId, id)
    .toArray()[0];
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
      cachePath(a.guildId, a.teamId, r.id),
      ...clips.map((c) => clipPath(a.guildId, a.teamId, r.id, c.source)),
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
  for (const r of pending) {
    const ticket = { guildId, ...r };
    await runner(core.env, ticket).start(ticket);
  }
}

export function sources(job: Dispatch) {
  return job.request.feeds.map((f) =>
    uploadPath(job.guildId, job.teamId, f.id),
  );
}
