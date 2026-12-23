import { env, SELF } from "cloudflare:test";
import { beforeEach, expect, it, vi } from "vitest";
import { accounts, accountsContext } from "../src/accounts";
import { PLACEHOLDER_EMAIL_DOMAIN } from "../src/accounts/lifetimes";
import {
  csrfFor,
  endSession,
  issueSession,
  readSession,
  renewedCookies,
} from "../src/accounts/session";
import type { Env } from "../src/env";
import { REVIEW_USER } from "../src/review/club";

const origin = "https://sharpen.example";
const testEnv = env as Env;
type Issued = Awaited<ReturnType<typeof issueSession>>;

let person: { id: string };
let demo: { id: string };

beforeEach(async () => {
  const { internalAdapter } = await accountsContext(testEnv, origin);
  person = await internalAdapter.createUser(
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
  demo = await internalAdapter.createUser(
    {
      name: "Demo",
      email: "reviewer@sharpen.example",
      emailVerified: false,
      username: "reviewer@sharpen.example",
      kind: "demo",
    },
    { method: "admin" },
  );
});

/** The cookies a browser would send back after this sign-in. */
const cookieOf = (issued: Issued) =>
  issued.setCookie
    .filter((c) => !/;\s*Max-Age=0\b/i.test(c))
    .map((c) => c.split(";")[0])
    .join("; ");
const withCookie = (issued: Issued, path = "/api/session") =>
  new Request(`${origin}${path}`, { headers: { Cookie: cookieOf(issued) } });
const withBearer = (issued: Issued, path = "/api/session") =>
  new Request(`${origin}${path}`, {
    headers: { Authorization: `Bearer ${issued.signed}` },
  });
const reviewRequestWith = (issued: Issued) => withCookie(issued, "/api/player");
const rowExpiry = async (token: string) => {
  const row = await testEnv.ACCOUNTS.prepare(
    'SELECT "expiresAt" FROM "session" WHERE "token" = ?',
  )
    .bind(token)
    .first<{ expiresAt: string | number }>();
  return row ? new Date(row.expiresAt).getTime() : null;
};
const rowUpdated = async (token: string) =>
  (
    await testEnv.ACCOUNTS.prepare(
      'SELECT "updatedAt" FROM "session" WHERE "token" = ?',
    )
      .bind(token)
      .first<{ updatedAt: string | number }>()
  )?.updatedAt;
/** Moves a row's end by hand, in the format the library stored it. */
const setRowExpiry = async (token: string, at: string) => {
  const row = await testEnv.ACCOUNTS.prepare(
    'SELECT "expiresAt" FROM "session" WHERE "token" = ?',
  )
    .bind(token)
    .first<{ expiresAt: string | number }>();
  const value =
    typeof row?.expiresAt === "number"
      ? Date.parse(at)
      : new Date(at).toISOString();
  await testEnv.ACCOUNTS.prepare(
    'UPDATE "session" SET "expiresAt" = ? WHERE "token" = ?',
  )
    .bind(value, token)
    .run();
};
const sessionRows = async (userId: string) =>
  (
    await testEnv.ACCOUNTS.prepare(
      'SELECT count(*) AS n FROM "session" WHERE "userId" = ?',
    )
      .bind(userId)
      .first<{ n: number }>()
  )?.n;
/** The session token cookie alone, as a browser holding only it would send. */
const tokenCookie = (issued: Issued) =>
  cookieOf(issued)
    .split("; ")
    .find((c) => c.startsWith("__Secure-sharpen.session_token="));
/** The cookies a browser sends after applying these Set-Cookie values over its own. */
const applied = (cookie: string, setCookie: string[]) => {
  const jar = new Map(
    cookie.split("; ").map((c) => [c.slice(0, c.indexOf("=")), c] as const),
  );
  for (const value of setCookie) {
    const pair = value.split(";")[0] ?? "";
    jar.set(pair.slice(0, pair.indexOf("=")), pair);
  }
  return [...jar.values()].join("; ");
};

it("returns the existing session shape for a person", async () => {
  const issued = await issueSession(testEnv, origin, person.id);
  const s = await readSession(
    new Request(`${origin}/api/session`, {
      headers: { Cookie: cookieOf(issued) },
    }),
    testEnv,
    true,
  );
  expect(s).toMatchObject({
    id: "100000000000000041",
    name: "Skater",
    avatar: "a_0123456789abcdef0123456789abcdef",
    accountId: person.id,
  });
  expect(s?.audience).toBeUndefined();
  expect(s?.key).toMatch(/^[0-9a-f]{64}$/);
  expect(s?.csrf).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(s?.csrf).toBe(await csrfFor(issued.token, testEnv));
  expect(s?.expires).toBe(Date.parse("2030-01-31T12:00:00Z"));
  expect(issued.session).toEqual(s);
});

it("a demo session read after 11 hours still ends 12 hours after sign-in", async () => {
  const issued = await issueSession(testEnv, origin, demo.id, "review");
  expect(await rowExpiry(issued.token)).toBe(
    Date.parse("2030-01-02T00:00:00Z"),
  );
  vi.setSystemTime(new Date("2030-01-01T23:00:00Z"));
  const s = await readSession(reviewRequestWith(issued), testEnv, true);
  expect(s?.expires).toBe(Date.parse("2030-01-02T00:00:00Z"));
  expect(await rowExpiry(issued.token)).toBe(
    Date.parse("2030-01-02T00:00:00Z"),
  );
  vi.setSystemTime(new Date("2030-01-02T00:00:01Z"));
  expect(
    await readSession(reviewRequestWith(issued), testEnv, true),
  ).toBeNull();
});

it("an Activity session read after 50 minutes still ends 1 hour after sign-in", async () => {
  const issued = await issueSession(testEnv, origin, person.id, "activity");
  expect(await rowExpiry(issued.token)).toBe(
    Date.parse("2030-01-01T13:00:00Z"),
  );
  vi.setSystemTime(new Date("2030-01-01T12:50:00Z"));
  const s = await readSession(withBearer(issued), testEnv, true);
  expect(s).toMatchObject({ id: "100000000000000041", audience: "activity" });
  expect(s?.expires).toBe(Date.parse("2030-01-01T13:00:00Z"));
  expect(await rowExpiry(issued.token)).toBe(
    Date.parse("2030-01-01T13:00:00Z"),
  );
  vi.setSystemTime(new Date("2030-01-01T13:00:01Z"));
  expect(await readSession(withBearer(issued), testEnv, true)).toBeNull();
});

it("a person's session renews to 30 days after a day of use", async () => {
  const issued = await issueSession(testEnv, origin, person.id);
  vi.setSystemTime(new Date("2030-01-03T12:00:00Z"));
  const request = new Request(`${origin}/api/session`, {
    headers: { Cookie: cookieOf(issued) },
  });
  expect((await readSession(request, testEnv, true))?.expires).toBe(
    Date.parse("2030-02-02T12:00:00Z"),
  );
  expect(await rowExpiry(issued.token)).toBe(
    Date.parse("2030-02-02T12:00:00Z"),
  );
  const headers = new Headers();
  renewedCookies(request, headers);
  expect(
    headers
      .getSetCookie()
      .some((c) => c.startsWith("__Secure-sharpen.session_token=")),
  ).toBe(true);
});

it("each audience is accepted only through its own channel", async () => {
  const activity = await issueSession(testEnv, origin, person.id, "activity");
  expect(await readSession(withCookie(activity), testEnv, true)).toBeNull();
  expect(await readSession(withBearer(activity), testEnv, true)).not.toBeNull();
  const web = await issueSession(testEnv, origin, person.id);
  expect(await readSession(withBearer(web), testEnv, true)).toBeNull();
  const review = await issueSession(testEnv, origin, demo.id, "review");
  expect(
    await readSession(withCookie(review, "/api/dashboard"), testEnv, true),
  ).toBeNull();
  expect(
    await readSession(withCookie(review, "/api/player"), testEnv, true),
  ).toMatchObject({ id: REVIEW_USER, audience: "review" });
  await expect(
    issueSession(testEnv, origin, person.id, "review"),
  ).rejects.toThrow();
  await expect(
    issueSession(testEnv, origin, demo.id, "activity"),
  ).rejects.toThrow();
  expect((await issueSession(testEnv, origin, demo.id)).session.audience).toBe(
    "review",
  );
});

it("a disabled account has no session", async () => {
  const issued = await issueSession(testEnv, origin, person.id);
  const { internalAdapter } = await accountsContext(testEnv, origin);
  await internalAdapter.updateUser(person.id, { disabledAt: new Date() });
  expect(await readSession(withCookie(issued), testEnv, true)).toBeNull();
  await expect(issueSession(testEnv, origin, person.id)).rejects.toThrow();
});

it("a session update outside a read never moves the end of a short session", async () => {
  const issued = await issueSession(testEnv, origin, demo.id, "review");
  const { internalAdapter } = await accountsContext(testEnv, origin);
  await internalAdapter.updateSession(issued.token, {
    expiresAt: new Date("2030-03-01T00:00:00Z"),
  });
  expect(await rowExpiry(issued.token)).toBe(
    Date.parse("2030-01-02T00:00:00Z"),
  );
});

it("a session named twice in one request is no session", async () => {
  const issued = await issueSession(testEnv, origin, person.id);
  const other = await issueSession(testEnv, origin, person.id);
  const request = new Request(`${origin}/api/session`, {
    headers: { Cookie: `${cookieOf(other)}; ${cookieOf(issued)}` },
  });
  expect(await readSession(request, testEnv, true)).toBeNull();
});

it("ending a session deletes its row and clears both cookies", async () => {
  const issued = await issueSession(testEnv, origin, person.id);
  const cleared = await endSession(withCookie(issued), testEnv);
  expect(await rowExpiry(issued.token)).toBeNull();
  for (const name of [
    "__Secure-sharpen.session_token=",
    "__Secure-sharpen.session_data=",
  ])
    expect(cleared.some((c) => c.startsWith(name) && /Max-Age=0/.test(c))).toBe(
      true,
    );
  expect(await readSession(withCookie(issued), testEnv, true)).toBeNull();
});

it("the seam ends a short session itself, from the cookie cache and from a row edited by hand", async () => {
  const review = await issueSession(testEnv, origin, demo.id, "review");
  await setRowExpiry(review.token, "2030-03-01T00:00:00Z");
  vi.setSystemTime(new Date("2030-01-01T23:59:50Z"));
  const first = reviewRequestWith(review);
  expect((await readSession(first, testEnv, true))?.expires).toBe(
    Date.parse("2030-01-02T00:00:00Z"),
  );
  const renewed = new Headers();
  renewedCookies(first, renewed);
  const cached = applied(cookieOf(review), renewed.getSetCookie());
  expect(cached).toContain("__Secure-sharpen.session_data=");
  vi.setSystemTime(new Date("2030-01-02T00:00:05Z"));
  const again = () =>
    new Request(`${origin}/api/player`, { headers: { Cookie: cached } });
  expect(await readSession(again(), testEnv, false)).toBeNull();
  expect(await readSession(again(), testEnv, true)).toBeNull();

  vi.setSystemTime(new Date("2030-01-02T00:00:00Z"));
  const activity = await issueSession(testEnv, origin, person.id, "activity");
  await setRowExpiry(activity.token, "2030-03-01T00:00:00Z");
  vi.setSystemTime(new Date("2030-01-02T01:00:01Z"));
  expect(await readSession(withBearer(activity), testEnv, false)).toBeNull();
});

it("a read from the cookie cache still checks the audience", async () => {
  const activity = await issueSession(testEnv, origin, person.id, "activity");
  expect(cookieOf(activity)).toContain("__Secure-sharpen.session_data=");
  expect(await readSession(withCookie(activity), testEnv, false)).toBeNull();
  const review = await issueSession(testEnv, origin, demo.id, "review");
  expect(
    await readSession(withCookie(review, "/api/dashboard"), testEnv, false),
  ).toBeNull();
  expect(
    await readSession(withCookie(review, "/api/player"), testEnv, false),
  ).not.toBeNull();
});

it("a bearer must carry the signed token", async () => {
  const activity = await issueSession(testEnv, origin, person.id, "activity");
  const raw = new Request(`${origin}/api/session`, {
    headers: { Authorization: `Bearer ${activity.token}` },
  });
  expect(await readSession(raw, testEnv, true)).toBeNull();
  expect(await readSession(withBearer(activity), testEnv, true)).not.toBeNull();
});

it("a bearer read never leaves cookies to send", async () => {
  const activity = await issueSession(testEnv, origin, person.id, "activity");
  for (const at of ["2030-01-01T12:50:00Z", "2030-01-01T13:00:01Z"]) {
    vi.setSystemTime(new Date(at));
    const request = withBearer(activity);
    await readSession(request, testEnv, true);
    const headers = new Headers();
    renewedCookies(request, headers);
    expect(headers.getSetCookie()).toEqual([]);
  }
});

it("reading a demo or Activity session never writes to the database", async () => {
  const review = await issueSession(testEnv, origin, demo.id, "review");
  const activity = await issueSession(testEnv, origin, person.id, "activity");
  const before = [
    await rowUpdated(review.token),
    await rowUpdated(activity.token),
  ];
  vi.setSystemTime(new Date("2030-01-01T12:30:00Z"));
  expect(
    await readSession(reviewRequestWith(review), testEnv, true),
  ).not.toBeNull();
  expect(await readSession(withBearer(activity), testEnv, true)).not.toBeNull();
  expect([
    await rowUpdated(review.token),
    await rowUpdated(activity.token),
  ]).toEqual(before);
});

it("signing out with a planted second session cookie ends both sessions", async () => {
  const victim = await issueSession(testEnv, origin, person.id);
  const planted = await issueSession(testEnv, origin, person.id);
  const request = new Request(`${origin}/auth/logout`, {
    method: "POST",
    headers: {
      Cookie: [
        tokenCookie(planted),
        "__Secure-sharpen.session_token=forged.AAAA",
        tokenCookie(victim),
      ].join("; "),
    },
  });
  const cleared = await endSession(request, testEnv);
  expect(await rowExpiry(victim.token)).toBeNull();
  expect(await rowExpiry(planted.token)).toBeNull();
  expect(
    cleared.some(
      (c) =>
        c.startsWith("__Secure-sharpen.session_token=") && /Max-Age=0/.test(c),
    ),
  ).toBe(true);
});

it("a read and a write both read the database even when the caller does not ask", async () => {
  const issued = await issueSession(testEnv, origin, person.id);
  await testEnv.ACCOUNTS.prepare('DELETE FROM "session" WHERE "token" = ?')
    .bind(issued.token)
    .run();
  expect(await readSession(withCookie(issued), testEnv, false)).toBeNull();
  const write = new Request(`${origin}/api/session`, {
    method: "POST",
    headers: { Cookie: cookieOf(issued) },
  });
  expect(await readSession(write, testEnv, false)).toBeNull();
});

it("no session starts outside an endpoint, for a bad Discord ID or for another kind", async () => {
  const { internalAdapter } = await accountsContext(testEnv, origin);
  expect(await internalAdapter.createSession(person.id, false)).toBeNull();
  expect(await sessionRows(person.id)).toBe(0);
  const badId = await internalAdapter.createUser(
    {
      name: "Bad ID",
      email: `bad-id@${PLACEHOLDER_EMAIL_DOMAIN}`,
      emailVerified: false,
      discordId: "not-a-snowflake",
      kind: "person",
    },
    { method: "oauth", oauth: { providerId: "discord" } },
  );
  const other = await internalAdapter.createUser(
    {
      name: "Other",
      email: `100000000000000042@${PLACEHOLDER_EMAIL_DOMAIN}`,
      emailVerified: false,
      discordId: "100000000000000042",
      kind: "bot",
    },
    { method: "admin" },
  );
  for (const user of [badId, other]) {
    await expect(issueSession(testEnv, origin, user.id)).rejects.toThrow();
    expect(await sessionRows(user.id)).toBe(0);
  }
});

it("a demo sign-in never shows its token to page script", async () => {
  const { internalAdapter, password } = await accountsContext(testEnv, origin);
  await internalAdapter.linkAccount({
    userId: demo.id,
    providerId: "credential",
    accountId: demo.id,
    password: await password.hash("correct horse battery"),
  });
  const response = await accounts(testEnv, origin).handler(
    new Request(`${origin}/auth/sign-in/username`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        "CF-Connecting-IP": "203.0.113.7",
      },
      body: JSON.stringify({
        username: "reviewer@sharpen.example",
        password: "correct horse battery",
      }),
    }),
  );
  expect(response.status).toBe(200);
  expect(
    response.headers
      .getSetCookie()
      .some((c) => c.startsWith("__Secure-sharpen.session_token=")),
  ).toBe(true);
  expect(response.headers.get("set-auth-token")).toBeNull();
  expect(
    response.headers.get("Access-Control-Expose-Headers") ?? "",
  ).not.toMatch(/set-auth-token/i);
});

