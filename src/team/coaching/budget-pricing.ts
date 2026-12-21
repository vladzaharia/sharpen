import { InputError } from "../../errors";
import type {
  BudgetConfig,
  BudgetQuote,
  BudgetRequest,
  BudgetSnapshot,
  BudgetUsage,
} from "./budget";
import { filmLimits as ceilings, type FilmProfile } from "./film-limits";

export const limitMicros = 100_000_000;
export const reserveMicros = 20_000_000;

const refusals = {
  configuration: "Video analysis is unavailable.",
  invalid: "Check the recording details.",
  budget:
    "Not enough analysis capacity this month. Choose fewer games or a shorter recording.",
  evidence: "No new clips qualify for review.",
  allowance: "Not enough recording time or downloads remain.",
  conflict: "This analysis has already changed.",
  pending: "Wait for the current analysis to finish.",
  missing: "This analysis has no reservation.",
  exceeded: "The analysis exceeds its reservation.",
};

export class BudgetError extends InputError {
  constructor(readonly code: keyof typeof refusals) {
    super(refusals[code]);
    this.name = "BudgetError";
  }
}

export function checkId(value: string) {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 512 ||
    value.trim() !== value ||
    /\p{Cc}/u.test(value)
  )
    throw new BudgetError("invalid");
}

const whole = (value: number, max: number) =>
  Number.isSafeInteger(value) && value >= 0 && value <= max;
export function checkNumber(value: number, max: number) {
  if (!whole(value, max)) throw new BudgetError("invalid");
}

// Use only independently allocated provider balances and verified prices.
// Do not persist additional input fields from settings or dispatch envelopes.
export function checkedConfig(
  c: BudgetConfig | undefined,
  teamId: string,
  month: string,
): BudgetConfig {
  if (c?.verified !== true || c.month !== month || c.teamId !== teamId)
    throw new BudgetError("configuration");
  const ceiling =
    c.monthlyLimitMicros === undefined ? limitMicros : c.monthlyLimitMicros;
  if (!whole(ceiling, Number.MAX_SAFE_INTEGER) || ceiling < reserveMicros)
    throw new BudgetError("configuration");
  const rates = {
    fixedMicros: c.fixedMicros,
    subscriptionMicros: c.subscriptionMicros,
    perGameMicros: c.perGameMicros,
    perDownloadMicros: c.perDownloadMicros,
    perFeedHourMicros: c.perFeedHourMicros,
    perIngestMicros: c.perIngestMicros,
    perAttemptMicros: c.perAttemptMicros,
    openaiMicros: c.openaiMicros,
    anthropicMicros: c.anthropicMicros === undefined ? 0 : c.anthropicMicros,
    footageMinutes: c.footageMinutes,
    downloads: c.downloads,
    downloadMinutes: c.downloadMinutes,
  };
  if (
    // Keep individual rates and recording quantities bounded. The monthly
    // fees share the verified ceiling below. Provider balances may span teams.
    Object.entries(rates).some(([key, value]) => {
      const monthly =
        key === "openaiMicros" ||
        key === "anthropicMicros" ||
        key === "fixedMicros" ||
        key === "subscriptionMicros";
      return !whole(value, monthly ? Number.MAX_SAFE_INTEGER : limitMicros);
    }) ||
    !rates.perFeedHourMicros ||
    !rates.perIngestMicros ||
    !rates.perAttemptMicros ||
    rates.fixedMicros + rates.subscriptionMicros > ceiling - reserveMicros
  )
    throw new BudgetError("configuration");
  // Keep the serialized pre-credit policy stable across deploys.
  return {
    teamId,
    month,
    verified: true,
    ...rates,
    ...(ceiling !== limitMicros && { monthlyLimitMicros: ceiling }),
  };
}

const blockMinutes = 30;
// Protocol 3. Both passes share a single allocation. Include reasoning
// in the output limits and reserve a blind check for every selected cut.
export const openaiPacket = 46_000;
export const verificationPacket = 23_000;
export const screeningBatch = 1_500;
export const wideBatch = 1_500;
export const filmProtocol = 3;

