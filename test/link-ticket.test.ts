import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { issueSession, SESSION_TOKEN_COOKIE } from "../src/accounts/session";
import { loginSession, randomToken } from "../src/auth";
import type { Env } from "../src/env";
import worker from "../src/index";
import { nativeKey, pkce } from "../src/native-auth";
import { fakeGoogle } from "./fakes/google";
import { generateKey, withCredentials } from "./fakes/oauth-keys";
import { guildId } from "./helpers";
import { signedIn, type TestSession } from "./session";
import { outbound } from "./setup";

const base = env as unknown as Env;
const AUTH = "https://auth.sharpen.here";
const PLAYER = "https://player.sharpen.here";
const GAMEDAY = "https://gameday.sharpen.here";
const NEXT = "/apps/player/profile";
const SECURE_COOKIE = SESSION_TOKEN_COOKIE;
const NAVIGATION = {
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  Accept: "text/html",
};
const STRIDE_AGENT = "Mozilla/5.0 SharpenNative/1 Android Stride direct";

let configured: Env;
beforeAll(async () => {
  const key = await generateKey();
  configured = await withCredentials(base, { apple: key.pem, google: true });
});
afterEach(() => vi.useRealTimers());

/** The cookies a browser holds. A cookie is named by its name and its Domain, so a host-only clear leaves the shared cookie alone. */
class Jar {
  cookies = new Map<string, [string, string]>();
  take(response: Response) {
    for (const line of response.headers.getSetCookie()) {
      const [pair = "", ...attributes] = line.split("; ");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      const domain = attributes.find((a) => /^Domain=/i.test(a)) ?? "";
      const key = `${name}|${domain.toLowerCase()}`;
      if (attributes.includes("Max-Age=0") || at === pair.length - 1)
        this.cookies.delete(key);
      else this.cookies.set(key, [name, pair]);
    }
  }
  get header() {
    return [...this.cookies.values()].map(([, pair]) => pair).join("; ");
  }
}

let visitor = 0;
async function call(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("CF-Connecting-IP", `198.51.100.${++visitor % 250}`);
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(url, { redirect: "manual", ...init, headers }),
    configured,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}
const sheetGet = async (url: string, jar: Jar) => {
  const response = await call(new URL(url, AUTH).toString(), {
    headers: { ...NAVIGATION, Cookie: jar.header },
  });
  jar.take(response);
  return response;
};
const locationOf = (response: Response) =>
  response.headers.get("Location") ?? "";

let people = 0;
/** A person whose session started with Discord. */
async function person(): Promise<TestSession> {
  const session = await signedIn({
    id: `4000000000000${String(++people).padStart(5, "0")}`,
  });
  const issued = await issueSession(
    base,
    "https://sharpen.example",
    session.accountId,
    undefined,
    "discord",
  );
  return {
    ...session,
    cookie: `${SECURE_COOKIE}=${issued.signed}`,
    csrf: issued.session.csrf,
    key: issued.session.key,
  };
}

/** The app's own page asks for a ticket. */
async function ticketFor(
  who: TestSession,
  method: "apple" | "google" = "google",
  host = PLAYER,
) {
  const response = await call(`${host}/api/account/link-ticket`, {
    method: "POST",
    headers: {
      Cookie: who.cookie,
      Origin: host,
      "Content-Type": "application/json",
      "X-CSRF-Token": who.csrf,
      "Sec-Fetch-Site": "same-origin",
    },
    body: JSON.stringify({ method }),
  });
  return {
    response,
    ticket: response.ok
      ? ((await response.clone().json()) as { ticket: string }).ticket
      : "",
  };
}

/** What the app opens in the sheet. */
async function startSheet(
  app: "stride" | "rally",
  method: "apple" | "google",
  ticket: string,
  held = new Jar(),
) {
  const state = randomToken();
  const code_verifier = randomToken();
  const challenge = await pkce(code_verifier);
  const next = app === "stride" ? NEXT : "/apps/gameday/team/calendar";
  const query = new URLSearchParams({
    app,
    next,
    state,
    code_challenge: challenge,
    via: `/auth/link/${method}/${ticket}`,
  });
  const result = await call(`${AUTH}/auth/native/start?${query}`, {
    headers: { ...NAVIGATION, Cookie: held.header },
  });
  held.take(result);
  return { result, held, state, code_verifier, challenge, app };
}