/** What a read of this request asks the response to set. */
const renewalsOf = (request: Request) => {
  const headers = new Headers();
  renewedCookies(request, headers);
  return headers.getSetCookie();
};

it("a read that is refused sends no session_data cookie", async () => {
  const activity = await issueSession(testEnv, origin, person.id, "activity");
  const viaCookie = new Request(`${origin}/api/session`, {
    headers: {
      Cookie: `__Secure-sharpen.session_token=${encodeURIComponent(activity.signed)}`,
    },
  });
  expect(await readSession(viaCookie, testEnv, true)).toBeNull();
  expect(renewalsOf(viaCookie)).toEqual([]);

  const review = await issueSession(testEnv, origin, demo.id, "review");
  const outside = withCookie(review, "/api/dashboard");
  expect(await readSession(outside, testEnv, true)).toBeNull();
  expect(renewalsOf(outside)).toEqual([]);

  const web = await issueSession(testEnv, origin, person.id);
  const { internalAdapter } = await accountsContext(testEnv, origin);
  await internalAdapter.updateUser(person.id, { disabledAt: new Date() });
  const disabled = withCookie(web);
  expect(await readSession(disabled, testEnv, true)).toBeNull();
  expect(renewalsOf(disabled)).toEqual([]);
});

it("a session cookie is never stored, on a GET and on a HEAD alike", async () => {
  const issued = await issueSession(testEnv, origin, person.id);
  const headers = { Cookie: tokenCookie(issued) ?? "" };
  for (const method of ["GET", "HEAD"]) {
    const response = await SELF.fetch(`${origin}/api/session`, {
      method,
      headers,
    });
    expect(response.status, method).toBe(200);
    expect(
      response.headers
        .getSetCookie()
        .some((c) => c.startsWith("__Secure-sharpen.session_data=")),
      method,
    ).toBe(true);
    expect(response.headers.get("Cache-Control"), method).toBe(
      "private, no-store",
    );
  }
});
