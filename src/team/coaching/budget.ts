import { gameDateTime } from "../../core/game-clock";
import { DEFAULT_TIMEZONE } from "../../zones";
import {
  anthropicPacket,
  BudgetError,
  checkedConfig,
  checkedRequest,
  checkedUsage,
  checkId,
  checkNumber,
  emptyUsage,
  legacyFilmHold,
  limitMicros,
  openaiPacket,
  originalPacket,
  priceBudget,
  reserveMicros,
  screenRates,
  totalCost,
  verificationPacket,
} from "./budget-pricing";
import type { FilmProfile } from "./film-limits";
import { stagingMicros } from "./staging";

export { BudgetError };

type Sql = Pick<SqlStorage, "exec">;

// A Workshop belongs to one server. Money is integer millionths of a US dollar.
// All times are Unix seconds. Hold and settle in the job's transactionSync.
export type BudgetLevel = "quick" | "medium" | "deep" | "own";
export type BudgetUsage = {
  processingMicros: number;
  recordingMicros: number;
  attemptMicros: number;
  openaiMicros: number;
  anthropicMicros: number;
  footageMinutes: number;
  downloads: number;
  downloadMinutes: number;
};

/** Server-only allocations for a single Pacific month. Verification includes
 * recording fees and limits, benchmarked processing and allocated balances
 * for each model provider. Never accept this object from a job requester. */
export type BudgetConfig = {
  teamId: string;
  month: string;
  verified: true;
  /** Explicit operator funding. Never derive this from plan or grant credits. */
  monthlyLimitMicros?: number;
  fixedMicros: number;
  subscriptionMicros: number;
  perGameMicros: number;
  perDownloadMicros: number;
  perFeedHourMicros: number;
  perIngestMicros: number;
  perAttemptMicros: number;
  openaiMicros: number;
  /** Historic allocation only. New jobs never draw from this balance. */
  anthropicMicros?: number;
  footageMinutes: number;
  downloads: number;
  downloadMinutes: number;
};

type JobKey = { teamId: string; jobId: string };
export type BudgetRequest = JobKey & {
  /** Canonical fixture + evidence revision shared by both sides. */
  fixtureId: string;
  level: BudgetLevel;
  /** Rounded-up minutes per feed. Zero duration is valid for cached work only. */
  minutes: number;
  /** Include every camera angle. */
  feeds: number;
  /** Only authorized, uncached 30-minute blocks. Uploads use zero. */
  downloads: number;
  /** Eligible total for the fixture, including any already reviewed. */
  rankedClips?: number;
  /** Preserved when comparing a request against an earlier hold. */
  gamesRemaining?: number;
  /** Started eight-second windows on the game clock for a fresh screening. */
  screenWindows?: number;
  profile?: FilmProfile;
};

export type BudgetQuote = JobKey &
  BudgetUsage & {
    /** Absent on reservations issued before all film processing moved to OpenAI. */
    protocol?: 3;
    profile?: FilmProfile;
    fixtureId: string;
    month: string;
    level: BudgetLevel;
    totalMicros: number;
    clips: number;
    /** Only on a settled receipt where some primary reviews needed no check. */
    crossChecks?: number;
    /** Authorized timeline pass. Absent on legacy jobs, Quick and cache upgrades. */
    screenWindows?: number;
    summary: boolean;
    upgrade: boolean;
    duplicate: boolean;
    state: "quick" | "quoted" | "held" | "settled";
  };

export type BudgetSettlement = JobKey & {
  /** Only a completed job can omit its final meters and consume the entire hold. */
  actual?: BudgetUsage;
  completed?: boolean;
  clips?: number;
  /** A cache-only review with no candidates can finish on the primary alone. */
  crossChecks?: number;
};

type Attribution = {
  spentMicros: number;
  heldMicros: number;
};

export type BudgetSnapshot = Attribution & {
  limitMicros: number;
  availableMicros: number;
  month: string;
  teamId: string;
  configured: boolean;
  perIngestMicros?: number;
  reserveMicros: number;
  fixedMicros: number;
  subscriptionMicros: number;
  own: Attribution;
  scout: Attribution;
  spent: BudgetUsage;
  held: BudgetUsage;
  remaining: Pick<
    BudgetUsage,
    | "openaiMicros"
    | "anthropicMicros"
    | "footageMinutes"
    | "downloads"
    | "downloadMinutes"
  >;
};

