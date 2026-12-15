import { env } from "cloudflare:test";
import { getMigrations } from "better-auth/db/migration";
import { expect, it } from "vitest";
import { accounts } from "../src/accounts";
import { accountsOptions } from "../src/accounts/options";
import type { Env } from "../src/env";

it("the checked-in accounts schema is exactly what the library expects", async () => {
  const m = await getMigrations(
    accountsOptions(env as Env, "https://sharpen.example"),
  );
  expect(m.toBeCreated).toEqual([]);
  expect(m.toBeAdded).toEqual([]);
  expect(m.toBeAddedIndexes).toEqual([]);
  expect(m.unsafeChanges).toEqual([]);
  expect(m.schemaProblems).toEqual([]);
});

it("keeps one account per Discord ID", async () => {
  const rows = await env.ACCOUNTS.prepare("PRAGMA index_list('user')").all();
  expect(
    rows.results.some((r) => r.unique === 1 && /discord/i.test(String(r.name))),
  ).toBe(true);
});

it("keeps one account row per provider identity", async () => {
  const now = Date.now();
  const insert = (id: string) =>
    env.ACCOUNTS.prepare(
      'INSERT INTO "account" (id, accountId, providerId, userId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)',
    )
      .bind(id, "100000000000000041", "discord", "u", now, now)
      .run();
  await env.ACCOUNTS.prepare(
    'INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt, kind) VALUES (?, ?, ?, 0, ?, ?, ?)',
  )
    .bind("u", "u", "u@example.invalid", now, now, "person")
    .run();
  await insert("a1");
  await expect(insert("a2")).rejects.toThrow(/UNIQUE/i);
});

it("refuses every library path outside the allowlist", async () => {
  const auth = accounts(env as Env, "https://sharpen.example");
  for (const path of [
    "/sign-up/email",
    "/sign-in/email",
    "/delete-user",
    "/link-social",
    "/reset-password/abc",
    "/reset-password/abc/",
    "/get-session",
    "/sign-out",
    "/ok",
    "/error",
    "/sharpen/issue-session",
  ])
    for (const method of ["GET", "POST"])
      expect(
        (
          await auth.handler(
            new Request(`https://sharpen.example/auth${path}`, {
              method,
              headers: {
                "Content-Type": "application/json",
                Origin: "https://sharpen.example",
                "CF-Connecting-IP": "203.0.113.7",
              },
              body: method === "POST" ? "{}" : undefined,
            }),
          )
        ).status,
        `${method} ${path}`,
      ).toBe(404);
});

/** The only library endpoints this app serves. A route a library upgrade adds is refused until it is listed here on purpose. */
const SERVED = new Set([
  "POST /sign-in/social",
  "GET /callback/:id",
  "POST /callback/:id",
  "POST /sign-in/username",
]);

it("refuses every endpoint the library registers unless it is served on purpose", async () => {
  const auth = accounts(env as Env, "https://sharpen.example");
  const endpoints = Object.values(auth.api) as {
    path?: string;
    options?: { method?: string | string[] };
  }[];
  expect(endpoints.length).toBeGreaterThan(20);
  const seen = new Set<string>();
  for (const endpoint of endpoints) {
    // An endpoint with no path is not reachable over HTTP at all.
    if (!endpoint.path) continue;
    const methods = [endpoint.options?.method ?? "GET"].flat();
    for (const method of methods) {
      const key = `${method} ${endpoint.path}`;
      seen.add(key);
      if (SERVED.has(key)) continue;
      for (const shape of [
        endpoint.path.replace(/:\w+/g, "abc"),
        `${endpoint.path.replace(/:\w+/g, "abc")}/`,
      ])
        expect(
          (
            await auth.handler(
              new Request(`https://sharpen.example/auth${shape}`, {
                method,
                headers: {
                  "Content-Type": "application/json",
                  Origin: "https://sharpen.example",
                  "CF-Connecting-IP": "203.0.113.7",
                },
                body: method === "GET" ? undefined : "{}",
              }),
            )
          ).status,
          key,
        ).toBe(404);
    }
  }
  // Everything served is something the library still registers.
  for (const key of SERVED) expect(seen.has(key), key).toBe(true);
});

it("refuses to build without a session secret of at least 32 characters", () => {
  for (const secret of [undefined, "", "x".repeat(31)])
    expect(() =>
      accountsOptions(
        { ...env, SESSION_SECRET: secret } as Env,
        "https://sharpen.example",
      ),
    ).toThrow();
  expect(() =>
    accountsOptions(
      { ...env, SESSION_SECRET: "x".repeat(32) } as Env,
      "https://sharpen.example",
    ),
  ).not.toThrow();
});

it("keeps only the most recently used single-host instances", () => {
  const scoped = { ...env } as Env;
  const first = accounts(scoped, "https://host-0.example");
  expect(accounts(scoped, "https://host-0.example")).toBe(first);
  const recent = accounts(scoped, "https://host-1.example");
  for (let i = 2; i < 20; i++) {
    accounts(scoped, `https://host-${i}.example`);
    expect(accounts(scoped, "https://host-1.example")).toBe(recent);
  }
  expect(accounts(scoped, "https://host-0.example")).not.toBe(first);
});
