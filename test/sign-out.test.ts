import { env, SELF } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import { signCookie } from "../src/auth";
import { signedIn, type TestSession } from "./session";

const origin = "https://sharpen.example";
const PERSON = "100000000000000041";
const GUILD = "100000000000000001";

const jsonPost = (s: TestSession, body: object = {}) => ({
  method: "POST",
  headers: {
    Cookie: s.cookie,
    Origin: origin,
    "Content-Type": "application/json",
    "X-CSRF-Token": s.csrf,
  },
  body: JSON.stringify(body),
});
const sessionRows = async (userId: string) =>
  (
    await env.ACCOUNTS.prepare(
      'SELECT count(*) AS n FROM "session" WHERE "userId" = ?',
    )
      .bind(userId)
      .first<{ n: number }>()
  )?.n;
const formPost = (s: TestSession, csrf: string) => ({
  method: "POST",
  redirect: "manual" as const,
  headers: {
    Cookie: s.cookie,
    Origin: origin,
    "Content-Type": "application/x-www-form-urlencoded",
  },
  body: new URLSearchParams({ csrf }).toString(),
});

it("sign-out refuses the next write at once and a refresh racing deletion never restores the session", async () => {
  const s = await signedIn({ id: PERSON, name: "Skater" });
  // A browser that has read once holds the cookie cache too.
  const first = await SELF.fetch(`${origin}/api/session`, {
    headers: { Cookie: s.cookie },
  });
  const cache = first.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .find((c) => c?.startsWith("__Secure-sharpen.session_data="));
  expect(cache).toBeTruthy();
  s.cookie = `${s.cookie}; ${cache}`;
  const [out] = await Promise.all([
    SELF.fetch(`${origin}/api/logout`, jsonPost(s)),
    SELF.fetch(
      `${origin}/api/profile?guild=${GUILD}`,
      jsonPost(s, { name: "x" }),
    ),
  ]);
  expect(out.status).toBe(200);
  expect(
    (
      await SELF.fetch(
        `${origin}/api/profile?guild=${GUILD}`,
        jsonPost(s, { name: "x" }),
      )
    ).status,
  ).toBe(401);
  vi.setSystemTime(new Date("2030-01-02T12:00:01Z")); // refresh due
  expect(
    (
      await SELF.fetch(`${origin}/api/session`, {
        headers: { Cookie: s.cookie },
      })
    ).status,
  ).toBe(401);
  expect(await sessionRows(s.accountId)).toBe(0);
});

it("the form sign-out deletes the session row and clears both cookies", async () => {
  const s = await signedIn({ id: PERSON, name: "Skater" });
  const out = await SELF.fetch(`${origin}/auth/logout`, formPost(s, s.csrf));
  expect(out.status).toBe(303);
  expect(out.headers.get("Location")).toBe("/");
  const cleared = out.headers
    .getSetCookie()
    .filter((c) => /;\s*Max-Age=0\b/i.test(c))
    .map((c) => c.split("=")[0]);
  expect(cleared).toContain("__Secure-sharpen.session_token");
  expect(cleared).toContain("__Secure-sharpen.session_data");
  expect(await sessionRows(s.accountId)).toBe(0);
});

it("a stale CSRF token signs nobody out", async () => {
  const s = await signedIn({ id: PERSON, name: "Skater" });
  const out = await SELF.fetch(`${origin}/auth/logout`, formPost(s, "stale"));
  expect(out.status).toBe(403);
  expect(await sessionRows(s.accountId)).toBe(1);
});

it("the old signed cookie is ignored", async () => {
  const old = `__Secure-sharpen_session=${await signCookie(
    {
      id: PERSON,
      name: "S",
      csrf: "c",
      expires: Date.now() + 6e5,
    },
    env.SESSION_SECRET,
  )}`;
  expect(
    (await SELF.fetch(`${origin}/api/session`, { headers: { Cookie: old } }))
      .status,
  ).toBe(401);
});