const checkTime = (now: number) => checkNumber(now, 253_402_300_799);
export function budgetMonth(now: number) {
  checkTime(now);
  return gameDateTime(now, DEFAULT_TIMEZONE)
    .toPlainDate()
    .toPlainYearMonth()
    .toString();
}

export function initBudget(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_budget_months (
    team_id TEXT NOT NULL, month TEXT NOT NULL, config TEXT NOT NULL,
    PRIMARY KEY (team_id, month)
  )`);
  // A staging receipt outlives the temporary upload, including failed creates.
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_budget_staging (
    id TEXT PRIMARY KEY, team_id TEXT NOT NULL, month TEXT NOT NULL,
    request_id TEXT NOT NULL, level TEXT NOT NULL CHECK(level IN ('own','medium','deep')),
    micros INTEGER NOT NULL CHECK(micros>0),
    state TEXT NOT NULL CHECK(state IN ('starting','open','writing','finishing','complete','aborted','failed')),
    UNIQUE(team_id,request_id),
    FOREIGN KEY (team_id,month) REFERENCES hone_budget_months(team_id,month)
  )`);
  sql.exec(
    "CREATE INDEX IF NOT EXISTS hone_staging_period ON hone_budget_staging(team_id,month)",
  );
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_budget_jobs (
    team_id TEXT NOT NULL, job_id TEXT NOT NULL, month TEXT NOT NULL,
    fixture_id TEXT NOT NULL, level TEXT NOT NULL, request TEXT NOT NULL,
    held TEXT NOT NULL, created_at INTEGER NOT NULL,
    metered TEXT, actual TEXT, completed INTEGER, settled_at INTEGER,
    PRIMARY KEY (team_id, job_id),
    CHECK (level IN ('own','medium','deep')),
    CHECK ((actual IS NULL) = (completed IS NULL) AND (actual IS NULL) = (settled_at IS NULL))
  )`);
  // A request for the other side of a fixture can have its own retry key.
  // Keep it bound to the same outcome even if the original run later fails.
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_budget_aliases (
    team_id TEXT NOT NULL, job_id TEXT NOT NULL, request TEXT NOT NULL,
    original_id TEXT NOT NULL, PRIMARY KEY (team_id, job_id),
    FOREIGN KEY (team_id, original_id) REFERENCES hone_budget_jobs(team_id, job_id)
  )`);
  sql.exec(
    "CREATE INDEX IF NOT EXISTS hone_budget_period ON hone_budget_jobs(team_id, month)",
  );
  sql.exec(`CREATE UNIQUE INDEX IF NOT EXISTS hone_budget_active
    ON hone_budget_jobs(team_id, fixture_id) WHERE actual IS NULL`);
  sql.exec(
    "CREATE INDEX IF NOT EXISTS hone_budget_fixture ON hone_budget_jobs(team_id, fixture_id)",
  );
}

export function monthConfig(sql: Sql, teamId: string, month: string) {
  const row = sql
    .exec<{ config: string }>(
      "SELECT config FROM hone_budget_months WHERE team_id=? AND month=?",
      teamId,
      month,
    )
    .toArray()[0];
  return row ? (JSON.parse(row.config) as BudgetConfig) : undefined;
}

// Reports and admission must agree on whether today's verified allocation
// still matches the one frozen on this month's first debit. Retiring the
// old provider must preserve its allocation for outstanding receipts.
export function matchesAllocation(stored: BudgetConfig, current: BudgetConfig) {
  const comparable =
    current.anthropicMicros === 0
      ? { ...current, anthropicMicros: stored.anthropicMicros }
      : current;
  return JSON.stringify(stored) === JSON.stringify(comparable);
}

