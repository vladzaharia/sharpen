import {
  createExecutionContext,
  env,
  SELF,
  waitOnExecutionContext,
} from "cloudflare:test";
import { expect, it } from "vitest";
import { accountsContext } from "../src/accounts";
import {
  methodById,
  SIGN_IN_METHODS,
  signInStarts,
  socialProvidersFor,
} from "../src/accounts/methods";
import type { Env } from "../src/env";
import worker from "../src/index";
import { fakeDiscord } from "./fakes/discord";
import { withCredentials } from "./fakes/oauth-keys";
import { expectLogs, outbound } from "./setup";

const origin = "https://sharpen.example";
const stateOf = (response: Response) =>
  new URL(response.headers.get("Location") ?? "").searchParams.get("state");
const jarOf = (...responses: Response[]) => {
  const jar = new Map<string, string>();
  for (const response of responses)
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      const value = pair.slice(at + 1);
      if (/Max-Age=0/i.test(line) || !value) jar.delete(name);
      else jar.set(name, value);
    }
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
};
const visit = (input: string | URL, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set("CF-Connecting-IP", "203.0.113.7");
  return SELF.fetch(input, { ...init, headers });
};
const count = async (from: string) =>
  (
    (await env.ACCOUNTS.prepare(`SELECT count(*) AS n FROM ${from}`).first<{
      n: number;
    }>()) as { n: number }
  ).n;

/** Start, Discord answers, the library's callback. Returns the callback. */
async function discordCallbackFor(id: string) {
  const start = await visit(`${origin}/auth/discord?next=/apps/player`, {
    redirect: "manual",
  });
  fakeDiscord(outbound, { id, username: "skater" });
  return visit(
    `${origin}/auth/callback/discord?code=c&state=${stateOf(start)}`,
    { headers: { Cookie: jarOf(start) }, redirect: "manual" },
  );
}

it("the sign-in page, the library and the app sheet read the same method list", async () => {
  expect(SIGN_IN_METHODS.map((m) => m.id)).toEqual([
    "discord",
    "apple",
    "google",
  ]);
  // Apple and Google have no credentials here, so only Discord starts.
  expect([...signInStarts(env as Env)]).toEqual(["/auth/discord"]);
  expect(Object.keys(socialProvidersFor(env as Env))).toEqual(["discord"]);
  expect(methodById("github")).toBeUndefined();
  const page = await (
    await SELF.fetch(`${origin}/signin?next=/apps/player`)
  ).text();
  expect(
    [...page.matchAll(/href="(\/auth\/[a-z]+)\?next=/g)].map((m) => m[1]),
  ).toEqual(["/auth/discord"]);
  expect(page).toContain("Continue with Discord");
  expect(page).toContain('class="button button--discord"');
});

it("a Discord sign-in never joins an account by email", async () => {
  expectLogs(
    "2030-01-01T12:00:00.000Z ERROR [Better Auth]: unable_to_link_account",
  );
  const { internalAdapter } = await accountsContext(env as Env, origin);
  // Verified email, so only the Discord ID check refuses the join.
  await internalAdapter.createUser(
    {
      name: "Other",
      email: "100000000000000041@discord.placeholder.invalid",
      emailVerified: true,
      kind: "person",
      discordId: "100000000000000099",
    },
    { method: "admin" },
  );
  const done = await discordCallbackFor("100000000000000041");
  expect(done.headers.get("Location")).toMatch(
    /^\/auth\/finish\?error=unable_to_link_account/,
  );
  expect(await count(`account WHERE "providerId" = 'discord'`)).toBe(0);
  expect(await count("session")).toBe(0);
});

it("the sign-in page lists Discord, Apple, Google, then the email field, and only the ones that are on", async () => {
  const page = async (copy: Env) => {
    const ctx = createExecutionContext();
    const response = await worker.fetch(
      new Request(`${origin}/signin?next=/apps/player`, {
        headers: { "CF-Connecting-IP": "203.0.113.7" },
      }),
      copy,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    return response.text();
  };
  const on = await page(await withCredentials(env as Env));
  const marks = [
    ["Continue with Discord", "button button--discord"],
    ["Continue with Apple", "button button--secondary button--provider"],
    ["Continue with Google", "button button--secondary button--provider"],
  ] as const;
  const at = marks.map(([text, classes]) => {
    const found = on.search(
      new RegExp(
        `<a class="${classes}" href="[^"]+"><svg[^>]*>.*?</svg>${text}</a>`,
      ),
    );
    expect(found, text).toBeGreaterThan(-1);
    return found;
  });
  expect(at).toEqual([...at].sort((a, b) => a - b));
  expect(on.indexOf('<form class="stack sign-in-form"')).toBeGreaterThan(
    at[2] ?? 0,
  );
  expect(on).toContain("#4285F4");
  const off = await page(env as Env);
  expect(off).not.toContain("Continue with Apple");
  expect(off).not.toContain("Continue with Google");
  expect(off).not.toContain("button--provider");
});
