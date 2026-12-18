import {
  createExecutionContext,
  env,
  SELF,
  waitOnExecutionContext,
} from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import worker from "../src/index";
import { fakeGoogle, type GoogleIdentity } from "./fakes/google";
import { FAKE_GOOGLE, withCredentials } from "./fakes/oauth-keys";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";

const base = env as unknown as Env;
const auth = "https://auth.sharpen.here";
const SESSION_COOKIE = "__Secure-sharpen.session_token";
const SUB = "110169484474386276334";
const one = async <T>(sql: string, ...values: unknown[]) =>
  (await env.ACCOUNTS.prepare(sql)
    .bind(...values)
    .first<T>()) as T;
const count = async (from: string) =>
  (await one<{ n: number }>(`SELECT count(*) AS n FROM ${from}`)).n;

let configured: Env;
beforeAll(async () => {
  configured = await withCredentials(base, { google: true });
});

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
const stateOf = (response: Response) =>
  new URL(response.headers.get("Location") ?? "").searchParams.get("state");
const startGoogle = () => call(configured, `${auth}/auth/google?next=/apps`);
const callback = (state: string | null, cookie: string, code = "google-code") =>
  call(
    configured,
    `${auth}/auth/callback/google?code=${code}${state ? `&state=${state}` : ""}`,
    { headers: { Cookie: cookie } },
  );

/** A person who has Google linked, the only kind who can sign in with it. */
async function linkedPerson(id: string, sub = SUB) {
  const person = await signedIn({ id });
  await env.ACCOUNTS.prepare(
    `INSERT INTO "account" ("id","accountId","providerId","userId","createdAt","updatedAt") VALUES (?,?,?,?,?,?)`,
  )
    .bind(
      `google-${id}`,
      sub,
      "google",
      person.accountId,
      Date.now(),
      Date.now(),
    )
    .run();
  return person;
}
const untouched = async (before: { users: number; accounts: number }) => {
  expect(await count(`"user"`)).toBe(before.users);
  expect(await count(`"account"`)).toBe(before.accounts);
};
const totals = async () => ({
  users: await count(`"user"`),
  accounts: await count(`"account"`),
});
const sessionsOf = (method: string) =>
  count(`"session" WHERE "method" = '${method}'`);

/** A full attempt that Google answers with the given identity; the refusal is the same whichever check stops it. */
async function refused(identity: GoogleIdentity) {
  await linkedPerson("100000000000000501");
  const before = await totals();
  const start = await startGoogle();
  fakeGoogle(outbound, identity);
  const done = await callback(stateOf(start), jarOf(start));
  expect(done.headers.get("Location")).toMatch(/^\/auth\/finish\?.*error=/);
  expect(done.headers.getSetCookie().join("\n")).not.toContain(
    `${SESSION_COOKIE}=ey`,
  );
  expect(await sessionsOf("google")).toBe(0);
  await untouched(before);
  return done;
}