/** Fixed services and subscription share are included exactly once in total spent. */
export function getBudget(
  sql: Sql,
  teamId: string,
  now: number,
  config?: BudgetConfig,
): BudgetSnapshot {
  checkId(teamId);
  const month = budgetMonth(now);
  const stored = monthConfig(sql, teamId, month);
  const current = config && checkedConfig(config, teamId, month);
  // A settings edit cannot reset this month's provider or recording limits.
  if (stored && current && !matchesAllocation(stored, current))
    throw new BudgetError("configuration");
  const rates = stored ?? current;
  const fixedMicros = rates?.fixedMicros ?? 0;
  const subscriptionMicros = rates?.subscriptionMicros ?? 0;
  const fixed = fixedMicros + subscriptionMicros;
  const ceiling = rates?.monthlyLimitMicros ?? limitMicros;
  const regular = rates ? ceiling - reserveMicros - fixed : 0;
  // Attribute usage by source while protecting a single service balance.
  const own = { spentMicros: 0, heldMicros: 0 };
  const scout = { spentMicros: 0, heldMicros: 0 };
  const held = emptyUsage(),
    spent = emptyUsage();
  const rows = sql.exec<BudgetUsage & { own: number; pending: number }>(
    `
    SELECT own,pending,
      SUM(json_extract(usage,'$.processingMicros')) AS processingMicros,
      SUM(json_extract(usage,'$.recordingMicros')) AS recordingMicros,
      SUM(json_extract(usage,'$.attemptMicros')) AS attemptMicros,
      SUM(json_extract(usage,'$.openaiMicros')) AS openaiMicros,
      SUM(json_extract(usage,'$.anthropicMicros')) AS anthropicMicros,
      SUM(json_extract(usage,'$.footageMinutes')) AS footageMinutes,
      SUM(json_extract(usage,'$.downloads')) AS downloads,
      SUM(json_extract(usage,'$.downloadMinutes')) AS downloadMinutes
    FROM (
      SELECT level='own' AS own, actual IS NULL AS pending, COALESCE(actual,held) AS usage
      FROM hone_budget_jobs WHERE team_id=? AND month=?
    ) GROUP BY own,pending
  `,
    teamId,
    month,
  );
  for (const row of rows) {
    const usage = row.pending ? held : spent;
    const side = row.own ? own : scout;
    const total = totalCost(row);
    side[row.pending ? "heldMicros" : "spentMicros"] += total;
    for (const key of Object.keys(usage) as (keyof BudgetUsage)[])
      usage[key] += row[key];
  }
  // Uploads are charged once at creation. Analysis ingest only covers
  // downloaded blocks, and job settlement cannot refund an uploaded file.
  for (const row of sql.exec<{ own: number; micros: number }>(
    `SELECT level='own' AS own, SUM(micros) AS micros
     FROM hone_budget_staging WHERE team_id=? AND month=? GROUP BY 1`,
    teamId,
    month,
  )) {
    const side = row.own ? own : scout;
    side.spentMicros += row.micros;
    spent.processingMicros += row.micros;
  }
  function left(key: keyof BudgetSnapshot["remaining"]) {
    return (rates?.[key] ?? 0) - held[key] - spent[key];
  }
  return {
    teamId,
    month,
    configured: !!current,
    ...(current && { perIngestMicros: current.perIngestMicros }),
    limitMicros: ceiling,
    reserveMicros,
    fixedMicros,
    subscriptionMicros,
    spentMicros: fixed + totalCost(spent),
    heldMicros: totalCost(held),
    availableMicros: regular - totalCost(spent) - totalCost(held),
    own,
    scout,
    spent,
    held,
    remaining: {
      openaiMicros: left("openaiMicros"),
      anthropicMicros: left("anthropicMicros"),
      footageMinutes: left("footageMinutes"),
      downloads: left("downloads"),
      downloadMinutes: left("downloadMinutes"),
    },
  };
}

function freezeMonth(sql: Sql, rates: BudgetConfig) {
  sql.exec(
    "INSERT OR IGNORE INTO hone_budget_months(team_id,month,config) VALUES(?,?,?)",
    rates.teamId,
    rates.month,
    JSON.stringify(rates),
  );
}

