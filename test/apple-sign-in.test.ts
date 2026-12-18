import {
  createExecutionContext,
  env,
  SELF,
  waitOnExecutionContext,
} from "cloudflare:test";
import { betterAuth } from "better-auth";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { accounts, accountsContext } from "../src/accounts";
import { APPLE_SECRET_SECONDS, appleClientSecret } from "../src/accounts/apple";
import { accountOrigins, accountsOptions } from "../src/accounts/options";
import type { Env } from "../src/env";
import worker from "../src/index";
import { fakeApple } from "./fakes/apple";
import { FAKE_APPLE, generateKey, withCredentials } from "./fakes/oauth-keys";
import { signedIn } from "./session";
import { expectLogs, loggedLines, outbound } from "./setup";

const base = env as unknown as Env;
const auth = "https://auth.sharpen.here";
const APPLE = "https://appleid.apple.com";
const REFUSED = "apple_id_token_refused";
const NO_USER_INFO = "ERROR [Better Auth]: Unable to get user info";

const one = async <T>(sql: string, ...values: unknown[]) =>
  (await env.ACCOUNTS.prepare(sql)
    .bind(...values)
    .first<T>()) as T;
const count = async (sql: string, ...values: unknown[]) =>
  (await one<{ n: number }>(`SELECT count(*) AS n FROM ${sql}`, ...values)).n;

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
const locationOf = (response: Response) =>
  new URL(response.headers.get("Location") ?? "", auth);
const errorOf = (response: Response) =>
  locationOf(response).searchParams.get("error");
const startsSession = (response: Response) =>
  response.headers
    .getSetCookie()
    .some(
      (c) =>
        c.startsWith("__Secure-sharpen.session_token=") &&
        !/Max-Age=0/i.test(c),
    );
/** The library logs each line with the time it was written. */
const libraryLine = (line: string) => `${new Date().toISOString()} ${line}`;

let key: Awaited<ReturnType<typeof generateKey>>;
let configured: Env;
beforeAll(async () => {
  key = await generateKey();
  configured = await withCredentials(base, { apple: key.pem });
});

interface Attempt {
  jar: string;
  state: string;
  nonce: string | undefined;
}
/** A browser starts Sign in with Apple and is sent to Apple's page. */
async function begin(copy = configured): Promise<Attempt> {
  const start = await call(copy, `${auth}/auth/apple?next=/apps`);
  expect(start.status).toBe(302);
  const target = locationOf(start);
  expect(target.origin + target.pathname).toBe(`${APPLE}/auth/authorize`);
  return {
    jar: jarOf(start),
    state: target.searchParams.get("state") ?? "",
    nonce: target.searchParams.get("nonce") ?? undefined,
  };
}
/** Apple's form post: a cross-site POST, so the browser sends none of the Lax cookies. */
const formPost = (
  fields: Record<string, string>,
  headers: Record<string, string> = {},
  copy = configured,
) =>
  call(copy, `${auth}/auth/callback/apple`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: APPLE,
      ...headers,
    },
    body: new URLSearchParams(fields),
  });
/** The browser follows the redirect: a top-level GET, which carries its Lax cookies. */
const follow = (response: Response, jar: string, copy = configured) =>
  call(copy, locationOf(response).toString(), {
    headers: jar ? { Cookie: jar } : {},
  });
/** Apple posts the code back and the browser lands on our GET. */
async function returnFromApple(
  attempt: Attempt,
  code = "apple-code",
  extra: Record<string, string> = {},
  copy = configured,
) {
  const posted = await formPost(
    { code, state: attempt.state, ...extra },
    {},
    copy,
  );
  expect(posted.status).toBe(302);
  return follow(posted, attempt.jar, copy);
}

/** A person who signed in with Discord and later linked this Apple identity. */
async function linkedPerson(id: string, sub: string) {
  const person = await signedIn({ id });
  const { internalAdapter } = await accountsContext(configured, auth);
  await internalAdapter.linkAccount({
    userId: person.accountId,
    providerId: "apple",
    accountId: sub,
  });
  return person;
}
const appleSessions = (userId: string) =>
  count(`"session" WHERE "userId" = ? AND "method" = 'apple'`, userId);
const allAppleSessions = () => count(`"session" WHERE "method" = 'apple'`);

const decodePart = (part: string) =>
  JSON.parse(atob(part.replaceAll("-", "+").replaceAll("_", "/"))) as Record<
    string,
    unknown
  >;

