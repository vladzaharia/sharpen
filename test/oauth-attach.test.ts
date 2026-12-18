import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LINK_COOKIE } from "../src/accounts/link";
import { HANDOFF_PATH } from "../src/auth";
import {
  LINK_EXPIRED,
  linkProviderTitle,
  providerNotLinked,
} from "../src/copy";
import type { Env } from "../src/env";
import worker from "../src/index";
import { fakeApple } from "./fakes/apple";
import { fakeDiscord } from "./fakes/discord";
import { fakeGoogle } from "./fakes/google";
import { generateKey, withCredentials } from "./fakes/oauth-keys";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";

const base = env as unknown as Env;
const auth = "https://auth.sharpen.here";
const APPLE = "https://appleid.apple.com";
const NEXT = "/apps";
const NAVIGATION = { "Sec-Fetch-Dest": "document", Accept: "text/html" };
type Provider = "apple" | "google";
const LABEL = { apple: "Apple", google: "Google" } as const;
const PROVIDERS: Provider[] = ["apple", "google"];
const UNKNOWN_LOG =
  "2030-01-01T12:00:00.000Z ERROR [Better Auth]: signup_disabled";
const STATE_LOG =
  "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Failed to parse state";

let key: Awaited<ReturnType<typeof generateKey>>;
let configured: Env;
beforeAll(async () => {
  key = await generateKey();
  configured = await withCredentials(base, { apple: key.pem, google: true });
});

/** A browser's jar: a cookie is kept by name, and Max-Age=0 removes it. */
class Jar {
  cookies = new Map<string, string>();
  take(...responses: Response[]) {
    for (const response of responses)
      for (const line of response.headers.getSetCookie()) {
        const [pair = "", ...attributes] = line.split("; ");
        const at = pair.indexOf("=");
        const domain =
          attributes.find((a) => a.startsWith("Domain="))?.slice(7) ?? "";
        const name = `${pair.slice(0, at)};${domain}`;
        if (attributes.includes("Max-Age=0") || at === pair.length - 1)
          this.cookies.delete(name);
        else this.cookies.set(name, pair);
      }
    return this;
  }
  has(name: string) {
    return [...this.cookies.keys()].some((k) => k.startsWith(`${name};`));
  }
  value(name: string) {
    const pair = [...this.cookies.entries()].find(([k]) =>
      k.startsWith(`${name};`),
    )?.[1];
    return pair?.slice(name.length + 1) ?? "";
  }
  get header() {
    return [...this.cookies.values()].join("; ");
  }
}

async function call(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("CF-Connecting-IP", "203.0.113.7");
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(url, { redirect: "manual", ...init, headers }),
    configured,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}
/** A top-level navigation that carries the jar's cookies, and the jar keeps what comes back. */
const get = async (path: string, jar: Jar) => {
  const response = await call(new URL(path, auth).toString(), {
    headers: { ...NAVIGATION, Cookie: jar.header },
  });
  jar.take(response);
  return response;
};
const post = async (path: string, jar: Jar, fields: Record<string, string>) => {
  const response = await call(`${auth}${path}`, {
    method: "POST",
    headers: {
      Origin: auth,
      "Sec-Fetch-Site": "same-origin",
      Cookie: jar.header,
    },
    body: new URLSearchParams(fields),
  });
  jar.take(response);
  return response;
};
const locationOf = (response: Response) =>
  response.headers.get("Location") ?? "";
const hidden = (html: string, name: string) =>
  new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1] ?? "";

const one = async <T>(sql: string, ...values: unknown[]) =>
  (await env.ACCOUNTS.prepare(sql)
    .bind(...values)
    .first<T>()) as T;
const count = async (from: string, ...values: unknown[]) =>
  (await one<{ n: number }>(`SELECT count(*) AS n FROM ${from}`, ...values)).n;
const totals = async () => ({
  users: await count(`"user"`),
  accounts: await count(`"account"`),
});
const holder = (provider: Provider, sub: string) =>
  one<{ userId: string } | null>(
    `SELECT "userId" FROM "account" WHERE "providerId" = ? AND "accountId" = ?`,
    provider,
    sub,
  );
const added = (accountId: string, provider: Provider) =>
  count(
    `"account_events" WHERE "accountId" = ? AND "kind" = 'method-added' AND "method" = ?`,
    accountId,
    provider,
  );

/** The provider's side of an attempt the browser started; returns where the callback sends it. Apple posts cross-site and the browser follows to a GET; Google goes straight to a GET. */
async function answer(
  provider: Provider,
  jar: Jar,
  target: URL,
  sub: string,
): Promise<Response> {
  const state = target.searchParams.get("state") ?? "";
  if (provider === "google") {
    fakeGoogle(outbound, { sub });
    return get(`/auth/callback/google?code=google-code&state=${state}`, jar);
  }
  await fakeApple(
    outbound,
    { sub, nonce: target.searchParams.get("nonce") },
    { secretKey: key.publicKey },
  );
  const posted = await call(`${auth}/auth/callback/apple`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: APPLE,
    },
    body: new URLSearchParams({ code: "apple-code", state }),
  });
  expect(posted.status).toBe(302);
  return get(locationOf(posted), jar);
}

