import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { signCookie } from "../src/auth";
import {
  type HostRole,
  OAUTH_START,
  oauthStartHost,
  startHostFor,
} from "../src/hosts";
import { signServer } from "../src/server-link";
import { sessionCookie } from "./helpers";
import { outbound } from "./setup";

const secret = "test-session-secret-at-least-32-characters";
const HOSTS = [
  "sharpen.here",
  "go.sharpen.here",
  "auth.sharpen.here",
  "home.sharpen.here",
  "admin.sharpen.here",
  "gameday.sharpen.here",
  "player.sharpen.here",
  "sharpening.sharpen.here",
  "docs.sharpen.here",
];
const at = (host: string, path: string) => `https://${host}${path}`;
const USER = "100000000000000041";
const discordOk = () =>
  outbound.mockImplementation(async (input) =>
    String(input).endsWith("/oauth2/token")
      ? Response.json({ access_token: "t" })
      : Response.json({
          id: USER,
          username: "Skater",
          avatar: "a".repeat(32),
        }),
  );
// RFC 6265 domain-match: the cookie reaches a host equal to its Domain or beneath it.
const domainMatches = (domain: string, host: string) =>
  host === domain || host.endsWith(`.${domain}`);
const cookies = (response: Response) => response.headers.getSetCookie();

/** The browser sign-in: start, Discord answers, callback. */
async function signIn(host: string, next: string) {
  let start = await SELF.fetch(
    at(host, `/auth/discord?next=${encodeURIComponent(next)}`),
    { redirect: "manual" },
  );
  // A host that does not start sign-in sends the browser to the one that does.
  if (
    new URL(start.headers.get("Location") ?? "", "https://x.invalid").host !==
    "discord.com"
  )
    start = await SELF.fetch(start.headers.get("Location") ?? "", {
      redirect: "manual",
    });
  expect(start.status).toBe(302);
  const target = new URL(start.headers.get("Location") ?? "");
  expect(target.host).toBe("discord.com");
  const login = cookies(start)[0] ?? "";
  const callbackOrigin = new URL(target.searchParams.get("redirect_uri") ?? "")
    .origin;
  discordOk();
  const done = await SELF.fetch(
    `${callbackOrigin}/auth/callback?code=c&state=${target.searchParams.get("state")}`,
    { headers: { Cookie: login.split(";")[0] ?? "" }, redirect: "manual" },
  );
  return { start, login, done, callbackOrigin };
}
const sessionOf = (response: Response) =>
  cookies(response)
    .find(
      (c) =>
        c.startsWith("__Secure-sharpen_session=") && !c.includes("Max-Age=0"),
    )
    ?.split(";")[0]
    ?.split("=")
    .slice(1)
    .join("=") ?? "";

