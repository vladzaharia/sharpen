import type { Env } from "../env";
import { EMAIL_REQUEST_KEEP_MS } from "./email";
import { purgeStatements } from "./unconfirmed.ts";

/** The longest rate-limit window in `options.ts`, with room to spare: a row older than this no longer counts for anything. */
const RATE_LIMIT_KEEP_MS = 600_000;
const EVERY_MS = 3_600_000;

let lastRun = 0;

/** Deletes sessions and verifications past their end and rate-limit rows past their window, one indexed delete per table. Email requests keep their counts for a day but forget their address once they expire. */
export async function clearEnded(env: Env, now = Date.now()): Promise<void> {
  const iso = new Date(now).toISOString();
  await env.ACCOUNTS.batch([
    env.ACCOUNTS.prepare('DELETE FROM "session" WHERE "expiresAt" < ?').bind(
      iso,
    ),
    env.ACCOUNTS.prepare(
      'DELETE FROM "verification" WHERE "expiresAt" < ?',
    ).bind(iso),
    env.ACCOUNTS.prepare(
      'DELETE FROM "rateLimit" WHERE "lastRequest" < ?',
    ).bind(now - RATE_LIMIT_KEEP_MS),
    env.ACCOUNTS.prepare(
      'DELETE FROM "email_requests" WHERE "createdAt" < ?',
    ).bind(new Date(now - EMAIL_REQUEST_KEEP_MS).toISOString()),
    env.ACCOUNTS.prepare(
      'UPDATE "email_requests" SET "address" = NULL WHERE "expiresAt" < ? AND "address" IS NOT NULL',
    ).bind(iso),
    ...purgeStatements(env, now),
  ]);
}

/** After a sign-in, clears ended rows at most once an hour in this isolate. Never blocks or fails the response. */
export function clearEndedSoon(env: Env, ctx: ExecutionContext): void {
  const now = Date.now();
  if (now - lastRun < EVERY_MS) return;
  lastRun = now;
  ctx.waitUntil(
    clearEnded(env, now).catch(() => {
      lastRun = 0;
      console.error(JSON.stringify({ event: "accounts_cleanup_failed" }));
    }),
  );
}
