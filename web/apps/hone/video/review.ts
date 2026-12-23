import type {
  RunRequest,
  VideoCheck,
  VideoMeters,
  VideoOptions,
  VideoReview,
} from "../../../../src/team/coaching/video-api";
import { available, FilmError } from "./model";

export type Item = {
  title: string;
  /** The title without its date. */
  name?: string;
  request: RunRequest;
};
export type Analysis = { items: Item[]; review: VideoReview; scope: string };
type Submission = { team: string; requests: RunRequest[] } & (
  | { action: "preview" }
  | { action: "run"; confirmation: string }
);
type Send = (body: Submission) => Promise<VideoReview>;
const meters = ["downloads", "downloadMinutes", "footageMinutes"] as const;
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
export function validMeters(value: VideoMeters) {
  return !!value && meters.every((key) => count(value[key]));
}

export function totals(games: VideoCheck[]) {
  const active = games.filter((g) => !g.duplicate);
  const sum = (key: keyof VideoMeters | "clips" | "credits") =>
    active.reduce((n, g) => n + g[key], 0);
  return { sum, active };
}

function requestsFor(options: VideoOptions, items: Item[]) {
  const requests = items.map((i) => i.request);
  if (
    !available(options) ||
    !requests.length ||
    requests.length > 10 ||
    new Set(requests.map((r) => r.id)).size !== requests.length ||
    requests.some(
      (r) =>
        !r.id ||
        (r.level !== "own" && r.assignment.numbers.length > 0) ||
        (!r.recording && !r.feeds.length) ||
        (r.recording && !options.livebarn) ||
        (r.feeds.length && !options.upload) ||
        (requests.length > 1 &&
          (!r.recording ||
            r.feeds.length ||
            r.level === "own" ||
            !r.fixture ||
            r.level !== requests[0]?.level)),
    )
  )
    throw new FilmError("review", "Check the selected games and recordings.");
  return requests;
}

// Keep the preview tied to the exact edits and the proposals staff saw.
// The server also checks the identities and permissions behind those rows.
function approvalScope(options: VideoOptions, requests: RunRequest[]) {
  const id = requests[0]?.gameId;
  const game = id && options.games.find((g) => g.id === id);
  return JSON.stringify([options.month, game, requests]);
}

function matches(team: string, requests: RunRequest[], reply: VideoReview) {
  return (
    reply?.teamId === team &&
    reply.payer === "team" &&
    typeof reply.confirmation === "string" &&
    /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(reply.confirmation) &&
    Array.isArray(reply.games) &&
    reply.games.length === requests.length &&
    requests.every((r, i) => {
      const game = reply.games[i];
      return (
        game?.id === r.id &&
        game.level === r.level &&
        typeof game.duplicate === "boolean" &&
        typeof game.upgrade === "boolean" &&
        count(game.credits) &&
        (game.duplicate ? game.credits === 0 : game.credits > 0) &&
        count(game.clips) &&
        validMeters(game)
      );
    })
  );
}

function check(
  options: VideoOptions,
  requests: RunRequest[],
  review: VideoReview,
) {
  if (!matches(options.teamId, requests, review))
    throw new FilmError(
      "review",
      "Couldn’t verify the selected games. Check video again.",
    );
  const { sum, active } = totals(review.games);
  if (!count(sum("credits")))
    throw new FilmError("review", "Check the credits for this review.");
  if (!count(sum("clips")) || active.some((g) => !g.clips))
    throw new FilmError("review", "No new clips qualify for review.");
  const { remaining } = options;
  if (
    remaining !== null &&
    (!validMeters(remaining) || meters.some((key) => sum(key) > remaining[key]))
  )
    throw new FilmError(
      "review",
      "Not enough video or recording time left. Choose fewer games or shorter videos.",
    );
}

export async function preview(
  options: VideoOptions,
  items: Item[],
  send: Send,
): Promise<Analysis> {
  const requests = requestsFor(options, items);
  const scope = approvalScope(options, requests);
  const review = await send({
    action: "preview",
    team: options.teamId,
    requests,
  });
  check(options, requests, review);
  return { items, review, scope };
}

// One confirmation covers the original ordered set, including any existing games.
// A lost response can mean every game started. Never retry a run automatically.
export async function runApproved(
  options: VideoOptions,
  { items, review, scope }: Analysis,
  send: Send,
) {
  const requests = requestsFor(options, items);
  if (scope !== approvalScope(options, requests))
    throw new FilmError("review", "The selection changed. Check video again.");
  check(options, requests, review);
  if (review.games.every((g) => g.duplicate)) return [];
  const reply = await send({
    action: "run",
    team: options.teamId,
    requests,
    confirmation: review.confirmation,
  });
  if (
    !matches(options.teamId, requests, reply) ||
    reply.confirmation !== review.confirmation ||
    reply.games.some((result, i) => {
      if (result.duplicate) return false;
      const checked = review.games[i];
      return (
        !checked ||
        checked.duplicate ||
        result.upgrade !== checked.upgrade ||
        result.credits !== checked.credits ||
        !result.clips ||
        result.clips > checked.clips ||
        meters.some((key) => result[key] > checked[key])
      );
    })
  )
    throw new FilmError(
      "review",
      "Check analysis history before trying again.",
    );
  return items.map(({ title, request }, i) => ({
    id: request.id,
    title,
    duplicate: reply.games[i]?.duplicate === true,
  }));
}