/** Commit inside the upload creation transaction, before any external I/O. */
export function debitStaging(
  sql: Sql,
  input: {
    teamId: string;
    requestId: string;
    id: string;
    level: Exclude<BudgetLevel, "quick">;
    bytes: number;
    ceiling?: number;
  },
  now: number,
  config?: BudgetConfig,
) {
  const { teamId, requestId, id, level, bytes } = input;
  const rates = checkedConfig(config, teamId, budgetMonth(now));
  const budget = getBudget(sql, teamId, now, rates);
  const left = budget.remaining;
  // Either source can fund a Balanced review. Do not charge for an
  // upload if even one batch plus a single reviewed clip would be impossible.
  const { action, wide } = screenRates("balanced");
  if (
    !left.footageMinutes ||
    left.openaiMicros < openaiPacket + verificationPacket + action + wide
  )
    throw new BudgetError("allowance");
  const micros = stagingMicros(bytes, rates.perIngestMicros);
  if (input.ceiling !== undefined && micros > input.ceiling)
    throw new BudgetError("exceeded");
  if (micros > budget.availableMicros) throw new BudgetError("budget");
  freezeMonth(sql, rates);
  sql.exec(
    `INSERT INTO hone_budget_staging(id,team_id,month,request_id,level,micros,state)
      VALUES(?,?,?,?,?,?,'starting')`,
    id,
    teamId,
    rates.month,
    requestId,
    level,
    micros,
  );
  return micros;
}

type Job = {
  created_at: number;
  metered: string | null;
  request: string;
  held: string;
  actual: string | null;
  completed: number | null;
};
function findJob(sql: Sql, key: JobKey) {
  return sql
    .exec<Job>(
      "SELECT request,held,actual,completed,metered,created_at FROM hone_budget_jobs WHERE team_id=? AND job_id=?",
      key.teamId,
      key.jobId,
    )
    .toArray()[0];
}
type Receipt = Pick<Job, "held" | "actual">;

function receipt(row: Receipt): BudgetQuote {
  return JSON.parse(row.actual ?? row.held) as BudgetQuote;
}

/** Resolve a request previously bound to a particular attempt. The browser
 * may retry it after the source was consumed, the job failed, or another
 * attempt started. None of those events grant permission to spend twice. */
export function priorAlias(
  sql: Sql,
  key: JobKey,
  fixtureId: string,
  level: BudgetLevel,
) {
  const row = sql
    .exec<Receipt & { request: string }>(
      `SELECT a.request,j.held,j.actual FROM hone_budget_aliases a
    JOIN hone_budget_jobs j ON j.team_id=a.team_id AND j.job_id=a.original_id
    WHERE a.team_id=? AND a.job_id=?`,
      key.teamId,
      key.jobId,
    )
    .toArray()[0];
  if (!row) return;
  const request = JSON.parse(row.request) as BudgetRequest;
  if (request.fixtureId !== fixtureId || request.level !== level)
    throw new BudgetError("conflict");
  return { ...receipt(row), duplicate: true };
}

/** A duplicate can reference an upload which has already been consumed.
 * Reuse the original authorization without validating its bytes a second time. */
export function bindDuplicate(
  sql: Sql,
  input: JobKey,
  original: string,
  level: BudgetLevel,
) {
  const row = findJob(sql, { teamId: input.teamId, jobId: original });
  if (!row || findJob(sql, input)) throw new BudgetError("conflict");
  const request = JSON.parse(row.request) as BudgetRequest;
  sql.exec(
    "INSERT INTO hone_budget_aliases(team_id,job_id,request,original_id) VALUES(?,?,?,?)",
    input.teamId,
    input.jobId,
    JSON.stringify({ ...request, level, jobId: input.jobId }),
    original,
  );
  return { ...receipt(row), duplicate: true };
}

