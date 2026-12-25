import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LINK_COOKIE } from "../src/accounts/link";
import { finishPath } from "../src/accounts/native";
import { issueSession, SESSION_TOKEN_COOKIE } from "../src/accounts/session";
import {
  HANDOFF_PATH,
  handoffDestination,
  loginSession,
  randomToken,
} from "../src/auth";
import {
  linkProviderTitle,
  providerNotLinked,
  SIGN_IN_AGAIN,
} from "../src/copy";
import type { Env } from "../src/env";
import { originOf } from "../src/hosts";
import worker from "../src/index";
import { pkce } from "../src/native-auth";
import { fakeApple } from "./fakes/apple";
import { fakeDiscord } from "./fakes/discord";
import { fakeGoogle } from "./fakes/google";
import { generateKey, withCredentials } from "./fakes/oauth-keys";
import { expectMoved, moveOf } from "./moved";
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
  response.headers.get("Location") ?? moveOf(response);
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
async function discord(jar: Jar, location: string, id: string, sheet?: string) {
  fakeDiscord(outbound, { id, username: "skater" });
  const start = await get(location, jar);
  const state = new URL(locationOf(start)).searchParams.get("state");
  const done = await get(
    `/auth/callback/discord?code=mock-code&state=${state}`,
    jar,
  );
  expect(locationOf(done)).toBe(finishPath(sheet));
  return get(locationOf(done), jar);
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

describe.each(["iOS", "Android"])("%s system browser", (platform) => {
  for (const product of ["Stride", "Rally"]) {
    const app = product.toLowerCase(),
      stride = app === "stride";
    const next =
      (stride ? "/apps/player/settings" : "/apps/gameday/team/settings") +
      "?guild=100000000000000002" +
      (stride ? "" : "&team=owls_1-2");
    const host = originOf(auth, stride ? "player" : "gameday");
    const agent =
      "Mozilla/5.0 SharpenAuth/2 SharpenNative/1 " +
      platform +
      " " +
      product +
      (platform === "Android" ? " play" : "");
    const id = "100000000000000510";

    // The browser returns an approval. Only the app can exchange it.
    async function redeem(
      finish: Response,
      sheet: Jar,
      state: string,
      code_verifier: string,
      web = new Jar(),
      to = next,
    ) {
      const result = new URL(locationOf(finish));
      expect(result.origin + result.pathname).toBe(`${host}/native/callback`);
      expect(result.searchParams.get("state")).toBe(state);
      expect(result.searchParams.size).toBe(2);
      const code = result.searchParams.get("code") ?? "";
      expect(code).toHaveLength(43);
      expect(sheet.has(SESSION_TOKEN_COOKIE)).toBe(false);

      const exchange = () =>
        call(`${auth}/auth/native/exchange`, {
          method: "POST",
          headers: {
            ...NAVIGATION,
            ...(web.header ? { Cookie: web.header } : {}),
            "User-Agent": agent,
            Origin: "null",
            "Sec-Fetch-Mode": "navigate",
            "Sec-Fetch-Site": "none",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({ app, state, code, code_verifier }),
        });
      const granted = await exchange();
      expect(granted.status).toBe(303);
      expect(locationOf(granted)).toBe(HANDOFF_PATH);
      web.take(granted);
      const request = new Request(auth + HANDOFF_PATH, {
        headers: { Cookie: web.header },
      });
      const session = await loginSession(request, configured);
      expect(session?.id).toBe(id);
      expect(
        session &&
          (await handoffDestination(request, configured, session))?.next,
      ).toBe(to);
      expect((await exchange()).status).toBeGreaterThanOrEqual(400);

      return session;
    }

    it.each(PROVIDERS)(
      `${product} links %s, signs in again and returns to the same team once`,
      async (provider) => {
        const sub = `${provider}-${randomToken()}`;
        const { accountId } = await signedIn({ id });
        const signed = await issueSession(
          configured,
          auth,
          accountId,
          undefined,
          "discord",
        );
        const settingsAction = async () => {
          const settings = await call(`${host}/api/account/methods`, {
            headers: {
              "User-Agent": agent,
              Cookie: `${SESSION_TOKEN_COOKIE}=${signed.signed}`,
            },
          });
          expect(settings.status).toBe(200);
          const { methods } = await settings.json<{
            methods: { id: string; action: string | null }[];
          }>();
          return methods.find((method) => method.id === provider)?.action;
        };
        const response = await call(`${host}/api/account/link-ticket`, {
          method: "POST",
          headers: {
            "User-Agent": agent,
            "Content-Type": "application/json",
            Origin: host,
            "Sec-Fetch-Site": "same-origin",
            Cookie: `${SESSION_TOKEN_COOKIE}=${signed.signed}`,
            "X-CSRF-Token": signed.session.csrf,
          },
          body: JSON.stringify({ method: provider }),
        });
        expect(response.status).toBe(200);
        const { ticket } = await response.json<{ ticket: string }>();
        expect(ticket).toHaveLength(43);
        for (const link of [true, false]) {
          const via = link
            ? `/auth/link/${provider}/${ticket}`
            : `/auth/${provider}`;
          const state = randomToken(),
            code_verifier = randomToken();
          const query = new URLSearchParams({
            app,
            state,
            via,
            next,
            code_challenge: await pkce(code_verifier),
          });
          // The system browser and the embedded browser do not share cookies.
          const sheet = new Jar();
          const attempt = await get(`/auth/native/start?${query}`, sheet);
          expect(attempt.status).toBe(302);
          const started = await get(locationOf(attempt), sheet);
          const external = new URL(locationOf(started));
          expect(external.origin).toBe(
            provider === "apple" ? APPLE : "https://accounts.google.com",
          );
          const back = await answer(provider, sheet, external, sub);
          const done = link ? await get(locationOf(back), sheet) : back;
          expect(locationOf(done)).toMatch(/^\/auth\/finish\?sheet=/);
          const finish = await get(locationOf(done), sheet);
          // Only the app keeps the Discord session that asked for the link.
          const web = new Jar();
          if (link) {
            const previous = new Response(null);
            for (const cookie of signed.setCookie)
              previous.headers.append("Set-Cookie", cookie);
            web.take(previous);
            expect(await settingsAction()).toBe("add");
          }

          const session = await redeem(
            finish,
            sheet,
            state,
            code_verifier,
            web,
            // Stride's account stands beside Next, and a finished link leads to it.
            link && stride
              ? "/apps/player?guild=100000000000000002&side=account"
              : next,
          );
          expect(session?.accountId).toBe(accountId);
          if (link) {
            expect(session?.key).toBe(signed.session.key);
            expect(await settingsAction()).toBe("remove");
          } else expect(session?.method).toBe(provider);
        }
        expect(await holder(provider, sub)).toEqual({ userId: accountId });
        expect(await added(accountId, provider)).toBe(1);
      },
    );

    it.each(PROVIDERS)(
      `${product} keeps an unlinked %s sign-in in the same sheet through Discord and links nothing`,
      async (provider) => {
        expectLogs(UNKNOWN_LOG);
        const jar = new Jar();
        const state = randomToken();

        const code_verifier = randomToken();
        const sub = `unlinked-${provider}`;
        const { accountId } = await signedIn({ id });
        const before = await totals();
        const args = new URLSearchParams({
          app,
          next,
          via: `/auth/${provider}`,
          code_challenge: await pkce(code_verifier),
          state,
        });
        const attempt = await get(`/auth/native/start?${args}`, jar);
        const url = new URL(locationOf(attempt), auth);
        const sheet = url.searchParams.get("sheet");
        expect(sheet).toHaveLength(43);
        const start = await get(url.href, jar);
        const done = await answer(
          provider,
          jar,
          new URL(locationOf(start)),
          sub,
        );
        const landing = new URL(locationOf(done), auth);
        expect(landing.searchParams.get("sheet")).toBe(sheet);
        expect(landing.searchParams.get("error")).toBe("signup_disabled");

        // A later attempt to open the same page must not inherit this callback.
        const reopened = new Jar();
        reopened.cookies = new Map(jar.cookies);
        const replacement = new URLSearchParams(args);
        replacement.set("state", randomToken());
        replacement.set("code_challenge", await pkce(randomToken()));
        const restarted = await get(
          `/auth/native/start?${replacement}`,
          reopened,
        );
        expect(restarted.status).toBe(302);
        expect(
          new URL(locationOf(restarted), auth).searchParams.get("sheet"),
        ).not.toBe(sheet);
        const stale = await get(landing.href, reopened);
        expect(stale.status).toBe(400);
        expect(reopened.has(LINK_COOKIE)).toBe(false);
        expect(reopened.header).not.toContain("session_token");
        expect(await stale.text()).not.toContain(
          providerNotLinked(LABEL[provider]),
        );

        const unknown = await get(landing.href, jar);
        expect(unknown.status).toBe(200);
        const html = await unknown.text();
        expect(html).toContain(providerNotLinked(LABEL[provider]));
        expect(html).toContain("Continue with Discord");
        expect(html).not.toContain("Link with Discord");
        expect(jar.has(LINK_COOKIE)).toBe(false);
        expect(jar.header).not.toContain("session_token");
        expect(await totals()).toEqual(before);

        const action = new URL(discordHref(html), auth);
        expect(action.searchParams.get("sheet")).toBe(sheet);
        expect(action.searchParams.get("next")).toBe(next);
        const returned = await discord(jar, action.href, id, sheet ?? "");

        const session = await redeem(returned, jar, state, code_verifier);
        expect(session?.accountId).toBe(accountId);
        expect(session?.method).toBe("discord");
        expect(await holder(provider, sub)).toBeNull();
      },
    );
  }
});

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
      expect(await elsewhere.text()).toContain(SIGN_IN_AGAIN);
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
      const target = new URL(expectMoved(link));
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
      expect(await late.text()).toContain(SIGN_IN_AGAIN);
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
      expect(expectMoved(cancel)).toBe(HANDOFF_PATH);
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