/** An unknown identity signs in: nothing is created and the browser lands on the unknown page. */
async function unknownSignIn(provider: Provider, jar: Jar, sub: string) {
  const start = await get(`/auth/${provider}?next=${NEXT}`, jar);
  expect(start.status).toBe(302);
  const done = await answer(provider, jar, new URL(locationOf(start)), sub);
  expect(locationOf(done)).toMatch(/^\/auth\/finish\?.*error=signup_disabled/);
  return get(locationOf(done), jar);
}

/** Discord's side of the sign-in the unknown page's action starts; ends on /auth/finish. */
async function discord(jar: Jar, location: string, id: string) {
  fakeDiscord(outbound, { id, username: "skater" });
  const start = await get(location, jar);
  const state = new URL(locationOf(start)).searchParams.get("state");
  const done = await get(
    `/auth/callback/discord?code=mock-code&state=${state}`,
    jar,
  );
  expect(locationOf(done)).toBe("/auth/finish");
  return get("/auth/finish", jar);
}

const discordHref = (html: string) =>
  (/href="([^"]*\/auth\/discord\?[^"]*)"/.exec(html)?.[1] ?? "")
    .replaceAll("&amp;", "&")
    .replaceAll("&#38;", "&");

/** Unknown sign-in, then Discord, up to the confirmation page. */
async function reachConfirm(
  provider: Provider,
  sub: string,
  discordId: string,
) {
  const person = await signedIn({ id: discordId });
  const jar = new Jar();
  const unknown = await unknownSignIn(provider, jar, sub);
  const html = await unknown.text();
  const start = new URL(discordHref(html), auth);
  const finish = await discord(jar, start.pathname + start.search, discordId);
  const confirm = await get(locationOf(finish), jar);
  const confirmHtml = await confirm.text();
  return { person, jar, unknown, html, finish, confirm, confirmHtml };
}

/** The provider's page the Link button sends the browser to. */
async function chooseLink(jar: Jar, confirmHtml: string) {
  return post("/auth/link", jar, {
    csrf: hidden(confirmHtml, "csrf"),
    choice: "link",
  });
}