/** Quotes do not reserve anything. A repeat returns the original job, never permission to dispatch again. */
export function quoteBudget(
  sql: Sql,
  input: BudgetRequest,
  now: number,
  config?: BudgetConfig,
): BudgetQuote {
  const request = checkedRequest(input);
  const month = budgetMonth(now);
  const { teamId, fixtureId, level, jobId } = request;
  if (level === "quick")
    return {
      teamId,
      fixtureId,
      level,
      jobId,
      month,
      ...emptyUsage(),
      totalMicros: 0,
      clips: 0,
      summary: false,
      upgrade: false,
      duplicate: false,
      state: "quick",
    };
  const job =
    findJob(sql, request) ??
    sql
      .exec<Receipt & { request: string }>(
        `SELECT a.request,j.held,j.actual FROM hone_budget_aliases a
         JOIN hone_budget_jobs j ON j.team_id=a.team_id AND j.job_id=a.original_id
         WHERE a.team_id=? AND a.job_id=?`,
        teamId,
        jobId,
      )
      .toArray()[0];
  if (job) {
    const prior = receipt(job);
    // Older requests stored the numeric default. Replaying one after a
    // ceiling change must not change the job or its original receipt.
    if (
      job.request !== JSON.stringify(request) &&
      !prior.protocol &&
      input.rankedClips === undefined
    )
      request.rankedClips = { medium: 40, deep: 60, own: 192 }[level];
    if (job.request !== JSON.stringify(request))
      throw new BudgetError("conflict");
    return { ...prior, duplicate: true };
  }
  // An ongoing Deep upgrade does not hide a previously completed Medium run.
  const prior = sql
    .exec<Receipt>(
      `SELECT held,actual FROM hone_budget_jobs
      WHERE team_id=? AND fixture_id=? AND (completed=1 OR actual IS NULL)
      ORDER BY CASE WHEN ?='medium' THEN completed END DESC, level='deep' DESC LIMIT 1`,
      teamId,
      fixtureId,
      level,
    )
    .toArray()[0];
  const reuse = prior && receipt(prior);
  if (reuse) {
    if (level === "own" && reuse.level !== "own")
      throw new BudgetError("conflict");
    if (level !== "deep" || reuse.level !== "medium")
      return { ...reuse, duplicate: true };
    if (reuse.state === "held") throw new BudgetError("pending");
  }
  const rates = checkedConfig(config, teamId, month);
  const budget = getBudget(sql, teamId, now, rates);
  // An interrupted acquisition may have already paid the per-game fee.
  // Never waive a block fee or reuse an unconfirmed debit.
  if (
    !reuse &&
    request.downloads &&
    rates.perGameMicros &&
    sql
      .exec(
        `SELECT 1 FROM hone_budget_jobs
      WHERE team_id=? AND month=? AND fixture_id=? AND completed=0 AND
        json_extract(actual,'$.recordingMicros') - json_extract(actual,'$.downloads') * ? >= ?
      LIMIT 1`,
        teamId,
        month,
        fixtureId,
        rates.perDownloadMicros,
        rates.perGameMicros,
      )
      .toArray().length
  )
    rates.perGameMicros = 0;
  return priceBudget(request, budget, rates, reuse);
}

/** Call inside the same transactionSync that creates the dispatchable job. */
export function holdBudget(
  sql: Sql,
  input: BudgetRequest,
  now: number,
  config?: BudgetConfig,
): BudgetQuote {
  const quote = quoteBudget(sql, input, now, config);
  if (quote.state === "quick") return quote;
  const { teamId, month, jobId, fixtureId, level } = quote;
  const request = JSON.stringify(checkedRequest(input));
  if (quote.duplicate) {
    if (input.jobId !== jobId)
      sql.exec(
        `INSERT OR IGNORE INTO hone_budget_aliases(team_id,job_id,request,original_id)
        VALUES(?,?,?,?)`,
        teamId,
        input.jobId,
        request,
        jobId,
      );
    return quote;
  }
  const rates = checkedConfig(config, teamId, month);
  freezeMonth(sql, rates);
  const hold: BudgetQuote = { ...quote, state: "held" };
  sql.exec(
    `INSERT INTO hone_budget_jobs(team_id,job_id,month,fixture_id,level,request,held,created_at)
    VALUES(?,?,?,?,?,?,?,?)`,
    teamId,
    jobId,
    month,
    fixtureId,
    level,
    request,
    JSON.stringify(hold),
    now,
  );
  return hold;
}