describe("a link ticket", () => {
  it("a ticket works once, for 60 seconds, only at the sheet's start, only for the app and account that asked", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const who = await person();
    const { response, ticket } = await ticketFor(who);
    expect(response.status).toBe(200);
    expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(response.headers.get("Cache-Control")).toContain("no-store");

    // The ticket is not a sign-in: opened directly it is nothing.
    expect((await call(`${AUTH}/auth/link/google/${ticket}`)).status).toBe(404);

    // Only the app that asked can use it, and a refused try spends it.
    const wrongApp = await startSheet("rally", "google", ticket);
    expect(wrongApp.result.status).toBe(400);
    expect(wrongApp.held.header).toBe("");
    const spent = await startSheet("stride", "google", ticket);
    expect(spent.result.status).toBe(400);

    // The right app, the right method, the first time.
    const again = await ticketFor(who);
    const sheet = await startSheet("stride", "google", again.ticket);
    expect(sheet.result.status).toBe(302);
    expect(locationOf(sheet.result)).toMatch(/^\/auth\/link\/google\?/);
    expect(sheet.held.header).toContain("sharpen_native");
    // The same one again is refused.
    expect(
      (await startSheet("stride", "google", again.ticket)).result.status,
    ).toBe(400);

    // A ticket asked for one provider does not serve the other.
    const apple = await ticketFor(who, "apple");
    expect(
      (await startSheet("stride", "google", apple.ticket)).result.status,
    ).toBe(400);

    // The Rally host's ticket is for Rally, not Stride.
    const rally = await ticketFor(who, "google", GAMEDAY);
    expect(rally.response.status).toBe(200);
    expect(
      (await startSheet("stride", "google", rally.ticket)).result.status,
    ).toBe(400);
    const rallyTicket = await ticketFor(who, "google", GAMEDAY);
    expect(
      (await startSheet("rally", "google", rallyTicket.ticket)).result.status,
    ).toBe(302);

    // The auth host and the apex do not issue tickets at all.
    expect((await ticketFor(who, "google", AUTH)).response.status).toBe(404);

    // Past 60 seconds it is nothing.
    const late = await ticketFor(who);
    vi.setSystemTime(Date.now() + 61_000);
    expect(
      (await startSheet("stride", "google", late.ticket)).result.status,
    ).toBe(400);
  });

  it("a link-only session reads and writes nothing but its link", async () => {
    const who = await person();
    const { ticket } = await ticketFor(who);
    const sheet = await startSheet("stride", "google", ticket);
    const started = await sheetGet(locationOf(sheet.result), sheet.held);
    expect(started.status).toBe(303);
    expect(locationOf(started)).toMatch(/^https:\/\/accounts\.google\.com\//);
    const cookie = sheet.held.header;
    expect(cookie).toContain(SECURE_COOKIE);

    // Read directly: only the link's own paths see the session at all.
    const readAt = (path: string) =>
      loginSession(
        new Request(`${AUTH}${path}`, { headers: { Cookie: cookie } }),
        base,
      );
    expect((await readAt("/auth/finish"))?.audience).toBe("link");
    for (const path of [
      "/signin",
      "/auth/continue",
      "/api/session",
      "/auth/logout",
    ])
      expect(await readAt(path), path).toBeNull();

    const probes: [string, string, RequestInit?][] = [
      [AUTH, "/api/session"],
      [PLAYER, `/api/player/me?guild=${guildId}`],
      [
        AUTH,
        "/auth/logout",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ csrf: who.csrf }),
        },
      ],
      [PLAYER, "/api/account/methods"],
      [
        PLAYER,
        "/api/account/link-ticket",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ method: "google" }),
        },
      ],
    ];
    for (const [host, path, init = {}] of probes) {
      const headers = new Headers(init.headers);
      headers.set("Cookie", cookie);
      headers.set("Origin", host);
      const response = await call(`${host}${path}`, { ...init, headers });
      // Sign-out refuses a session it cannot read as it refuses no session: 403.
      expect(response.status, `${host}${path}`).toBe(
        path === "/auth/logout" ? 403 : 401,
      );
    }
  });

  it("a link finished in the sheet hands the app an approval for the same account", async () => {
    const who = await person();
    const { ticket } = await ticketFor(who);
    const sheet = await startSheet("stride", "google", ticket);
    const started = await sheetGet(locationOf(sheet.result), sheet.held);
    expect(started.status).toBe(303);
    const target = new URL(locationOf(started));
    const state = target.searchParams.get("state") ?? "";
    const sub = `g-${randomToken()}`;
    fakeGoogle(outbound, { sub });
    const back = await sheetGet(
      `/auth/callback/google?code=google-code&state=${state}`,
      sheet.held,
    );
    expect([302, 303]).toContain(back.status);
    const done = await sheetGet(locationOf(back), sheet.held);
    expect(locationOf(done)).toMatch(/^\/auth\/finish\?/);
    // The sheet ends at the finish, which returns to the app with a code.
    const finish = await sheetGet(locationOf(done), sheet.held);
    const callback = new URL(locationOf(finish));
    expect(callback.origin + callback.pathname).toBe(
      "https://stride.sharpen.here/native/callback",
    );
    const code = callback.searchParams.get("code") ?? "";
    expect(callback.searchParams.get("state")).toBe(sheet.state);
    expect(
      await nativeKey(
        { app: "stride", state: sheet.state, challenge: sheet.challenge },
        code,
      ),
    ).toBeTruthy();

    // The provider is now the person's.
    const linked = await env.ACCOUNTS.prepare(
      `SELECT "userId" FROM "account" WHERE "providerId" = 'google' AND "accountId" = ?`,
    )
      .bind(sub)
      .first<{ userId: string }>();
    expect(linked?.userId).toBe(who.accountId);

    // The app trades the code for the same person's web view session.
    const exchanged = await call(`${AUTH}/auth/native/exchange`, {
      method: "POST",
      headers: {
        "User-Agent": STRIDE_AGENT,
        Origin: "null",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-Dest": "document",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        app: "stride",
        state: sheet.state,
        code,
        code_verifier: sheet.code_verifier,
      }),
    });
    expect(exchanged.status).toBe(303);
    const web = new Jar();
    web.take(exchanged);
    const me = await call(`${PLAYER}/api/account/methods`, {
      headers: { Cookie: web.header },
    });
    expect(me.status).toBe(200);

    // The link session is gone, and the replayed finish returns no second code.
    const rows = await env.ACCOUNTS.prepare(
      `SELECT count(*) AS n FROM "session" WHERE "userId" = ? AND "audience" = 'link'`,
    )
      .bind(who.accountId)
      .first<{ n: number }>();
    expect(rows?.n).toBe(0);
    const replay = await sheetGet(locationOf(done), sheet.held);
    expect(locationOf(replay)).not.toContain("code=");
  });
});
