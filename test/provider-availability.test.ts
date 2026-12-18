import {
  createExecutionContext,
  env,
  SELF,
  waitOnExecutionContext,
} from "cloudflare:test";
import { betterAuth } from "better-auth";
import { beforeAll, describe, expect, it } from "vitest";
import { deploymentSecrets } from "../scripts/deploy-secrets.ts";
import {
  APPLE_SECRETS,
  GOOGLE_SECRETS,
  readyMethods,
  signInStarts,
  socialProvidersFor,
} from "../src/accounts/methods";
import { accountsOptions } from "../src/accounts/options";
import type { Env } from "../src/env";
import worker from "../src/index";
import { fakeDiscord } from "./fakes/discord";
import { generateKey, withCredentials } from "./fakes/oauth-keys";
import { signedIn } from "./session";
import { expectLogs, loggedLines, outbound } from "./setup";

const base = env as unknown as Env;
const auth = "https://auth.sharpen.here";
const one = async <T>(sql: string, ...values: unknown[]) =>
  (await env.ACCOUNTS.prepare(sql)
    .bind(...values)
    .first<T>()) as T;
const count = async (from: string) =>
  (await one<{ n: number }>(`SELECT count(*) AS n FROM ${from}`)).n;

/** One request to the worker with the given environment. */
async function call(copy: Env, url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("CF-Connecting-IP", "203.0.113.7");
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(url, { redirect: "manual", ...init, headers }),
    copy,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

const stateOf = (response: Response) =>
  new URL(response.headers.get("Location") ?? "").searchParams.get("state");
const jarOf = (...responses: Response[]) => {
  const jar = new Map<string, string>();
  for (const response of responses)
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const at = pair.indexOf("=");
      if (/Max-Age=0/i.test(line) || at === pair.length - 1)
        jar.delete(pair.slice(0, at));
      else jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
};

let configured: Env;
beforeAll(async () => {
  configured = await withCredentials(base);
});

describe("a provider with no credentials", () => {
  it("has no button, no route, no sheet start and no add choice", async () => {
    expect(readyMethods(base).map((m) => m.id)).toEqual(["discord", "email"]);
    expect([...signInStarts(base)]).toEqual(["/auth/discord"]);
    for (const path of [
      "/auth/apple?next=/apps",
      "/auth/google?next=/apps",
      "/auth/callback/google?code=x&state=y",
    ])
      expect((await SELF.fetch(`${auth}${path}`)).status, path).toBe(404);
    expect(
      (
        await SELF.fetch(`${auth}/auth/callback/apple`, {
          method: "POST",
          body: new URLSearchParams({ code: "x", state: "y" }),
        })
      ).status,
    ).toBe(404);
    const page = await (
      await SELF.fetch(`${auth}/signin?next=/apps/player`)
    ).text();
    expect(page).not.toMatch(/Apple|Google/);
    expect(Object.keys(socialProvidersFor(base))).toEqual(["discord"]);
    const session = await signedIn({ id: "100000000000000301" });
    const rows = (await (
      await SELF.fetch("https://sharpen.example/api/account/methods", {
        headers: { Cookie: session.cookie },
      })
    ).json()) as { methods: { id: string }[] };
    expect(rows.methods.map((m) => m.id)).toEqual(["discord", "email"]);
  });

  it("is still off when only some of its credentials are set", async () => {
    for (const name of APPLE_SECRETS) {
      const partial = {
        ...configured,
        [name]: "",
      } as unknown as Env;
      expect(readyMethods(partial).map((m) => m.id)).not.toContain("apple");
    }
    for (const name of GOOGLE_SECRETS) {
      const partial = { ...configured, [name]: "" } as unknown as Env;
      expect(readyMethods(partial).map((m) => m.id)).not.toContain("google");
    }
  });
});

describe("a provider with credentials", () => {
  it("appears everywhere at once", async () => {
    expect(readyMethods(configured).map((m) => m.id)).toEqual([
      "discord",
      "apple",
      "google",
      "email",
    ]);
    expect([...signInStarts(configured)]).toEqual([
      "/auth/discord",
      "/auth/apple",
      "/auth/google",
    ]);
    const page = await (
      await call(configured, `${auth}/signin?next=/apps/player`)
    ).text();
    expect(
      [...page.matchAll(/href="(\/auth\/[a-z]+)\?next=/g)].map((m) => m[1]),
    ).toEqual(["/auth/discord", "/auth/apple", "/auth/google"]);
    expect(page).toContain("Continue with Apple");
    expect(page).toContain("Continue with Google");
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Provider not found. Make sure to add the provider in your auth config",
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Failed to parse state",
    );
    // The routes answer: they are no longer 404. Until Apple's module lands the library has nothing to start for it; Google's starts.
    for (const path of ["/auth/apple?next=/apps", "/auth/google?next=/apps"])
      expect((await call(configured, `${auth}${path}`)).status, path).not.toBe(
        404,
      );
    expect(
      (await call(configured, `${auth}/auth/google?next=/apps`)).headers.get(
        "Location",
      ),
    ).toMatch(/^https:\/\/accounts\.google\.com\//);
    expect(
      (await call(configured, `${auth}/auth/callback/google?code=x&state=y`))
        .status,
    ).not.toBe(404);
    const session = await signedIn({ id: "100000000000000302" });
    const rows = (await (
      await call(configured, "https://sharpen.example/api/account/methods", {
        headers: { Cookie: session.cookie },
      })
    ).json()) as { methods: { id: string; action: string | null }[] };
    expect(rows.methods).toEqual([
      expect.objectContaining({ id: "discord", action: null }),
      expect.objectContaining({ id: "apple", action: "add" }),
      expect.objectContaining({ id: "google", action: "add" }),
      expect.objectContaining({ id: "email", action: "add" }),
    ]);
  });

  it("an Apple key that does not import leaves Apple off and logs once", async () => {
    expectLogs("apple_key_invalid");
    const p384 = (await generateKey("P-384")).pem;
    for (const key of [
      "not a key",
      "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----",
      p384,
    ]) {
      const bad = await withCredentials(base, { apple: key });
      expect(
        readyMethods(bad).map((m) => m.id),
        key,
      ).not.toContain("apple");
      expect(readyMethods(bad).map((m) => m.id)).not.toContain("apple");
      expect((await call(bad, `${auth}/auth/apple?next=/apps`)).status).toBe(
        404,
      );
    }
    expect(loggedLines()).toHaveLength(3);
    // The key itself is never logged.
    expect(loggedLines().join("\n")).not.toContain("BEGIN");
  });

  it("a good Apple key is ready and logs nothing", async () => {
    expect(readyMethods(configured).map((m) => m.id)).toContain("apple");
    expect(loggedLines()).toEqual([]);
  });

  it("only Apple trusts its own origin for the form post", async () => {
    const options = (env: Env) =>
      accountsOptions(env, "https://sharpen.example").trustedOrigins;
    expect(options(configured)).toContain("https://appleid.apple.com");
    expect(options(base)).not.toContain("https://appleid.apple.com");
  });
});

/** A Google token endpoint answer whose id token carries a person's real, verified address. */
function fakeGoogleWithAddress(sub: string, email: string) {
  const part = (value: unknown) =>
    btoa(JSON.stringify(value))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
  const idToken = `${part({ alg: "none" })}.${part({
    iss: "https://accounts.google.com",
    aud: "test-client.apps.googleusercontent.com",
    sub,
    email,
    email_verified: true,
    name: "Someone",
  })}.x`;
  outbound.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://oauth2.googleapis.com/token")
      return Response.json({
        access_token: "google-access-token",
        id_token: idToken,
        token_type: "Bearer",
        expires_in: 3600,
      });
    throw new Error(`Unexpected network request in test: ${url}`);
  });
}

describe("account linking", () => {
  it("no provider ever joins an account by email", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: unable_to_link_account",
    );
    // A person whose own, verified address a Google profile reports back.
    const person = await signedIn({ id: "100000000000000303" });
    await env.ACCOUNTS.prepare(
      `UPDATE "user" SET "email" = ?, "emailVerified" = 1 WHERE "id" = ?`,
    )
      .bind("p@gmail.com", person.accountId)
      .run();
    const accountsBefore = await count("account");
    // The registry's own options, with Google asking for and mapping the address as the library does by default.
    const library = betterAuth({
      ...accountsOptions(configured, auth),
      socialProviders: {
        ...socialProvidersFor(configured),
        google: {
          clientId: "test-client.apps.googleusercontent.com",
          clientSecret: "test-only-google-client-secret",
          disableSignUp: true,
        },
      },
    });
    const started = await library.handler(
      new Request(`${auth}/auth/sign-in/social`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: auth,
          "CF-Connecting-IP": "203.0.113.7",
        },
        body: JSON.stringify({
          provider: "google",
          callbackURL: "/auth/finish",
          errorCallbackURL: "/auth/finish",
          disableRedirect: true,
        }),
      }),
    );
    const target = ((await started.json()) as { url: string }).url;
    fakeGoogleWithAddress("google-sub-1", "p@gmail.com");
    const done = await library.handler(
      new Request(
        `${auth}/auth/callback/google?code=c&state=${new URL(target).searchParams.get("state")}`,
        {
          headers: {
            Cookie: jarOf(started),
            "CF-Connecting-IP": "203.0.113.7",
          },
        },
      ),
    );
    expect(done.headers.get("Location")).toMatch(/^\/auth\/finish\?error=/);
    expect(await count("account WHERE \"providerId\" = 'google'")).toBe(0);
    expect(await count("account")).toBe(accountsBefore);
    expect(done.headers.getSetCookie().join("\n")).not.toContain(
      "session_token=ey",
    );
  });

  it("no provider token is stored", async () => {
    for (const round of [1, 2]) {
      const start = await call(base, `${auth}/auth/discord?next=/apps/player`);
      fakeDiscord(outbound, { id: "100000000000000304", username: "skater" });
      const done = await call(
        base,
        `${auth}/auth/callback/discord?code=c&state=${stateOf(start)}`,
        { headers: { Cookie: jarOf(start) } },
      );
      expect(done.status, `round ${round}`).toBe(302);
      const row = await one<Record<string, unknown>>(
        `SELECT "accessToken","refreshToken","idToken","accessTokenExpiresAt","refreshTokenExpiresAt","scope" FROM "account" WHERE "providerId" = 'discord' AND "accountId" = ?`,
        "100000000000000304",
      );
      expect(row, `round ${round}`).toEqual({
        accessToken: null,
        refreshToken: null,
        idToken: null,
        accessTokenExpiresAt: null,
        refreshTokenExpiresAt: null,
        scope: null,
      });
    }
  });
});

