import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { personAccount } from "../src/accounts/directory";
import { pendingCookie } from "../src/accounts/native";
import { removeMethod } from "../src/accounts/remove";
import {
  endSession,
  issueSession,
  SESSION_TOKEN_COOKIE,
} from "../src/accounts/session";
import {
  confirmSheetLink,
  purgeUnconfirmed,
} from "../src/accounts/unconfirmed";
import { loginSession, randomToken, signIns } from "../src/auth";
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

/** The link-only session a pending sign-in carries. */
const linkSessionOf = (jar: Jar) => {
  const pending = /__Host-sharpen_native=([^.;]+)/.exec(jar.header)?.[1] ?? "";
  const body = atob(pending.replaceAll("-", "+").replaceAll("_", "/"));
  return (JSON.parse(body) as { link: { session: string } }).link.session;
};
/** What the app opens in the sheet. */
async function startSheet(
  app: "stride" | "rally",
  method: "apple" | "google",
  ticket: string,
  held = new Jar(),
  next = app === "stride" ? NEXT : "/apps/gameday/team/calendar",
) {
  const state = randomToken();
  const code_verifier = randomToken();
  const challenge = await pkce(code_verifier);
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
async function linking(who: TestSession, next = NEXT) {
  const { ticket } = await ticketFor(who);
  const sheet = await startSheet("stride", "google", ticket, new Jar(), next);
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

/** The attempt a sheet's link carries. */
const sheetOf = (sheet: { finishPath: string }) =>
  new URL(sheet.finishPath, AUTH).searchParams.get("sheet") ?? "";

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
async function linked(who: TestSession, next?: string) {
  const sheet = await linking(who, next);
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
    // The browser holds no shared session: the link's travels in the pending sign-in.
    expect(sheet.held.header).not.toContain(SECURE_COOKIE);
    const cookie = `${SECURE_COOKIE}=${linkSessionOf(sheet.held)}`;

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

  it("a link made in the sheet leaves the browser's own website session as it was", async () => {
    const who = await person();
    const website = await person();
    const { ticket } = await ticketFor(who);
    const held = new Jar();
    held.cookies.set("website", [SECURE_COOKIE, website.cookie]);
    const sheet = await startSheet("stride", "google", ticket, held);
    const started = await sheetGet(locationOf(sheet.result), held);
    fakeGoogle(outbound, { sub: "sheet-beside-website" });
    let response = await sheetGet(
      `/auth/callback/google?code=google-code&state=${new URL(locationOf(started)).searchParams.get("state")}`,
      held,
    );
    for (let hops = 0; hops < 4 && locationOf(response).startsWith("/"); hops++)
      response = await sheetGet(locationOf(response), held);
    expect(new URL(locationOf(response)).searchParams.has("code")).toBe(true);
    expect(held.header.split("; ")).toContain(website.cookie);
    expect(held.header.split(`${SECURE_COOKIE}=`)).toHaveLength(2);
    const still = await loginSession(
      new Request(`${AUTH}/api/session`, { headers: { Cookie: held.header } }),
      base,
    );
    expect(still?.accountId).toBe(website.accountId);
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

  it("spends a link approval refused without the requesting web view session", async () => {
    const who = await person();
    const bare = await linked(who);
    expect(bare.code).not.toBe("");
    expect((await exchange(bare.sheet, bare.code)).status).toBe(400);
    // The same code is spent by that refusal.
    expect((await exchange(bare.sheet, bare.code, who.cookie)).status).toBe(
      400,
    );
  });

  it.each([
    [
      "/apps/player/settings?guild=123456789012345678",
      "/apps/player?guild=123456789012345678&side=account",
    ],
    [NEXT, NEXT],
  ])(
    "comes back from linking to where the sign-in is seen: %s",
    async (from, to) => {
      const who = await person();
      const own = await linked(who, from);
      const done = await exchange(own.sheet, own.code, who.cookie);
      const [approval = ""] =
        /(?<=handoff=)[^.;]+/.exec(done.headers.getSetCookie().join("\n")) ??
        [];
      expect(
        JSON.parse(atob(approval.replaceAll("-", "+").replaceAll("_", "/"))),
      ).toMatchObject({ next: to });
    },
  );

  it("refuses a link approval in a second session of the same account", async () => {
    const who = await person();
    const other = await linked(who);
    const issued = await issueSession(
      base,
      "https://sharpen.example",
      who.accountId,
      undefined,
      "discord",
    );
    const elsewhere = await exchange(
      other.sheet,
      other.code,
      `${SECURE_COOKIE}=${issued.signed}`,
    );
    expect(elsewhere.status).toBe(400);
  });

  it("refuses a link approval when the requesting session has signed out", async () => {
    const who = await person();
    const gone = await linked(who);
    await endSession(
      new Request(`${AUTH}/auth/logout`, {
        method: "POST",
        headers: { Cookie: who.cookie },
      }),
      base,
    );
    expect((await exchange(gone.sheet, gone.code, who.cookie)).status).toBe(
      400,
    );
  });

  it("redeems a link approval in the requesting session without minting another", async () => {
    const who = await person();
    const before = await env.ACCOUNTS.prepare(
      `SELECT count(*) AS n FROM "session" WHERE "userId" = ?`,
    )
      .bind(who.accountId)
      .first<{ n: number }>();
    const own = await linked(who);
    const done = await exchange(own.sheet, own.code, who.cookie);
    expect(done.status).toBe(303);
    const after = await env.ACCOUNTS.prepare(
      `SELECT count(*) AS n FROM "session" WHERE "userId" = ?`,
    )
      .bind(who.accountId)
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

/** Signs in with Google as the identity `sub`, as anyone at the sign-in page could. */
async function googleSignIn(sub: string) {
  const jar = new Jar();
  const start = await sheetGet("/auth/google?next=/apps", jar);
  const state = new URL(locationOf(start)).searchParams.get("state") ?? "";
  fakeGoogle(outbound, { sub });
  return sheetGet(`/auth/callback/google?code=google-code&state=${state}`, jar);
}
const googleSessions = async (accountId: string) =>
  (
    await env.ACCOUNTS.prepare(
      `SELECT count(*) AS n FROM "session" WHERE "userId" = ? AND "method" = 'google'`,
    )
      .bind(accountId)
      .first<{ n: number }>()
  )?.n;
const googleRows = async (accountId: string) =>
  (
    await env.ACCOUNTS.prepare(
      `SELECT count(*) AS n FROM "account" WHERE "userId" = ? AND "providerId" = 'google'`,
    )
      .bind(accountId)
      .first<{ n: number }>()
  )?.n;
const methodAdded = async (accountId: string) =>
  (
    await env.ACCOUNTS.prepare(
      `SELECT count(*) AS n FROM "account_events" WHERE "accountId" = ? AND "kind" = 'method-added' AND "method" = 'google'`,
    )
      .bind(accountId)
      .first<{ n: number }>()
  )?.n;
const discordOf = async (who: TestSession) =>
  (
    await env.ACCOUNTS.prepare(`SELECT "discordId" FROM "user" WHERE "id" = ?`)
      .bind(who.accountId)
      .first<{ discordId: string }>()
  )?.discordId ?? "";
const shownMethods = async (who: TestSession) =>
  (
    (await (
      await call(`${PLAYER}/api/account/methods`, {
        headers: { Cookie: who.cookie },
      })
    ).json()) as { methods: { id: string; action: string | null }[] }
  ).methods
    // A provider not linked yet is listed to add; only the held ones are linked methods.
    .filter((m) => m.action !== "add")
    .map((m) => m.id);

describe("a provider linked from an app's sheet", () => {
  it("is not usable until the web view that asked confirms it, and is gone after ten minutes", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: unable_to_create_session",
      "2030-01-01T12:10:01.000Z ERROR [Better Auth]: signup_disabled",
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    const who = await person();
    // The reviewer's probe: a ticket holder who is not the asking web view completes Google with their own identity.
    const thief = await linked(who);
    expect(thief.code).not.toBe("");
    expect(await googleRows(who.accountId)).toBe(1);

    // They cannot trade the code without the victim's session.
    expect((await exchange(thief.sheet, thief.code)).status).toBe(400);

    // Their identity does not sign in to the account.
    const attempt = await googleSignIn(thief.sub);
    expect(locationOf(attempt)).toMatch(/error=/);
    expect(await googleSessions(who.accountId)).toBe(0);

    // It is not a linked method anywhere a method is shown.
    expect(await shownMethods(who)).not.toContain("google");
    const view = await personAccount(base, await discordOf(who), "self");
    expect(view?.methods.map((m) => m.id)).not.toContain("google");
    expect(await methodAdded(who.accountId)).toBe(0);
    // It is not a method to remove, and removing nothing leaves it to expire.
    expect(
      await removeMethod(
        base,
        createExecutionContext(),
        { accountId: who.accountId },
        "google",
        { accountId: who.accountId, guildId: null },
      ),
    ).toEqual({ error: "absent" });
    expect(await googleRows(who.accountId)).toBe(1);

    // It still blocks a second link of Google while it waits.
    const second = await ticketFor(who);
    const parallel = await startSheet("stride", "google", second.ticket);
    const refused = await sheetGet(locationOf(parallel.result), parallel.held);
    expect(refused.status).toBe(400);
    expect(await googleRows(who.accountId)).toBe(1);

    // Ten minutes on, the next read of the account deletes it.
    vi.setSystemTime(Date.now() + 601_000);
    expect(await shownMethods(who)).not.toContain("google");
    expect(await googleRows(who.accountId)).toBe(0);
    expect(await methodAdded(who.accountId)).toBe(0);
    expect(locationOf(await googleSignIn(thief.sub))).toMatch(/error=/);
    expect(await googleSessions(who.accountId)).toBe(0);
  });

  it("is deleted at the next link attempt once the ten minutes pass", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const who = await person();
    await linked(who);
    expect(await googleRows(who.accountId)).toBe(1);
    vi.setSystemTime(Date.now() + 601_000);
    const again = await linked(who);
    expect(again.code).not.toBe("");
    expect(await googleRows(who.accountId)).toBe(1);
  });

  it("becomes usable, and is recorded once, when the web view that asked confirms it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const who = await person();
    const mine = await linked(who);
    expect(await methodAdded(who.accountId)).toBe(0);
    expect(await shownMethods(who)).not.toContain("google");

    const done = await exchange(mine.sheet, mine.code, who.cookie);
    expect(done.status).toBe(303);
    expect(await methodAdded(who.accountId)).toBe(1);
    expect(await shownMethods(who)).toContain("google");
    expect(
      (await personAccount(base, await discordOf(who), "self"))?.methods.map(
        (m) => m.id,
      ),
    ).toContain("google");

    // The same identity now signs in to the account.
    const signIn = await googleSignIn(mine.sub);
    expect(locationOf(signIn)).not.toMatch(/error=/);
    expect(await googleSessions(who.accountId)).toBe(1);

    // A replay confirms and records nothing more, and the row outlives the ten minutes.
    expect((await exchange(mine.sheet, mine.code, who.cookie)).status).toBe(
      400,
    );
    vi.setSystemTime(Date.now() + 601_000);
    expect(await shownMethods(who)).toContain("google");
    expect(await googleRows(who.accountId)).toBe(1);
    expect(await methodAdded(who.accountId)).toBe(1);
  });

  it("confirms only the row its own sheet made, even when a second waiting row exists", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: unable_to_create_session",
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    const who = await person();
    const mine = await linked(who);
    // The reviewer's case: a ticket thief's row beside the owner's, which the unique index now refuses; lifted here to pin the binding itself.
    await env.ACCOUNTS.prepare(
      `DROP INDEX "account_userId_social_providerId_idx"`,
    ).run();
    try {
      await env.ACCOUNTS.batch([
        env.ACCOUNTS.prepare(
          `INSERT INTO "account" ("id","accountId","providerId","userId","createdAt","updatedAt") VALUES (?,?,?,?,?,?)`,
        ).bind(
          "thief-row",
          "thief",
          "google",
          who.accountId,
          Date.now(),
          Date.now(),
        ),
        env.ACCOUNTS.prepare(
          `INSERT INTO "account_link_pending" ("accountRowId","userId","providerId","sheet","expiresAt") VALUES (?,?,?,?,?)`,
        ).bind(
          "thief-row",
          who.accountId,
          "google",
          "thief-sheet",
          Date.now() + 600_000,
        ),
      ]);
      const done = await exchange(mine.sheet, mine.code, who.cookie);
      expect(done.status).toBe(303);
      expect(await methodAdded(who.accountId)).toBe(1);
      const waiting = await env.ACCOUNTS.prepare(
        `SELECT "accountRowId" FROM "account_link_pending" WHERE "userId" = ?`,
      )
        .bind(who.accountId)
        .all<{ accountRowId: string }>();
      expect(waiting.results.map((r) => r.accountRowId)).toEqual(["thief-row"]);
      // The thief's identity stays unusable and is purged with the ten minutes.
      expect(locationOf(await googleSignIn("thief"))).toMatch(/error=/);
      expect(await googleSessions(who.accountId)).toBe(0);
      vi.setSystemTime(Date.now() + 601_000);
      await purgeUnconfirmed(base, who.accountId);
      expect(await googleRows(who.accountId)).toBe(1);
      expect(await shownMethods(who)).toContain("google");
    } finally {
      await env.ACCOUNTS.prepare(
        `CREATE UNIQUE INDEX IF NOT EXISTS "account_userId_social_providerId_idx" ON "account" ("userId", "providerId") WHERE "providerId" IN ('apple', 'google')`,
      ).run();
    }
  });

  it("refuses a second Apple or Google row for one account, also when two links race", async () => {
    expectLogs(
      "# SERVER_ERROR: ",
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Error",
    );
    const who = await person();
    const owner = await linking(who);
    const thief = await linking(who);
    fakeGoogle(outbound, { sub: "g-owner", code: "code-owner" });
    const forOwner = outbound.getMockImplementation();
    fakeGoogle(outbound, { sub: "g-thief", code: "code-thief" });
    const forThief = outbound.getMockImplementation();
    // Each token request is answered by the fake whose code it carries.
    outbound.mockImplementation(async (input, init) => {
      const request = input instanceof Request ? input : undefined;
      const raw = String(
        init?.body ?? (request ? await request.clone().text() : ""),
      );
      const answer = raw.includes("code-thief") ? forThief : forOwner;
      return (await answer?.(input, init)) as Response;
    });
    const answers = await Promise.all(
      [owner, thief].map((sheet) =>
        sheetGet(
          `/auth/callback/google?code=code-${sheet === owner ? "owner" : "thief"}&state=${sheet.providerState}`,
          sheet.held,
        ),
      ),
    );
    // Neither sheet ends as linked twice; a loser of the race is refused by the database.
    expect(
      answers.filter((a) => locationOf(a).startsWith("/auth/linked")).length,
    ).toBeLessThanOrEqual(1);
    expect(await googleRows(who.accountId)).toBe(1);
    // A row written straight to the table is refused by the database itself.
    await expect(
      env.ACCOUNTS.prepare(
        `INSERT INTO "account" ("id","accountId","providerId","userId","createdAt","updatedAt") VALUES (?,?,?,?,?,?)`,
      )
        .bind(
          "second",
          "second",
          "google",
          who.accountId,
          Date.now(),
          Date.now(),
        )
        .run(),
    ).rejects.toThrow();
    // Discord rows are not held to it.
    await env.ACCOUNTS.prepare(
      `INSERT INTO "account" ("id","accountId","providerId","userId","createdAt","updatedAt") VALUES (?,?,?,?,?,?)`,
    )
      .bind("d1", "d1", "discord", who.accountId, Date.now(), Date.now())
      .run();
    expect(await googleRows(who.accountId)).toBe(1);
  });

  it("is not confirmed by an exchange that comes after the ten minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const who = await person();
    const mine = await linked(who);
    vi.setSystemTime(Date.now() + 601_000);
    // Whatever the approval's own life, the waiting row confirms only inside its ten minutes.
    expect(
      await confirmSheetLink(
        base,
        who.accountId,
        "google",
        sheetOf(mine.sheet),
      ),
    ).toBe(false);
    expect(await methodAdded(who.accountId)).toBe(0);
    expect((await exchange(mine.sheet, mine.code, who.cookie)).status).toBe(
      400,
    );
    expect(await methodAdded(who.accountId)).toBe(0);
    expect(await shownMethods(who)).not.toContain("google");
    expect(await googleRows(who.accountId)).toBe(0);
  });

  it("is refused at the link's end unless this sheet's own link made it", async () => {
    const who = await person();
    const sheet = await linking(who);
    const attempt = new URL(sheet.finishPath, AUTH).searchParams.get("sheet");
    const linkedPath = `/auth/linked?sheet=${attempt}`;
    // The reviewer's probe: the link's end reached directly, with no provider answer.
    const direct = await sheetGet(linkedPath, sheet.held);
    expect(locationOf(direct)).toContain("error=failed");
    const finish = await sheetGet(sheet.finishPath, sheet.held);
    expect(locationOf(finish)).not.toContain("code=");

    // A row another path adds to the account mid-sheet is not this sheet's.
    const other = await person();
    const mid = await linking(other);
    await env.ACCOUNTS.prepare(
      `INSERT INTO "account" ("id","accountId","providerId","userId","createdAt","updatedAt") VALUES (?,?,?,?,?,?)`,
    )
      .bind(
        `google-${other.accountId}`,
        "elsewhere",
        "google",
        other.accountId,
        Date.now(),
        Date.now(),
      )
      .run();
    // Nor is a waiting row that another sheet made.
    await env.ACCOUNTS.prepare(
      `INSERT INTO "account_link_pending" ("accountRowId","userId","providerId","sheet","expiresAt") VALUES (?,?,?,?,?)`,
    )
      .bind(
        `google-${other.accountId}`,
        other.accountId,
        "google",
        "another-sheet",
        Date.now() + 600_000,
      )
      .run();
    const midAttempt = new URL(mid.finishPath, AUTH).searchParams.get("sheet");
    const midDirect = await sheetGet(
      `/auth/linked?sheet=${midAttempt}`,
      mid.held,
    );
    expect(locationOf(midDirect)).toContain("error=failed");
    const midFinish = await sheetGet(mid.finishPath, mid.held);
    expect(locationOf(midFinish)).not.toContain("code=");
  });

  it("an approval that lacks the asking session's key is refused where it is made and where it is traded", async () => {
    const who = await person();
    const sheet = await linking(who);
    const attempt =
      new URL(sheet.finishPath, AUTH).searchParams.get("sheet") ?? "";
    // A link sheet that reached its end without the key of the session that asked.
    const forged = await pendingCookie(
      {
        app: "stride",
        state: sheet.state,
        challenge: sheet.challenge,
        next: NEXT,
        started: Date.now(),
        attempt,
        before: null,
        link: { accountId: who.accountId, method: "google" } as never,
        linked: true,
        expires: Date.now() + 600_000,
      },
      base,
    );
    const jar = new Jar();
    const pair = forged.split(";")[0] ?? "";
    jar.cookies.set("__Host-sharpen_native|", [pair.split("=")[0] ?? "", pair]);
    const finish = await sheetGet(sheet.finishPath, jar);
    expect(locationOf(finish)).toContain("error=failed");
    expect(locationOf(finish)).not.toContain("code=");

    // An approval sealed as a link but without the key is not a session to mint.
    const code = randomToken();
    const proof = await nativeKey(
      { app: "stride", state: sheet.state, challenge: sheet.challenge },
      code,
    );
    await signIns(base, proof.row).saveNativeApproval(
      proof.row,
      await proof.seal({
        accountId: who.accountId,
        issuedAt: new Date().toISOString(),
        next: NEXT,
        method: "discord",
        kind: "link",
      }),
    );
    const before = await env.ACCOUNTS.prepare(
      `SELECT count(*) AS n FROM "session" WHERE "userId" = ?`,
    )
      .bind(who.accountId)
      .first<{ n: number }>();
    const traded = await exchange(sheet, code, who.cookie);
    expect(traded.status).toBe(400);
    expect(
      traded.headers
        .getSetCookie()
        .filter(
          (c) => c.startsWith(`${SECURE_COOKIE}=`) && !/Max-Age=0/.test(c),
        ),
    ).toEqual([]);
    const after = await env.ACCOUNTS.prepare(
      `SELECT count(*) AS n FROM "session" WHERE "userId" = ?`,
    )
      .bind(who.accountId)
      .first<{ n: number }>();
    expect(after?.n).toBe(before?.n);
  });
});
