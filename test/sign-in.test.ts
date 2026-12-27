import { env, SELF } from "cloudflare:test";
import {
  parseAdditionalUserInput,
  parseAdditionalUserInputFromProviderProfile,
  parseUserInput,
} from "better-auth/db";
import { describe, expect, it, vi } from "vitest";
import { contrast } from "../packages/ui/src/palette";
import { accounts } from "../src/accounts";
import { emblem } from "../src/accounts/art";
import { clubCloth } from "../src/accounts/pages";
import {
  loginSession,
  readCookie,
  revokeSession,
  safeReturnPath,
  signCookie,
  signInDestination,
} from "../src/auth";
import type { Product } from "../src/core/app-names";
import type { Env } from "../src/env";
import { signServer } from "../src/server-link";
import { handoffPage, signInPage } from "../src/web-routes";
import { fakeDiscord } from "./fakes/discord";
import { namespace } from "./helpers";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";

const secret = "test-session-secret-at-least-32-characters";
const origin = "https://sharpen.example";
const auth = origin;
// The library logs these at the fixed test time when an attempt fails.
const logLine = (message: string) =>
  `2030-01-01T12:00:00.000Z ERROR [Better Auth]: ${message}`;
const USER = "100000000000000041";
const session = async () =>
  (await signedIn({ id: USER, name: "Skater" })).cookie;

/** The cookies a browser would hold after these responses, in order. */
const jarOf = (...responses: Response[]) => {
  const jar = new Map<string, string>();
  for (const response of responses)
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      const value = pair.slice(at + 1);
      if (/Max-Age=0/i.test(line) || !value) jar.delete(name);
      else jar.set(name, value);
    }
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
};
const NAVIGATION = {
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
};
const stateOf = (response: Response) =>
  new URL(response.headers.get("Location") ?? "").searchParams.get("state");
/** One address for every request: the sign-in limit is per address, and one person signs in a few times. */
const visit = (input: string | URL, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set("CF-Connecting-IP", "203.0.113.7");
  return SELF.fetch(input, { ...init, headers });
};
const begin = (query: string) =>
  visit(`${origin}/auth/discord?${query}`, { redirect: "manual" });
const one = async <T>(sql: string, ...values: unknown[]) =>
  (await env.ACCOUNTS.prepare(sql)
    .bind(...values)
    .first<T>()) as T;
const count = async (table: string) =>
  (await one<{ n: number }>(`SELECT count(*) AS n FROM "${table}"`)).n;

/** The whole browser sign-in: start, Discord answers, the library's callback, the finish route. */
async function signIn(
  query: string,
  options: {
    navigate?: boolean;
    discord?: Parameters<typeof fakeDiscord>[2];
  } = {},
) {
  const start = await begin(query);
  const calls = fakeDiscord(
    outbound,
    { id: USER, username: "Skater", avatar: "a".repeat(32) },
    options.discord,
  );
  const callback = await visit(
    `${auth}/auth/callback/discord?code=c&state=${stateOf(start)}`,
    { headers: { Cookie: jarOf(start) }, redirect: "manual" },
  );
  const finish = await visit(
    new URL(callback.headers.get("Location") ?? "", auth),
    {
      headers: {
        Cookie: jarOf(start, callback),
        ...(options.navigate ? NAVIGATION : {}),
      },
      redirect: "manual",
    },
  );
  return {
    start,
    callback,
    finish,
    calls,
    cookie: jarOf(start, callback, finish),
  };
}
// The page a cancelled sign-in lands on, carrying the validated destination.
const carried = async (next: string) => {
  const start = await begin(`next=${next}`);
  const callback = await visit(
    `${auth}/auth/callback/discord?error=access_denied&state=${stateOf(start)}`,
    { headers: { Cookie: jarOf(start) }, redirect: "manual" },
  );
  const finish = await visit(
    new URL(callback.headers.get("Location") ?? "", auth),
    { headers: { Cookie: jarOf(start, callback) } },
  );
  return finish.text();
};

// A login cookie signed directly, as a stale or leaked one would be.
const forged = async (next: string, silent = false) =>
  `__Host-sharpen_login=${await signCookie({ silent, next, expires: Date.now() + 600000 }, secret)}`;
const hostileNext = [
  "//evil.example",
  "/\\evil",
  "https://evil.example",
  "/dashboard#x",
];

describe("signed cookie encoding", () => {
  it("accepts exactly the two unpadded fields issued by the signer", async () => {
    const fixture = { expires: Date.now() + 60_000 };
    const token = await signCookie(fixture, secret);
    expect(await readCookie(token, secret)).toEqual(fixture);
    for (const trailing of ["=", ".", ".extra"])
      expect(await readCookie(token + trailing, secret)).toBeNull();
  });
});

