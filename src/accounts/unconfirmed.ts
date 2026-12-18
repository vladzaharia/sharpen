import type { Env } from "../env.ts";
import { recordEvent } from "./events.ts";
import { UNCONFIRMED_LINK_SECONDS } from "./lifetimes.ts";

/** A condition on `"account"` that holds for a row the person can use: one no app's sheet is still waiting to have confirmed. Rows made any other way carry no mark. */
export const CONFIRMED_ACCOUNT = `NOT EXISTS (SELECT 1 FROM "account_link_pending" WHERE "accountRowId" = "account"."id")`;

/** Marks the Apple or Google row a sheet's link just made as waiting for the app's web view. The row stays unusable and unseen until `confirmSheetLink`, and is deleted by `purgeUnconfirmed` once the time passes. A row that cannot be marked is removed, so it is never usable by mistake. */
export async function markUnconfirmed(
  env: Env,
  row: { id: string; userId: string; providerId: string },
  sheet: string,
): Promise<void> {
  try {
    await env.ACCOUNTS.prepare(
      `INSERT INTO "account_link_pending" ("accountRowId","userId","providerId","sheet","expiresAt") VALUES (?,?,?,?,?)`,
    )
      .bind(
        row.id,
        row.userId,
        row.providerId,
        sheet,
        Date.now() + UNCONFIRMED_LINK_SECONDS * 1000,
      )
      .run();
  } catch (error) {
    await env.ACCOUNTS.prepare(`DELETE FROM "account" WHERE "id" = ?`)
      .bind(row.id)
      .run()
      .catch(() => undefined);
    throw error;
  }
}

/** The statements that delete every unconfirmed row past its time, for one account or for all. */
export function purgeStatements(env: Env, now: number, accountId?: string) {
  const only = accountId === undefined ? "" : ` AND "userId" = ?2`;
  const binds = accountId === undefined ? [now] : [now, accountId];
  return [
    env.ACCOUNTS.prepare(
      `DELETE FROM "account" WHERE "id" IN (SELECT "accountRowId" FROM "account_link_pending" WHERE "expiresAt" <= ?1${only})`,
    ).bind(...binds),
    env.ACCOUNTS.prepare(
      `DELETE FROM "account_link_pending" WHERE "expiresAt" <= ?1${only}`,
    ).bind(...binds),
  ];
}

/** Deletes the account's unconfirmed rows that waited too long. Run before any read of the account's providers, so an expired one is never seen. */
export async function purgeUnconfirmed(env: Env, accountId: string) {
  await env.ACCOUNTS.batch(purgeStatements(env, Date.now(), accountId));
}

/** Whether the account's row for this provider still waits for confirmation, however long it has waited. */
export async function isUnconfirmed(
  env: Env,
  accountId: string,
  method: string,
) {
  return Boolean(
    await env.ACCOUNTS.prepare(
      `SELECT 1 AS waiting FROM "account_link_pending" WHERE "userId" = ? AND "providerId" = ?`,
    )
      .bind(accountId, method)
      .first(),
  );
}

/** Whether this sheet's own link made the row, and it still waits. */
export async function madeBySheet(
  env: Env,
  accountId: string,
  method: string,
  sheet: string,
) {
  return Boolean(
    await env.ACCOUNTS.prepare(
      `SELECT 1 AS made FROM "account_link_pending" WHERE "userId" = ? AND "providerId" = ? AND "sheet" = ? AND "expiresAt" > ?`,
    )
      .bind(accountId, method, sheet, Date.now())
      .first(),
  );
}

/** Makes the row this sheet's own link made usable and records the added method, once, in one batch. False when that sheet has nothing waiting in time: the row was never made, was removed, has expired, or belongs to another sheet. */
export async function confirmSheetLink(
  env: Env,
  accountId: string,
  method: "apple" | "google",
  sheet: string,
): Promise<boolean> {
  const now = Date.now();
  const waiting = `"userId" = ?8 AND "providerId" = ?9 AND "expiresAt" > ?10 AND "sheet" = ?11`;
  const [, confirmed] = await env.ACCOUNTS.batch([
    recordEvent(
      env,
      {
        accountId,
        actorAccountId: accountId,
        kind: "method-added",
        guildId: null,
        method,
      },
      {
        sql: `EXISTS (SELECT 1 FROM "account_link_pending" WHERE ${waiting})`,
        binds: [accountId, method, now, sheet],
      },
    ),
    env.ACCOUNTS.prepare(
      `DELETE FROM "account_link_pending" WHERE "userId" = ?1 AND "providerId" = ?2 AND "expiresAt" > ?3 AND "sheet" = ?4`,
    ).bind(accountId, method, now, sheet),
  ]);
  return confirmed?.meta.changes === 1;
}