describe("attaching an unknown Apple or Google sign-in after Discord", () => {
  it("an unknown Apple or Google sign-in creates nothing, and attaches only after a Discord sign-in, Link, and a second provider round trip in the same browser", async () => {
    expectLogs(UNKNOWN_LOG);
    let n = 0;
    for (const provider of PROVIDERS) {
      const sub = `${provider}-sub-attach-${n}`;
      const discordId = `1000000000000009${n}0`;
      n++;
      const person = await signedIn({ id: discordId });
      const before = await totals();
      const jar = new Jar();

      // The unknown identity: a page, a cookie, and nothing created.
      const unknown = await unknownSignIn(provider, jar, sub);
      expect(unknown.status).toBe(200);
      const html = await unknown.text();
      expect(html).toContain(providerNotLinked(LABEL[provider]));
      expect(html).toContain("Link with Discord");
      expect(discordHref(html)).toContain("/auth/discord?interactive=1&next=");
      expect(jar.has(LINK_COOKIE)).toBe(true);
      expect(jar.header).not.toContain("session_token");
      expect(await totals()).toEqual(before);
      expect(await holder(provider, sub)).toBeNull();

      // Another browser has no pending link.
      const other = new Jar();
      const elsewhere = await get("/auth/link", other);
      expect(elsewhere.status).toBe(400);
      expect(await elsewhere.text()).toContain(LINK_EXPIRED);
      const refused = await post("/auth/link", other, {
        csrf: "x",
        choice: "link",
      });
      expect(refused.status).toBe(403);
      expect(locationOf(refused)).toBe("");

      // Discord, then the confirmation in the same browser.
      const discordLocation = new URL(discordHref(html), auth);
      const finish = await discord(
        jar,
        discordLocation.pathname + discordLocation.search,
        discordId,
      );
      expect(finish.status).toBe(302);
      expect(locationOf(finish)).toBe("/auth/link");
      const confirm = await get("/auth/link", jar);
      expect(confirm.status).toBe(200);
      const confirmHtml = await confirm.text();
      expect(confirmHtml).toContain(
        linkProviderTitle(LABEL[provider], "skater"),
      );
      expect(await holder(provider, sub)).toBeNull();

      // Link sends the browser to the provider; nothing is attached until it answers.
      const link = await chooseLink(jar, confirmHtml);
      expect(link.status).toBe(303);
      const target = new URL(locationOf(link));
      expect(target.origin).toBe(
        provider === "apple" ? APPLE : "https://accounts.google.com",
      );
      expect(await holder(provider, sub)).toBeNull();
      const back = await answer(provider, jar, target, sub);
      expect(back.status).toBe(302);
      expect(locationOf(back)).toBe("/auth/linked");
      const done = await get("/auth/linked", jar);
      expect(done.status).toBe(303);
      expect(locationOf(done)).toBe(HANDOFF_PATH);
      expect(jar.has(LINK_COOKIE)).toBe(false);

      // The identity is on this account, once, and no account or user was added.
      expect(await holder(provider, sub)).toEqual({ userId: person.accountId });
      expect(await added(person.accountId, provider)).toBe(1);
      expect(await totals()).toEqual({
        users: before.users,
        accounts: before.accounts + 1,
      });
      // The row holds no provider token.
      expect(
        await one(
          `SELECT "accessToken", "refreshToken", "idToken" FROM "account" WHERE "providerId" = ? AND "accountId" = ?`,
          provider,
          sub,
        ),
      ).toEqual({ accessToken: null, refreshToken: null, idToken: null });

      // The next sign-in with it is a normal one.
      const again = new Jar();
      const start = await get(`/auth/${provider}?next=${NEXT}`, again);
      const signedInAgain = await answer(
        provider,
        again,
        new URL(locationOf(start)),
        sub,
      );
      expect(locationOf(signedInAgain)).toBe("/auth/finish");
      expect(again.header).toContain("session_token");
    }
  });

  it("the pending link cookie carries no identity and dies after 10 minutes", async () => {
    expectLogs(UNKNOWN_LOG);
    let n = 0;
    for (const provider of PROVIDERS) {
      vi.setSystemTime(new Date("2030-01-01T12:00:00Z"));
      const sub = `${provider}-sub-cookie-${n}`;
      const { jar, confirm, confirmHtml } = await reachConfirm(
        provider,
        sub,
        `1000000000000008${n++}0`,
      );
      expect(confirm.status).toBe(200);
      const cookie = jar.value(LINK_COOKIE);
      expect(cookie).toBeTruthy();
      const body = atob(
        (cookie.split(".")[0] ?? "").replaceAll("-", "+").replaceAll("_", "/"),
      );
      expect(Object.keys(JSON.parse(body)).sort()).toEqual([
        "expires",
        "method",
        "next",
      ]);
      expect(JSON.parse(body)).toMatchObject({ method: provider, next: NEXT });
      expect(cookie).not.toContain(sub);
      expect(body).not.toContain(sub);
      // It lives ten minutes and no longer.
      const setAt = Date.now();
      expect(JSON.parse(body).expires).toBe(setAt + 600_000);
      vi.setSystemTime(setAt + 599_000);
      expect((await get("/auth/link", jar)).status).toBe(200);
      vi.setSystemTime(setAt + 601_000);
      const late = await get("/auth/link", jar);
      expect(late.status).toBe(400);
      expect(await late.text()).toContain(LINK_EXPIRED);
      const lateLink = await chooseLink(jar, confirmHtml);
      expect(lateLink.status).toBe(400);
      expect(locationOf(lateLink)).toBe("");
      expect(await holder(provider, sub)).toBeNull();
    }
  });

  it("a replayed callback links nothing twice", async () => {
    expectLogs(UNKNOWN_LOG, STATE_LOG);
    let n = 0;
    for (const provider of PROVIDERS) {
      const sub = `${provider}-sub-replay-${n}`;
      const { person, jar, confirmHtml } = await reachConfirm(
        provider,
        sub,
        `1000000000000007${n++}0`,
      );
      const link = await chooseLink(jar, confirmHtml);
      const target = new URL(locationOf(link));
      const first = await answer(provider, jar, target, sub);
      expect(locationOf(first)).toBe("/auth/linked");
      const rows = await totals();
      expect(await added(person.accountId, provider)).toBe(1);

      const replay = await answer(provider, jar, target, sub);
      // The library spent the state, so the replay can only end on the finish page's expired answer.
      expect(locationOf(replay)).toMatch(/^\/auth\/(finish|linked)\?.*error=/);
      expect(await totals()).toEqual(rows);
      expect(await added(person.accountId, provider)).toBe(1);
      const page = await get(locationOf(replay), jar);
      expect(page.status).toBeGreaterThanOrEqual(400);
      expect(await holder(provider, sub)).toEqual({ userId: person.accountId });
    }
  });

  it("Cancel links nothing", async () => {
    expectLogs(UNKNOWN_LOG);
    let n = 0;
    for (const provider of PROVIDERS) {
      const sub = `${provider}-sub-cancel-${n}`;
      const { person, jar, confirmHtml } = await reachConfirm(
        provider,
        sub,
        `1000000000000006${n++}0`,
      );
      const before = await totals();
      const cancel = await post("/auth/link", jar, {
        csrf: hidden(confirmHtml, "csrf"),
        choice: "cancel",
      });
      expect(cancel.status).toBe(303);
      expect(locationOf(cancel)).toBe(HANDOFF_PATH);
      expect(jar.has(LINK_COOKIE)).toBe(false);
      expect(await totals()).toEqual(before);
      expect(await holder(provider, sub)).toBeNull();
      expect(await added(person.accountId, provider)).toBe(0);
      // The pending link is gone: Link has nothing left to start.
      const late = await chooseLink(jar, confirmHtml);
      expect(late.status).toBe(400);
      expect(locationOf(late)).toBe("");
      // Refusing at the provider's own page ends the same way.
      const refused = await get("/auth/linked?error=access_denied", jar);
      expect(refused.status).toBe(400);
      expect(await totals()).toEqual(before);
    }
  });
});
