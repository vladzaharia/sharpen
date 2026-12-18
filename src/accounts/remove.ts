import type { Env } from "../env";
import { hasEmail, methodRows } from "./directory";
import { recordEvent } from "./events";
import {
  OAUTH_PLACEHOLDER_SUFFIX,
  PLACEHOLDER_EMAIL_DOMAIN,
} from "./lifetimes";
import { sendMail } from "./mail";
import type { MethodId } from "./methods";

interface Held {
  name: string;
  email: string;
  emailVerified: number;
  discordId: string | null;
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
  const [held, accounts] = await env.ACCOUNTS.batch<
    Held | { providerId: string; accountId: string }
  >([
    env.ACCOUNTS.prepare(
      `SELECT "name","email","emailVerified","discordId" FROM "user" WHERE "id" = ?`,
    ).bind(target.accountId),
    env.ACCOUNTS.prepare(
      `SELECT "providerId","accountId" FROM "account" WHERE "userId" = ?`,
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
