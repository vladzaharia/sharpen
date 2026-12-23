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

it("the sign-in page puts Discord, then Google and Apple in one row, then or and the email field", async () => {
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
  const markup = (text: string, name: string, classes: string) =>
    new RegExp(
      `<a class="${classes}" href="[^"]+"( aria-label="${text}")?>(<svg[^>]*>.*?</svg>)<span class="provider-full">${text}</span><span class="provider-short" aria-hidden="true">${name}</span></a>`,
    );
  const on = await page(await withCredentials(env as Env));
  const discord = on.search(
    /<a class="button button--discord" href="[^"]+"><svg[^>]*>.*?<\/svg>Continue with Discord<\/a>/,
  );
  const google = on.search(
    markup(
      "Continue with Google",
      "Google",
      "button button--secondary button--provider",
    ),
  );
  const apple = on.search(
    markup(
      "Continue with Apple",
      "Apple",
      "button button--secondary button--provider",
    ),
  );
  const row = on.indexOf('<div class="provider-row provider-row--pair">');
  const divider = on.indexOf('<p class="sign-in-or"><span>or</span></p>');
  const form = on.indexOf('<form class="stack sign-in-form"');
  // Visual order is source order: Discord, Google, Apple, the divider, the email form.
  for (const at of [discord, row, google, apple, divider, form])
    expect(at).toBeGreaterThan(-1);
  expect([discord, row, google, apple, divider, form]).toEqual(
    [discord, row, google, apple, divider, form].toSorted((a, b) => a - b),
  );
  // The full phrase is the accessible name; the divider's word is there once, with no stop of its own.
  expect(on).toContain('aria-label="Continue with Google"');
  expect(on).toContain('aria-label="Continue with Apple"');
  expect(on.match(/class="sign-in-or"/g)).toHaveLength(1);
  expect(on).toContain("#4285F4");
  // One provider fills the row alone.
  const one = await page(
    await withCredentials(env as Env, { google: true, apple: false }),
  );
  expect(one).toContain('<div class="provider-row provider-row--single">');
  expect(one).not.toContain("Continue with Apple");
  expect(one.match(/class="sign-in-or"/g)).toHaveLength(1);
  const off = await page(env as Env);
  expect(off).not.toContain("Continue with Apple");
  expect(off).not.toContain("Continue with Google");
  expect(off).not.toContain("button--provider");
  expect(off).not.toContain("provider-row");
  expect(off.match(/class="sign-in-or"/g)).toHaveLength(1);
});

it("the code and password steps show the address once, with the full address in its title, and no other way in", async () => {
  const { signInPage } = await import("../src/web-routes");
  const address = "someone-with-a-rather-long-address@example.com";
  const code = await signInPage(
    undefined,
    undefined,
    origin,
    undefined,
    { kind: "code", address, request: "r" },
    "",
    undefined,
    env as Env,
  ).text();
  expect(code).toContain(
    `<span class="address-line"><span>Sent to</span> <bdi title="${address}">${address}</bdi></span></p>`,
  );
  // The address line, and the empty hidden line that only speaks once a theme is saved.
  expect(code.match(/<p [^>]*role="status"[^>]*>/g)).toEqual([
    '<p class="auth-said" role="status">',
    '<p class="me-toast" role="status" hidden>',
  ]);
  expect(code).toMatch(
    /<p class="me-toast"[^>]*>(?:(?!<\/p>).)*<span><\/span><\/p>/,
  );
  expect(code.match(/<bdi/g)).toHaveLength(1);
  // One thing on the page: no other way to sign in.
  expect(code).not.toContain("Continue with");
  const password = await signInPage(
    undefined,
    undefined,
    origin,
    undefined,
    { kind: "password", address },
    "",
    undefined,
    env as Env,
  ).text();
  expect(password).toContain(`<bdi title="${address}">${address}</bdi>`);
  expect(password.match(/<p [^>]*role="status"[^>]*>/g)).toEqual([
    '<p class="auth-said" role="status">',
    '<p class="me-toast" role="status" hidden>',
  ]);
  expect(password).toMatch(
    /<p class="me-toast"[^>]*>(?:(?!<\/p>).)*<span><\/span><\/p>/,
  );
  expect(password).not.toContain("Continue with");
});
