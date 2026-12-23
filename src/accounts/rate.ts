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
