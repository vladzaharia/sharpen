import {
  createExecutionContext,
  env,
  evictDurableObject,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { accountsContext } from "../src/accounts";
import { signOutEverywhere } from "../src/accounts/events";
import { LINK_COOKIE } from "../src/accounts/link";
import { hashPassword } from "../src/accounts/password";
import {
  checkedReturn,
  HANDOFF_PATH,
  handoffDestination,
  loginSession,
  randomToken,
  signCookie,
  signIns,
} from "../src/auth";
import { canOpenSignIn } from "../src/core/native-client";
import type { Env } from "../src/env";
import type { NativeApp } from "../src/native-apps";
import { nativeKey, nativeStart, pkce } from "../src/native-auth";
import { REVIEW_USER } from "../src/review/club";
import { fakeDiscord } from "./fakes/discord";
import { guildId, userId } from "./helpers";
import { expectMoved } from "./moved";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";

const origin = "https://auth.sharpen.here";
const bindings = env as unknown as Env;
const SESSION_COOKIE = "__Secure-sharpen.session_token";
const NAVIGATION = { "Sec-Fetch-Dest": "document", Accept: "text/html" };
let visitor = 0;
/** A request from its own address, as separate people's are. */
const visit = (path: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set("CF-Connecting-IP", `203.0.113.${++visitor % 250}`);
  return SELF.fetch(new URL(path, origin), {
    redirect: "manual",
    ...init,
    headers,
  });
};
/** A browser's cookie jar: a cookie is named by its name and its Domain, so a host-only clear leaves the shared cookie alone. */
const jar = (before: string, ...responses: Response[]) => {
  const held = new Map<string, [string, string]>();
  for (const pair of before.split("; ").filter(Boolean)) {
    const at = pair.indexOf("=");
    held.set(`${pair.slice(0, at)}|`, [pair.slice(0, at), pair.slice(at + 1)]);
  }
  for (const response of responses)
    for (const line of response.headers.getSetCookie()) {
      const [pair = "", ...attributes] = line.split(";");
      const name = pair.slice(0, pair.indexOf("="));
      const domain = attributes.find((a) => /^\s*Domain=/i.test(a)) ?? "";
      const key = `${name}|${domain.trim().toLowerCase()}`;
      if (/Max-Age=0/i.test(line) || pair.endsWith("=")) {
        held.delete(key);
      } else held.set(key, [name, pair.slice(name.length + 1)]);
    }
  return [...held.values()]
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
};
const part = (response: Response, name: string) =>
  response.headers
    .getSetCookie()
    .find((v) => v.startsWith(`${name}=`))
    ?.split(";")[0] ?? "";
const params = (response: Response) =>
  new URL(response.headers.get("Location") ?? "").searchParams;
const count = async (where: string, ...values: unknown[]) =>
  (
    await env.ACCOUNTS.prepare(`SELECT COUNT(*) AS n FROM ${where}`)
      .bind(...values)
      .first<{ n: number }>()
  )?.n;
const personId = async (discordId: string) =>
  (
    await env.ACCOUNTS.prepare('SELECT id FROM "user" WHERE discordId = ?')
      .bind(discordId)
      .first<{ id: string }>()
  )?.id;

type Fields = Record<string, string>;
const nextFor = (app: NativeApp) =>
  `${app === "stride" ? "/apps/player/games/abc" : "/apps/gameday/team/calendar"}?guild=${guildId}`;

/** What the app opens in the sheet. `held` is whatever cookies the sheet already has. */
async function startSheet(
  app: NativeApp = "stride",
  extra: Fields = {},
  held = "",
) {
  const state = randomToken();
  const code_verifier = randomToken();
  const challenge = await pkce(code_verifier);
  const next = nextFor(app);
  const query = new URLSearchParams({
    app,
    next,
    state,
    code_challenge: challenge,
    ...extra,
  });
  const result = await visit(`/auth/native/start?${query}`, {
    headers: { Cookie: held },
  });
  return { query, app, state, code_verifier, next, challenge, result, held };
}
type Sheet = Awaited<ReturnType<typeof startSheet>>;
const sheetJar = (sheet: Sheet) => jar(sheet.held, sheet.result);
const attemptOf = (sheet: Sheet) =>
  new URL(sheet.result.headers.get("Location") ?? "", origin).searchParams.get(
    "sheet",
  );
const postTo = (sheet: Sheet) => `${origin}/signin?sheet=${attemptOf(sheet)}`;

/** Discord signs the person in inside the sheet and the library's callback ends at /auth/finish. */
async function discordInSheet(
  sheet: Sheet,
  person: { id: string; error?: string },
  path = sheet.result.headers.get("Location") ?? "",
) {
  const start = await visit(path, {
    headers: { Cookie: sheetJar(sheet) },
  });
  expect(start.status).toBe(302);
  const state = params(start).get("state");
  fakeDiscord(outbound, { id: person.id, username: "Test skater" });
  const held = jar(sheetJar(sheet), start);
  const callback = await visit(
    `/auth/callback/discord?${person.error ? `error=${person.error}` : "code=c"}&state=${state}`,
    { headers: { Cookie: held } },
  );
  const finish = await visit(callback.headers.get("Location") ?? "", {
    headers: { Cookie: jar(held, callback), ...NAVIGATION },
  });
  return { finish, cookie: jar(held, callback, finish) };
}

/** Everything up to the app's callback, for the person Discord answers with. */
async function approve(app: NativeApp = "stride", id = userId) {
  const sheet = await startSheet(app, { via: "/auth/discord" });
  const { finish } = await discordInSheet(sheet, { id });
  expect(finish.status).toBe(302);
  expect(finish.headers.get("Referrer-Policy")).toBe("no-referrer");
  const link = new URL(finish.headers.get("Location") ?? "");
  expect(link.origin + link.pathname).toBe(
    `https://${app}.sharpen.here/native/callback`,
  );
  expect(link.searchParams.size).toBe(2);
  expect(link.searchParams.get("state")).toBe(sheet.state);
  const code = link.searchParams.get("code") ?? "";
  expect(code).toMatch(/^[a-zA-Z0-9_-]{43}$/);
  expect(link.href).not.toMatch(/session|guild|verifier|discord/);
  const { state, code_verifier, next, challenge } = sheet;
  const proof = await nativeKey({ app, state, challenge }, code);
  return {
    fields: { app, state, code, code_verifier },
    next,
    proof,
    link,
    finish,
  };
}

function exchange(
  fields: Fields,
  headers: Fields = {},
  suffix = "",
  host = origin,
) {
  const agent = fields.app === "rally" ? "iOS Rally" : "Android Stride direct";
  return SELF.fetch(`${host}/auth/native/exchange`, {
    redirect: "manual",
    method: "POST",
    body: new URLSearchParams(fields).toString() + suffix,
    headers: {
      "User-Agent": `Mozilla/5.0 SharpenNative/1 ${agent}`,
      Origin: "null",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "none",
      "Sec-Fetch-Dest": "document",
      "Content-Type": "application/x-www-form-urlencoded",
      ...headers,
    },
  });
}
const readSessionFrom = (response: Response) =>
  loginSession(
    new Request(origin + HANDOFF_PATH, {
      headers: { Cookie: part(response, SESSION_COOKIE) },
    }),
    bindings,
  );

const username = "demo@example.invalid";
const password = "d".repeat(32);
/** A demo account the way the operator script makes one. */
async function demoAccount(disabled = false) {
  const { internalAdapter } = await accountsContext(bindings, origin);
  const user = await internalAdapter.createUser(
    {
      name: "Demo",
      email: username,
      emailVerified: false,
      username,
      kind: "demo",
    },
    { method: "admin" },
  );
  await internalAdapter.linkAccount({
    userId: user.id,
    providerId: "credential",
    accountId: user.id,
    password: await hashPassword(password),
  });
  if (disabled)
    await env.ACCOUNTS.prepare('UPDATE "user" SET disabledAt = ? WHERE id = ?')
      .bind(Date.now(), user.id)
      .run();
  return user.id;
}

describe("sign-in from the installed apps", () => {
  it.each(["stride", "rally"] as const)(
    "a pending email attachment in the browser cannot capture %s sign-in",
    async (app) => {
      const pending = await signCookie(
        {
          method: "email",
          request: randomToken(),
          next: "/go",
          expires: Date.now() + 600_000,
        },
        bindings.SESSION_SECRET,
      );
      const sheet = await startSheet(
        app,
        { via: "/auth/discord" },
        `${LINK_COOKIE}=${pending}`,
      );
      const { finish } = await discordInSheet(sheet, { id: userId });
      const target = new URL(finish.headers.get("Location") ?? "", origin);
      expect(target.origin + target.pathname).toBe(
        `https://${app}.sharpen.here/native/callback`,
      );
      expect(target.searchParams.get("state")).toBe(sheet.state);
      expect(target.searchParams.has("code")).toBe(true);
    },
  );
  it.each(["stride", "rally"] as const)(
    "keeps the deletion form on Auth after a %s browser approval without a server",
    async (app) => {
      const agent = app === "stride" ? "Android Stride play" : "iOS Rally";
      const headers = {
        ...NAVIGATION,
        "User-Agent": `Mozilla/5.0 SharpenNative/1 ${agent}`,
      };
      const address = "/?delete=account";
      const html = await (await visit(address, { headers })).text();
      const target =
        html.match(/href="([^"]+)">Sign in to request deletion/)?.[1] ?? "";
      const next = new URL(target).searchParams.get("next") ?? "";
      expect(next).toBe(
        (app === "stride" ? "/apps/player" : "/apps/gameday") +
          "?delete=account",
      );
      const login = await (await visit(target, { headers })).text();
      expect(login).toContain(
        `href="/auth/discord?next=${encodeURIComponent(next)}"`,
      );
      // Cover both an older build without via and a selection inside a sheet.
      const sheet = await startSheet(
        app,
        app === "stride" ? { next } : { next, via: "/auth/methods" },
      );
      const to = new URL(sheet.result.headers.get("Location") ?? "", origin);
      let method = to.href;
      if (to.pathname === "/") {
        const choices = await visit(to.href, {
          headers: { ...NAVIGATION, Cookie: sheetJar(sheet) },
        });
        const href = (await choices.text()).match(
          /href="(\/auth\/discord\?next=[^"]+)"/,
        )?.[1];
        expect(href).toBe(
          `/auth/discord?next=${encodeURIComponent(next)}&amp;sheet=${attemptOf(sheet)}`,
        );
        method = href?.replaceAll("&amp;", "&") ?? "";
      }
      const { finish } = await discordInSheet(sheet, { id: userId }, method);
      const issued = await exchange(
        {
          app,
          state: sheet.state,
          code: params(finish).get("code") ?? "",
          code_verifier: sheet.code_verifier,
        },
        { "User-Agent": headers["User-Agent"] },
      );
      expect(issued.status).toBe(303);
      const cookie = jar("", issued);
      const approved = await visit(HANDOFF_PATH, {
        headers: { ...headers, Cookie: cookie },
      });
      expect(approved.headers.get("Location")).toBe(origin + address);
      const page = await visit(address, {
        headers: { ...headers, Cookie: cookie },
      });
      expect(await page.text()).toContain("Request deletion");
      expect(await count("account_deletions")).toBe(0);
    },
  );

  it.each(["stride", "rally"] as const)(
    "returns to %s after Discord and hands the verified player to the ordinary jersey transition",
    async (app) => {
      const { fields, next, link, proof } = await approve(app);
      const fallback = await SELF.fetch(link.href);
      expect(fallback.headers.get("Cache-Control")).toBe("no-store");
      expect(fallback.headers.has("Set-Cookie")).toBe(false);
      expect(await fallback.text()).not.toContain(fields.code);
      await runInDurableObject(signIns(bindings, proof.row), (_, store) => {
        const row = store.storage.sql
          .exec<{ value: string; expires_at: number }>(
            "SELECT value, expires_at FROM sign_ins WHERE key=?",
            `native:${proof.row}`,
          )
          .one();
        expect(row.value).not.toMatch(/Test skater|apps\/|username/);
        expect(row.expires_at - Date.now()).toBeLessThanOrEqual(90_000);
      });
      // Upgrades can carry both pre-cutover names, plus a stale host-only session.
      const previous = new Response(null);
      for (const name of ["__Secure-sharpen_session", "sharpen_session"]) {
        previous.headers.append("Set-Cookie", `${name}=old; Path=/`);
        previous.headers.append(
          "Set-Cookie",
          `${name}=old; Domain=sharpen.here; Path=/`,
        );
      }
      previous.headers.append("Set-Cookie", `${SESSION_COOKIE}=host; Path=/`);
      previous.headers.append(
        "Set-Cookie",
        "__Secure-sharpen.session_data=host; Path=/",
      );
      const response = await exchange(fields, { Cookie: jar("", previous) });
      expect(response.status).toBe(303);
      expect(response.headers.get("Location")).toBe(HANDOFF_PATH);
      const issued = response.headers.getSetCookie();
      expect(issued).toContainEqual(
        expect.stringMatching(
          /^__Secure-sharpen\.session_token=.*Domain=sharpen\.here;.*HttpOnly; Secure; SameSite=Lax/,
        ),
      );
      const cookie = jar("", previous, response);
      expect(cookie).not.toMatch(/sharpen_session|=host(?:;|$)/);
      expect(
        cookie
          .split("; ")
          .filter((item) => item.startsWith(`${SESSION_COOKIE}=`)),
      ).toEqual([part(response, SESSION_COOKIE)]);
      const request = new Request(origin + HANDOFF_PATH, {
        headers: { Cookie: cookie },
      });
      const session = await loginSession(request, bindings);
      expect(session).toMatchObject({ id: userId });
      expect(session?.audience).toBeUndefined();
      expect(
        session && (await handoffDestination(request, bindings, session))?.next,
      ).toBe(next);
      expect(session && session.expires - Date.now()).toBeGreaterThan(
        29 * 86_400_000,
      );
    },
  );

  it("native sign-in seals the new account once, deletes the sheet's session and ignores a session the sheet already had", async () => {
    const before = await signedIn({
      id: "100000000000000077",
      name: "Other",
    });
    const sheet = await startSheet(
      "stride",
      { via: "/auth/discord" },
      before.cookie,
    );
    expect(sheet.result.headers.get("Location")).toMatch(
      /^\/auth\/discord\?next=/,
    );
    const early = await visit(`/auth/finish?sheet=${attemptOf(sheet)}`, {
      headers: { Cookie: sheetJar(sheet), ...NAVIGATION },
    });
    expect(params(early).get("error")).toBe("failed");
    expect(params(early).has("code")).toBe(false);
    expect(await count("session WHERE userId = ?", before.accountId)).toBe(1);

    const { finish } = await discordInSheet(sheet, {
      id: "100000000000000041",
    });
    const code = params(finish).get("code") ?? "";
    const account = await personId("100000000000000041");
    expect(account).toBeTruthy();
    expect(await count("session WHERE userId = ?", account)).toBe(0);
    expect(finish.headers.getSetCookie()).toContainEqual(
      expect.stringMatching(/^__Host-sharpen_native=;.*Max-Age=0/),
    );
    const fields = {
      app: "stride",
      state: sheet.state,
      code,
      code_verifier: sheet.code_verifier,
    };
    const exchanged = await exchange(fields);
    expect(exchanged.status).toBe(303);
    expect(await readSessionFrom(exchanged)).toMatchObject({
      id: "100000000000000041",
      accountId: account,
    });
    expect((await exchange(fields)).status).toBe(400);
  });

  it("an app sign-in leaves the browser's own website session as it was", async () => {
    const website = await signedIn({
      id: "100000000000000077",
      name: "Other",
    });
    const sheet = await startSheet(
      "stride",
      { via: "/auth/discord" },
      website.cookie,
    );
    const { finish, cookie } = await discordInSheet(sheet, { id: userId });
    expect(params(finish).get("code")).toBeTruthy();
    expect(cookie).toContain(website.cookie);
    expect(cookie.match(/__Secure-sharpen\.session_token=/g)).toHaveLength(1);
    const still = await loginSession(
      new Request(origin + HANDOFF_PATH, { headers: { Cookie: cookie } }),
      bindings,
    );
    expect(still?.accountId).toBe(website.accountId);
    // Only the website's session is left; the sheet's own ended with it.
    expect(await count("session")).toBe(1);
  });

  it("a sheet nobody is waiting for signs nobody in and keeps no session", async () => {
    const sheet = await startSheet("stride", { via: "/auth/discord" });
    const start = await visit(sheet.result.headers.get("Location") ?? "", {
      headers: { Cookie: sheetJar(sheet) },
    });
    fakeDiscord(outbound, { id: userId, username: "Test skater" });
    const callback = await visit(
      `/auth/callback/discord?code=c&state=${params(start).get("state")}`,
      {
        headers: {
          Cookie: jar(sheetJar(sheet), start)
            .split("; ")
            .filter((c) => !c.startsWith("__Host-sharpen_native="))
            .join("; "),
        },
      },
    );
    expect(part(callback, SESSION_COOKIE)).toBe("");
    expect(await count("session")).toBe(0);
  });

  it("a new web sign-in stays in the browser after the player closes a system sheet", async () => {
    const sheet = await startSheet("stride");
    const first = await visit(sheet.result.headers.get("Location") ?? "", {
      headers: { Cookie: sheetJar(sheet), ...NAVIGATION },
    });
    // Closing a system browser leaves its cookies in the shared browser.
    const left = jar("", sheet.result, first);
    vi.setSystemTime(Date.now() + 60000);
    const web = await visit(
      `/auth/discord?next=${encodeURIComponent(sheet.next)}`,
      { headers: { Cookie: left, ...NAVIGATION } },
    );
    fakeDiscord(outbound, { id: userId, username: "Skater" });
    const callback = await visit(
      `/auth/callback/discord?code=c&state=${params(web).get("state")}`,
      {
        headers: { Cookie: jar("", sheet.result, first, web), ...NAVIGATION },
      },
    );
    const cookies = jar("", sheet.result, first, web, callback);
    const finish = await visit(callback.headers.get("Location") ?? "", {
      headers: { Cookie: cookies, ...NAVIGATION },
    });
    expect(finish.headers.get("Location")).toBe(HANDOFF_PATH);
    const after = jar("", sheet.result, first, web, callback, finish);
    const page = new Request(origin + HANDOFF_PATH, {
      headers: { Cookie: after },
    });
    const session = await loginSession(page, bindings);
    expect(session?.id).toBe(userId);
    expect(
      session && (await handoffDestination(page, bindings, session))?.next,
    ).toBe(sheet.next);
    expect(await count("session")).toBe(1);
  });

  it.each(["stride", "rally"] as const)(
    "%s always shows Discord’s approval screen, while the website does not",
    async (app) => {
      const sheet = await startSheet(app, { via: "/auth/discord" });
      const launch = await visit(sheet.result.headers.get("Location") ?? "", {
        headers: { Cookie: sheetJar(sheet) },
      });
      expect(params(launch).get("prompt")).toBe("consent");
      // There is no quieter attempt behind it to fall back from.
      const refused = await visit(
        `/auth/callback/discord?error=consent_required&state=${params(launch).get("state")}`,
        { headers: { Cookie: jar("", sheet.result, launch) } },
      );
      expect(refused.headers.get("Location")).not.toContain("interactive=1");
      const web = await visit(
        `/auth/discord?next=${encodeURIComponent(sheet.next)}`,
        { headers: NAVIGATION },
      );
      expect(params(web).get("prompt")).toBe("none");
    },
  );

  it("completes a Rally sheet on the first approval without exposing app state", async () => {
    const sheet = await startSheet("rally");
    const launch = sheet.result.headers.get("Location") ?? "";
    const initial = await visit(launch, {
      headers: { Cookie: sheetJar(sheet) },
    });
    expect(initial.headers.get("Location")).not.toContain(sheet.state);
    expect(initial.headers.get("Location")).not.toContain(attemptOf(sheet));
    fakeDiscord(outbound, { id: userId, username: "Skater" });
    const callback = await visit(
      `/auth/callback/discord?code=c&state=${params(initial).get("state")}`,
      { headers: { Cookie: jar("", sheet.result, initial) } },
    );
    const finish = await visit(callback.headers.get("Location") ?? "", {
      headers: {
        Cookie: jar("", sheet.result, initial, callback),
        ...NAVIGATION,
      },
    });
    expect(params(finish).get("state")).toBe(sheet.state);
    expect(params(finish).get("code")).toBeTruthy();
    expect(await count("session")).toBe(0);
  });

  it("does not turn a stale attempt into the other app's sign-in", async () => {
    const first = await startSheet("stride");
    const current = await startSheet("rally", {}, sheetJar(first));
    for (const path of [
      first.result.headers.get("Location") ?? "",
      `${current.result.headers.get("Location")}&sheet=${attemptOf(first)}`,
      `/auth/finish?sheet=${attemptOf(first)}`,
    ]) {
      const result = await visit(path, {
        headers: { Cookie: sheetJar(current), ...NAVIGATION },
      });
      expect(result.status).toBe(400);
      expect(result.headers.has("Location")).toBe(false);
    }
    const { finish } = await discordInSheet(current, { id: userId });
    expect(params(finish).get("state")).toBe(current.state);
    expect(params(finish).has("code")).toBe(true);
  });

  it("a later browser login is never used in place of the one that answered Discord", async () => {
    const { sheet, held, callback } = await atCallback();
    const other = await signedIn({ id: "100000000000000077" });
    const replaced = held
      .split("; ")
      .filter((c) => !c.startsWith("__Secure-sharpen.session_"))
      .concat(other.cookie)
      .join("; ");
    const result = await visit(callback.headers.get("Location") ?? "", {
      headers: { Cookie: replaced, ...NAVIGATION },
    });
    const exchanged = await exchange({
      app: "stride",
      state: sheet.state,
      code: params(result).get("code") ?? "",
      code_verifier: sheet.code_verifier,
    });
    expect((await readSessionFrom(exchanged))?.id).toBe(userId);
    expect(await count("session WHERE userId = ?", other.accountId)).toBe(1);
  });

  it("signing out everywhere ends an approval issued before it, with no session live", async () => {
    const { fields } = await approve();
    const account = (await personId(userId)) as string;
    expect(await count("session WHERE userId = ?", account)).toBe(0);
    vi.setSystemTime(Date.now() + 1000);
    await signOutEverywhere(
      bindings,
      { accountId: account },
      { accountId: account, guildId: null },
    );
    expect((await exchange(fields)).status).toBe(400);
    expect(await count("session WHERE userId = ?", account)).toBe(0);
    vi.setSystemTime(Date.now() + 1000);
    const again = await approve();
    expect((await exchange(again.fields)).status).toBe(303);
  });

  it("an approval older than a sign out everywhere is refused", async () => {
    const sheet = await startSheet("stride", { via: "/auth/discord" });
    const { finish } = await discordInSheet(sheet, {
      id: "100000000000000041",
    });
    const account = (await personId("100000000000000041")) as string;
    vi.setSystemTime(Date.now() + 1000);
    await env.ACCOUNTS.prepare(
      `INSERT INTO "account_events" ("id","accountId","actorAccountId","kind","guildId","createdAt") VALUES (?1,?2,?2,'signed-out-everywhere',NULL,?3)`,
    )
      .bind(crypto.randomUUID(), account, new Date().toISOString())
      .run();
    const exchanged = await exchange({
      app: "stride",
      state: sheet.state,
      code: params(finish).get("code") ?? "",
      code_verifier: sheet.code_verifier,
    });
    expect(exchanged.status).toBe(400);
    expect(await count("session WHERE userId = ?", account)).toBe(0);
  });

  it("goes straight to Discord for no start or a known one and otherwise shows the sign-in page with both methods", async () => {
    for (const extra of [{} as Fields, { via: "/auth/discord" }]) {
      const sheet = await startSheet("stride", extra);
      expect(sheet.result.status).toBe(302);
      const target = new URL(
        sheet.result.headers.get("Location") ?? "",
        origin,
      );
      expect(target.pathname).toBe("/auth/discord");
      expect(target.searchParams.get("next")).toBe(sheet.next);
      expect(sheet.result.headers.get("Set-Cookie")).toMatch(
        /^__Host-sharpen_native=.*Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax/,
      );
    }
    for (const extra of [
      { via: "/auth/elsewhere" },
      { via: "/auth/continue" },
    ]) {
      const sheet = await startSheet("stride", extra);
      expect(sheet.result.status).toBe(302);
      const target = new URL(
        sheet.result.headers.get("Location") ?? "",
        origin,
      );
      expect(target.pathname).toBe("/");
      expect(target.searchParams.get("next")).toBe(sheet.next);
      expect(sheet.result.headers.get("Set-Cookie")).toMatch(
        /^__Host-sharpen_native=.*Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax/,
      );
      const page = await visit(target.pathname + target.search, {
        headers: { Cookie: sheetJar(sheet), ...NAVIGATION },
      });
      expect(page.status).toBe(200);
      const html = await page.text();
      expect(html).toContain("Discord");
      expect(html).toContain('name="email"');
      expect(html).toContain(`&amp;sheet=${attemptOf(sheet)}"`);
      expect(html).toContain(`action="${postTo(sheet)}"`);
    }
  });

  it("shows every method even when the sheet already holds a session", async () => {
    const held = await signedIn({ id: "100000000000000077", name: "Other" });
    const sheet = await startSheet(
      "stride",
      { via: "/auth/elsewhere" },
      held.cookie,
    );
    const target = new URL(sheet.result.headers.get("Location") ?? "", origin);
    const page = await visit(target.pathname + target.search, {
      headers: { Cookie: sheetJar(sheet), ...NAVIGATION },
    });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('name="email"');
  });

  it("starts only from a navigation the browser itself began, and a website's navigation sets no cookie", async () => {
    const { query } = await startSheet("stride", { via: "/auth/discord" });
    const held = await signedIn({ id: "100000000000000077", name: "Other" });
    for (const site of ["cross-site", "same-site", "same-origin"]) {
      const response = await visit(`/auth/native/start?${query}`, {
        headers: { "Sec-Fetch-Site": site, Cookie: held.cookie, ...NAVIGATION },
      });
      expect(response.status).toBe(400);
      expect(response.headers.has("Set-Cookie")).toBe(false);
    }
    const fetched = await visit(`/auth/native/start?${query}`, {
      headers: { "Sec-Fetch-Site": "none", "Sec-Fetch-Mode": "cors" },
    });
    expect(fetched.status).toBe(400);
    const allowed: Record<string, string>[] = [
      { "Sec-Fetch-Site": "none", ...NAVIGATION },
      { "Sec-Fetch-Site": "none", "Sec-Fetch-Mode": "navigate" },
      {},
    ];
    for (const headers of allowed) {
      const response = await visit(`/auth/native/start?${query}`, { headers });
      expect(response.status).toBe(302);
      expect(response.headers.get("Set-Cookie")).toContain(
        "__Host-sharpen_native=",
      );
    }
  });

  it("a pending sign-in the browser has moved past never lets a sign-in replace a live session", async () => {
    await demoAccount();
    const sheet = await startSheet("stride");
    const live = await signedIn({ id: "100000000000000077", name: "Other" });
    const response = await SELF.fetch(postTo(sheet), {
      method: "POST",
      redirect: "manual",
      headers: {
        Origin: origin,
        "Sec-Fetch-Site": "same-origin",
        "CF-Connecting-IP": "203.0.113.9",
        Cookie: jar(
          sheetJar(sheet),
          new Response(null, {
            headers: { "Set-Cookie": `${live.cookie}; Path=/` },
          }),
        ),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        step: "password",
        username,
        password,
        next: sheet.next,
      }),
    });
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe(`${origin}/`);
    expect(part(response, SESSION_COOKIE)).toBe("");
    expect(await count("session")).toBe(1);
  });

  it("a demo sign-in in the sheet finishes the native approval", async () => {
    const id = await demoAccount();
    const sheet = await startSheet("stride");
    const response = await SELF.fetch(postTo(sheet), {
      method: "POST",
      redirect: "manual",
      headers: {
        Origin: origin,
        "Sec-Fetch-Site": "same-origin",
        "CF-Connecting-IP": "203.0.113.9",
        Cookie: sheetJar(sheet),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        step: "password",
        username,
        password,
        next: sheet.next,
      }),
    });
    const onward = expectMoved(response);
    expect(onward).toBe(`/auth/finish?sheet=${attemptOf(sheet)}`);
    expect(part(response, "__Secure-sharpen.session_token")).toBe("");
    const finish = await visit(onward, {
      headers: { Cookie: jar(sheetJar(sheet), response), ...NAVIGATION },
    });
    const code = params(finish).get("code") ?? "";
    expect(code).toMatch(/^[a-zA-Z0-9_-]{43}$/);
    expect(await count("session WHERE userId = ?", id)).toBe(0);
    const exchanged = await exchange({
      app: "stride",
      state: sheet.state,
      code,
      code_verifier: sheet.code_verifier,
    });
    expect(exchanged.status).toBe(303);
    const session = await readSessionFrom(exchanged);
    expect(session).toMatchObject({
      id: REVIEW_USER,
      audience: "review",
      accountId: id,
    });
    expect(session && session.expires - Date.now()).toBeLessThanOrEqual(
      43_200_000,
    );
  });

  it("a disabled demo account cannot exchange", async () => {
    const id = await demoAccount();
    const sheet = await startSheet("stride");
    const response = await SELF.fetch(postTo(sheet), {
      method: "POST",
      redirect: "manual",
      headers: {
        Origin: origin,
        "Sec-Fetch-Site": "same-origin",
        "CF-Connecting-IP": "203.0.113.10",
        Cookie: sheetJar(sheet),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        step: "password",
        username,
        password,
        next: sheet.next,
      }),
    });
    const finish = await visit(expectMoved(response), {
      headers: { Cookie: jar(sheetJar(sheet), response), ...NAVIGATION },
    });
    const code = params(finish).get("code") ?? "";
    await env.ACCOUNTS.prepare('UPDATE "user" SET disabledAt = ? WHERE id = ?')
      .bind(Date.now(), id)
      .run();
    const exchanged = await exchange({
      app: "stride",
      state: sheet.state,
      code,
      code_verifier: sheet.code_verifier,
    });
    expect(exchanged.status).toBe(400);
    expect(exchanged.headers.has("Set-Cookie")).toBe(false);
  });

  it("binds the code to one app, navigation, state and verifier without spending it on a failed attempt", async () => {
    const { fields } = await approve();
    for (const change of [
      { app: "rally" },
      { code_verifier: randomToken() },
      { state: randomToken() },
      { code: randomToken() },
      { code: "short" },
    ]) {
      expect((await exchange({ ...fields, ...change })).status).toBe(400);
    }
    for (const extra of [
      { "User-Agent": "Mozilla/5.0" },
      { "User-Agent": "Mozilla/5.0 SharpenNative/1 iOS Rally" },
      { "Sec-Fetch-Dest": "iframe" },
      { "Sec-Fetch-Site": "cross-site" },
      { "Sec-Fetch-Mode": "cors" },
      { Origin: "https://elsewhere.invalid" },
      { Referer: origin },
      { "Content-Type": "text/plain" },
    ] as Fields[])
      expect((await exchange(fields, extra)).status).toBe(400);
    expect((await exchange(fields, {}, "&app=stride")).status).toBe(400);
    expect((await exchange(fields, {}, "a".repeat(513))).status).toBe(400);
    expect(
      (await exchange(fields, {}, "", "https://stride.sharpen.here")).status,
    ).toBe(404);
    expect(
      (
        await exchange(fields, {
          "User-Agent": "Mozilla/5.0 SharpenNative/1 Android Stride fdroid",
        })
      ).status,
    ).toBe(303);
  });

  it("isolates approvals from servers and other session directories", async () => {
    const key = "cd".repeat(32);
    const right = signIns(bindings, key);
    await right.saveNativeApproval(key, "original");
    for (const other of [
      bindings.WORKSHOPS.getByName(guildId),
      signIns(bindings, "ab".repeat(32)),
    ]) {
      await runInDurableObject(other, (instance, state) => {
        const signInTables = () =>
          state.storage.sql
            .exec("SELECT name FROM sqlite_master WHERE name='sign_ins'")
            .toArray();
        const before = signInTables();
        expect(() => instance.saveNativeApproval(key, "replacement")).toThrow(
          "Unknown action",
        );
        expect(() => instance.takeNativeApproval(key)).toThrow(
          "Unknown action",
        );
        expect(signInTables()).toEqual(before);
      });
    }
    await runInDurableObject(right, (instance) => {
      expect(() => instance.saveNativeApproval("cd", "malformed")).toThrow(
        "Unknown action",
      );
    });
    await expect(right.takeNativeApproval(key)).resolves.toBe("original");
    await expect(right.takeNativeApproval(key)).resolves.toBeFalsy();
  });

  it("redeems a sealed approval once across concurrent exchanges and restarts", async () => {
    const { fields, proof } = await approve("rally");
    const directory = signIns(bindings, proof.row);
    await evictDurableObject(directory);
    const pair = await Promise.all([exchange(fields), exchange(fields)]);
    expect(pair.map((r) => r.status).sort()).toEqual([303, 400]);
    expect(pair.filter((r) => r.headers.has("Set-Cookie"))).toHaveLength(1);
    await evictDurableObject(signIns(bindings, proof.row));
    expect((await exchange(fields)).status).toBe(400);
  });

  it("an approval is valid for 90 seconds and once", async () => {
    const { fields, proof } = await approve();
    await runInDurableObject(signIns(bindings, proof.row), (_, store) => {
      store.storage.sql.exec(
        "UPDATE sign_ins SET expires_at=0 WHERE key=?",
        `native:${proof.row}`,
      );
    });
    const response = await exchange(fields);
    expect(response.status).toBe(400);
    expect(response.headers.has("Set-Cookie")).toBe(false);
  });

  it.each([
    "iOS Stride",
    "iOS Rally",
    "Android Stride direct",
    "Android Rally play",
    "Android Stride fdroid",
  ])("offers only the system sign-in actions supported by %s", (suffix) => {
    const legacy = `Mozilla/5.0 SharpenNative/1 ${suffix}`;
    const current = `Mozilla/5.0 SharpenAuth/2 SharpenNative/1 ${suffix}`;
    expect(canOpenSignIn(legacy, "/auth/discord")).toBe(true);
    for (const via of ["/auth/apple", "/auth/google", "/auth/methods"]) {
      expect(canOpenSignIn(legacy, via)).toBe(false);
      expect(canOpenSignIn(`SharpenAuth/2 ${legacy}`, via)).toBe(false);
      expect(canOpenSignIn(current, via)).toBe(true);
      expect(canOpenSignIn("Mozilla/5.0", via)).toBe(true);
    }
  });

  it.each([
    ["stride", "/apps/player/settings"],
    ["rally", "/apps/gameday/team/settings"],
  ] as const)(
    "retains the exact %s Settings destination when the session expires",
    async (app, path) => {
      const next = `${path}?guild=${guildId}${app === "rally" ? "&team=owls" : ""}`;
      const start = await startSheet(app, { via: "/auth/discord", next });
      expect(start.result.status).toBe(302);
      const page = new URL(start.result.headers.get("Location") ?? "", origin);
      expect(page.searchParams.get("next")).toBe(next);
      const { finish } = await discordInSheet(start, { id: userId });
      const code = params(finish).get("code") ?? "";
      const result = await exchange({
        app,
        state: start.state,
        code,
        code_verifier: start.code_verifier,
      });
      expect(result.status).toBe(303);
      expect(result.headers.get("Location")).toBe(HANDOFF_PATH);
      const request = new Request(origin + HANDOFF_PATH, {
        headers: { Cookie: jar("", result) },
      });
      const session = await loginSession(request, bindings);
      expect(session?.id).toBe(userId);
      expect(
        session && (await handoffDestination(request, bindings, session))?.next,
      ).toBe(next);
    },
  );

  it.each(["apple", "google"])(
    "distinguishes a %s link from a sign-in and refuses an unredeemable ticket",
    async (method) => {
      const ticket = `${"Az0_-".repeat(8)}42Z`;
      const via = `/auth/link/${method}/${ticket}`;
      const { query, result } = await startSheet("stride", {
        via,
        next: "/apps/player/profile",
      });
      const intent = nativeStart(
        new URL(`/auth/native/start?${query}`, origin),
        checkedReturn,
      );
      expect(intent?.link).toEqual({ method, ticket });
      expect(result.status).toBe(400);
      expect(result.headers.has("Location")).toBe(false);
      expect(result.headers.has("Set-Cookie")).toBe(false);
      expect(await result.text()).not.toContain(ticket);
    },
  );

  it("rejects other hosts, duplicate inputs, competing apps, unsafe return paths, unsafe starts and PKCE downgrades", async () => {
    const { query } = await startSheet();
    const start = (q: URLSearchParams | string) =>
      visit(`/auth/native/start?${q}`);
    for (const next of [
      "https://example.net",
      "//outside.invalid",
      "/dashboard",
      "/apps/gameday",
      "/apps/player/../player",
      "/apps/player?legacyInstall=1",
      "/apps/player?frame_id=1",
      "/profile?id=12",
    ]) {
      const bad = new URLSearchParams(query);
      bad.set("next", next);
      expect((await start(bad)).status).toBe(400);
    }
    for (const via of [
      "https://evil.example/auth/discord",
      "//evil.example",
      "/auth/%2e%2e/discord",
      "/auth/../discord",
      "/auth/discord/../x",
      "/auth/disc%6frd",
      "/auth//discord",
      "/auth/discord?x=1",
      "/auth/discord#x",
      "/auth/link",
      "/auth/link/google",
      "/auth/link/apple/pending",
      `/auth/link/google/${"a".repeat(42)}`,
      `/auth/link/apple/${"a".repeat(44)}`,
      `/auth/link/discord/${"a".repeat(43)}`,
      `/auth/link/email/${"a".repeat(43)}`,
      `/auth/link/apple/${"a".repeat(43)}/other`,
      "/signin",
      "/auth/",
      "auth/discord",
      "/auth/Discord",
    ]) {
      const bad = new URLSearchParams(query);
      bad.set("via", via);
      expect((await start(bad)).status).toBe(400);
    }
    const good = new URLSearchParams(query);
    good.set("via", "/auth/discord");
    expect((await start(good)).status).toBe(302);
    for (const suffix of [
      "&app=stride",
      "&state=invalid",
      "&code_challenge_method=plain",
      "&via=%2Fauth%2Fdiscord&via=%2Fauth%2Fdiscord",
    ])
      expect((await start(`${good}${suffix}`)).status).toBe(400);
    const doubled = new URLSearchParams(query);
    doubled.append("next", query.get("next") ?? "");
    expect((await start(doubled)).status).toBe(400);
    const wrongApp = new URLSearchParams(query);
    wrongApp.set("app", "unsupported");
    expect((await start(wrongApp)).status).toBe(400);
    const elsewhere = await SELF.fetch(
      `https://stride.sharpen.here/auth/native/start?${query}`,
      { redirect: "manual" },
    );
    expect(new URL(elsewhere.headers.get("Location") ?? "").origin).toBe(
      origin,
    );
    expect(elsewhere.headers.has("Set-Cookie")).toBe(false);
    expect(
      (
        await visit(`/auth/native/start?${query}`, {
          headers: { "Sec-Fetch-Dest": "iframe" },
        })
      ).status,
    ).toBe(400);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("refuses a callback that comes after the sign-in has expired and seals nothing", async () => {
    const sheet = await startSheet("stride", { via: "/auth/discord" });
    const start = await visit(sheet.result.headers.get("Location") ?? "", {
      headers: { Cookie: sheetJar(sheet) },
    });
    const state = params(start).get("state");
    fakeDiscord(outbound, { id: "100000000000000041", username: "Late" });
    const held = jar(sheetJar(sheet), start);
    const callback = await visit(
      `/auth/callback/discord?code=c&state=${state}`,
      { headers: { Cookie: held } },
    );
    vi.setSystemTime(Date.now() + 11 * 60_000);
    const finish = await visit(callback.headers.get("Location") ?? "", {
      headers: { Cookie: jar(held, callback), ...NAVIGATION },
    });
    expect(finish.status).toBe(400);
    expect(finish.headers.get("Location")).toBeNull();
    // The browser was never given the sheet's session.
    expect(jar(held, callback, finish)).not.toContain(SESSION_COOKIE);
    expect(await finish.text()).not.toMatch(/native\/callback/);
  });

  /** A sheet that has gone to Discord and come back to the library's callback. */
  async function atCallback(extra = "", tokenless = false) {
    const sheet = await startSheet("stride", { via: "/auth/discord" });
    const start = await visit(sheet.result.headers.get("Location") ?? "", {
      headers: { Cookie: sheetJar(sheet) },
    });
    const state = params(start).get("state");
    fakeDiscord(outbound, { id: userId, username: "Test skater" });
    if (tokenless)
      outbound.mockResolvedValueOnce(Response.json({ access_token: null }));
    const held = jar(sheetJar(sheet), start);
    const callback = await visit(
      `/auth/callback/discord?code=c&state=${state}${extra}`,
      { headers: { Cookie: held } },
    );
    return { sheet, held: jar(held, callback), callback };
  }
  const finishWith = (callback: Response, held: string, headers: Fields = {}) =>
    visit(callback.headers.get("Location") ?? "", {
      headers: { Cookie: held, ...NAVIGATION, ...headers },
    });
  const sealedCode = (response: Response) =>
    new URL(response.headers.get("Location") ?? "/", origin).searchParams.has(
      "code",
    );

  it("does not finish from a prefetched or embedded load and leaves the sign-in to the real one", async () => {
    const { held, callback } = await atCallback();
    for (const headers of [
      { "Sec-Purpose": "prefetch" },
      { "Sec-Fetch-Dest": "iframe" },
    ] as Fields[]) {
      const response = await finishWith(callback, held, headers);
      expect(response.status).toBe(400);
      expect(response.headers.get("Location")).toBeNull();
    }
    expect(
      await count('"verification" WHERE identifier LIKE ?', "native%"),
    ).toBe(0);
    const finish = await finishWith(callback, held);
    expect(finish.status).toBe(302);
    expect(sealedCode(finish)).toBe(true);
  });

  it("does not finish from a doubled sign-in cookie", async () => {
    const { held, callback } = await atCallback();
    const doubled = `${held}; ${held.split("; ").find((c) => c.startsWith("__Host-sharpen_native")) ?? "__Host-sharpen_native=x"}`;
    const finish = await finishWith(callback, doubled);
    expect(sealedCode(finish)).toBe(false);
  });

  it("seals nothing from a callback with repeated or competing parameters", async () => {
    for (const extra of [
      "&state=other",
      "&code=other",
      "&error=access_denied",
    ]) {
      const { held, callback } = await atCallback(extra);
      const finish = await finishWith(callback, held);
      expect(sealedCode(finish), extra).toBe(false);
    }
  });

  it("ends in a failure for the app when Discord's token has no access token", async () => {
    expectLogs(
      "2030-01-01T12:00:00.000Z ERROR [Better Auth]: Failed to validate authorization code",
    );
    const { held, callback } = await atCallback("", true);
    const finish = await finishWith(callback, held);
    const url = new URL(finish.headers.get("Location") ?? "");
    expect(url.origin).toBe("https://stride.sharpen.here");
    expect(url.searchParams.get("error")).toBe("failed");
    expect(url.searchParams.has("code")).toBe(false);
    expect(outbound).toHaveBeenCalledTimes(1);
  });

  it("returns cancellations and failures only to the requesting app, leaving no session", async () => {
    for (const error of ["access_denied", "server_error"]) {
      const sheet = await startSheet("rally", { via: "/auth/discord" });
      const { finish, cookie } = await discordInSheet(sheet, {
        id: userId,
        error,
      });
      const url = new URL(finish.headers.get("Location") ?? "");
      expect(url.origin).toBe("https://rally.sharpen.here");
      expect(url.searchParams.get("state")).toBe(sheet.state);
      expect(url.searchParams.get("error")).toBe(
        error === "access_denied" ? "cancelled" : "failed",
      );
      expect(url.searchParams.has("code")).toBe(false);
      expect(cookie).not.toContain(SESSION_COOKIE);
      expect(cookie).not.toContain("sharpen_native");
    }
  });
});

describe("an app that must be updated first", () => {
  it("leaves its sign-in code unused and sets no cookie", async () => {
    const { fields } = await approve();
    let oldest: number | null = 2;
    vi.doMock("../src/core/oldest-build", () => ({
      oldestBuild: async () => oldest,
    }));
    vi.resetModules();
    const { default: worker } = await import("../src/index");
    const refused = await worker.fetch(
      new Request(`${origin}/auth/native/exchange`, {
        method: "POST",
        body: new URLSearchParams(fields).toString(),
        headers: {
          "User-Agent":
            "Mozilla/5.0 SharpenBuild/1 SharpenNative/1 Android Stride direct",
          "Content-Type": "application/x-www-form-urlencoded",
        },
      }),
      bindings,
      createExecutionContext(),
    );
    expect(refused.headers.get("Refresh")).toBe(
      "0;url=https://stride.sharpen.here/",
    );
    expect(refused.headers.getSetCookie()).toEqual([]);
    oldest = null;
    const later = await exchange(fields);
    expect(later.status).toBe(303);
    expect(await readSessionFrom(later)).toMatchObject({ id: userId });
  });
});