describe("the deploy", () => {
  const discord = {
    DISCORD_APPLICATION_ID: "12345678901234567",
    DISCORD_PUBLIC_KEY: "0".repeat(64),
    DISCORD_BOT_TOKEN: "fixture",
    DISCORD_CLIENT_SECRET: "fixture",
  };
  const names = [...APPLE_SECRETS, ...GOOGLE_SECRETS];
  const all = Object.fromEntries(names.map((name) => [name, `value-${name}`]));

  it("forwards the six secrets when set and leaves the Worker's value when unset", () => {
    expect(names).toHaveLength(6);
    const deployed = [
      ...names,
      "SESSION_SECRET",
      "PLATFORM_OPERATORS",
      "LEAGUE_LINK_KEY",
      "LEAGUE_LINK_KEYS",
      "LEAGUE_URL_SERVERS",
      "LEAGUE_URL_DENY",
    ].map((name) => ({ name }));
    expect(deploymentSecrets({ ...discord, ...all }, deployed)).toEqual({
      ...discord,
      ...all,
    });
    // Unset leaves the Worker's value; the workflow unsets an empty one.
    expect(deploymentSecrets(discord, deployed)).toEqual(discord);
    // A first deployment starts each empty, so no provider is on.
    const first = deploymentSecrets(
      { ...discord, SESSION_SECRET: "x".repeat(32) },
      [],
    );
    for (const name of names) expect(first[name], name).toBe("");
  });
});
