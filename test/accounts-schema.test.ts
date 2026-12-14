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

it("refuses every library path outside the allowlist", async () => {
  const auth = accounts(env as Env, "https://sharpen.example");
  for (const path of [
    "/sign-up/email",
    "/sign-in/email",
    "/delete-user",
    "/link-social",
  ])
    expect(
      (
        await auth.handler(
          new Request(`https://sharpen.example/auth${path}`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Origin: "https://sharpen.example",
            },
            body: "{}",
          }),
        )
      ).status,
    ).toBe(404);
});
