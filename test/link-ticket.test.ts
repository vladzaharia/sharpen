import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  endSession,
  issueSession,
  SESSION_TOKEN_COOKIE,
} from "../src/accounts/session";
import { loginSession, randomToken } from "../src/auth";
import type { Env } from "../src/env";
import worker from "../src/index";
import { nativeKey, pkce } from "../src/native-auth";
import { fakeGoogle } from "./fakes/google";
import { generateKey, withCredentials } from "./fakes/oauth-keys";
import { guildId } from "./helpers";
import { signedIn, type TestSession } from "./session";
import { expectLogs, outbound } from "./setup";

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
const AGENTS = {
  [PLAYER]: "Mozilla/5.0 SharpenNative/1 iOS Stride",
  [GAMEDAY]: "Mozilla/5.0 SharpenNative/1 iOS Rally",
} as Record<string, string>;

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
  agent: string | null = AGENTS[host] ?? AGENTS[PLAYER] ?? null,
) {
  const response = await call(`${host}/api/account/link-ticket`, {
    method: "POST",
    headers: {
      ...(agent ? { "User-Agent": agent } : {}),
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

/** The app trades the code, in the web view that holds `cookie`. */
const exchange = (
  sheet: { state: string; code_verifier: string },
  code: string,
  cookie = "",
) =>
  call(`${AUTH}/auth/native/exchange`, {
    method: "POST",
    headers: {
      "User-Agent": STRIDE_AGENT,
      Origin: "null",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "none",
      "Sec-Fetch-Dest": "document",
      "Content-Type": "application/x-www-form-urlencoded",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: new URLSearchParams({
      app: "stride",
      state: sheet.state,
      code,
      code_verifier: sheet.code_verifier,
    }),
  });

/** A sheet that has reached the provider: the ticket spent, the link session issued. */
async function linking(who: TestSession) {
  const { ticket } = await ticketFor(who);
  const sheet = await startSheet("stride", "google", ticket);
  const start = locationOf(sheet.result);
  const started = await sheetGet(start, sheet.held);
  expect(started.status).toBe(303);
  return {
    ...sheet,
    finishPath: `/auth/finish?sheet=${new URL(start, AUTH).searchParams.get("sheet")}`,
    state: sheet.state,
    providerState: new URL(locationOf(started)).searchParams.get("state") ?? "",
  };
}

/** The sheet's path after the provider answers, ending at the app's callback. */
async function returned(
  sheet: Awaited<ReturnType<typeof linking>>,
  query: string,
) {
  const back = await sheetGet(
    `/auth/callback/google?${query}&state=${sheet.providerState}`,
    sheet.held,
  );
  let response = back;
  for (let hops = 0; hops < 4 && locationOf(response).startsWith("/"); hops++)
    response = await sheetGet(locationOf(response), sheet.held);
  return new URL(locationOf(response));
}

/** The app's callback after a link that completed with the person's own provider identity. */
async function linked(who: TestSession) {
  const sheet = await linking(who);
  const sub = `g-${randomToken()}`;
  fakeGoogle(outbound, { sub });
  const callback = await returned(sheet, "code=google-code");
  return {
    sheet,
    sub,
    callback,
    code: callback.searchParams.get("code") ?? "",
  };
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
    expect((await readAt("/auth/linked"))?.audience).toBe("link");
    // The sheet's finish never reads it: a link session cannot be handed to an app.
    for (const path of [
      "/auth/finish",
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

    // The app trades the code in the web view that asked, and keeps that session.
    const exchanged = await exchange(sheet, code, who.cookie);
    expect(exchanged.status).toBe(303);
    expect(
      exchanged.headers
        .getSetCookie()
        .filter(
          (c) => c.startsWith(`${SECURE_COOKIE}=`) && !/Max-Age=0/.test(c),
        ),
    ).toEqual([]);
    const me = await call(`${PLAYER}/api/account/methods`, {
      headers: { Cookie: who.cookie },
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

  it("a ticket spent in a sheet gives the app no approval until the link is proven", async () => {
    const who = await person();
    const sheet = await linking(who);
    // The reviewer's sequence: skip the provider and go straight to the finish.
    const finish = await sheetGet(sheet.finishPath, sheet.held);
    const callback = new URL(locationOf(finish));
    expect(callback.origin + callback.pathname).toBe(
      "https://stride.sharpen.here/native/callback",
    );
    expect(callback.searchParams.get("error")).toBe("failed");
    expect(callback.searchParams.has("code")).toBe(false);
    // Whatever the attacker's own verifier proves, nothing was approved.
    const exchanged = await exchange(sheet, randomToken(), who.cookie);
    expect(exchanged.status).toBe(400);
    expect(exchanged.headers.getSetCookie()).toEqual([]);
    // The link session did not outlive the sheet.
    const rows = await env.ACCOUNTS.prepare(
      `SELECT count(*) AS n FROM "session" WHERE "userId" = ? AND "audience" = 'link'`,
    )
      .bind(who.accountId)
      .first<{ n: number }>();
    expect(rows?.n).toBe(0);
    const held = await env.ACCOUNTS.prepare(
      `SELECT 1 AS held FROM "account" WHERE "userId" = ? AND "providerId" = 'google'`,
    )
      .bind(who.accountId)
      .first();
    expect(held).toBeNull();
  });

  it("a link the person cancels or the provider fails gives the app no approval", async () => {
    for (const [error, result] of [
      ["access_denied", "cancelled"],
      ["server_error", "failed"],
    ] as const) {
      const who = await person();
      const sheet = await linking(who);
      const callback = await returned(sheet, `error=${error}`);
      expect(callback.origin, error).toBe("https://stride.sharpen.here");
      expect(callback.searchParams.get("error"), error).toBe(result);
      expect(callback.searchParams.has("code"), error).toBe(false);
      // A finish replayed with the sheet's cookies approves nothing either.
      const again = await sheetGet(sheet.finishPath, sheet.held);
      expect(locationOf(again), error).not.toContain("code=");
      const rows = await env.ACCOUNTS.prepare(
        `SELECT count(*) AS n FROM "session" WHERE "userId" = ? AND "audience" = 'link'`,
      )
        .bind(who.accountId)
        .first<{ n: number }>();
      expect(rows?.n, error).toBe(0);
    }
  });

  it("a provider that answers without a link made leaves no approval", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Failed to parse state",
    );
    const who = await person();
    const sheet = await linking(who);
    // The callback with a state the sheet never got is the library's error ending.
    const back = await sheetGet(
      `/auth/callback/google?code=google-code&state=${randomToken()}`,
      sheet.held,
    );
    let response = back;
    for (let hops = 0; hops < 4 && locationOf(response).startsWith("/"); hops++)
      response = await sheetGet(locationOf(response), sheet.held);
    expect(locationOf(response)).not.toContain("code=");
    const finish = await sheetGet(sheet.finishPath, sheet.held);
    expect(locationOf(finish)).not.toContain("code=");
  });

  it("a link approval is redeemed only in the web view that asked, and mints no session", async () => {
    // No web view session: nothing to hand over.
    const first = await person();
    const bare = await linked(first);
    expect(bare.code).not.toBe("");
    expect((await exchange(bare.sheet, bare.code)).status).toBe(400);
    // The same code is spent by that refusal.
    expect((await exchange(bare.sheet, bare.code, first.cookie)).status).toBe(
      400,
    );

    // Another session of the same account is not the one that asked.
    const second = await person();
    const other = await linked(second);
    const issued = await issueSession(
      base,
      "https://sharpen.example",
      second.accountId,
      undefined,
      "discord",
    );
    const elsewhere = await exchange(
      other.sheet,
      other.code,
      `${SECURE_COOKIE}=${issued.signed}`,
    );
    expect(elsewhere.status).toBe(400);

    // The asking session is signed out before the app returns.
    const third = await person();
    const gone = await linked(third);
    await endSession(
      new Request(`${AUTH}/auth/logout`, {
        method: "POST",
        headers: { Cookie: third.cookie },
      }),
      base,
    );
    expect((await exchange(gone.sheet, gone.code, third.cookie)).status).toBe(
      400,
    );

    // The asking session in the web view: accepted, and no other session is made.
    const fourth = await person();
    const before = await env.ACCOUNTS.prepare(
      `SELECT count(*) AS n FROM "session" WHERE "userId" = ?`,
    )
      .bind(fourth.accountId)
      .first<{ n: number }>();
    const own = await linked(fourth);
    const done = await exchange(own.sheet, own.code, fourth.cookie);
    expect(done.status).toBe(303);
    const after = await env.ACCOUNTS.prepare(
      `SELECT count(*) AS n FROM "session" WHERE "userId" = ?`,
    )
      .bind(fourth.accountId)
      .first<{ n: number }>();
    expect(after?.n).toBe(before?.n);
  });

  it("a ticket dies with the session that asked, and only a Discord session in an app asks", async () => {
    const who = await person();
    const { ticket } = await ticketFor(who);
    await endSession(
      new Request(`${AUTH}/auth/logout`, {
        method: "POST",
        headers: { Cookie: who.cookie },
      }),
      base,
    );
    const sheet = await startSheet("stride", "google", ticket);
    expect(sheet.result.status).toBe(400);
    expect(sheet.held.header).toBe("");

    // A page in an ordinary browser is not an app's web view.
    const browser = await person();
    for (const agent of [
      null,
      "Mozilla/5.0 Safari/605.1.15",
      AGENTS[GAMEDAY] ?? "",
    ]) {
      const asked = await ticketFor(browser, "google", PLAYER, agent);
      expect(asked.response.status, `${agent}`).toBe(404);
    }
  });
});