describe("Discord sign-in through the library", () => {
  it("first Discord sign-in creates one person, a replayed callback creates nothing, and Discord is asked for identify only", async () => {
    expectLogs(logLine("Failed to parse state"));
    const start = await begin("next=/apps/player");
    const target = new URL(start.headers.get("Location") ?? "");
    expect(target.origin + target.pathname).toBe(
      "https://discord.com/api/oauth2/authorize",
    );
    expect(target.searchParams.get("scope")).toBe("identify");
    expect(target.searchParams.get("prompt")).toBe("none");
    expect(target.searchParams.get("redirect_uri")).toBe(
      "https://auth.sharpen.here/auth/callback/discord".replace(
        "https://auth.sharpen.here",
        auth,
      ),
    );
    const calls = fakeDiscord(outbound, {
      id: "100000000000000041",
      username: "skater",
      avatar: "a".repeat(32),
    });
    const callback = `${auth}/auth/callback/discord?code=c1&state=${target.searchParams.get("state")}`;
    const first = await visit(callback, {
      headers: { Cookie: jarOf(start) },
      redirect: "manual",
    });
    expect(first.headers.get("Location")).toBe("/auth/finish");
    expect(
      calls.calls
        .find((c) => c.url.endsWith("/oauth2/token"))
        ?.body?.get("client_secret"),
    ).toBe("test-only-discord-client-secret");
    const again = await visit(callback, {
      headers: { Cookie: jarOf(start) },
      redirect: "manual",
    });
    expect(again.headers.get("Location")).toMatch(/^\/auth\/finish\?error=/);
    expect(await count("user")).toBe(1);
    expect(await count("session")).toBe(1);
    expect(await one("SELECT discordId, kind, email FROM user")).toEqual({
      discordId: "100000000000000041",
      kind: "person",
      email: "100000000000000041@discord.placeholder.invalid",
    });
  });
  it("a second sign-in finds the same person and adds a session", async () => {
    await signIn("next=/apps");
    await signIn("next=/apps");
    expect(await count("user")).toBe(1);
    expect(await count("account")).toBe(1);
    expect(await count("session")).toBe(2);
  });
  it("finishes a first sign-in an earlier attempt left without its account row, and exactly once", async () => {
    const id = "100000000000000041";
    const now = Date.now();
    await env.ACCOUNTS.prepare(
      'INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt, discordId, kind) VALUES (?, ?, ?, 0, ?, ?, ?, ?)',
    )
      .bind(
        "half",
        "skater",
        `${id}@discord.placeholder.invalid`,
        now,
        now,
        id,
        "person",
      )
      .run();
    expect(await count("account")).toBe(0);
    const done = await signIn("next=/apps");
    expect(done.finish.headers.get("Location")).toBe("/apps");
    expect(await count("user")).toBe(1);
    expect(await count("account")).toBe(1);
    expect(await count("session")).toBe(1);
    expect(
      await one("SELECT userId, providerId, accountId FROM account"),
    ).toEqual({ userId: "half", providerId: "discord", accountId: id });
  });
  it("never links a Discord identity to a person whose Discord ID differs", async () => {
    expectLogs(logLine("unable_to_link_account"));
    const now = Date.now();
    await env.ACCOUNTS.prepare(
      'INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt, discordId, kind) VALUES (?, ?, ?, 0, ?, ?, ?, ?)',
    )
      .bind(
        "other",
        "other",
        "100000000000000041@discord.placeholder.invalid",
        now,
        now,
        "100000000000000099",
        "person",
      )
      .run();
    const done = await signIn("next=/apps");
    expect(done.finish.headers.get("Location")).not.toBe("/handoff");
    expect(await count("account")).toBe(0);
    expect(await count("session")).toBe(0);
    expect(await one("SELECT discordId FROM user")).toEqual({
      discordId: "100000000000000099",
    });
  });
  it("two first sign-ins at once end with one person and one account", async () => {
    await Promise.all([signIn("next=/apps"), signIn("next=/apps")]);
    expect(await count("user")).toBe(1);
    expect(await count("account")).toBe(1);
    await signIn("next=/apps");
    expect(await count("account")).toBe(1);
  });
  it("no request body or profile can set a Discord ID", async () => {
    const { options } = await accounts(env as Env, origin).$context;
    const body = { discordId: "100000000000000099", kind: "person" };
    for (const parse of [
      () => parseUserInput(options, body, "create"),
      () => parseUserInput(options, body, "update"),
      () => parseAdditionalUserInput(options, body),
    ])
      expect(parse).toThrow(/discordId is not allowed/);
    expect(
      parseAdditionalUserInputFromProviderProfile(options, body, "create"),
    ).not.toHaveProperty("discordId");
  });
  it("a silent attempt Discord refuses retries once with consent, and that start asks for it", async () => {
    for (const error of [
      "consent_required",
      "login_required",
      "interaction_required",
    ]) {
      const start = await begin("next=/apps");
      const retry = await visit(
        `${auth}/auth/callback/discord?error=${error}&state=${stateOf(start)}`,
        { headers: { Cookie: jarOf(start) }, redirect: "manual" },
      );
      expect(retry.headers.get("Location"), error).toBe(
        `${auth}/auth/discord?interactive=1&next=${encodeURIComponent("/apps")}`,
      );
    }
    const interactive = await begin("interactive=1&next=%2Fapps");
    const target = new URL(interactive.headers.get("Location") ?? "");
    expect(target.searchParams.get("prompt")).toBe("consent");
    expect(target.searchParams.get("scope")).toBe("identify");
    // An interactive attempt that Discord refuses is not retried.
    const refused = await visit(
      `${auth}/auth/callback/discord?error=consent_required&state=${stateOf(interactive)}`,
      { headers: { Cookie: jarOf(interactive) }, redirect: "manual" },
    );
    expect(refused.headers.get("Location")).toMatch(/^\/auth\/finish\?error=/);
  });
  it("silent retry goes back to My profile whatever the cookie held", async () => {
    for (const next of hostileNext) {
      const response = await visit(
        `${auth}/auth/callback/discord?state=s1&error=login_required`,
        { headers: { Cookie: await forged(next, true) }, redirect: "manual" },
      );
      expect(response.headers.get("Location"), next).toBe(
        `${auth}/auth/discord?interactive=1&next=%2Fgo`,
      );
    }
  });
  it("a denied consent ends on the cancelled page with a way to try again", async () => {
    const start = await begin("next=/apps");
    const callback = await visit(
      `${auth}/auth/callback/discord?error=access_denied&state=${stateOf(start)}`,
      { headers: { Cookie: jarOf(start) }, redirect: "manual" },
    );
    expect(callback.headers.get("Location")).toMatch(
      /^\/auth\/finish\?error=access_denied/,
    );
    const finish = await visit(
      new URL(callback.headers.get("Location") ?? "", auth),
      { headers: { Cookie: jarOf(start, callback) } },
    );
    expect(finish.status).toBe(400);
    expect(await finish.text()).toContain("Discord sign-in cancelled");
    expect(finish.headers.get("Set-Cookie")).toContain(
      "__Host-sharpen_login=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax",
    );
    expect(await count("user")).toBe(0);
  });
  it("a failed token exchange ends on the Discord failure page and signs nobody in", async () => {
    expectLogs(logLine("Failed to validate authorization code"));
    const result = await signIn("next=/apps", { discord: { token: "fail" } });
    expect(result.callback.headers.get("Location")).toMatch(
      /^\/auth\/finish\?error=/,
    );
    expect(result.finish.status).toBe(502);
    expect(result.finish.headers.get("Set-Cookie")).toContain(
      "__Host-sharpen_login=; Path=/; Max-Age=0",
    );
    expect(await count("user")).toBe(0);
    expect(await count("session")).toBe(0);
  });
  it("a callback with no state or a state of another attempt ends on a page, never on /auth/error", async () => {
    expectLogs(logLine("Failed to parse state"), logLine("State not found"));
    for (const query of ["code=c", "code=c&state=unknown"]) {
      const callback = await visit(`${auth}/auth/callback/discord?${query}`, {
        redirect: "manual",
      });
      expect(callback.headers.get("Location"), query).toMatch(
        /^\/auth\/finish\?error=/,
      );
    }
    const finish = await visit(`${auth}/auth/finish?error=state_mismatch`);
    expect(finish.status).toBe(400);
    expect(await finish.text()).toContain("Sign in again");
    expect(
      (await visit(`${auth}/auth/error`, { redirect: "manual" })).status,
    ).toBe(404);
  });
  it("finish with no login cookie is an expired attempt, even for a signed-in browser", async () => {
    const response = await visit(`${auth}/auth/finish`, {
      headers: { Cookie: await session() },
      redirect: "manual",
    });
    expect(response.status).toBe(400);
  });
  it("sign-in returns through the handoff to the checked destination", async () => {
    const { finish, cookie } = await signIn("next=/apps/player", {
      navigate: true,
    });
    expect(finish.status).toBe(302);
    expect(finish.headers.get("Location")).toBe("/auth/continue");
    const headers = finish.headers.getSetCookie();
    expect(
      headers.find((c) => c.startsWith("__Host-sharpen_handoff=")),
    ).toMatch(/; Path=\/; Max-Age=30; Secure; HttpOnly; SameSite=Lax$/);
    expect(
      headers.find((c) => c.startsWith("__Host-sharpen_login=")),
    ).toContain("Max-Age=0");
    const app = await visit(`${auth}/auth/continue`, {
      headers: { Cookie: cookie, ...NAVIGATION },
      redirect: "manual",
    });
    expect(app.status).toBe(302);
    expect(app.headers.get("Location")).toBe("/apps/player");
  });
  it("the handoff opts in to a page transition only when it leaves this origin", async () => {
    const page = (next: string) =>
      handoffPage(
        { name: "Kim Lee", number: "" },
        next,
        "https://auth.sharpen.here",
      ).text();
    expect(await page("/apps/player")).toContain("/entry/steps.css");
    expect(await page("/signin")).not.toContain("/entry/steps.css");
  });
  it("the handoff leaves no empty back for a person without a number", async () => {
    const page = (number = "") =>
      handoffPage(
        { name: "Shoresy", number },
        "/apps/player",
        "https://auth.sharpen.here",
      ).text();
    expect(await page()).toContain("twill-mark");
    expect(await page("69")).not.toContain("twill-mark");
  });
  it("a request that is not a page navigation goes straight to the destination", async () => {
    const { finish } = await signIn("next=%2Fapps%3Fx%3D1");
    expect(finish.status).toBe(302);
    expect(finish.headers.get("Location")).toBe("/apps?x=1");
    expect(finish.headers.get("Cache-Control")).toBe("private, no-store");
    expect(finish.headers.getSetCookie().join("\n")).not.toContain(
      "sharpen_handoff",
    );
  });
  it("hostile return addresses never leave the product", async () => {
    for (const next of hostileNext) {
      const { finish } = await signIn(`next=${encodeURIComponent(next)}`);
      expect(finish.headers.get("Location"), next).toBe("/go");
    }
  });
  it("re-validates a forged login cookie at the finish", async () => {
    const { callback, start } = await signIn("next=/apps");
    const cookie = `${jarOf(start, callback).replace(/__Host-sharpen_login=[^;]*/, "")}; ${await forged("//evil.example")}`;
    const finish = await visit(`${auth}/auth/finish`, {
      headers: { Cookie: cookie },
      redirect: "manual",
    });
    expect(finish.headers.get("Location")).toBe("/go");
  });
  it("OAuth runs only on the auth host and the old callback is gone", async () => {
    for (const path of [
      "/auth/discord?next=/apps",
      "/auth/callback/discord?code=x&state=y",
      "/auth/finish",
    ])
      expect(
        (
          await visit(`https://stride.sharpen.here${path}`, {
            redirect: "manual",
          })
        ).status,
        path,
      ).toBe(302);
    expect(
      (await visit(`${auth}/auth/callback`, { redirect: "manual" })).status,
    ).toBe(404);
  });
});

