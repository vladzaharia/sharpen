import { env } from "cloudflare:test";
import {
  runWithEndpointContext,
  runWithRequestState,
} from "@better-auth/core/context";
import { getOAuthState } from "better-auth/api";
import { generateState } from "better-auth/oauth2";
import { expect, it } from "vitest";
import { accountsContext } from "../src/accounts";
import { PLACEHOLDER_EMAIL_DOMAIN } from "../src/accounts/lifetimes";
import type { Env } from "../src/env";

const testEnv = env as Env;
const total = async (sql: string) =>
  (await testEnv.ACCOUNTS.prepare(sql).first<{ n: number }>())?.n;

it("never leaves an Apple or Google row usable when the link's state cannot be read", async () => {
  const context = await accountsContext(testEnv, "https://sharpen.example");
  const { internalAdapter } = context;
  const user = await internalAdapter.createUser(
    {
      name: "Skater",
      email: `100000000000000051@${PLACEHOLDER_EMAIL_DOMAIN}`,
      emailVerified: false,
      discordId: "100000000000000051",
      kind: "person",
    },
    { method: "oauth", oauth: { providerId: "discord" } },
  );
  // A state the link's check reads once, and the hook after the insert cannot read.
  let reads = 0;
  await expect(
    runWithRequestState(new WeakMap(), async () => {
      const ctx = {
        body: { callbackURL: "/" },
        context,
        setSignedCookie: async () => "",
      } as never;
      // Puts the link's state in the request, as a link's start does.
      await generateState(ctx, {
        link: { userId: user.id, email: "link@example.com" },
      });
      const state = (await getOAuthState()) as object;
      Object.defineProperty(state, "link", {
        get: () => (reads++ === 0 ? { userId: user.id } : undefined),
      });
      return runWithEndpointContext(
        { context, path: "/callback/:id" } as never,
        () =>
          internalAdapter.createAccount({
            userId: user.id,
            providerId: "google",
            accountId: "g-unreadable",
          }),
      );
    }),
  ).rejects.toThrow("link state unreadable");
  expect(reads).toBeGreaterThan(1);
  expect(
    await total(
      `SELECT count(*) AS n FROM "account" WHERE "providerId" = 'google'`,
    ),
  ).toBe(0);
  expect(await total(`SELECT count(*) AS n FROM "account_link_pending"`)).toBe(
    0,
  );
  expect(
    await total(
      `SELECT count(*) AS n FROM "account_events" WHERE "kind" = 'method-added'`,
    ),
  ).toBe(0);
});
