import { InputError } from "../../errors";
import type { BudgetQuote, BudgetRequest, BudgetUsage } from "./budget";
import { filmLimits as ceilings, type FilmProfile } from "./film-limits";

const refusals = {
  configuration: "Video analysis is unavailable.",
  invalid: "Check the recording details.",
  evidence: "No new clips qualify for review.",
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

const blockMinutes = 30;
// Protocol 3. Both passes use the same provider. Include reasoning
// in the output limits and reserve a blind check for every selected cut.
// The read of every clip, and the dearer check of one where it found something.
export const openaiPacket = 23_000;
export const verificationPacket = 46_000;
export const screeningBatch = 1_500;
export const wideBatch = 1_500;
export const filmProtocol = 3;
/** The most moments of the team's own game asked about, each of both readers. */
export const adviceQuestions = 96;

// What a second of the film machine costs at most (`instanceType` in
// cloudflare.config.ts: eight processors, memory and disk), half as much again for
// Workers, transfer and shutdown. No new quote charges for compute. A stored hold
// that paid for it works as long as its money lasts on this machine.
export const computeMicrosPerSecond = (3 * 224) / 2;
export const shutdownSeconds = 60;

/** How long a job may work, in milliseconds. */
export function processingWindow(q: BudgetQuote) {
  // A job holds nothing for compute, so it gets the maximum. A stored hold
  // that paid for compute keeps the window it paid for.
  const maximum = 6 * 3600;
  if (q.providerMetered) return maximum * 1000;
  const seconds = Math.floor(
    (q.processingMicros + q.attemptMicros) / computeMicrosPerSecond,
  );
  return Math.max(0, Math.min(maximum, seconds - shutdownSeconds)) * 1000;
}

/** The most film of the whole rink that may be ordered, in minutes: a full ice
 * time. On 8 processors it is estimated to end inside the 6 hours a job has, on the
 * slowest chip too. */
export const rinkFilmMinutes = 75;

/** The most film a team may order while limited (`unfinishedFilms`), in minutes. */
export const likelyRinkFilmMinutes = 55;

/** After this many searches of a team ran out of time in a calendar month, a
 * person can order no more than `likelyRinkFilmMinutes` until the next. Each
 * one held one of few places for hours. */
export const unfinishedFilms = 3;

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
  q: Pick<BudgetQuote, "screenWindows" | "level" | "upgrade" | "advice">,
) {
  if (q.upgrade) return 195 + 150;
  if (q.screenWindows === undefined && !q.advice) return 1;
  // The team's own film also gets the record of its game; others get context.
  const extra =
    q.level === "own" ? 120 : 2 * Math.min(180, (q.screenWindows ?? 0) * 8);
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
export const originalBatch = 1_500;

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
    advice,
  } = r;
  if (advice && (level !== "own" || screenWindows !== undefined))
    throw new BudgetError("invalid");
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
    ...(advice && { advice }),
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

/** Every service needs its own final meter before a refund. */
export function checkedUsage(
  actual: BudgetUsage,
  hold: BudgetQuote,
  minimum?: BudgetUsage,
) {
  const usage = emptyUsage();
  for (const key of Object.keys(usage) as (keyof BudgetUsage)[]) {
    if (!whole(actual[key], hold[key])) throw new BudgetError("exceeded");
    if (minimum && actual[key] < minimum[key])
      throw new BudgetError("conflict");
    usage[key] = actual[key];
  }
  if (usage.downloadMinutes !== usage.downloads * blockMinutes)
    throw new BudgetError("invalid");
  return usage;
}

/** HP6. One authorization covers one attempt. A fresh attempt needs a new hold.
 * The hold is the most OpenAI can charge for it. Compute, recordings and
 * attempts add nothing.
 */
export function priceBudget(
  request: BudgetRequest,
  month: string,
  reuse?: BudgetQuote,
): BudgetQuote {
  const { teamId, jobId, fixtureId, level } = request;
  const upgrade = !!reuse;
  if (!upgrade && (!request.feeds || !request.minutes))
    throw new BudgetError("invalid");
  const downloads = upgrade ? 0 : request.downloads;
  // Both views cover the full recording, independent of the clip count.
  const screenWindows = upgrade ? undefined : request.screenWindows;
  const profile = upgrade ? undefined : request.profile;
  const rates = screenRates(profile);
  const screening =
    screenWindows === undefined
      ? 0
      : Math.ceil(screenWindows / 4) * (rates.action + rates.wide);
  // Detail follows the chosen analysis and the evidence still available.
  // An order of advice holds for its questions and reads no clips.
  const advice = !upgrade && request.advice;
  const clips = Math.min(
    upgrade
      ? ceilings.deep - ceilings.medium
      : advice
        ? adviceQuestions
        : ceilings[level],
    Math.max(
      0,
      Math.min(ceilings[level], request.rankedClips ?? ceilings[level]) -
        (reuse?.clips ?? 0),
    ),
  );
  if ((upgrade || screening) && !clips) throw new BudgetError("evidence");
  const usage = {
    ...emptyUsage(),
    openaiMicros: screening + clips * (openaiPacket + verificationPacket),
    footageMinutes: upgrade ? 0 : request.feeds * request.minutes,
    downloads,
    downloadMinutes: downloads * blockMinutes,
  };
  return {
    teamId,
    jobId,
    fixtureId,
    level,
    month,
    ...usage,
    totalMicros: totalCost(usage),
    clips,
    ...(screenWindows !== undefined && { screenWindows }),
    ...(profile !== undefined && { profile }),
    ...(advice && { advice }),
    protocol: filmProtocol,
    providerMetered: true,
    summary: false,
    upgrade,
    duplicate: false,
    state: "quoted",
  };
}