// The standard-3 estimate includes two cores, allocated memory and disk.
// Reserve one third for Workers and transfer, plus a shutdown margin.
export const computeMicrosPerSecond = (3 * 62) / 2;
export const shutdownSeconds = 60;

// Keep in sync with processor/job.py and processor/screening.py. Even a
// short recording needs time for one screening batch, a close review and
// delivery. A cached upgrade has already screened and retained the film.
export function minimumRunSeconds(
  q: Pick<BudgetQuote, "screenWindows" | "level" | "upgrade">,
) {
  if (q.upgrade) return 195 + 150;
  if (q.screenWindows === undefined) return 1;
  const context =
    q.level === "own" ? 0 : 2 * Math.min(180, q.screenWindows * 8);
  return 135 + 195 + 150 + context;
}

export function screenRates(profile?: FilmProfile) {
  if (profile === "balanced") return { action: 15_000, wide: wideBatch };
  if (profile === "detailed") return { action: 15_000, wide: 15_000 };
  if (profile !== undefined) throw new BudgetError("invalid");
  return { action: screeningBatch, wide: wideBatch };
}

// Validate older, already dispatched receipts at their original rates.
export const originalPacket = 18_000;
export const anthropicPacket = 1_800;
export const previousPacket = 36_000;
export const originalBatch = 1_500;

// Only an already issued, unscreened reservation can use the former tariff.
// Determine this from the original server-side hold, never the processor.
export function legacyFilmHold(quote: BudgetQuote) {
  return (
    quote.screenWindows === undefined &&
    quote.clips > 0 &&
    quote.anthropicMicros === quote.clips * previousPacket
  );
}

export function checkedRequest(r: BudgetRequest): BudgetRequest {
  checkId(r.teamId);
  checkId(r.jobId);
  checkId(r.fixtureId);
  if (typeof r.level !== "string" || !Object.hasOwn(ceilings, r.level))
    throw new BudgetError("invalid");
  const { teamId, jobId, fixtureId, level, minutes, feeds, downloads } = r;
  const {
    rankedClips = ceilings[level],
    gamesRemaining = 1,
    screenWindows,
    profile,
  } = r;
  if (profile !== undefined) {
    if (screenWindows === undefined) throw new BudgetError("invalid");
    screenRates(profile);
  }
  for (const count of [minutes, feeds, downloads, rankedClips, gamesRemaining])
    checkNumber(count, 1_000_000);
  if (!gamesRemaining || minutes * feeds > 1_000_000)
    throw new BudgetError("invalid");
  if (
    screenWindows !== undefined &&
    (!whole(screenWindows, 1800) || !screenWindows)
  )
    throw new BudgetError("invalid");
  return {
    teamId,
    jobId,
    fixtureId,
    level,
    minutes,
    feeds,
    downloads,
    rankedClips,
    gamesRemaining,
    ...(screenWindows !== undefined && { screenWindows }),
    ...(profile !== undefined && { profile }),
  };
}

export function emptyUsage(): BudgetUsage {
  return {
    processingMicros: 0,
    recordingMicros: 0,
    attemptMicros: 0,
    openaiMicros: 0,
    anthropicMicros: 0,
    footageMinutes: 0,
    downloads: 0,
    downloadMinutes: 0,
  };
}
export function totalCost(usage: BudgetUsage) {
  return (
    usage.processingMicros +
    usage.recordingMicros +
    usage.attemptMicros +
    usage.openaiMicros +
    usage.anthropicMicros
  );
}

function recordingCost(c: BudgetConfig, downloads: number) {
  return downloads ? c.perGameMicros + c.perDownloadMicros * downloads : 0;
}

/** Every service needs its own final meter before a refund. */
export function checkedUsage(
  actual: BudgetUsage,
  hold: BudgetQuote,
  config: BudgetConfig,
  minimum?: BudgetUsage,
) {
  const usage = emptyUsage();
  for (const key of Object.keys(usage) as (keyof BudgetUsage)[]) {
    if (!whole(actual[key], hold[key])) throw new BudgetError("exceeded");
    if (minimum && actual[key] < minimum[key])
      throw new BudgetError("conflict");
    usage[key] = actual[key];
  }
  const sourceFee =
    hold.recordingMicros - hold.downloads * config.perDownloadMicros;
  if (
    usage.downloadMinutes !== usage.downloads * blockMinutes ||
    (usage.downloads > 0 &&
      usage.recordingMicros <
        sourceFee + usage.downloads * config.perDownloadMicros)
  )
    throw new BudgetError("invalid");
  return usage;
}

