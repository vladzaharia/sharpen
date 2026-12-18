import type { BudgetQuote } from "../../../../src/team/coaching/budget";
import type {
  RunRequest,
  VideoOptions,
} from "../../../../src/team/coaching/video-api";
import { FilmError, type Offer, paidRequest } from "./model";

export type Item = { title: string; request: RunRequest };
export type Outcome = {
  title: string;
  status: "started" | "existing" | "unknown" | "skipped";
};
type Payment = ReturnType<typeof paidRequest>;
const meters = [
  "downloads",
  "downloadMinutes",
  "footageMinutes",
  "openaiMicros",
  "anthropicMicros",
] as const;
const costs = [
  ...meters,
  "recordingMicros",
  "attemptMicros",
  "processingMicros",
  "clips",
  "totalMicros",
] as const;

export function totals(offers: Offer[]) {
  const active = offers.filter(({ quote }) => !quote.duplicate);
  const sum = (key: (typeof costs)[number]) =>
    active.reduce((n, o) => n + o.quote[key], 0);
  return { sum, active };
}

/** Each quote sees the same unreserved balance. Check all of them before sending the first run. */
export function approved(options: VideoOptions, offers: Offer[]) {
  const { active, sum } = totals(offers);
  const { budget } = options;
  const requests = active.map((offer) => paidRequest(options, offer));
  if (
    new Set(active.map((o) => o.quote.fixtureId)).size !== active.length ||
    new Set(active.map((o) => o.request.id)).size !== active.length ||
    active.some(
      ({ request, quote }) =>
        quote.totalMicros !==
          quote.openaiMicros +
            quote.anthropicMicros +
            quote.processingMicros +
            quote.recordingMicros +
            quote.attemptMicros ||
        costs.some(
          (key) => !Number.isSafeInteger(quote[key]) || quote[key] < 0,
        ) ||
        (offers.length > 1 &&
          (!request.recording ||
            request.feeds.length ||
            request.level === "own")),
    )
  )
    throw new FilmError("quote", "Check the selected games and prices again.");
  const pool = active[0]?.request.level === "own" ? budget.own : budget.scout;
  if (
    sum("totalMicros") > pool.availableMicros ||
    sum("totalMicros") > budget.availableMicros ||
    meters.some((key) => sum(key) > budget.remaining[key])
  )
    throw new FilmError(
      "quote",
      "These games exceed the remaining budget or recording allowance. Choose fewer games.",
    );
  return requests;
}

export async function quoteAll(
  options: VideoOptions,
  items: Item[],
  quote: (request: RunRequest) => Promise<BudgetQuote>,
) {
  const offers: Offer[] = [];
  for (const item of items)
    offers.push({ ...item, quote: await quote(item.request) });
  approved(options, offers);
  return offers;
}

/** A transport error can mean the server accepted the last request. Stop, never replay it automatically. */
export async function runApproved(
  options: VideoOptions,
  offers: Offer[],
  run: (payment: Payment) => Promise<BudgetQuote>,
) {
  const requests = approved(options, offers);
  const outcomes: Outcome[] = [];
  let index = 0;
  for (const { title, quote } of offers) {
    if (quote.duplicate) {
      outcomes.push({ title, status: "existing" });
      continue;
    }
    const payment = requests[index++];
    if (!payment) throw new FilmError("quote", "Check the cost again.");
    try {
      const result = await run(payment);
      if (
        result.teamId !== payment.team ||
        (!result.duplicate &&
          (result.jobId !== payment.request.id ||
            result.totalMicros > payment.ceiling ||
            (result.state !== "held" && result.state !== "settled")))
      )
        throw new FilmError(
          "quote",
          "Check analysis history before trying again.",
        );
      outcomes.push({
        title,
        status: result.duplicate ? "existing" : "started",
      });
    } catch (error) {
      outcomes.push({ title, status: "unknown" });
      for (const remaining of offers.slice(outcomes.length))
        outcomes.push({
          title: remaining.title,
          status: remaining.quote.duplicate ? "existing" : "skipped",
        });
      return { outcomes, error };
    }
  }
  return { outcomes };
}