describe("return destination", () => {
  it("keeps in-app paths", () => {
    for (const path of [
      "/profile",
      "/apps",
      "/apps?from=app",
      "/dashboard",
      "/events/abc_1?guild=100000000000000001",
    ])
      expect(safeReturnPath(path)).toBe(path);
  });
  it("falls back to My profile for anything else", () => {
    const hostile = [
      undefined,
      null,
      42,
      "",
      "profile",
      "//evil.example",
      "///evil.example/apps",
      "/\\evil.example",
      "\\\\evil.example",
      "\\/evil.example",
      "https://evil.example",
      "javascript:alert(1)",
      "http:/evil.example",
      "/dashboard#x",
      "/dashboard\r\nSet-Cookie: a=b",
      "/dashboard\nx",
      "/dashboard\tx",
      "/dashboard\u0000",
      "/dashboard\u007f",
      "/dashboard ",
      "/dashboard?a=é",
      "/dashboard?a=b c",
      " /dashboard",
      "/dashboard\\x",
      "/unknown",
      "/profile/../../evil",
      "/%2f%2fevil.example",
      "/%5cevil.example",
      "/apps%0d%0aX:y",
      `/dashboard?${"a".repeat(300)}`,
      "https://rally.sharpen.here/x",
      "//home.sharpen.here/x",
      "https://sharpen.here.evil.example/",
      "/%2F%2Fevil.example",
      "/\tevil",
      "/apps/gameday/..%2F..%2F/evil",
      "//user@sharpen.here/x",
      "/@evil.example",
    ];
    for (const value of hostile)
      expect(safeReturnPath(value), String(value)).toBe("/go");
  });
  it("rejects encoded variants at the start of the flow", async () => {
    for (const next of [
      "%2F%2Fevil.example",
      "%5Cevil.example",
      "https%3A%2F%2Fevil.example",
      "%2Fdashboard%0D%0Ax",
      "%2Fdashboard%23x",
    ])
      expect(await carried(next), next).toContain(
        'href="/auth/discord?next=%2Fgo"',
      );
  });
  it("refuses activity parameters and sends / to My profile", () => {
    expect(safeReturnPath("/profile?frame_id=1")).toBe("/go");
    expect(safeReturnPath("/apps?a=1&frame_id=1")).toBe("/go");
    expect(safeReturnPath("/")).toBe("/go");
    expect(safeReturnPath("/?a=1")).toBe("/go?a=1");
    for (const value of [
      "/./profile",
      "/PROFILE",
      "/profile/",
      "/..;/x",
      "/profile@evil.example",
      "/%252F%252Fevil",
      "/auth/discord?next=/x",
      "/api/session",
      "/signin",
    ])
      expect(safeReturnPath(value), value).toBe("/go");
  });
  it("passes a valid destination through", async () => {
    expect(await carried(encodeURIComponent("/apps"))).toContain(
      'href="/auth/discord?next=%2Fapps"',
    );
  });
});

