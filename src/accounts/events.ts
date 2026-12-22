import type { BetterAuthPlugin } from "better-auth";
import type { Env } from "../env";
import type { MethodId } from "./methods";

export const ACCOUNT_EVENTS_TABLE = "account_events";
export type AccountEventKind =
  | "signed-out-everywhere"
  | "method-added"
  | "method-removed";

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
          method: { type: "string", required: false },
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

/** Declares the `email_requests` table so the schema test covers it. Rows are written by the email sign-in code only. */
export const emailRequests = () =>
  ({
    id: "sharpen-email-requests",
    schema: {
      emailRequest: {
        modelName: "email_requests",
        fields: {
          purpose: { type: "string", required: true },
          addressKey: { type: "string", required: true },
          address: { type: "string", required: false },
          accountId: {
            type: "string",
            required: false,
            references: { model: "user", field: "id", onDelete: "cascade" },
          },
          ipKey: { type: "string", required: true },
          siteKey: { type: "string", required: false },
          browserKey: { type: "string", required: false },
          codeHash: { type: "string", required: true },
          linkHash: { type: "string", required: true, unique: true },
          native: { type: "boolean", required: true },
          next: { type: "string", required: true },
          attempts: { type: "number", required: true },
          createdAt: { type: "date", required: true },
          expiresAt: { type: "date", required: true },
          usedAt: { type: "date", required: false },
        },
        indexes: [
          {
            fields: ["addressKey", "createdAt"],
            name: "email_requests_addressKey_createdAt_idx",
          },
          {
            fields: ["ipKey", "createdAt"],
            name: "email_requests_ipKey_createdAt_idx",
          },
          {
            fields: ["siteKey", "createdAt"],
            name: "email_requests_siteKey_createdAt_idx",
          },
          { fields: ["createdAt"], name: "email_requests_createdAt_idx" },
        ],
      },
    },
  }) satisfies BetterAuthPlugin;

/** Ends every session of an account, and every app sign-in approved before now, and records who did it, in one D1 batch (one transaction). No event is recorded when no live session existed, so a retry records once. Never goes through the library: no hook or cookie cache is involved. */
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
    // An approval can be waiting with no session left, so this is always written.
    env.ACCOUNTS.prepare(
      `UPDATE "user" SET "signedOutAt" = ?1 WHERE "id" = ?2`,
    ).bind(now, target.accountId),
  ]);
  return { ended: ended?.meta.changes ?? 0 };
}

/** One `account_events` row, as a statement for a batch. Never holds an address. `only` makes it conditional (its SQL may use `?8` and up), so a repeated change records once. */
export function recordEvent(
  env: Env,
  e: {
    accountId: string;
    actorAccountId: string;
    kind: AccountEventKind;
    guildId: string | null;
    method: MethodId | null;
  },
  only?: { sql: string; binds: unknown[] },
): D1PreparedStatement {
  return env.ACCOUNTS.prepare(
    `INSERT INTO "${ACCOUNT_EVENTS_TABLE}" ("id","accountId","actorAccountId","kind","guildId","method","createdAt")
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7${only ? ` WHERE ${only.sql}` : ""}`,
  ).bind(
    crypto.randomUUID(),
    e.accountId,
    e.actorAccountId,
    e.kind,
    e.guildId,
    e.method,
    new Date().toISOString(),
    ...(only?.binds ?? []),
  );
}
