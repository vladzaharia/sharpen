import type { BetterAuthPlugin } from "better-auth";
import type { Env } from "../env";

export const ACCOUNT_EVENTS_TABLE = "account_events";
export type AccountEventKind = "signed-out-everywhere";

/** Declares the `account_events` table so the schema test covers it. The table is written by `signOutEverywhere` only. */
export const accountEvents = () =>
  ({
    id: "sharpen-account-events",
    schema: {
      accountEvent: {
        modelName: ACCOUNT_EVENTS_TABLE,
        fields: {
          accountId: {
            type: "string",
            required: true,
            references: { model: "user", field: "id", onDelete: "cascade" },
          },
          actorAccountId: { type: "string", required: true },
          kind: { type: "string", required: true },
          guildId: { type: "string", required: false },
          createdAt: { type: "date", required: true },
        },
        indexes: [
          {
            fields: ["accountId", "createdAt"],
            name: "account_events_accountId_createdAt_idx",
          },
        ],
      },
    },
  }) satisfies BetterAuthPlugin;

/** Ends every session of an account and records who did it, in one D1 batch (one transaction). Nothing is recorded when no live session existed, so a retry records once. Never goes through the library: no hook or cookie cache is involved. */
export async function signOutEverywhere(
  env: Env,
  target: { accountId: string },
  actor: { accountId: string; guildId: string | null },
): Promise<{ ended: number }> {
  const now = new Date().toISOString();
  const [, ended] = await env.ACCOUNTS.batch([
    env.ACCOUNTS.prepare(
      `INSERT INTO "${ACCOUNT_EVENTS_TABLE}" ("id","accountId","actorAccountId","kind","guildId","createdAt")
       SELECT ?1, ?2, ?3, 'signed-out-everywhere', ?4, ?5
       WHERE EXISTS (SELECT 1 FROM "session" WHERE "userId" = ?2 AND "expiresAt" > ?5)`,
    ).bind(
      crypto.randomUUID(),
      target.accountId,
      actor.accountId,
      actor.guildId,
      now,
    ),
    env.ACCOUNTS.prepare(`DELETE FROM "session" WHERE "userId" = ?1`).bind(
      target.accountId,
    ),
  ]);
  return { ended: ended?.meta.changes ?? 0 };
}
