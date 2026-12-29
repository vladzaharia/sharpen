import { Temporal } from "@js-temporal/polyfill";
import { base64url } from "./bytes";
import { isReviewGuild } from "./core/review-scope";
import type { Env } from "./env";
import type { RatingCount } from "./team/coaching/rating-row";
import type { RateKind, Reason, Verdict } from "./team/coaching/rating-types";
import {
  COMMENTS_PAGE,
  type RatingsAfter,
  type ServerComment,
  type ServerRatings,
} from "./team/coaching/ratings-operator";
import { storeWait, within } from "./team/coaching/record/store";
import { DEFAULT_TIMEZONE } from "./zones";

/** A version as a person can tell it apart: the day it was first rated, and which one of that day. Never its code. */
export type RatingVersion = {
  /** "2026-12-27", or null where no server has a rating of it any more. */
  since: string | null;
  /** Only where the day alone would name two. */
  nth?: number;
};

export type PlatformRatings = {
  /** Null: the store did not answer. */
  counts:
    | (RatingVersion & {
        kind: RateKind;
        up: number;
        down: number;
        reasons: Partial<Record<Reason, number>>;
      })[]
    | null;
  comments: (RatingVersion & {
    kind: RateKind;
    role: ServerComment["role"];
    verdict: Verdict;
    reason: Reason | null;
    words: string;
    day: string;
    topic: ServerRatings["comments"][number]["topic"];
    contradicts: boolean;
  })[];
  /** A model's proposals from each server's comments, with those comments. */
  ideas: ServerRatings["ideas"];
  /** All comments of the page's period by what they are about, whether loaded or not; null where not read. */
  topics: ServerRatings["topics"];
  /** The day of the last good reading, where comments have waited unread for two nights. */
  unreadSince: string | null;
  /** Asks for the comments older than these. */
  next: string | null;
  /** A server did not answer: comments of it may be missing. */
  missed: boolean;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A cursor names a rating and its second, so only the server can read it. */
async function cursorKey(secret: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(`sharpen/platform/ratings-cursor/v1\0${secret}`),
  );
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

async function seal(secret: string, { at, id }: RatingsAfter) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      await cursorKey(secret),
      encoder.encode(JSON.stringify([at, id])),
    ),
  );
  return base64url(new Uint8Array([...iv, ...sealed]));
}

/** Null for anything this server did not make. */
export async function readRatingsCursor(
  secret: string,
  cursor: string,
): Promise<RatingsAfter | null> {
  if (!/^[\w-]{24,200}$/.test(cursor)) return null;
  try {
    const bytes = Uint8Array.from(
      atob(cursor.replaceAll("-", "+").replaceAll("_", "/")),
      (char) => char.charCodeAt(0),
    );
    const open = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.slice(0, 12) },
      await cursorKey(secret),
      bytes.slice(12),
    );
    const [at, id] = JSON.parse(decoder.decode(open)) as [number, string];
    return { at, id };
  } catch {
    return null;
  }
}

const dayOf = (seconds: number) =>
  Temporal.Instant.fromEpochMilliseconds(seconds * 1000)
    .toZonedDateTimeISO(DEFAULT_TIMEZONE)
    .toPlainDate()
    .toString();

const keyOf = (kind: RateKind, made: string) => JSON.stringify([kind, made]);

/** Names every version of a kind by its first day, numbering those a day has two of. */
function versionsOf(
  answers: ServerRatings[],
  counts: RatingCount[],
): Map<string, RatingVersion & { order: number }> {
  const first = new Map<string, { kind: RateKind; at: number }>();
  for (const { versions } of answers)
    for (const { kind, made, first: at } of versions) {
      const key = keyOf(kind, made);
      if (at < (first.get(key)?.at ?? Infinity)) first.set(key, { kind, at });
    }
  const names = new Map<string, RatingVersion & { order: number }>();
  const days = new Map<string, string[]>();
  for (const [key, { kind, at }] of [...first].sort(
    (a, b) => a[1].at - b[1].at || a[0].localeCompare(b[0]),
  )) {
    const since = dayOf(at);
    names.set(key, { since, order: at });
    const day = `${kind} ${since}`;
    days.set(day, [...(days.get(day) ?? []), key]);
  }
  // A version only the store still knows has no day.
  for (const { kind, made } of counts) {
    const key = keyOf(kind, made);
    if (names.has(key)) continue;
    names.set(key, { since: null, order: 0 });
    const day = `${kind} null`;
    days.set(day, [...(days.get(day) ?? []), key]);
  }
  for (const keys of days.values())
    if (keys.length > 1)
      keys.forEach((key, at) => {
        const name = names.get(key);
        if (name) name.nth = at + 1;
      });
  return names;
}

const version = ({ since, nth }: RatingVersion & { order: number }) => ({
  since,
  ...(nth && { nth }),
});

/**
 * The sums from the learning store and the comments from the servers, read now and kept nowhere. A store or a server
 * that fails or is slow takes only its own part with it.
 */
export async function platformRatings(
  env: Env,
  after: RatingsAfter | null,
  wait = storeWait,
): Promise<PlatformRatings> {
  const ids = (
    await env.WORKSHOPS.getByName("member-directory").platformRatingServers()
  ).filter((id) => !isReviewGuild(id));
  const soon = <T>(work: Promise<T>) => within(work, AbortSignal.timeout(wait));
  const [counts, asked] = await Promise.all([
    // Also a store that is not bound.
    soon(Promise.resolve().then(() => env.HONE_RATINGS!.counts())).catch(
      () => null,
    ),
    Promise.all(
      ids.map((id) =>
        soon(
          Promise.resolve().then(() =>
            env.WORKSHOPS.getByName(id).platformRatings(after),
          ),
        ).catch(() => null),
      ),
    ),
  ]);
  const answers = asked.filter((one) => one !== null);
  const names = versionsOf(answers, counts ?? []);
  const found = answers
    .flatMap((one) => one.comments)
    .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
  const page = found.slice(0, COMMENTS_PAGE);
  const last = page.at(-1);
  const topics = new Map<ServerRatings["topics"][number]["topic"], number>();
  for (const { topic, count } of answers.flatMap((one) => one.topics))
    topics.set(topic, (topics.get(topic) ?? 0) + count);
  // The server that has waited longest.
  const unread = answers.flatMap((one) => one.unreadSince ?? []);
  return {
    counts:
      counts &&
      counts
        .map(({ kind, made, up, down, reasons }) => {
          const name = names.get(keyOf(kind, made))!;
          return { row: { kind, ...version(name), up, down, reasons }, name };
        })
        .sort((a, b) => b.name.order - a.name.order)
        .map(({ row }) => row),
    comments: page.map((one) => ({
      kind: one.kind,
      role: one.role,
      verdict: one.verdict,
      reason: one.reason,
      words: one.words,
      day: dayOf(one.at),
      topic: one.topic,
      contradicts: !!one.contradicts,
      ...version(
        names.get(keyOf(one.kind, one.made)) ?? { since: null, order: 0 },
      ),
    })),
    ideas: answers.flatMap((one) => one.ideas),
    topics: [...topics].map(([topic, count]) => ({ topic, count })),
    unreadSince: unread.length ? dayOf(Math.min(...unread)) : null,
    next:
      last && found.length > COMMENTS_PAGE
        ? await seal(env.SESSION_SECRET, last)
        : null,
    missed: answers.length < ids.length,
  };
}