describe("sign-in screen", () => {
  it.each<[string, Product, string]>([
    ["/apps/player", "player", "Stride"],
    ["/apps/gameday", "gameday", "Rally"],
    ["/apps/sharpening", "sharpening", "Grind"],
    ["/dashboard", "dashboard", "Front Office"],
  ])("uses the app identity for sign-in to %s", async (path, app, name) => {
    const response = await visit(
      `https://auth.sharpen.here/?next=${encodeURIComponent(path)}`,
    );
    const html = await response.text();
    expect(html).toContain(
      `<h1 class="auth-big"><span>Sign in</span> <span>to ${name}</span></h1>`,
    );
    expect(html).toContain('class="site-lockup"');
    expect(html).toContain(
      '<svg viewBox="0 0 16 16" width="30" height="30" aria-hidden="true">',
    );
    expect(html).toContain(`data-app="${app}"`);
    expect(html).toContain(
      `href="/auth/discord?next=${encodeURIComponent(path)}"`,
    );
    expect(html).toContain(emblem({ app }));
    expect(html).not.toContain("sweater.svg");
    expect(html.match(/<script[^>]*>/g)).toEqual([
      '<script defer src="/entry/sign-in.js">',
      '<script defer src="/entry/theme.js">',
    ]);
  });

  it("wears the server's own colours until a theme is chosen", async () => {
    const pair = { primary: "#16345a", secondary: "#8fd3ff" };
    const server = {
      name: "Lakeside",
      icon: null,
      jersey: {
        jerseyColors: { home: pair, away: pair },
        expectedSide: "home" as const,
      },
    };
    const page = (theme: "app" | "lime") =>
      signInPage("/apps/player", server, origin, theme).text();
    const own = await page("app");
    expect(own).toContain(".auth{--cloth:#16345a;");
    expect(own).toContain('<b class="entry-crest" aria-hidden="true">L</b>');
    // A chosen theme wins. The club's cloth is there only for trying "App color" on.
    const chosen = await page("lime");
    expect(chosen).toContain('data-theme="lime"');
    expect(
      [...chosen.matchAll(/([^{}]*)\{[^{}]*--cloth:/g)].map(([, at]) =>
        at?.trim(),
      ),
    ).toEqual([':root[data-theme="app"] .auth']);
  });

  it.each([
    ["#000000", "#ffffff"],
    ["#ffffff", "#000000"],
    ["#f4581c", "#000000"],
    ["#ffb81c", "#003087"],
    ["#c8102e", "#c8102e"],
    ["#808080", "#8a8a8a"],
  ])(
    "keeps the words readable on a %s and %s sweater",
    (primary, secondary) => {
      const colour = Object.fromEntries(
        clubCloth({ primary, secondary })
          .split(";")
          .map((rule) => rule.slice(2).split(":")),
      );
      const long = (value: string) =>
        value.length === 4 ? value.replace(/[^#]/g, "$&$&") : value;
      const between = (a: string, b: string) =>
        contrast(long(colour[a]), long(colour[b]));
      expect(between("ink", "cloth")).toBeGreaterThanOrEqual(4.5);
      expect(between("bar-ink", "yoke")).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("offers the primary action alone, then the legal links", async () => {
    const response = await visit(`${origin}/signin`);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('<h1 class="auth-big"><span>Sign in</span></h1>');
    expect(html).not.toContain("Sign in to Sharpen");
    const links = [
      // The header's lockup is checked with the header.
      ...html
        .replace(/<a class="site-lockup"[\s\S]*?<\/a>/, "")
        .matchAll(
          /<a [^>]*href="([^"]+)"[^>]*>(?:<svg[\s\S]*?<\/svg>)?([^<]+)</g,
        ),
    ].map((match) => [match[2], match[1]]);
    expect(links).toEqual([
      ["Skip to content", "#main"],
      ["Continue with Discord", "/auth/discord?next=%2Fgo"],
      ["Guides", "/docs"],
      ["Rinks", "/rinks"],
      ["Get the app", "/docs/start/apps"],
      ["Terms", "/terms"],
      ["Privacy", "/privacy"],
      ["support@sharpen.here", "mailto:support@sharpen.here"],
    ]);
  });
  it("leaves Get the app out inside the app", async () => {
    const response = await visit(`${origin}/signin`, {
      headers: { "User-Agent": "Mozilla/5.0 SharpenNative/1 iOS Stride" },
    });
    expect(await response.text()).not.toContain("/docs/start/apps");
  });
  it("is not stored or framed", async () => {
    const response = await visit(`${origin}/signin`);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'none'",
    );
    const root = await visit(`${origin}/`);
    expect(root.headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'none'",
    );
    const activity = await visit(`${origin}/?frame_id=1`);
    expect(activity.headers.get("Content-Security-Policy")).toContain(
      "https://discord.com",
    );
  });
  it("keeps the sign-in screen at /signin, not at the root", async () => {
    const root = await (await visit(`${origin}/`)).text();
    expect(root).not.toContain(
      '<h1 class="auth-big"><span>Sign in</span></h1>',
    );
    expect(await (await visit(`${origin}/signin`)).text()).toContain(
      '<h1 class="auth-big"><span>Sign in</span></h1>',
    );
  });
  it("returns to the requested in-app URL", async () => {
    const html = await (
      await visit(`${origin}/signin?next=${encodeURIComponent("/hollows")}`)
    ).text();
    expect(html).toContain('href="/auth/discord?next=%2Fhollows"');
  });
  it("ignores a hostile destination", async () => {
    const html = await (
      await visit(
        `${origin}/signin?next=${encodeURIComponent("//evil.example")}`,
      )
    ).text();
    expect(html).toContain('href="/auth/discord?next=%2Fgo"');
    expect(html).not.toContain("evil.example");
  });
  it("keeps the same layout for the recovery state", async () => {
    const recovery = await visit(`${origin}/auth/finish`);
    expect(recovery.status).toBe(400);
    const html = await recovery.text();
    expect(html).toContain("Sign in again");
    expect(html).toMatch(/href="[^"]*\/signin[^"]*"/);
  });
  it("keeps the same layout for the cancelled state", async () => {
    const html = await carried("%2Fapps");
    expect(html).toContain("Discord sign-in cancelled");
    expect(html).toMatch(
      /href="\/auth\/discord\?next=%2Fapps"><svg[\s\S]*?<\/svg>Try again/,
    );
    expect(html).toContain("button--discord");
  });
});

describe("signed-in visitors", () => {
  it("follow explicit sign-in links straight to their destination", async () => {
    const headers = { Cookie: await session() };
    for (const [path, target] of [
      ["/signin", "/go"],
      ["/signin?next=%2Fapps", "/apps"],
      ["/signin?next=%2F", "/go"],
      ["/signin?next=%2F%2Fevil.example", "/go"],
      ["/signin?next=%2Fprofile%3Fframe_id%3D1", "/go"],
    ]) {
      const response = await visit(`${origin}${path}`, {
        headers,
        redirect: "manual",
      });
      expect(response.status, path).toBe(302);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      const location = new URL(response.headers.get("Location") ?? "");
      expect(location.pathname + location.search, path).toBe(target);
    }
  });
  it("see the sign-in screen once the session is revoked, even if this isolate cached it", async () => {
    const headers = { Cookie: await session() };
    const request = new Request(`${origin}/api/session`, { headers });
    const signed = await loginSession(request, env as unknown as Env);
    expect(signed).not.toBeNull();
    await revokeSession(
      signed as NonNullable<typeof signed>,
      request,
      env as unknown as Env,
    );
    const response = await visit(`${origin}/signin`, {
      headers,
      redirect: "manual",
    });
    expect(response.status).toBe(200);
  });
  it("keep direct access to the dashboard pages", async () => {
    const headers = { Cookie: await session() };
    for (const path of ["/dashboard", "/profile"]) {
      const response = await visit(`${origin}${path}`, {
        headers,
        redirect: "manual",
      });
      expect(response.status, path).toBe(200);
    }
  });
  it("leave the Discord activity root to the app", async () => {
    const response = await visit(`${origin}/?frame_id=1`, {
      redirect: "manual",
    });
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain(
      '<h1 class="auth-big"><span>Sign in</span></h1>',
    );
  });
});

describe("a server named by the link", () => {
  const guild = "100000000000000555";
  const hostileGuilds = [
    "abc",
    "1234",
    "1".repeat(21),
    `${guild}%0d%0a`,
    `${guild}%20`,
    "-1",
    "1e17",
    "0x1000000000000000",
    "%EF%BC%91".repeat(18),
    "'%20or%201=1",
    "<script>",
  ];
  it("is kept by safeReturnPath only as one snowflake", () => {
    expect(safeReturnPath(`/profile?guild=${guild}`)).toBe(
      `/profile?guild=${guild}`,
    );
    expect(safeReturnPath(`/?guild=${guild}`)).toBe(`/go?guild=${guild}`);
    for (const value of hostileGuilds)
      expect(safeReturnPath(`/dashboard?guild=${value}`), value).toBe("/go");
    expect(safeReturnPath(`/apps?guild=${guild}&guild=${guild}`)).toBe("/go");
    expect(safeReturnPath("/apps?guild=")).toBe("/go");
  });
  it("travels with next through the login cookie and the callback", async () => {
    const { finish } = await signIn(
      `next=${encodeURIComponent(`/apps?guild=${guild}`)}`,
    );
    expect(finish.headers.get("Location")).toBe(`/apps?guild=${guild}`);
  });
  it("is added to the destination by /auth/discord and ignored when hostile", async () => {
    for (const [query, expected] of [
      [`guild=${guild}`, `/go?guild=${guild}`],
      [`guild=${guild}&next=%2Fdashboard`, `/dashboard?guild=${guild}`],
      ["guild=evil&next=%2Fdashboard", "/dashboard"],
      [`next=%2Fapps%3Fguild%3D${guild}`, `/apps?guild=${guild}`],
    ] as const) {
      const { finish } = await signIn(query);
      expect(finish.headers.get("Location"), query).toBe(expected);
    }
  });
  it("re-validates a forged login cookie at the finish", async () => {
    const { callback, start } = await signIn("next=/apps");
    const held = jarOf(start, callback).replace(
      /__Host-sharpen_login=[^;]*/,
      "",
    );
    for (const value of hostileGuilds) {
      const response = await visit(`${auth}/auth/finish`, {
        headers: {
          Cookie: `${held}; ${await forged(`/profile?guild=${value}`)}`,
        },
        redirect: "manual",
      });
      expect(response.headers.get("Location"), value).toBe("/go");
    }
  });
  it("is carried by every button of the sign-in screen without naming the server", async () => {
    for (const path of [
      `/signin?guild=${guild}`,
      `/?guild=${guild}`,
      `/signin?next=${encodeURIComponent(`/profile?guild=${guild}`)}`,
    ]) {
      const html = await (await visit(`${origin}${path}`)).text();
      const next = (target: string) =>
        encodeURIComponent(`${target}?guild=${guild}`);
      expect(html, path).toContain(
        `href="/auth/discord?next=${next(path.includes("next=") ? "/profile" : "/go")}"`,
      );
      expect(html, path).not.toContain("Open ");
    }
  });
  it("reveals nothing about the server before sign-in", async () => {
    outbound.mockImplementation(async () => {
      throw new Error("Unexpected network request");
    });
    const html = await (await visit(`${origin}/signin?guild=${guild}`)).text();
    expect(outbound).not.toHaveBeenCalled();
    expect(html).not.toContain("guild-icons");
    expect(html).toContain('<h1 class="auth-big"><span>Sign in</span></h1>');
    const plain = await (await visit(`${origin}/signin`)).text();
    expect(
      html
        .replaceAll(guild, "")
        .replaceAll(encodeURIComponent(`?guild=`), "")
        .replaceAll("?guild=", ""),
    ).toBe(plain.replaceAll(encodeURIComponent(`?guild=`), ""));
  });
  it("ignores a hostile guild on the sign-in screen", async () => {
    for (const value of hostileGuilds) {
      const html = await (
        await visit(`${origin}/signin?guild=${value}`)
      ).text();
      expect(html, value).toContain('href="/auth/discord?next=%2Fgo"');
    }
  });
  it("sends a signed-in visitor to the server, and refuses a hostile one", async () => {
    const headers = { Cookie: await session() };
    for (const [path, target] of [
      [`/signin?guild=${guild}`, `/go?guild=${guild}`],
      [`/?guild=${guild}`, `/go?guild=${guild}`],
      [`/signin?next=%2Fapps&guild=${guild}`, `/apps?guild=${guild}`],
      ["/?guild=evil", "/go"],
    ]) {
      const response = await visit(`${origin}${path}`, {
        headers,
        redirect: "manual",
      });
      const location = new URL(response.headers.get("Location") ?? "");
      expect(location.pathname + location.search, path).toBe(target);
    }
  });
});

describe("the server named by a signed link", () => {
  const guild = "100000000000000555";
  const other = "100000000000000556";
  const unknown = "100000000000000557";
  const icon = "a".repeat(32);
  const sig = signServer(secret, guild);
  const sigOther = signServer(secret, other);
  const sigUnknown = signServer(secret, unknown);
  const page = async (query: string) => {
    const response = await visit(`${origin}/signin?${query}`);
    return {
      status: response.status,
      type: response.headers.get("Content-Type"),
      cache: response.headers.get("Cache-Control"),
      html: await response.text(),
    };
  };
  // The hrefs echo the query; only the server and signature the person sent may differ.
  const plain = (html: string, id: string) =>
    html
      .replaceAll(id, "ID")
      .replace(/%26sig%3D[A-Za-z0-9_-]*/g, "")
      .replace(/&(?:amp|#38);sig=[A-Za-z0-9_-]*/g, "");
  const brand = async (id: string, name: string, picture: string | null) => {
    await namespace().getByName(id).bootstrap(id, { name, icon: picture });
  };

  it("shows the server's name and icon under the heading when the signature verifies", async () => {
    await brand(guild, "Harbor Skate Club", icon);
    const { status, html } = await page(`guild=${guild}&sig=${sig}`);
    expect(status).toBe(200);
    expect(html).toContain(
      `<div class="entry-server"><img src="/guild-icons/${guild}/${icon}.png" width="20" height="20" alt=""><span>Harbor Skate Club</span></div>`,
    );
    // No call to Discord for it, and `/` shows it too.
    expect(outbound).not.toHaveBeenCalled();
    const root = await (
      await visit(`${origin}/?guild=${guild}&sig=${sig}`)
    ).text();
    expect(root).toContain("Harbor Skate Club");
  });
  it("shows the name alone when the server has no icon", async () => {
    await brand(guild, "Harbor Skate Club", null);
    const { html } = await page(`guild=${guild}&sig=${sig}`);
    expect(html).toContain(
      '<div class="entry-server"><b class="entry-crest" aria-hidden="true">H</b><span>Harbor Skate Club</span></div>',
    );
    expect(html).not.toContain("/guild-icons/");
  });
  it("escapes the name, and keeps no markup characters in it", async () => {
    await brand(guild, `<img src=x onerror=alert(1)> "&'`, null);
    const { html } = await page(`guild=${guild}&sig=${sig}`);
    expect(html).not.toContain("<img src=x");
    expect(html).toContain(
      "<span>img src x onerror alert(1) &#38;&#39;</span>",
    );
  });
  it("shows a name that read as a link only as plain words", async () => {
    await brand(guild, "evil.lol", null);
    const { html } = await page(`guild=${guild}&sig=${sig}`);
    expect(html).toContain("<span>evil lol</span>");
    await brand(other, "evil.com", null);
    expect((await page(`guild=${other}&sig=${sigOther}`)).html).not.toContain(
      "entry-server",
    );
  });
  it("shows an icon only as a same-origin path made from a hash", async () => {
    await brand(guild, "Harbor Skate Club", icon);
    const { html } = await page(`guild=${guild}&sig=${sig}`);
    expect(html.match(/<img src="([^"]*)" width="20"/)?.[1]).toMatch(
      /^\/guild-icons\/\d{15,25}\/(?:a_)?[a-f\d]{32}\.png$/,
    );
    const { signInPage } = await import("../src/web-routes");
    for (const bad of [
      "https://evil.example/a.png",
      `/guild-icons/${guild}/../../x.png`,
      `//evil.example/guild-icons/${guild}/${icon}.png`,
    ])
      expect(
        await signInPage("/profile", { name: "Harbor", icon: bad }).text(),
        bad,
      ).not.toContain(`<img src="${bad}`);
  });
  it("gives a response identical to the page with no server for anything but a valid signature", async () => {
    await brand(guild, "Harbor Skate Club", icon);
    const none = await page(`guild=${unknown}`);
    const cases: [string, string][] = [
      ["missing", `guild=${guild}`],
      ["wrong", `guild=${guild}&sig=${"A".repeat(22)}`],
      ["truncated", `guild=${guild}&sig=${sig.slice(0, 21)}`],
      ["too long", `guild=${guild}&sig=${sig}A`],
      ["another server's", `guild=${guild}&sig=${sigOther}`],
      ["empty", `guild=${guild}&sig=`],
      ["with no server", `sig=${sig}`],
    ];
    for (const [label, query] of cases) {
      const result = await page(query);
      expect(result.html, label).not.toContain("Harbor Skate Club");
      expect(result.html, label).not.toContain("entry-server");
      expect(result.status, label).toBe(none.status);
      expect(result.type, label).toBe(none.type);
      expect(result.cache, label).toBe(none.cache);
      if (label !== "with no server")
        expect(plain(result.html, guild), label).toBe(
          plain(none.html, unknown),
        );
    }
    // A signed link to a server we have no record of is the same page too.
    const missing = await page(`guild=${unknown}&sig=${sigUnknown}`);
    expect(missing.status).toBe(none.status);
    expect(plain(missing.html, unknown)).toBe(plain(none.html, unknown));
    expect(missing.html).not.toContain("entry-server");
  });
  it("does not accept a signature made for another server", async () => {
    await brand(other, "Other Club", null);
    const { html } = await page(`guild=${other}&sig=${sig}`);
    expect(html).not.toContain("Other Club");
    expect((await page(`guild=${other}&sig=${sigOther}`)).html).toContain(
      "Other Club",
    );
  });
  it("looks nothing up before the signature verifies", async () => {
    const lookup = vi.spyOn(env.WORKSHOPS, "getByName");
    try {
      for (const query of [
        `guild=${guild}`,
        `guild=${guild}&sig=${"A".repeat(22)}`,
        `guild=${guild}&sig=${sigOther}`,
        `guild=${guild}&sig=short`,
      ])
        await page(query);
      expect(lookup).not.toHaveBeenCalled();
      await page(`guild=${guild}&sig=${sig}`);
      expect(lookup).toHaveBeenCalledWith(guild);
    } finally {
      lookup.mockRestore();
    }
  });
  it("keeps the pair only as one snowflake and one signature, with nothing else", () => {
    expect(safeReturnPath(`/apps?guild=${guild}&sig=${sig}`)).toBe(
      `/apps?guild=${guild}&sig=${sig}`,
    );
    expect(safeReturnPath(`/?guild=${guild}&sig=${sig}`)).toBe(
      `/go?guild=${guild}&sig=${sig}`,
    );
    for (const query of [
      `sig=${sig}`,
      `guild=${guild}&sig=`,
      `guild=${guild}&sig=${sig.slice(1)}`,
      `guild=${guild}&sig=${sig}A`,
      `guild=${guild}&sig=${sig.slice(1)}!`,
      `guild=${guild}&sig=${sig.slice(1)}%20`,
      `guild=${guild}&sig=${sig}&sig=${sig}`,
      `guild=${guild}&%73ig=${sig}&sig=${sig}`,
    ])
      expect(safeReturnPath(`/apps?${query}`), query).toBe("/go");
  });
  it("travels from the link through sign-in to the callback, and again after a retry", async () => {
    const destination = `/apps?guild=${guild}&sig=${sig}`;
    const done = await signIn(`next=${encodeURIComponent(destination)}`);
    expect(done.finish.headers.get("Location")).toBe(destination);
    const through = await signIn(`guild=${guild}&sig=${sig}`);
    expect(through.finish.headers.get("Location")).toBe(
      `/go?guild=${guild}&sig=${sig}`,
    );
    const retry = await visit(
      `${auth}/auth/callback/discord?state=s1&error=consent_required`,
      {
        headers: { Cookie: await forged(destination, true) },
        redirect: "manual",
      },
    );
    expect(retry.headers.get("Location")).toBe(
      `${origin}/auth/discord?interactive=1&next=${encodeURIComponent(destination)}`,
    );
  });
  it("rides every button of the sign-in screen and every failure page", async () => {
    expectLogs(logLine("Failed to validate authorization code"));
    const encoded = (target: string) =>
      encodeURIComponent(`${target}?guild=${guild}&sig=${sig}`);
    const buttons = (html: string, target = "/go") =>
      expect(html).toContain(`href="/auth/discord?next=${encoded(target)}"`);
    buttons((await page(`guild=${guild}&sig=${sig}`)).html);
    // A cancelled sign-in lands on the page that carries the destination.
    buttons(
      await carried(encodeURIComponent(`/profile?guild=${guild}&sig=${sig}`)),
      "/profile",
    );
    const failed = await signIn(
      `next=${encodeURIComponent(`/profile?guild=${guild}&sig=${sig}`)}`,
      { discord: { token: "fail" } },
    );
    expect(failed.finish.status).toBe(502);
    buttons(await failed.finish.text(), "/profile");
  });
  it("keeps a destination that fits with the server, and opens the server on My profile beyond it", () => {
    const params = (next: string) => new URLSearchParams({ next, guild, sig });
    const fits = `/games/g1?q=${"a!".repeat(40)}`;
    const kept = signInDestination(params(fits));
    expect(kept.startsWith("/games/g1?")).toBe(true);
    expect(kept).toContain(`guild=${guild}`);
    expect(kept).toContain(`sig=${sig}`);
    expect(safeReturnPath(kept)).toBe(kept);
    // Re-serialising turns each "!" into "%21": 290 characters become more than 300 once the server is added.
    const tooLong = `/games/g1?q=${"a!".repeat(138)}`;
    expect(tooLong.length).toBeLessThanOrEqual(300);
    expect(signInDestination(params(tooLong))).toBe(
      `/go?guild=${guild}&sig=${sig}`,
    );
  });
  it("does not give a label's own destination a server", () => {
    expect(
      signInDestination(
        new URLSearchParams({ next: "/s/0123456789AB", guild, sig }),
      ),
    ).toBe("/s/0123456789AB");
  });
  it("sends a destination with an empty server to My profile, as with any malformed one", () => {
    // The whole destination goes to My profile, as for any other malformed one.
    expect(safeReturnPath("/games/g1?guild=")).toBe("/go");
  });
});

describe("the sign-in rate limit", () => {
  it("lets ten Discord starts from one address through in ten seconds", async () => {
    for (let n = 0; n < 10; n++) {
      const response = await begin("next=%2Fprofile");
      expect(response.status, `start ${n + 1}`).toBe(302);
      expect(new URL(response.headers.get("Location") ?? "").host).toBe(
        "discord.com",
      );
    }
  });
  it("keeps the password sign-in rule at five a window of five minutes", async () => {
    const rules =
      accounts(env as Env, origin).options.rateLimit?.customRules ?? {};
    expect(rules["/sign-in/username"]).toEqual({ window: 300, max: 5 });
    expect(rules["/sign-in/social"]).toEqual({ window: 60, max: 30 });
    expect(rules["/callback/discord"]).toEqual({ window: 60, max: 30 });
    expect(rules["/callback/apple"]).toEqual({ window: 60, max: 30 });
    expect(rules["/callback/google"]).toEqual({ window: 60, max: 30 });
  });
});
