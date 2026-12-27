import type { Env } from "../env";

/** Counts one event against a key in the library's rate-limit table and returns the count since the key last rested for the whole window. */
export async function countOne(
  env: Env,
  key: string,
  windowMs: number,
): Promise<number> {
  const now = Date.now();
  const row = await env.ACCOUNTS.prepare(
    `INSERT INTO "rateLimit" ("id","key","count","lastRequest") VALUES (?1, ?2, 1, ?3)
     ON CONFLICT ("key") DO UPDATE SET
       "count" = CASE WHEN ?3 - "lastRequest" > ?4 THEN 1 ELSE "count" + 1 END,
       "lastRequest" = ?3
     RETURNING "count"`,
  )
    .bind(crypto.randomUUID(), key, now, windowMs)
    .first<{ count: number }>();
  return row?.count ?? 1;
}

/**
 * Counts one event in a window that begins with its first one. Past `most`: the seconds until the window ends. The
 * row's `lastRequest` holds that beginning.
 */
export async function waitInWindow(
  env: Env,
  key: string,
  most: number,
  windowMs: number,
): Promise<number | undefined> {
  const now = Date.now();
  const row = await env.ACCOUNTS.prepare(
    `INSERT INTO "rateLimit" ("id","key","count","lastRequest") VALUES (?1, ?2, 1, ?3)
     ON CONFLICT ("key") DO UPDATE SET
       "count" = CASE WHEN ?3 - "lastRequest" >= ?4 THEN 1 ELSE "count" + 1 END,
       "lastRequest" = CASE WHEN ?3 - "lastRequest" >= ?4 THEN ?3 ELSE "lastRequest" END
     RETURNING "count", "lastRequest"`,
  )
    .bind(crypto.randomUUID(), key, now, windowMs)
    .first<{ count: number; lastRequest: number }>();
  return row && row.count > most
    ? Math.ceil((row.lastRequest + windowMs - now) / 1000)
    : undefined;
}
