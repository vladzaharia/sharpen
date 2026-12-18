import type { Env } from "../env";
import { hasEmail, methodRows } from "./directory";
import { recordEvent } from "./events";
import {
  OAUTH_PLACEHOLDER_SUFFIX,
  PLACEHOLDER_EMAIL_DOMAIN,
} from "./lifetimes";
import { sendMail } from "./mail";
import type { MethodId } from "./methods";
import { CONFIRMED_ACCOUNT, purgeUnconfirmed } from "./unconfirmed.ts";

interface Held {
  name: string;
  email: string;
  emailVerified: number;
  discordId: string | null;
}

/** Takes Apple or Google off an account: the row, the sessions it started and one event stand or fall together. No mail: nothing is held to write to. */
async function removeProvider(
  env: Env,
  target: { accountId: string },
  method: "apple" | "google",
  actor: { accountId: string; guildId: string | null },
): Promise<{ removed: true } | { error: "last" | "absent" }> {
  await purgeUnconfirmed(env, target.accountId);
  const [held, accounts] = await env.ACCOUNTS.batch<
    Held | { providerId: string; accountId: string }
  >([
    env.ACCOUNTS.prepare(
      `SELECT "name","email","emailVerified","discordId" FROM "user" WHERE "id" = ?`,
    ).bind(target.accountId),
    env.ACCOUNTS.prepare(
      `SELECT "providerId","accountId" FROM "account" WHERE "userId" = ? AND ${CONFIRMED_ACCOUNT}`,
    ).bind(target.accountId),
  ]);
  const user = held?.results[0] as Held | undefined;
  const rows = user
    ? methodRows(
        user,
        (accounts?.results ?? []) as {
          providerId: string;
          accountId: string;
        }[],
        "other",
      )
    : [];
  if (!rows.some((row) => row.id === method)) return { error: "absent" };
  if (rows.length <= 1) return { error: "last" };
  await env.ACCOUNTS.batch([
    recordEvent(
      env,
      {
        accountId: target.accountId,
        actorAccountId: actor.accountId,
        kind: "method-removed",
        guildId: actor.guildId,
        method,
      },
      {
        sql: `EXISTS (SELECT 1 FROM "account" WHERE "userId" = ?8 AND "providerId" = ?9 AND ${CONFIRMED_ACCOUNT})`,
        binds: [target.accountId, method],
      },
    ),
    env.ACCOUNTS.prepare(
      `DELETE FROM "account" WHERE "userId" = ? AND "providerId" = ?`,
    ).bind(target.accountId, method),
    env.ACCOUNTS.prepare(
      `DELETE FROM "session" WHERE "userId" = ? AND "method" = ?`,
    ).bind(target.accountId, method),
  ]);
  return { removed: true };
}

/** Takes a sign-in method off an account. Refuses Discord and the last method. Removing an email restores the placeholder, ends the sessions the email started, voids its requests, records once and mails the old address. A retry finds the method gone and changes nothing. */
export async function removeMethod(
  env: Env,
  ctx: ExecutionContext,
  target: { accountId: string },
  method: MethodId,
  actor: { accountId: string; guildId: string | null },
): Promise<{ removed: true } | { error: "discord" | "last" | "absent" }> {
  if (method === "discord") return { error: "discord" };
  if (method === "apple" || method === "google")
    return removeProvider(env, target, method, actor);
  await purgeUnconfirmed(env, target.accountId);
  const [held, accounts] = await env.ACCOUNTS.batch<
    Held | { providerId: string; accountId: string }
  >([
    env.ACCOUNTS.prepare(
      `SELECT "name","email","emailVerified","discordId" FROM "user" WHERE "id" = ?`,
    ).bind(target.accountId),
    env.ACCOUNTS.prepare(
      `SELECT "providerId","accountId" FROM "account" WHERE "userId" = ? AND ${CONFIRMED_ACCOUNT}`,
    ).bind(target.accountId),
  ]);
  const user = held?.results[0] as Held | undefined;
  if (!user || !hasEmail(user)) return { error: "absent" };
  const rows = methodRows(
    user,
    (accounts?.results ?? []) as { providerId: string; accountId: string }[],
    "other",
  );
  if (rows.length <= 1) return { error: "last" };
  const real = `"id" = ?8 AND "emailVerified" = 1 AND "email" NOT LIKE '%${OAUTH_PLACEHOLDER_SUFFIX}'`;
  const [recorded] = await env.ACCOUNTS.batch([
    recordEvent(
      env,
      {
        accountId: target.accountId,
        actorAccountId: actor.accountId,
        kind: "method-removed",
        guildId: actor.guildId,
        method: "email",
      },
      {
        sql: `EXISTS (SELECT 1 FROM "user" WHERE ${real})`,
        binds: [target.accountId],
      },
    ),
    env.ACCOUNTS.prepare(
      `UPDATE "user" SET "email" = ?2 || '@' || ?3, "emailVerified" = 0, "updatedAt" = ?4
       WHERE "id" = ?1 AND "emailVerified" = 1 AND "email" NOT LIKE '%${OAUTH_PLACEHOLDER_SUFFIX}'`,
    ).bind(
      target.accountId,
      user.discordId ?? target.accountId,
      PLACEHOLDER_EMAIL_DOMAIN,
      new Date().toISOString(),
    ),
    env.ACCOUNTS.prepare(
      `DELETE FROM "session" WHERE "userId" = ? AND "method" = 'email'`,
    ).bind(target.accountId),
    // Void, never delete: the rows are what the send limits count.
    env.ACCOUNTS.prepare(
      `UPDATE "email_requests" SET "usedAt" = coalesce("usedAt", ?2), "address" = NULL WHERE "accountId" = ?1`,
    ).bind(target.accountId, new Date().toISOString()),
  ]);
  // Only the removal that recorded the event mails, so a race mails once.
  if (recorded?.meta.changes === 1)
    ctx.waitUntil(sendMail(env, user.email, { kind: "removed" }));
  return { removed: true };
}