describe("the client secret", () => {
  it("the client secret is an ES256 JWT for the Services ID, under six months, minted from the key", async () => {
    const secret = await appleClientSecret(configured, Date.now());
    const [head = "", body = "", signature = ""] = secret.split(".");
    expect(decodePart(head)).toEqual({
      alg: "ES256",
      kid: FAKE_APPLE.APPLE_KEY_ID,
    });
    const claims = decodePart(body);
    const now = Math.floor(Date.now() / 1000);
    expect(claims).toEqual({
      iss: FAKE_APPLE.APPLE_TEAM_ID,
      sub: FAKE_APPLE.APPLE_CLIENT_ID,
      aud: APPLE,
      iat: now,
      exp: now + APPLE_SECRET_SECONDS,
    });
    // Apple refuses a secret that lives longer than 15 777 000 seconds.
    expect(APPLE_SECRET_SECONDS).toBeLessThan(15_777_000);
    const raw = Uint8Array.from(
      atob(signature.replaceAll("-", "+").replaceAll("_", "/")),
      (c) => c.charCodeAt(0),
    );
    expect(raw).toHaveLength(64);
    expect(
      await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        key.publicKey,
        raw,
        new TextEncoder().encode(`${head}.${body}`),
      ),
    ).toBe(true);
    // The private key appears nowhere in it.
    expect(secret).not.toContain("PRIVATE");
  });

  it("is reused while it is valid and minted again before it expires", async () => {
    const first = await appleClientSecret(configured, Date.now());
    vi.setSystemTime(Date.now() + 60_000);
    expect(await appleClientSecret(configured, Date.now())).toBe(first);
    vi.setSystemTime(Date.now() + APPLE_SECRET_SECONDS * 1000);
    const later = await appleClientSecret(configured, Date.now());
    expect(later).not.toBe(first);
    const claims = decodePart(later.split(".")[1] ?? "");
    expect(claims.exp).toBeGreaterThan(Date.now() / 1000);
  });

  it("a sign-in long after the first one still sends a valid secret", async () => {
    await linkedPerson("100000000000000401", "001.apple-renew");
    const fake = await fakeApple(
      outbound,
      { sub: "001.apple-renew" },
      { secretKey: key.publicKey },
    );
    const first = await begin();
    fake.setNonce(first.nonce);
    expect(startsSession(await returnFromApple(first, "code-1"))).toBe(true);
    vi.setSystemTime(Date.now() + (APPLE_SECRET_SECONDS + 60) * 1000);
    const second = await begin();
    fake.setNonce(second.nonce);
    expect(startsSession(await returnFromApple(second, "code-2"))).toBe(true);
    const [early, late] = fake.secrets;
    expect(late?.claims.iat).toBeGreaterThan(Number(early?.claims.exp) - 1);
  });
});

