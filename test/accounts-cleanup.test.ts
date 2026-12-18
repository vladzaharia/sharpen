import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { accountsContext } from "../src/accounts";
import { clearEnded, clearEndedSoon } from "../src/accounts/cleanup";
import { PLACEHOLDER_EMAIL_DOMAIN } from "../src/accounts/lifetimes";
import { issueSession } from "../src/accounts/session";
import type { Env } from "../src/env";
import { expectLogs } from "./setup";

const origin = "https://sharpen.example";
const testEnv = env as Env;
const count = async (table: string) =>
  (
    await testEnv.ACCOUNTS.prepare(
      `SELECT count(*) AS n FROM "${table}"`,
    ).first<{
      n: number;
    }>()
  )?.n;

async function person() {
  const { internalAdapter } = await accountsContext(testEnv, origin);
  return internalAdapter.createUser(
    {
      name: "Skater",
      email: `100000000000000041@${PLACEHOLDER_EMAIL_DOMAIN}`,
      emailVerified: false,
      image:
        "https://cdn.discordapp.com/avatars/100000000000000041/a_0123456789abcdef0123456789abcdef.gif",
      discordId: "100000000000000041",
      kind: "person",
    },
    { method: "oauth", oauth: { providerId: "discord" } },
  );
}

it("removes ended sessions, verifications and rate limits and keeps the live ones", async () => {
  const user = await person();
  const live = await issueSession(testEnv, origin, user.id);
  const ended = await issueSession(testEnv, origin, user.id);
  await testEnv.ACCOUNTS.prepare(
    'UPDATE "session" SET "expiresAt" = ? WHERE "token" = ?',
  )
    .bind("2020-01-01T00:00:00.000Z", ended.token)
    .run();
  const verification = (id: string, expiresAt: string) =>
    testEnv.ACCOUNTS.prepare(
      'INSERT INTO "verification" ("id","identifier","value","expiresAt","createdAt","updatedAt") VALUES (?,?,?,?,?,?)',
    ).bind(id, id, "v", expiresAt, expiresAt, expiresAt);
  const limit = (key: string, lastRequest: number) =>
    testEnv.ACCOUNTS.prepare(
      'INSERT INTO "rateLimit" ("id","key","count","lastRequest") VALUES (?,?,?,?)',
    ).bind(key, key, 1, lastRequest);
  const now = Date.now();
  await testEnv.ACCOUNTS.batch([
    verification("old", "2020-01-01T00:00:00.000Z"),
    verification("new", "2099-01-01T00:00:00.000Z"),
    limit("old", now - 3_600_000),
    limit("new", now),
  ]);

  await clearEnded(testEnv, now);

  const tokens = (
    await testEnv.ACCOUNTS.prepare('SELECT "token" FROM "session"').all<{
      token: string;
    }>()
  ).results.map((r) => r.token);
  expect(tokens).toEqual([live.token]);
  expect(await count("verification")).toBe(1);
  expect(await count("rateLimit")).toBe(1);
});

it("a cleanup that fails never fails the response and is tried again", async () => {
  expectLogs("accounts_cleanup_failed");
  const waiting: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => waiting.push(p),
    passThroughOnException() {},
  } as unknown as ExecutionContext;
  const broken = {
    ACCOUNTS: {
      batch: () => Promise.reject(new Error("D1 down")),
      prepare: () => ({ bind: () => ({}) }),
    },
  } as unknown as Env;
  clearEndedSoon(broken, ctx);
  expect(waiting).toHaveLength(1);
  await expect(Promise.all(waiting)).resolves.toBeDefined();
  clearEndedSoon(testEnv, ctx);
  expect(waiting).toHaveLength(2);
  await Promise.all(waiting);
  // Within the hour a second sign-in does not schedule another sweep.
  clearEndedSoon(testEnv, ctx);
  expect(waiting).toHaveLength(2);
});

it("removes an Apple or Google row whose ten minutes passed and keeps one still waiting", async () => {
  const user = await person();
  const now = Date.now();
  const row = (id: string, provider: string) =>
    testEnv.ACCOUNTS.prepare(
      'INSERT INTO "account" ("id","accountId","providerId","userId","createdAt","updatedAt") VALUES (?,?,?,?,?,?)',
    ).bind(id, id, provider, user.id, now, now);
  const waiting = (id: string, provider: string, expiresAt: number) =>
    testEnv.ACCOUNTS.prepare(
      'INSERT INTO "account_link_pending" ("accountRowId","userId","providerId","sheet","expiresAt") VALUES (?,?,?,?,?)',
    ).bind(id, user.id, provider, "sheet", expiresAt);
  await testEnv.ACCOUNTS.batch([
    row("expired", "google"),
    row("fresh", "apple"),
    waiting("expired", "google", now - 1),
    waiting("fresh", "apple", now + 600_000),
  ]);

  await clearEnded(testEnv, now);

  const left = (
    await testEnv.ACCOUNTS.prepare(
      'SELECT "id" FROM "account" WHERE "providerId" IN (\'apple\', \'google\')',
    ).all<{ id: string }>()
  ).results.map((r) => r.id);
  expect(left).toEqual(["fresh"]);
  expect(
    (
      await testEnv.ACCOUNTS.prepare(
        'SELECT "accountRowId" FROM "account_link_pending"',
      ).all<{ accountRowId: string }>()
    ).results.map((r) => r.accountRowId),
  ).toEqual(["fresh"]);
});
