import { InputError } from "../../errors";
import type {
  BudgetConfig,
  BudgetQuote,
  BudgetRequest,
  BudgetUsage,
  RecordingUse,
} from "./budget";
import { filmLimits as ceilings, type FilmProfile } from "./film-limits";

const refusals = {
  configuration: "Video analysis is unavailable.",
  invalid: "Check the recording details.",
  evidence: "No new clips qualify for review.",
  allowance: "Not enough recording time or downloads remain.",
  conflict: "This analysis has already changed.",
  pending: "Wait for the current analysis to finish.",
  missing: "This analysis has no reservation.",
  exceeded: "The analysis exceeds its reservation.",
};

export class BudgetError extends InputError {
  // Written out: the browser checks read this file without a compiler.
  readonly code: keyof typeof refusals;
  constructor(code: keyof typeof refusals) {
    super(refusals[code]);
    this.code = code;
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

// No optional rate card means provider receipts only. Do not invent a
// subscription price, recording quota or an estimate of the OpenAI balance.
export function providerRates(teamId: string, month: string): BudgetConfig {
  return {
    teamId,
    month,
    verified: false,
    source: "provider",
    fixedMicros: 0,
    subscriptionMicros: 0,
    perGameMicros: 0,
    perDownloadMicros: 0,
    perFeedHourMicros: 0,
    perIngestMicros: 0,
    perAttemptMicros: 0,
  };
}

// Copy only metering rates and physical recording limits. Old rows may
// contain monthly dollar limits or provider balances. Neither is spendable.
export function checkedConfig(
  c: BudgetConfig | undefined,
  teamId: string,
  month: string,
): BudgetConfig {
  if (!c || c.month !== month || c.teamId !== teamId)
    throw new BudgetError("configuration");
  if (c.verified !== true) {
    if (c.verified === false && c.source === "provider")
      return providerRates(teamId, month);
    throw new BudgetError("configuration");
  }
  const rates = {
    fixedMicros: c.fixedMicros,
    subscriptionMicros: c.subscriptionMicros,
    perGameMicros: c.perGameMicros,
    perDownloadMicros: c.perDownloadMicros,
    perFeedHourMicros: c.perFeedHourMicros,
    perIngestMicros: c.perIngestMicros,
    perAttemptMicros: c.perAttemptMicros,
    footageMinutes: c.footageMinutes,
    downloads: c.downloads,
    downloadMinutes: c.downloadMinutes,
  };
  if (
    Object.values(rates).some(
      (value) => !whole(value, Number.MAX_SAFE_INTEGER),
    ) ||
    !Number.isSafeInteger(rates.fixedMicros + rates.subscriptionMicros) ||
    !rates.perFeedHourMicros ||
    !rates.perIngestMicros ||
    !rates.perAttemptMicros
  )
    throw new BudgetError("configuration");
  return { teamId, month, verified: true, ...rates };
}

const blockMinutes = 30;
// Protocol 3. Both passes use the same provider. Include reasoning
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

/** How long a job may work, in milliseconds. */
export function processingWindow(q: BudgetQuote) {
  // A missing compute tariff must not turn into a zero-second deadline.
  const maximum = 6 * 3600;
  if (q.providerMetered) return maximum * 1000;
  const seconds = Math.floor(
    (q.processingMicros + q.attemptMicros) / computeMicrosPerSecond,
  );
  return Math.max(0, Math.min(maximum, seconds - shutdownSeconds)) * 1000;
}

/** The most film of the whole rink that can finish in six hours, in minutes. A
 * minute of film took about 626 seconds on the slowest machine seen (Cloudflare,
 * December 25, 2026): 28 fit there with 80 clips and 15 minutes encoded anew. */
export const rinkFilmMinutes = 28;

/** Above this it may not finish: with 11 clips a minute and up to 30 minutes
 * encoded anew, 24 fit on that machine, and 21 leaves room for more work on each
 * minute. Nothing longer is ordered automatically, and a person is told. */
export const likelyRinkFilmMinutes = 21;

/** After this many searches of a team ran out of time in a calendar month, a
 * person can order no more than `likelyRinkFilmMinutes` until the next. Each
 * one held one of few places for hours. */
export const unfinishedFilms = 3;

/** Said before a person orders film between the two limits. */
export const tightFilm =
  "Film this long may not finish. If time runs out before the review, no credits are used.";

const longFilm = `This film is too long to review. The limit is ${rinkFilmMinutes} minutes.`;
/** Said where the film is a session at the rink. */
export const longSession = `${longFilm} Choose a shorter session.`;

export class LongFilmError extends InputError {
  // `next` is what this person can do about it. `limited` is for a team whose
  // film ran out of time too often this month.
  constructor(next: "choose" | "upload" | "session", limited = false) {
    const limit = limited
      ? `Film ran out of time ${unfinishedFilms} times this month. The limit is ${likelyRinkFilmMinutes} minutes until next month.`
      : longFilm;
    super(
      next === "choose"
        ? limited
          ? limit
          : `This film is too long to review. Choose ${rinkFilmMinutes} minutes or less.`
        : next === "upload"
          ? `${limit} Upload a shorter part.`
          : `${limit} Choose a shorter session.`,
    );
    this.name = "LongFilmError";
  }
}

// Keep in sync with processor/job.py and processor/screening.py. Even a
// short recording needs time for one screening batch, a close review and
// delivery. A cached upgrade has already screened and retained the film.
export function minimumRunSeconds(
  q: Pick<BudgetQuote, "screenWindows" | "level" | "upgrade">,
) {
  if (q.upgrade) return 195 + 150;
  if (q.screenWindows === undefined) return 1;
  // The team's own film also gets the record of its game; others get context.
  const extra =
    q.level === "own" ? 120 : 2 * Math.min(180, q.screenWindows * 8);
  return 135 + 195 + 150 + extra;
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
  left: RecordingUse | null,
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
  if (
    left &&
    (footageMinutes > left.footageMinutes ||
      downloads > left.downloads ||
      downloadMinutes > left.downloadMinutes)
  )
    throw new BudgetError("allowance");
  const analysis = Math.ceil((footageMinutes * config.perFeedHourMicros) / 60);
  const ingest = downloads * config.perIngestMicros;
  const processingMicros = Math.ceil(((analysis + ingest) * 3) / 2);
  const recordingMicros = recordingCost(config, downloads);
  // Both views cover the full recording, independent of the clip count.
  const screenWindows = upgrade ? undefined : request.screenWindows;
  const profile = upgrade ? undefined : request.profile;
  // A low feed rate must not authorize a job that would time out before
  // the first review. Allow a minute for startup and staging.
  const minimum = minimumRunSeconds({ level, screenWindows, upgrade });
  const attemptMicros = config.verified
    ? Math.max(
        Math.ceil((config.perAttemptMicros * 3) / 2),
        upgrade || screenWindows !== undefined
          ? (minimum + shutdownSeconds + 60) * computeMicrosPerSecond -
              processingMicros
          : 0,
      )
    : 0;
  const rates = screenRates(profile);
  const screening =
    screenWindows === undefined
      ? 0
      : Math.ceil(screenWindows / 4) * (rates.action + rates.wide);
  // Detail follows the chosen analysis and the evidence still available.
  const clips = Math.min(
    upgrade ? ceilings.deep - ceilings.medium : ceilings[level],
    Math.max(
      0,
      Math.min(ceilings[level], request.rankedClips ?? ceilings[level]) -
        (reuse?.clips ?? 0),
    ),
  );
  if ((upgrade || screening) && !clips) throw new BudgetError("evidence");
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
  if (!Number.isSafeInteger(totalCost(usage)))
    throw new BudgetError("configuration");
  return {
    teamId,
    jobId,
    fixtureId,
    level,
    month: config.month,
    ...usage,
    totalMicros: totalCost(usage),
    clips,
    ...(screenWindows !== undefined && { screenWindows }),
    ...(profile !== undefined && { profile }),
    protocol: filmProtocol,
    ...(!config.verified && { providerMetered: true as const }),
    summary: false,
    upgrade,
    duplicate: false,
    state: "quoted",
  };
}