describe("one sign-in on every host", () => {
  it("sets one Domain cookie at the callback and clears the legacy one", async () => {
    const { start, login, done, callbackOrigin } = await signIn(
      "sharpen.here",
      "/apps/gameday",
    );
    expect(
      new URL(start.headers.get("Location") ?? "").searchParams.get(
        "redirect_uri",
      ),
    ).toBe("https://auth.sharpen.here/auth/callback");
    expect(callbackOrigin).toBe("https://auth.sharpen.here");
    expect(login).toBe(
      `__Host-sharpen_login=${login.split(";")[0]?.split("=").slice(1).join("=")}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax`,
    );
    const token = sessionOf(done);
    expect(token).not.toBe("");
    expect(cookies(done)).toEqual([
      `__Secure-sharpen_session=${token}; Domain=sharpen.here; Path=/; Max-Age=43200; Secure; HttpOnly; SameSite=Lax`,
      "sharpen_session=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax",
      "__Host-sharpen_login=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax",
    ]);
    expect(done.headers.get("Location")).toBe("https://gameday.sharpen.here/");
  });

  it("starts on auth from every host but auth, the apex included, query kept", async () => {
    for (const host of HOSTS.filter((h) => h !== "auth.sharpen.here")) {
      const response = await SELF.fetch(
        at(host, "/auth/discord?next=%2Fapps%2Fgameday"),
        { redirect: "manual" },
      );
      expect(response.status, host).toBe(302);
      expect(response.headers.get("Location"), host).toBe(
        "https://auth.sharpen.here/auth/discord?next=%2Fapps%2Fgameday",
      );
      expect(cookies(response), host).toEqual([]);
    }
  });

  it("sends the callback asked on any other host on to auth, query kept", async () => {
    for (const host of HOSTS.filter((h) => h !== "auth.sharpen.here")) {
      const response = await SELF.fetch(
        at(host, "/auth/callback?code=c&state=s"),
        { redirect: "manual" },
      );
      expect(response.status, host).toBe(302);
      expect(response.headers.get("Location"), host).toBe(
        "https://auth.sharpen.here/auth/callback?code=c&state=s",
      );
      expect(cookies(response), host).toEqual([]);
    }
  });

  it("refuses OAuth on a non-auth host however the request is framed or sent", async () => {
    const hosts = [
      "sharpen.here",
      "gameday.sharpen.here",
      "gameday.sharpen.localhost:8787",
    ];
    for (const host of hosts)
      for (const path of [
        "/auth/discord?frame_id=1",
        "/auth/callback?code=c&state=s&frame_id=1",
      ])
        for (const init of [
          { method: "GET", headers: { "Sec-Fetch-Dest": "iframe" } },
          { method: "GET" },
          { method: "HEAD" },
          { method: "POST" },
        ]) {
          const response = await SELF.fetch(at(host, path), {
            ...init,
            redirect: "manual",
          });
          const label = `${host} ${path} ${init.method}`;
          expect(response.status, label).toBe(404);
          expect(cookies(response), label).toEqual([]);
          expect(response.headers.get("Location"), label).toBeNull();
        }
    const dev = await SELF.fetch(
      at("auth.sharpen.localhost:8787", "/auth/discord"),
      { redirect: "manual" },
    );
    expect(new URL(dev.headers.get("Location") ?? "").host).toBe("discord.com");
  });

  it("authorizes with the auth callback whichever host asked", async () => {
    for (const host of HOSTS) {
      const { start, callbackOrigin } = await signIn(host, "/apps/gameday");
      const target = new URL(start.headers.get("Location") ?? "");
      expect(target.searchParams.get("redirect_uri"), host).toBe(
        "https://auth.sharpen.here/auth/callback",
      );
      expect(callbackOrigin, host).toBe("https://auth.sharpen.here");
    }
  });

  it("ends a round trip on the host and page that asked", async () => {
    const asked: Record<string, string> = {
      "gameday.sharpen.here": "/apps/gameday?guild=100000000000000001",
      "player.sharpen.here": "/apps/player",
      "sharpening.sharpen.here": "/apps/sharpening",
      "admin.sharpen.here": "/dashboard",
      "home.sharpen.here": "/apps",
      "go.sharpen.here": "/go",
    };
    const landed: Record<string, string> = {
      "gameday.sharpen.here":
        "https://gameday.sharpen.here/?guild=100000000000000001",
      "player.sharpen.here": "https://player.sharpen.here/",
      "sharpening.sharpen.here": "https://sharpening.sharpen.here/",
      "admin.sharpen.here": "https://admin.sharpen.here/",
      "home.sharpen.here": "https://home.sharpen.here/",
      "go.sharpen.here": "https://go.sharpen.here/",
    };
    for (const [host, next] of Object.entries(asked)) {
      const { done } = await signIn(host, next);
      expect(done.status, host).toBe(302);
      expect(done.headers.get("Location"), host).toBe(landed[host]);
      expect(sessionOf(done), host).not.toBe("");
    }
  });

  it("preserves the selected game, person or editor and the signed server on return", async () => {
    const guild = "100000000000000002";
    const server = `guild=${guild}&sig=${signServer(secret, guild)}`;
    const game = "123e4567-e89b-42d3-a456-426614174000";
    for (const [next, landed] of [
      [
        `/apps/gameday/${game}?${server}`,
        `https://gameday.sharpen.here/${game}?${server}`,
      ],
      [
        `/apps/player/profile?${server}`,
        `https://player.sharpen.here/apps/player/profile?${server}`,
      ],
      [
        `/profile?id=${USER}&${server}`,
        `https://admin.sharpen.here/profile?id=${USER}&${server}`,
      ],
      [`/rules?${server}`, `https://admin.sharpen.here/rules?${server}`],
    ] as const) {
      const { done } = await signIn("auth.sharpen.here", next);
      expect(done.headers.get("Location"), next).toBe(landed);
    }
  });

  it("is accepted on every host, then ended on all by one sign-out", async () => {
    const { done } = await signIn("gameday.sharpen.here", "/apps/gameday");
    const token = sessionOf(done);
    const cookie = sessionCookie(token);
    const domain = /Domain=([^;]+)/.exec(cookies(done)[0] ?? "")?.[1] ?? "";
    let csrf = "";
    for (const host of HOSTS) {
      expect(domainMatches(domain, host), host).toBe(true);
      const response = await SELF.fetch(at(host, "/api/session"), {
        headers: { Cookie: cookie },
      });
      expect(response.status, host).toBe(200);
      csrf = ((await response.json()) as { csrf: string }).csrf;
    }
    const out = await SELF.fetch(at("gameday.sharpen.here", "/api/logout"), {
      method: "POST",
      headers: {
        Cookie: cookie,
        Origin: "https://gameday.sharpen.here",
        "Sec-Fetch-Site": "same-origin",
        "X-CSRF-Token": csrf,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(out.status).toBe(200);
    expect(cookies(out)).toEqual([
      "__Secure-sharpen_session=; Domain=sharpen.here; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax",
      "sharpen_session=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax",
    ]);
    for (const host of HOSTS) {
      const response = await SELF.fetch(at(host, "/api/session"), {
        headers: { Cookie: cookie },
      });
      expect(response.status, host).toBe(401);
    }
  });

  it("signs out from the form on any host too", async () => {
    const { done } = await signIn("sharpen.here", "/profile");
    const cookie = sessionCookie(sessionOf(done));
    const session = await SELF.fetch(at("home.sharpen.here", "/api/session"), {
      headers: { Cookie: cookie },
    });
    const { csrf } = (await session.json()) as { csrf: string };
    const out = await SELF.fetch(at("home.sharpen.here", "/auth/logout"), {
      method: "POST",
      headers: {
        Cookie: cookie,
        Origin: "https://home.sharpen.here",
        "Sec-Fetch-Site": "same-origin",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ csrf }),
      redirect: "manual",
    });
    expect(out.status).toBe(303);
    expect(cookies(out)[0]).toBe(
      "__Secure-sharpen_session=; Domain=sharpen.here; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax",
    );
    const after = await SELF.fetch(at("admin.sharpen.here", "/api/session"), {
      headers: { Cookie: cookie },
    });
    expect(after.status).toBe(401);
  });

  it("never reads the legacy cookie", async () => {
    const legacy = await signCookie(
      { id: USER, name: "Skater", csrf: "c", expires: Date.now() + 600000 },
      secret,
    );
    for (const host of HOSTS) {
      const response = await SELF.fetch(at(host, "/api/session"), {
        headers: { Cookie: `sharpen_session=${legacy}` },
      });
      expect(response.status, host).toBe(401);
    }
  });

  it("keeps no Domain in single-host mode and Domain=sharpen.localhost in dev", async () => {
    const single = await signIn("sharpen.example", "/profile");
    expect(cookies(single.done)[0]).toBe(
      `__Secure-sharpen_session=${sessionOf(single.done)}; Path=/; Max-Age=43200; Secure; HttpOnly; SameSite=Lax`,
    );
    expect(single.done.headers.get("Location")).toBe("/profile");
    const dev = await signIn("sharpen.localhost", "/apps/gameday");
    expect(cookies(dev.done)[0]).toBe(
      `__Secure-sharpen_session=${sessionOf(dev.done)}; Domain=sharpen.localhost; Path=/; Max-Age=43200; Secure; HttpOnly; SameSite=Lax`,
    );
    expect(dev.done.headers.get("Location")).toBe(
      "https://gameday.sharpen.localhost/",
    );
  });
});

describe("writes must be same-origin", () => {
  let serial = 0;
  const post = async (
    host: string,
    headers: Record<string, string>,
    csrf = `c${serial++}`,
  ) => {
    const token = await signCookie(
      { id: USER, name: "Skater", csrf, expires: Date.now() + 600000 },
      secret,
    );
    return {
      token,
      response: await SELF.fetch(at(host, "/api/logout"), {
        method: "POST",
        headers: {
          Cookie: sessionCookie(token),
          "X-CSRF-Token": csrf,
          "Content-Type": "application/json",
          ...headers,
        },
        body: "{}",
      }),
    };
  };
  it("refuses a wrong, missing, sibling or cross-site request on every host", async () => {
    for (const host of HOSTS) {
      const sibling = HOSTS.find((h) => h !== host) ?? "";
      const cases: Record<string, string>[] = [
        { Origin: "https://evil.example" },
        { Origin: at(sibling, "") },
        { Origin: at(`x.${host}`, "") },
        { Origin: at(host, ""), "Sec-Fetch-Site": "same-site" },
        { Origin: at(host, ""), "Sec-Fetch-Site": "cross-site" },
        { Origin: at(host, ""), "Sec-Fetch-Site": "none" },
        { "Sec-Fetch-Site": "cross-site" },
        {},
      ];
      for (const headers of cases) {
        const { response } = await post(host, headers, `refused-${host}`);
        expect(response.status, `${host} ${JSON.stringify(headers)}`).toBe(403);
        expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
        expect(cookies(response)).toEqual([]);
      }
    }
  });
  it("accepts a same-origin write, with or without the fetch metadata header", async () => {
    for (const host of HOSTS) {
      for (const site of [{}, { "Sec-Fetch-Site": "same-origin" }] as Record<
        string,
        string
      >[]) {
        const { response } = await post(host, {
          Origin: at(host, ""),
          ...site,
        });
        expect(response.status, host).toBe(200);
        expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
      }
    }
  });
  it("refuses a cross-origin form sign-out", async () => {
    const token = await signCookie(
      { id: USER, name: "Skater", csrf: "c", expires: Date.now() + 600000 },
      secret,
    );
    for (const headers of [
      { Origin: "https://home.sharpen.here" } as Record<string, string>,
      { Origin: "https://gameday.sharpen.here", "Sec-Fetch-Site": "same-site" },
    ]) {
      const response = await SELF.fetch(
        at("gameday.sharpen.here", "/auth/logout"),
        {
          method: "POST",
          headers: {
            Cookie: sessionCookie(token),
            "Content-Type": "application/x-www-form-urlencoded",
            ...headers,
          },
          body: new URLSearchParams({ csrf: "c" }),
          redirect: "manual",
        },
      );
      expect(response.status).toBe(403);
    }
  });
  it("sends no CORS header on any host", async () => {
    for (const host of HOSTS) {
      const response = await SELF.fetch(at(host, "/api/session"), {
        headers: { Origin: "https://evil.example" },
      });
      expect(
        response.headers.get("Access-Control-Allow-Origin"),
        host,
      ).toBeNull();
    }
  });
});

describe("next never leaves the host table", () => {
  const hostile = [
    "https://evil.example/",
    "https://gameday.sharpen.here/x",
    "//evil.example",
    "//home.sharpen.here/x",
    "/\\evil.example",
    "\\\\evil.example",
    "/%2F%2Fevil.example",
    "%2F%2Fevil.example",
    "https%3A%2F%2Fevil.example",
    "https://sharpen.here.evil.example/",
    "https://sharpen.here@evil.example/",
    "//sharpen.here@evil.example/",
    "/@evil.example",
    "https://evil.sharpen.here/",
    "javascript:alert(1)",
    "/\tevil",
  ];
  it("lands on the default page of the same fixed host for every hostile value", async () => {
    for (const host of HOSTS)
      for (const next of hostile) {
        const { done } = await signIn(host, next);
        expect(done.status, `${host} ${next}`).toBe(302);
        expect(done.headers.get("Location"), `${host} ${next}`).toBe(
          "https://go.sharpen.here/",
        );
      }
  });
  it("carries a valid destination, query and all", async () => {
    const next = "/apps/gameday?guild=100000000000000001";
    const { done } = await signIn("sharpen.here", next);
    expect(done.headers.get("Location")).toBe(
      "https://gameday.sharpen.here/?guild=100000000000000001",
    );
  });
});

describe("a signed-out visit to an app host returns to the exact page", () => {
  it("goes through sign-in and comes back to the page asked for", async () => {
    const asked = "/apps/gameday?guild=100000000000000001";
    for (const host of ["gameday.sharpen.here", "sharpen.here"]) {
      const first = await SELF.fetch(
        at(host, `/signin?next=${encodeURIComponent(asked)}`),
        {
          redirect: "manual",
        },
      );
      // Every host's /signin ends on the auth page, with `next` kept.
      expect(first.status, host).toBe(301);
      const page = await SELF.fetch(first.headers.get("Location") ?? "", {
        redirect: "manual",
      });
      expect(page.status, host).toBe(200);
      expect(page.url, host).toContain("https://auth.sharpen.here/");
      const link = /href="(\/auth\/discord\?next=[^"]+)"/.exec(
        await page.text(),
      )?.[1];
      expect(link, host).toBe(
        `/auth/discord?next=${encodeURIComponent(asked)}`,
      );
      const { done } = await signIn(host, asked);
      expect(done.headers.get("Location"), host).toBe(
        "https://gameday.sharpen.here/?guild=100000000000000001",
      );
    }
  });
  it("serves an app host's own address as the page it stands for", async () => {
    const response = await SELF.fetch(at("gameday.sharpen.here", "/"), {
      redirect: "manual",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Location")).toBeNull();
  });
});

describe("where a sign-in starts", () => {
  const roles = Object.keys(OAUTH_START) as HostRole[];
  it("the owner ruling: auth for every host", () => {
    expect(OAUTH_START).toEqual({
      apex: "auth",
      auth: "auth",
      gameday: "auth",
      player: "auth",
      sharpening: "auth",
      docs: "auth",
      go: "auth",
      home: "auth",
      admin: "auth",
    });
    for (const role of roles)
      expect(startHostFor(role)).toBe(OAUTH_START[role]);
  });
  it("starts where the table says for every host", () => {
    for (const role of roles)
      expect(oauthStartHost(role), role).toBe(OAUTH_START[role]);
  });
  it("has the Discord application configured", () => {
    expect(env.DISCORD_APPLICATION_ID).toBeTruthy();
  });
});

describe("a planted second session cookie", () => {
  const token = (id: string, csrf: string) =>
    signCookie(
      { id, name: "Skater", csrf, expires: Date.now() + 600000 },
      secret,
    );
  const clear = (scope: string, path: string) =>
    `__Secure-sharpen_session=; ${scope}Path=${path}; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;
  it("signs the request out when another person's valid session comes first", async () => {
    const mine = await token(USER, "mine");
    const theirs = await token("100000000000000042", "theirs");
    const alone = await SELF.fetch(at("gameday.sharpen.here", "/api/session"), {
      headers: { Cookie: sessionCookie(theirs) },
    });
    expect(alone.status).toBe(200);
    const planted = await SELF.fetch(
      at("gameday.sharpen.here", "/api/session"),
      {
        headers: {
          Cookie: `${sessionCookie(theirs)}; ${sessionCookie(mine)}`,
        },
      },
    );
    expect(planted.status).toBe(401);
  });
  it("expires every copy: at /, each parent and the path itself", async () => {
    const a = await token(USER, "a");
    const b = await token(USER, "b");
    const planted = await SELF.fetch(
      at("gameday.sharpen.here", "/api/team/game"),
      { headers: { Cookie: `${sessionCookie(a)}; ${sessionCookie(b)}` } },
    );
    const domain = "Domain=sharpen.here; ";
    expect(cookies(planted)).toEqual(
      [
        "/",
        "/api",
        "/api/",
        "/api/team",
        "/api/team/",
        "/api/team/game",
        "/api/team/game/",
      ].flatMap((path) => [clear(domain, path), clear("", path)]),
    );
  });
  it("keeps duplicates signed out when full cleanup exceeds its budget", async () => {
    const response = await SELF.fetch(
      at("gameday.sharpen.here", `/api/${"parent/".repeat(256)}`),
      { headers: { Cookie: `${sessionCookie("a")}; ${sessionCookie("b")}` } },
    );
    expect(cookies(response)).toEqual([]);
  });
  it("writes no path that could end the attribute", async () => {
    const a = await token(USER, "a");
    const response = await SELF.fetch(
      at("gameday.sharpen.here", "/api/x;evil=1/y"),
      { headers: { Cookie: `${sessionCookie(a)}; ${sessionCookie(a)}` } },
    );
    for (const c of cookies(response)) expect(c).not.toContain("evil");
    expect(cookies(response)).toContain(clear("", "/api"));
  });
  it("leaves the session the callback just issued alone", async () => {
    const stale = await token(USER, "stale");
    const start = await SELF.fetch(
      at("auth.sharpen.here", "/auth/discord?next=%2Fprofile"),
      { redirect: "manual" },
    );
    const target = new URL(start.headers.get("Location") ?? "");
    discordOk();
    const done = await SELF.fetch(
      at(
        "auth.sharpen.here",
        `/auth/callback?code=c&state=${target.searchParams.get("state")}`,
      ),
      {
        headers: {
          Cookie: `${(cookies(start)[0] ?? "").split(";")[0]}; ${sessionCookie(stale)}; ${sessionCookie(stale)}`,
        },
        redirect: "manual",
      },
    );
    const set = cookies(done);
    expect(set[0]).toMatch(
      /^__Secure-sharpen_session=[^;]+; Domain=sharpen\.here; Path=\/; Max-Age=43200;/,
    );
    expect(
      set.filter((c) => c.includes("Max-Age=0") && c.startsWith("__Secure-")),
    ).toEqual([]);
  });
});

describe("a write the way the Discord Activity proxy sends it", () => {
  const activity = (site?: string) =>
    SELF.fetch("https://sharpen.example/auth/activity", {
      method: "POST",
      headers: {
        Origin: `https://${env.DISCORD_APPLICATION_ID}.discordsays.com`,
        "Content-Type": "application/json",
        ...(site ? { "Sec-Fetch-Site": site } : {}),
      },
      body: "not json",
    });
  it("passes the origin check when the browser says same-origin, or says nothing", async () => {
    // The Activity page and its proxied requests share the discordsays origin, so the browser reports same-origin: 400 is the body check, after the origin check passed.
    expect((await activity("same-origin")).status).toBe(400);
    expect((await activity()).status).toBe(400);
  });
  it("refuses it when the browser reports any other relation", async () => {
    for (const site of ["same-site", "cross-site", "none"])
      expect((await activity(site)).status, site).toBe(403);
  });
});