describe("Google sign-in", () => {
  it("Google is asked for openid only, with account selection", async () => {
    const start = await startGoogle();
    expect(start.status).toBe(302);
    const target = new URL(start.headers.get("Location") ?? "");
    expect(target.origin + target.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    expect(target.searchParams.get("scope")).toBe("openid");
    expect(target.searchParams.get("prompt")).toBe("select_account");
    expect(target.searchParams.get("client_id")).toBe(
      FAKE_GOOGLE.GOOGLE_CLIENT_ID,
    );
    expect(target.searchParams.get("redirect_uri")).toBe(
      `${auth}/auth/callback/google`,
    );
    expect(target.searchParams.get("code_challenge_method")).toBe("S256");
    expect(target.searchParams.get("code_challenge")).toBeTruthy();
    expect(target.searchParams.has("include_granted_scopes")).toBe(false);
  });

  it("a Google sign-in for a linked person issues a session with method google", async () => {
    const person = await linkedPerson("100000000000000502");
    const before = await totals();
    const start = await startGoogle();
    const google = fakeGoogle(outbound, { sub: SUB });
    const done = await callback(stateOf(start), jarOf(start));
    expect(done.status).toBe(302);
    expect(done.headers.get("Location")).toMatch(/^\/auth\/finish/);
    expect(done.headers.get("Location")).not.toContain("error=");
    expect(done.headers.getSetCookie().join("\n")).toContain(SESSION_COOKIE);
    const session = await one<{ userId: string }>(
      `SELECT "userId" FROM "session" WHERE "method" = 'google'`,
    );
    expect(session.userId).toBe(person.accountId);
    expect(await sessionsOf("google")).toBe(1);
    await untouched(before);
    // The token request carried the client's secret and the PKCE verifier.
    const token = google.calls.find((c) => c.body);
    expect(token?.body?.get("code_verifier")).toBeTruthy();
    // Nothing from Google but the subject is kept.
    const row = await one<Record<string, unknown>>(
      `SELECT "accessToken","refreshToken","idToken","scope" FROM "account" WHERE "providerId" = 'google'`,
    );
    expect(row).toEqual({
      accessToken: null,
      refreshToken: null,
      idToken: null,
      scope: null,
    });
    const user = await one<{ name: string; email: string }>(
      `SELECT "name","email" FROM "user" WHERE "id" = ?`,
      person.accountId,
    );
    expect(user.email).toContain("@discord.placeholder.invalid");
  });

  it("an id token for another client or issuer is refused", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Unable to get user info",
    );
    await refused({ sub: SUB, aud: "someone-else.apps.googleusercontent.com" });
  });

  it("an id token from another issuer is refused", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Unable to get user info",
    );
    await refused({ sub: SUB, iss: "https://accounts.evil.example" });
  });

  it("an id token signed with a key Google does not publish is refused", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Unable to get user info",
    );
    await refused({ sub: SUB, forged: true });
  });

  it("an expired id token is refused", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Unable to get user info",
    );
    await refused({ sub: SUB, expiresIn: -600, issuedAgo: 7200 });
  });

  it("an id token older than an hour is refused", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Unable to get user info",
    );
    await refused({ sub: SUB, issuedAgo: 7200, expiresIn: 3600 });
  });

  it("a missing state signs in nothing", async () => {
    expectLogs("2030-01-01T12:00:00.000Z ERROR [Better Auth]: State not found");
    await linkedPerson("100000000000000503");
    const before = await totals();
    const start = await startGoogle();
    fakeGoogle(outbound, { sub: SUB });
    const done = await callback(null, jarOf(start));
    expect(done.headers.get("Location")).toMatch(/error=state_not_found/);
    expect(await sessionsOf("google")).toBe(0);
    expect(outbound).not.toHaveBeenCalled();
    await untouched(before);
  });

  it("a state from another browser signs in nothing", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Failed to parse state",
    );
    await linkedPerson("100000000000000504");
    const before = await totals();
    const mine = await startGoogle();
    const theirs = await startGoogle();
    fakeGoogle(outbound, { sub: SUB });
    const done = await callback(stateOf(theirs), jarOf(mine));
    expect(done.headers.get("Location")).toMatch(/error=/);
    expect(await sessionsOf("google")).toBe(0);
    expect(outbound).not.toHaveBeenCalled();
    await untouched(before);
  });

  it("a replayed state signs in only once", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Failed to parse state",
    );
    await linkedPerson("100000000000000505");
    const start = await startGoogle();
    const state = stateOf(start);
    const cookie = jarOf(start);
    fakeGoogle(outbound, { sub: SUB });
    const first = await callback(state, cookie);
    expect(first.headers.get("Location")).not.toContain("error=");
    expect(await sessionsOf("google")).toBe(1);
    // The same browser replays the same callback.
    fakeGoogle(outbound, { sub: SUB });
    const again = await callback(state, cookie);
    expect(again.headers.get("Location")).toMatch(/error=/);
    expect(await sessionsOf("google")).toBe(1);
  });

  it("a second use of the same code signs in nothing", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Failed to validate authorization code",
    );
    await linkedPerson("100000000000000506");
    const google = fakeGoogle(outbound, { sub: SUB });
    const one1 = await startGoogle();
    expect(
      (await callback(stateOf(one1), jarOf(one1))).headers.get("Location"),
    ).not.toContain("error=");
    expect(await sessionsOf("google")).toBe(1);
    const two = await startGoogle();
    const done = await callback(stateOf(two), jarOf(two), google.code);
    expect(done.headers.get("Location")).toMatch(/error=invalid_code/);
    expect(await sessionsOf("google")).toBe(1);
  });

  it("an id_token in the callback itself is ignored; only the token endpoint's is read", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Failed to validate authorization code",
    );
    await linkedPerson("100000000000000507");
    const start = await startGoogle();
    fakeGoogle(outbound, { sub: SUB });
    const done = await call(
      configured,
      `${auth}/auth/callback/google?code=wrong-code&id_token=${"a.b.c"}&state=${stateOf(start)}`,
      { headers: { Cookie: jarOf(start) } },
    );
    expect(done.headers.get("Location")).toMatch(/error=invalid_code/);
    expect(await sessionsOf("google")).toBe(0);
  });

  it("an unknown Google identity creates nothing and ends in a refusal", async () => {
    expectLogs("2030-01-01T12:00:00.000Z ERROR [Better Auth]: signup_disabled");
    await signedIn({ id: "100000000000000508" });
    const before = await totals();
    const start = await startGoogle();
    fakeGoogle(outbound, { sub: "someone-nobody-linked" });
    const done = await callback(stateOf(start), jarOf(start));
    expect(done.headers.get("Location")).toMatch(/^\/auth\/finish\?.*error=/);
    expect(done.headers.getSetCookie().join("\n")).not.toContain(
      `${SESSION_COOKIE}=ey`,
    );
    expect(await sessionsOf("google")).toBe(0);
    await untouched(before);
    // The browser's finish step answers an error page, not a session.
    const finish = await call(
      configured,
      `${auth}${done.headers.get("Location")}`,
      {
        headers: { Cookie: jarOf(start, done) },
      },
    );
    expect(finish.status).toBeGreaterThanOrEqual(300);
    expect(finish.headers.getSetCookie().join("\n")).not.toContain(
      `${SESSION_COOKIE}=ey`,
    );
  });

  it("a Google account whose email matches an existing person's email does not sign in or link", async () => {
    expectLogs("2030-01-01T12:00:00.000Z ERROR [Better Auth]: signup_disabled");
    const person = await signedIn({ id: "100000000000000509" });
    await env.ACCOUNTS.prepare(
      `UPDATE "user" SET "email" = ?, "emailVerified" = 1 WHERE "id" = ?`,
    )
      .bind("skater@gmail.com", person.accountId)
      .run();
    const before = await totals();
    const start = await startGoogle();
    fakeGoogle(outbound, { sub: "email-twin", email: "skater@gmail.com" });
    const done = await callback(stateOf(start), jarOf(start));
    expect(done.headers.get("Location")).toMatch(/error=/);
    expect(await sessionsOf("google")).toBe(0);
    expect(await count(`"account" WHERE "providerId" = 'google'`)).toBe(0);
    await untouched(before);
  });

  it("with no credentials the start and the callback are 404", async () => {
    for (const path of [
      "/auth/google?next=/apps",
      "/auth/callback/google?code=google-code&state=x",
    ])
      expect((await SELF.fetch(`${auth}${path}`)).status, path).toBe(404);
    expect(outbound).not.toHaveBeenCalled();
  });
});