describe("Apple's form post", () => {
  it("Apple's form post becomes a same-site GET, and a missing, foreign or replayed state signs in and links nothing", async () => {
    expectLogs(
      libraryLine("ERROR [Better Auth]: Failed to parse state"),
      libraryLine("ERROR [Better Auth]: State not found"),
    );
    const person = await linkedPerson("100000000000000402", "001.apple-post");
    const fake = await fakeApple(
      outbound,
      { sub: "001.apple-post" },
      { secretKey: key.publicKey },
    );
    const mine = await begin();
    const theirs = await begin();
    fake.setNonce(mine.nonce);
    const accountRows = await count(`"account"`);

    const posted = await formPost({ code: "apple-code", state: mine.state });
    expect(posted.status).toBe(302);
    const forward = locationOf(posted);
    expect(forward.origin + forward.pathname).toBe(
      `${auth}/auth/callback/apple`,
    );
    expect(forward.searchParams.get("code")).toBe("apple-code");
    expect(forward.searchParams.get("state")).toBe(mine.state);
    // The POST itself reads nothing and writes nothing.
    expect(startsSession(posted)).toBe(false);
    expect(outbound).not.toHaveBeenCalled();

    // Without the state cookie: the cross-site POST alone, or a browser that never started.
    const bare = await follow(posted, "");
    expect(errorOf(bare)).toBe("state_mismatch");
    expect(startsSession(bare)).toBe(false);
    // Another browser's state, with this browser's cookie.
    const foreign = await follow(
      await formPost({ code: "apple-code", state: theirs.state }),
      mine.jar,
    );
    expect(errorOf(foreign)).toBe("state_mismatch");
    expect(startsSession(foreign)).toBe(false);
    // No state at all.
    const stateless = await follow(await formPost({ code: "apple-code" }), "");
    expect(errorOf(stateless)).toBe("state_not_found");
    expect(outbound).not.toHaveBeenCalled();

    // The real return still works once, and only once.
    const done = await follow(posted, mine.jar);
    expect(errorOf(done)).toBeNull();
    expect(startsSession(done)).toBe(true);
    const replay = await follow(posted, mine.jar);
    expect(errorOf(replay)).toBe("state_mismatch");
    expect(startsSession(replay)).toBe(false);
    expect(await appleSessions(person.accountId)).toBe(1);
    expect(await count(`"account"`)).toBe(accountRows);
  });

  it("a second use of the same code is refused by Apple and signs in nothing", async () => {
    expectLogs(
      libraryLine("ERROR [Better Auth]: Failed to validate authorization code"),
    );
    const person = await linkedPerson("100000000000000403", "001.apple-code");
    const fake = await fakeApple(
      outbound,
      { sub: "001.apple-code" },
      { secretKey: key.publicKey },
    );
    const first = await begin();
    fake.setNonce(first.nonce);
    expect(startsSession(await returnFromApple(first, "same-code"))).toBe(true);
    const before = fake.calls.length;
    const second = await begin();
    fake.setNonce(second.nonce);
    const again = await returnFromApple(second, "same-code");
    expect(errorOf(again)).toBe("invalid_code");
    expect(startsSession(again)).toBe(false);
    expect(await appleSessions(person.accountId)).toBe(1);
    // A refused code is asked once, and its (absent) token is never looked for in the key set.
    expect(fake.calls.slice(before).map((c) => c.url)).toEqual([
      `${APPLE}/auth/token`,
    ]);
  });

  it("an id_token in the callback itself is ignored; only the token endpoint's is read", async () => {
    const owner = await linkedPerson("100000000000000404", "001.apple-y");
    const other = await linkedPerson("100000000000000405", "001.apple-x");
    const fake = await fakeApple(
      outbound,
      { sub: "001.apple-y" },
      { secretKey: key.publicKey },
    );
    const attempt = await begin();
    fake.setNonce(attempt.nonce);
    const posted = await returnFromApple(attempt, "apple-code", {
      id_token: await fake.idToken({
        sub: "001.apple-x",
        nonce: attempt.nonce,
      }),
      user: JSON.stringify({
        email: "x@example.com",
        name: { firstName: "X" },
      }),
    });
    expect(startsSession(posted)).toBe(true);
    expect(await appleSessions(owner.accountId)).toBe(1);
    expect(await appleSessions(other.accountId)).toBe(0);
  });

  it("an Apple sign-in for a linked person issues a session with method apple", async () => {
    const person = await linkedPerson("100000000000000406", "001.apple-ok");
    const fake = await fakeApple(
      outbound,
      { sub: "001.apple-ok" },
      { secretKey: key.publicKey },
    );
    const attempt = await begin();
    expect(attempt.nonce).toMatch(/^[\w-]{43}$/);
    fake.setNonce(attempt.nonce);
    const done = await returnFromApple(attempt);
    expect(errorOf(done)).toBeNull();
    expect(locationOf(done).pathname).toBe("/auth/finish");
    expect(startsSession(done)).toBe(true);
    const session = await one<{ method: string; userId: string }>(
      `SELECT "method", "userId" FROM "session" WHERE "method" = 'apple'`,
    );
    expect(session).toEqual({ method: "apple", userId: person.accountId });
    // The token endpoint was asked with the code, the PKCE verifier and our secret; the keys were read to check the token.
    expect(fake.calls.map((c) => c.url)).toEqual([
      `${APPLE}/auth/token`,
      `${APPLE}/auth/keys`,
    ]);
    // Nothing from Apple is kept beyond the subject.
    const row = await one<Record<string, unknown>>(
      `SELECT * FROM "account" WHERE "providerId" = 'apple' AND "userId" = ?`,
      person.accountId,
    );
    expect(row).toMatchObject({
      accountId: "001.apple-ok",
      accessToken: null,
      refreshToken: null,
      idToken: null,
      scope: null,
    });
  });

  it("asks Apple for no name and no address, and binds a fresh nonce to each attempt", async () => {
    const start = await call(configured, `${auth}/auth/apple?next=/apps`);
    const target = locationOf(start);
    expect(target.searchParams.get("scope") ?? "").toBe("");
    expect(target.searchParams.get("response_mode")).toBe("form_post");
    expect(target.searchParams.get("redirect_uri")).toBe(
      `${auth}/auth/callback/apple`,
    );
    const first = await begin();
    const second = await begin();
    expect(first.nonce).toBeTruthy();
    expect(first.nonce).not.toBe(second.nonce);
    expect(first.nonce).not.toBe(first.state);
  });

  it("a link started from a person's session also carries the nonce", async () => {
    const person = await signedIn({ id: "100000000000000407" });
    const started = (await accounts(configured, auth).api.linkSocialAccount({
      body: {
        provider: "apple",
        callbackURL: "/auth/finish",
        disableRedirect: true,
      },
      headers: new Headers({ Cookie: person.cookie }),
    })) as { url: string };
    const url = new URL(started.url);
    expect(url.searchParams.get("nonce")).toMatch(/^[\w-]{43}$/);
  });
});