/** HP6. One authorization covers one attempt. A fresh attempt needs a new hold.
 * Verified feed-hour rates cover every detector, line checks, tracking, jerseys,
 * retention and transfer. Ingest includes staging. Attempt includes dispatch,
 * orchestration and delivery. Reserve 1.5x variable costs, exact recording fees.
 */
export function priceBudget(
  request: BudgetRequest,
  budget: BudgetSnapshot,
  config: BudgetConfig,
  reuse?: BudgetQuote,
): BudgetQuote {
  const { teamId, jobId, fixtureId, level } = request;
  const upgrade = !!reuse;
  if (!upgrade && (!request.feeds || !request.minutes))
    throw new BudgetError("invalid");
  const downloads = upgrade ? 0 : request.downloads;
  const downloadMinutes = downloads * blockMinutes;
  const footageMinutes = upgrade ? 0 : request.feeds * request.minutes;
  const left = budget.remaining;
  if (
    footageMinutes > left.footageMinutes ||
    downloads > left.downloads ||
    downloadMinutes > left.downloadMinutes
  )
    throw new BudgetError("allowance");
  const analysis = Math.ceil((footageMinutes * config.perFeedHourMicros) / 60);
  const ingest = downloads * config.perIngestMicros;
  const processingMicros = Math.ceil(((analysis + ingest) * 3) / 2);
  const recordingMicros = recordingCost(config, downloads);
  // Reserve the full game for both screeners before sizing detailed reviews.
  const screenWindows = upgrade ? undefined : request.screenWindows;
  const profile = upgrade ? undefined : request.profile;
  // A low feed rate must not authorize a job that would time out before
  // the first review. Allow a minute for startup and staging.
  const minimum = minimumRunSeconds({ level, screenWindows, upgrade });
  const attemptMicros = Math.max(
    Math.ceil((config.perAttemptMicros * 3) / 2),
    upgrade || screenWindows !== undefined
      ? (minimum + shutdownSeconds + 60) * computeMicrosPerSecond -
          processingMicros
      : 0,
  );
  const rates = screenRates(profile);
  const screening =
    screenWindows === undefined
      ? 0
      : Math.ceil(screenWindows / 4) * (rates.action + rates.wide);
  const base = processingMicros + attemptMicros + recordingMicros + screening;
  // Price the requested film against actual service capacity. Never ration
  // its detail by calendar date, use by other players or a forecast of games.
  const pair = openaiPacket + verificationPacket;
  const room = budget.availableMicros - base;
  const openai = left.openaiMicros - screening;
  if (room < 0 || openai < 0) throw new BudgetError("budget");

  const eligible = Math.min(
    upgrade ? ceilings.deep - ceilings.medium : ceilings[level],
    Math.max(
      0,
      Math.min(ceilings[level], request.rankedClips ?? ceilings[level]) -
        (reuse?.clips ?? 0),
    ),
  );
  if ((upgrade || screening) && !eligible) throw new BudgetError("evidence");
  const clips = Math.min(eligible, Math.floor(Math.min(room, openai) / pair));
  // A routing pass alone cannot produce a review.
  if ((upgrade || screening) && !clips) throw new BudgetError("budget");
  const usage = {
    processingMicros,
    recordingMicros,
    attemptMicros,
    openaiMicros: screening + clips * (openaiPacket + verificationPacket),
    anthropicMicros: 0,
    footageMinutes,
    downloads,
    downloadMinutes,
  };
  return {
    teamId,
    jobId,
    fixtureId,
    level,
    month: budget.month,
    ...usage,
    totalMicros: totalCost(usage),
    clips,
    ...(screenWindows !== undefined && { screenWindows }),
    ...(profile !== undefined && { profile }),
    protocol: filmProtocol,
    summary: false,
    upgrade,
    duplicate: false,
    state: "quoted",
  };
}
