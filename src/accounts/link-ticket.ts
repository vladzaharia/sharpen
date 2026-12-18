import { randomToken, signIns } from "../auth.ts";
import { hex } from "../bytes.ts";
import type { Env } from "../env.ts";
import type { NativeApp } from "../native-apps.ts";
import { LINK_TICKET_SECONDS } from "./lifetimes.ts";
import { sessionKey } from "./session.ts";

interface Ticket {
  accountId: string;
  /** Key of the session that asked. */
  key: string;
  app: NativeApp;
  method: "apple" | "google";
  expires: number;
}

const encoder = new TextEncoder();
const hashOf = async (ticket: string) =>
  hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(ticket)),
    ),
  );

/** A one-use ticket, good for a minute, that lets the app's sheet link one provider to one account. Only its hash is stored. */
export async function issueLinkTicket(
  env: Env,
  s: {
    accountId: string;
    key: string;
    app: NativeApp;
    method: "apple" | "google";
  },
): Promise<string> {
  const ticket = randomToken();
  const hash = await hashOf(ticket);
  const expires = Date.now() + LINK_TICKET_SECONDS * 1000;
  await signIns(env, hash).saveLinkTicket(
    hash,
    JSON.stringify({ ...s, expires } satisfies Ticket),
    expires,
  );
  return ticket;
}

/** Whether the Discord-started session that asked still exists, is the person's own and is not past its end. */
async function stillAsking(env: Env, accountId: string, key: string) {
  const rows = await env.ACCOUNTS.prepare(
    `SELECT "token", "expiresAt" FROM "session" WHERE "userId" = ? AND "audience" IS NULL AND "method" = 'discord'`,
  )
    .bind(accountId)
    .all<{ token: string; expiresAt: string | number }>();
  for (const row of rows.results)
    if (
      new Date(row.expiresAt).getTime() > Date.now() &&
      (await sessionKey(row.token)) === key
    )
      return true;
  return false;
}

/** Spends the ticket. Null for one that is unknown, spent, past its minute, made for the other app, or whose asking session has ended. */
export async function redeemLinkTicket(
  env: Env,
  ticket: string,
  app: NativeApp,
): Promise<{
  accountId: string;
  method: "apple" | "google";
  key: string;
} | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) return null;
  const hash = await hashOf(ticket);
  const stored = await signIns(env, hash).takeLinkTicket(hash);
  if (!stored) return null;
  let held: Partial<Ticket>;
  try {
    held = JSON.parse(stored) as Partial<Ticket>;
  } catch {
    return null;
  }
  if (
    held.app !== app ||
    typeof held.accountId !== "string" ||
    typeof held.key !== "string" ||
    (held.method !== "apple" && held.method !== "google") ||
    typeof held.expires !== "number" ||
    held.expires <= Date.now()
  )
    return null;
  if (!(await stillAsking(env, held.accountId, held.key))) return null;
  return { accountId: held.accountId, method: held.method, key: held.key };
}