describe("the id token", () => {
  /** A linked person returns from Apple with a token the fake makes as asked. */
  async function refused(
    sub: string,
    id: string,
    identity:
      | Parameters<typeof fakeApple>[1]
      | ((nonce?: string) => Parameters<typeof fakeApple>[1]),
    keys?: "down",
  ) {
    const person = await linkedPerson(id, sub);
    const attempt = await begin();
    await fakeApple(
      outbound,
      typeof identity === "function" ? identity(attempt.nonce) : identity,
      { secretKey: key.publicKey, ...(keys ? { keys } : {}) },
    );
    const done = await returnFromApple(attempt);
    expect(errorOf(done)).toBe("unable_to_get_user_info");
    expect(startsSession(done)).toBe(false);
    expect(await appleSessions(person.accountId)).toBe(0);
    return (
      loggedLines()
        .filter((line) => line.includes(REFUSED))
        .at(-1) ?? ""
    );
  }

  it("an id token for another client or issuer is refused", async () => {
    expectLogs(libraryLine(NO_USER_INFO), REFUSED);
    const audience = await refused(
      "001.apple-aud",
      "100000000000000411",
      (nonce) => ({
        sub: "001.apple-aud",
        nonce,
        claims: { aud: "here.sharpen.someone-else" },
      }),
    );
    expect(JSON.parse(audience)).toMatchObject({ reason: "audience" });
    const listed = await refused(
      "001.apple-aud2",
      "100000000000000412",
      (nonce) => ({
        sub: "001.apple-aud2",
        nonce,
        claims: { aud: ["here.sharpen.someone-else"] },
      }),
    );
    expect(JSON.parse(listed)).toMatchObject({ reason: "audience" });
    const issuer = await refused(
      "001.apple-iss",
      "100000000000000413",
      (nonce) => ({
        sub: "001.apple-iss",
        nonce,
        claims: { iss: "https://appleid.example.com" },
      }),
    );
    expect(JSON.parse(issuer)).toMatchObject({ reason: "issuer" });
  });

  it("a token not signed by Apple's keys is refused", async () => {
    expectLogs(libraryLine(NO_USER_INFO), REFUSED);
    const forged = await refused(
      "001.apple-forged",
      "100000000000000414",
      (nonce) => ({ sub: "001.apple-forged", nonce, signer: "forged" }),
    );
    expect(JSON.parse(forged)).toMatchObject({ reason: "signature" });
    const unsigned = await refused(
      "001.apple-none",
      "100000000000000415",
      (nonce) => ({ sub: "001.apple-none", nonce, alg: "none" }),
    );
    expect(JSON.parse(unsigned)).toMatchObject({ reason: "signature" });
    // A symmetric algorithm is never accepted, whatever key it names.
    const symmetric = await refused(
      "001.apple-hs",
      "100000000000000419",
      (nonce) => ({ sub: "001.apple-hs", nonce, alg: "HS256" }),
    );
    expect(JSON.parse(symmetric)).toMatchObject({ reason: "signature" });
    // The token itself is never logged.
    expect(loggedLines().join("\n")).not.toMatch(/eyJ/);
  });

  it("an expired token is refused", async () => {
    expectLogs(libraryLine(NO_USER_INFO), REFUSED);
    const line = await refused(
      "001.apple-exp",
      "100000000000000416",
      (nonce) => ({
        sub: "001.apple-exp",
        nonce,
        claims: { exp: Math.floor(Date.now() / 1000) - 1 },
      }),
    );
    expect(JSON.parse(line)).toMatchObject({ reason: "expired" });
  });

  it("a token whose key id Apple does not list is refused after one fresh read of the keys", async () => {
    expectLogs(libraryLine(NO_USER_INFO), REFUSED);
    const person = await linkedPerson("100000000000000431", "001.apple-kid");
    const attempt = await begin();
    const fake = await fakeApple(
      outbound,
      { sub: "001.apple-kid", nonce: attempt.nonce, kid: "not-in-the-set" },
      { secretKey: key.publicKey },
    );
    const done = await returnFromApple(attempt);
    expect(errorOf(done)).toBe("unable_to_get_user_info");
    expect(startsSession(done)).toBe(false);
    expect(await appleSessions(person.accountId)).toBe(0);
    expect(
      JSON.parse(
        loggedLines()
          .filter((l) => l.includes(REFUSED))
          .at(-1) ?? "",
      ),
    ).toMatchObject({ reason: "signature" });
    expect(
      fake.calls.filter((c) => c.url === `${APPLE}/auth/keys`),
    ).toHaveLength(2);
  });

  it("an unreachable key set fails closed", async () => {
    expectLogs(libraryLine(NO_USER_INFO), REFUSED);
    const line = await refused(
      "001.apple-down",
      "100000000000000432",
      (nonce) => ({ sub: "001.apple-down", nonce }),
      "down",
    );
    expect(JSON.parse(line)).toMatchObject({ reason: "keys" });
  });

  it("a token issued more than ten minutes ago or in the future is refused", async () => {
    expectLogs(libraryLine(NO_USER_INFO), REFUSED);
    const now = () => Math.floor(Date.now() / 1000);
    for (const [name, iat] of [
      ["old", now() - 601],
      ["future", now() + 120],
      ["missing", undefined],
    ] as const) {
      const line = await refused(
        `001.apple-iat-${name}`,
        `10000000000000044${name.length}`,
        (nonce) => ({
          sub: `001.apple-iat-${name}`,
          nonce,
          claims: { iat },
        }),
      );
      expect(JSON.parse(line), name).toMatchObject({ reason: "issued" });
    }
  });

  it("the key set is read once an hour and never without a time limit", async () => {
    const person = await linkedPerson("100000000000000433", "001.apple-cache");
    const fake = await fakeApple(
      outbound,
      { sub: "001.apple-cache" },
      { secretKey: key.publicKey },
    );
    for (let round = 0; round < 2; round++) {
      const attempt = await begin();
      fake.setNonce(attempt.nonce);
      expect(
        startsSession(await returnFromApple(attempt, `code-${round}`)),
      ).toBe(true);
    }
    expect(await appleSessions(person.accountId)).toBe(2);
    expect(
      fake.calls.filter((c) => c.url === `${APPLE}/auth/keys`),
    ).toHaveLength(1);
    const read = outbound.mock.calls.find(
      ([input]) => String(input) === `${APPLE}/auth/keys`,
    );
    expect(read?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("a missing or mismatched nonce is refused", async () => {
    expectLogs(libraryLine(NO_USER_INFO), REFUSED);
    const missing = await refused("001.apple-nonce", "100000000000000417", {
      sub: "001.apple-nonce",
    });
    expect(JSON.parse(missing)).toMatchObject({ reason: "nonce" });
    const other = await begin();
    const mismatched = await refused("001.apple-nonce2", "100000000000000418", {
      sub: "001.apple-nonce2",
      nonce: other.nonce,
    });
    expect(JSON.parse(mismatched)).toMatchObject({ reason: "nonce" });
  });

  it("an Apple identity is matched by its subject only; a different or missing email changes nothing", async () => {
    const person = await linkedPerson("100000000000000421", "001.apple-sub");
    const before = await one<{ email: string; emailVerified: number }>(
      `SELECT "email", "emailVerified" FROM "user" WHERE "id" = ?`,
      person.accountId,
    );
    for (const email of ["abc@privaterelay.appleid.com", undefined]) {
      const attempt = await begin();
      await fakeApple(
        outbound,
        { sub: "001.apple-sub", nonce: attempt.nonce, email },
        { secretKey: key.publicKey },
      );
      expect(startsSession(await returnFromApple(attempt))).toBe(true);
    }
    expect(await appleSessions(person.accountId)).toBe(2);
    expect(
      await one(
        `SELECT "email", "emailVerified" FROM "user" WHERE "id" = ?`,
        person.accountId,
      ),
    ).toEqual(before);
    expect(await count(`"account" WHERE "userId" = ?`, person.accountId)).toBe(
      2,
    );
  });

  it("an unknown Apple identity creates nothing, even with a known address", async () => {
    expectLogs(libraryLine("ERROR [Better Auth]: signup_disabled"));
    const person = await signedIn({ id: "100000000000000422" });
    await env.ACCOUNTS.prepare(
      `UPDATE "user" SET "email" = ?, "emailVerified" = 1 WHERE "id" = ?`,
    )
      .bind("p@icloud.com", person.accountId)
      .run();
    const users = await count(`"user"`);
    const rows = await count(`"account"`);
    const attempt = await begin();
    await fakeApple(
      outbound,
      { sub: "001.apple-unknown", nonce: attempt.nonce, email: "p@icloud.com" },
      { secretKey: key.publicKey },
    );
    const done = await returnFromApple(attempt);
    expect(errorOf(done)).toBe("signup_disabled");
    expect(startsSession(done)).toBe(false);
    expect(await count(`"user"`)).toBe(users);
    expect(await count(`"account"`)).toBe(rows);
    expect(await allAppleSessions()).toBe(0);
    // The refusal lands on the sign-in finish page, which answers without a session.
    const page = await call(configured, locationOf(done).toString(), {
      headers: { Cookie: attempt.jar },
    });
    expect(page.status).toBeGreaterThanOrEqual(400);
    expect(startsSession(page)).toBe(false);
  });
});

describe("cross-site posts", () => {
  /** A cookie a browser sends on a cross-site POST: SameSite=None, set by the edge. */
  const crossSiteCookie = { Cookie: "__cf_bm=edge-cookie" };

  it("Apple's origin is trusted for the form post, and needed when the post carries any cookie", async () => {
    expectLogs(
      libraryLine(
        "ERROR [Better Auth]: Invalid origin: https://appleid.apple.com",
      ),
      libraryLine("ERROR [Better Auth]: Invalid origin: https://evil.example"),
    );
    const posted = await formPost(
      { code: "apple-code", state: "s" },
      crossSiteCookie,
    );
    expect(posted.status).toBe(302);
    expect(locationOf(posted).pathname).toBe("/auth/callback/apple");
    // The same options without Apple's origin refuse Apple's own post.
    const without = betterAuth({
      ...accountsOptions(configured, auth),
      trustedOrigins: accountOrigins(auth),
    });
    const refused = await without.handler(
      new Request(`${auth}/auth/callback/apple`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Origin: APPLE,
          "CF-Connecting-IP": "203.0.113.7",
          ...crossSiteCookie,
        },
        body: new URLSearchParams({ code: "apple-code", state: "s" }),
      }),
    );
    expect(refused.status).toBe(403);
    // Any other site is refused.
    const evil = await formPost(
      { code: "apple-code", state: "s" },
      { ...crossSiteCookie, Origin: "https://evil.example" },
    );
    expect(evil.status).toBe(403);
  });

  it("trusting Apple's origin opens none of our own forms to it", async () => {
    const person = await signedIn(
      { id: "100000000000000431" },
      { origin: auth },
    );
    for (const path of ["/auth/logout", "/auth/link", "/auth/email"]) {
      const response = await call(configured, `${auth}${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Origin: APPLE,
          "Sec-Fetch-Site": "cross-site",
          Cookie: person.cookie,
        },
        body: new URLSearchParams({ csrf: person.csrf, next: "/apps" }),
      });
      expect(response.status, path).toBe(403);
    }
    // The library's own endpoints are not served to the outside at all.
    const social = await call(configured, `${auth}/auth/sign-in/social`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: APPLE,
        Cookie: person.cookie,
      },
      body: JSON.stringify({ provider: "apple" }),
    });
    expect(social.status).toBe(404);
    expect(await count(`"session" WHERE "userId" = ?`, person.accountId)).toBe(
      1,
    );
  });

  it("is not served when Apple is not configured", async () => {
    expect(
      (
        await SELF.fetch(`${auth}/auth/callback/apple`, {
          method: "POST",
          headers: { Origin: APPLE },
          body: new URLSearchParams({ code: "x", state: "y" }),
          redirect: "manual",
        })
      ).status,
    ).toBe(404);
    expect(
      (await call(base, `${auth}/auth/callback/apple?code=x&state=y`)).status,
    ).toBe(404);
    expect((await call(base, `${auth}/auth/apple?next=/apps`)).status).toBe(
      404,
    );
    expect(
      accountsOptions(base, "https://sharpen.example").trustedOrigins,
    ).not.toContain(APPLE);
    expect(outbound).not.toHaveBeenCalled();
  });
});