function readMeters(
  sql: Sql,
  report: JobKey & { actual?: BudgetUsage },
  now: number,
) {
  checkId(report.teamId);
  checkId(report.jobId);
  checkTime(now);
  const job = findJob(sql, report);
  if (!job) throw new BudgetError("missing");
  if (now < job.created_at) throw new BudgetError("invalid");
  const hold = JSON.parse(job.held) as BudgetQuote;
  const config = monthConfig(sql, hold.teamId, hold.month);
  if (!config) throw new BudgetError("configuration");
  const minimum = job.metered
    ? (JSON.parse(job.metered) as BudgetUsage)
    : undefined;
  const usage = checkedUsage(report.actual ?? hold, hold, config, minimum);
  return { job, hold, usage };
}

/** Cumulative confirmed charges survive cancellation or eviction. A checkpoint
 * can never reduce a meter, release a hold, or authorize a second dispatch. */
export function recordBudgetUsage(
  sql: Sql,
  report: JobKey & { actual: BudgetUsage },
  now: number,
) {
  if (!report.actual) throw new BudgetError("invalid");
  const { job, usage } = readMeters(sql, report, now);
  const encoded = JSON.stringify(usage);
  if (job.metered === encoded) return;
  if (job.actual !== null) throw new BudgetError("conflict");
  sql.exec(
    "UPDATE hone_budget_jobs SET metered=? WHERE team_id=? AND job_id=? AND actual IS NULL",
    encoded,
    report.teamId,
    report.jobId,
  );
}

/** Reconcile the original month's hold, even after restart, rollover or disabling the team. */
export function settleBudget(
  sql: Sql,
  settlement: BudgetSettlement,
  now: number,
): BudgetQuote {
  const { job, hold, usage } = readMeters(sql, settlement, now);
  const completed = settlement.completed ?? false;
  if (typeof completed !== "boolean") throw new BudgetError("invalid");
  if (!completed && !settlement.actual) throw new BudgetError("pending");
  const clips = settlement.clips ?? (completed ? hold.clips : 0);
  checkNumber(clips, hold.clips);
  if (completed && hold.upgrade && !clips) throw new BudgetError("evidence");
  const { crossChecks } = settlement;
  if (crossChecks !== undefined) {
    checkNumber(crossChecks, clips);
    if (
      !completed ||
      !settlement.actual ||
      legacyFilmHold(hold) ||
      (!hold.upgrade && hold.screenWindows === undefined)
    )
      throw new BudgetError("invalid");
    if (
      !hold.protocol &&
      hold.upgrade &&
      (usage.openaiMicros < clips ||
        usage.openaiMicros > originalPacket * clips ||
        usage.anthropicMicros < crossChecks ||
        usage.anthropicMicros > anthropicPacket * crossChecks)
    )
      throw new BudgetError("invalid");
  }
  const primaryOnly = hold.upgrade && crossChecks === 0;
  if (hold.protocol && completed && hold.upgrade) {
    const checked = crossChecks ?? clips;
    if (
      usage.openaiMicros < clips + checked ||
      usage.openaiMicros > clips * openaiPacket + checked * verificationPacket
    )
      throw new BudgetError("invalid");
  }
  if (
    clips &&
    (!completed ||
      !usage.openaiMicros ||
      (!hold.protocol && !usage.anthropicMicros && !primaryOnly))
  )
    throw new BudgetError("invalid");
  const settled: BudgetQuote = {
    ...hold,
    ...usage,
    summary: completed && hold.summary && usage.openaiMicros > 0,
    clips,
    ...(crossChecks !== undefined && crossChecks < clips && { crossChecks }),
    totalMicros: totalCost(usage),
    state: "settled",
  };
  if (job.actual !== null) {
    if (
      job.completed !== Number(completed) ||
      job.actual !== JSON.stringify(settled)
    )
      throw new BudgetError("conflict");
    return { ...settled, duplicate: true };
  }
  sql.exec(
    `UPDATE hone_budget_jobs SET actual=?,completed=?,settled_at=?
    WHERE team_id=? AND job_id=? AND actual IS NULL`,
    JSON.stringify(settled),
    Number(completed),
    now,
    hold.teamId,
    hold.jobId,
  );
  return settled;
}
