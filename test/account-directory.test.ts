import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { accountsContext } from "../src/accounts";
import {
  ACCOUNT_SEARCH_LIMIT,
  methodRows,
  personAccount,
  publicAccount,
  searchAccounts,
} from "../src/accounts/directory";
import type { Env } from "../src/env";
import { REVIEW_USER } from "../src/review/club";
import { signedIn } from "./session";

const origin = "https://sharpen.example";
const P = "100000000000000041";
const id = (n: number) => `1000000000000001${String(n).padStart(2, "0")}`;

const link = async (accountId: string, userId: string) =>
  (await accountsContext(env as Env, origin)).internalAdapter.createAccount({
    userId,
    providerId: "discord",
    accountId,
  });
const touch = (userId: string, at: string) =>
  env.ACCOUNTS.prepare(`UPDATE "user" SET "updatedAt" = ? WHERE "id" = ?`)
    .bind(at, userId)
    .run();

it("methods come from one function and a demo account is never found", async () => {
  const { internalAdapter } = await accountsContext(env as Env, origin);
  const p = await signedIn({ id: P, name: "skater" });
  await internalAdapter.createAccount({
    userId: p.accountId,
    providerId: "discord",
    accountId: P,
  });
  await internalAdapter.createAccount({
    userId: p.accountId,
    providerId: "credential",
    accountId: p.accountId,
    password: "x",
  });
  const rows = [{ id: "discord", label: "Discord", identity: "skater" }];
  expect((await personAccount(env as Env, P))?.methods).toEqual(rows);
  expect(
    methodRows({ name: "skater" }, [
      { providerId: "credential", accountId: "x" },
      { providerId: "discord", accountId: P },
    ]),
  ).toEqual(rows);
  await signedIn({ id: "demo-1" }, { audience: "review" });
  expect(await searchAccounts(env as Env, "")).toEqual([
    { discordId: P, name: "skater" },
  ]);
  expect(await searchAccounts(env as Env, "Demo")).toEqual([]);
  expect(await personAccount(env as Env, REVIEW_USER)).toBeNull();
});

it("finds a person by Discord ID or name prefix, newest first, at most 25", async () => {
  for (let n = 0; n < 30; n++) {
    const s = await signedIn({ id: id(n), name: `Person${n}` });
    await touch(s.accountId, new Date(2030, 0, 1, 0, n).toISOString());
  }
  const all = await searchAccounts(env as Env, "");
  expect(all).toHaveLength(ACCOUNT_SEARCH_LIMIT);
  expect(all[0]?.discordId).toBe(id(29));
  expect(all[24]?.discordId).toBe(id(5));
  expect(await searchAccounts(env as Env, id(3))).toEqual([
    { discordId: id(3), name: "Person3" },
  ]);
  const a = await signedIn({ id: "100000000000000201", name: "Skater" });
  await signedIn({ id: "100000000000000202", name: "Askew" });
  await signedIn({ id: "100000000000000203", name: "100%_real" });
  await signedIn({ id: "100000000000000204", name: "100xxreal" });
  expect(
    (await searchAccounts(env as Env, " sk ")).map((r) => r.discordId),
  ).toEqual(["100000000000000201"]);
  expect(
    (await searchAccounts(env as Env, "sk")).map((r) => r.discordId),
  ).toEqual(["100000000000000201"]);
  expect(
    (await searchAccounts(env as Env, "100%_")).map((r) => r.name),
  ).toEqual(["100%_real"]);
  expect(
    (await searchAccounts(env as Env, "x".repeat(101))).length,
  ).toBeLessThanOrEqual(ACCOUNT_SEARCH_LIMIT);
  expect(a.accountId).toBeTruthy();
});

it("signedIn is true only while a session lives", async () => {
  const s = await signedIn({ id: P });
  expect((await personAccount(env as Env, P))?.signedIn).toBe(true);
  await env.ACCOUNTS.prepare(`UPDATE "session" SET "expiresAt" = ?`)
    .bind(new Date(Date.now() - 1000).toISOString())
    .run();
  expect((await personAccount(env as Env, P))?.signedIn).toBe(false);
  expect(s.accountId).toBeTruthy();
});

it("never returns an email, a token or the library's account ID", async () => {
  const s = await signedIn({ id: P, name: "skater" });
  await link(P, s.accountId);
  const account = await personAccount(env as Env, P);
  if (!account) throw new Error("no account");
  const text = JSON.stringify(publicAccount(account));
  expect(text).not.toContain("@");
  expect(text).not.toContain("accountId");
  expect(text).not.toContain(s.accountId);
  expect(JSON.stringify(await searchAccounts(env as Env, ""))).not.toContain(
    s.accountId,
  );
});

it("a disabled person is not found", async () => {
  const s = await signedIn({ id: P });
  await env.ACCOUNTS.prepare(
    `UPDATE "user" SET "disabledAt" = ? WHERE "id" = ?`,
  )
    .bind(new Date().toISOString(), s.accountId)
    .run();
  expect(await personAccount(env as Env, P)).toBeNull();
  expect(await searchAccounts(env as Env, "")).toEqual([]);
});

it("a name prefix matches whatever the letter case, also beyond ASCII", async () => {
  await signedIn({ id: P, name: "Émile" });
  await signedIn({ id: id(1), name: "Ünal" });
  const names = async (q: string) =>
    (await searchAccounts(env as Env, q)).map((row) => row.name).sort();
  expect(await names("éMI")).toEqual(["Émile"]);
  expect(await names("émile")).toEqual(["Émile"]);
  expect(await names("ÜNAL")).toEqual(["Ünal"]);
  expect(await names("ünal")).toEqual(["Ünal"]);
  expect(await names("mile")).toEqual([]);
});
