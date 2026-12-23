import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { signCookie } from "../src/auth";
import { cookieDomain } from "../src/hosts";
import { signServer } from "../src/server-link";
import { expectMoved } from "./moved";
import { signedIn } from "./session";
import { outbound } from "./setup";

const secret = "test-session-secret-at-least-32-characters";
const TOKEN = "__Secure-sharpen.session_token";
const cleared = (c: string) =>
  c.startsWith(`${TOKEN}=;`) && c.includes("Max-Age=0");
const DATA = "__Secure-sharpen.session_data";
const LEGACY = ["sharpen_session", "__Secure-sharpen_session"];
/** The shared Domain the host registry gives every app host. */
const DOMAIN = cookieDomain("rally.sharpen.here") as string;
const gone = (name: string, domain?: string) =>
  `${name}=; ${domain ? `Domain=${domain}; ` : ""}Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;
const both = (name: string) => [gone(name, DOMAIN), gone(name)];
const legacyClears = LEGACY.flatMap(both);
const MARKER_COPY = "sharpen_marker=; Path=/; Max-Age=0; Secure; SameSite=Lax";
const libraryClear = (name: string) =>
  `${name}=; Max-Age=0; Domain=${DOMAIN}; Path=/; HttpOnly; Secure; SameSite=Lax`;
const signOutClears = [TOKEN, DATA, "__Secure-sharpen.dont_remember"]
  .map(libraryClear)
  .concat(legacyClears, [
    `sharpen_marker=; Domain=${DOMAIN}; Path=/; Max-Age=0; Secure; SameSite=Lax`,
    MARKER_COPY,
  ]);
const HOSTS = [
  "sharpen.here",
  "go.sharpen.here",
  "auth.sharpen.here",
  "home.sharpen.here",
  "frontoffice.sharpen.here",
  "rally.sharpen.here",
  "stride.sharpen.here",
  "grind.sharpen.here",
  "guides.sharpen.here",
  "rinks.sharpen.here",
];
/** The public guides and rinks answer no API and take no write. */
const PUBLIC_HOSTS = ["guides.sharpen.here", "rinks.sharpen.here"];
const API_HOSTS = HOSTS.filter((host) => !PUBLIC_HOSTS.includes(host));
const at = (host: string, path: string) => `https://${host}${path}`;
let address = 7;
/** One address for the requests of a test: the sign-in limit is per address, and one person signs in a few times. */
const visit = (input: string | URL, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set("CF-Connecting-IP", `203.0.113.${address}`);
  return SELF.fetch(input, { ...init, headers });
};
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
/** A browser's jar: a cookie is kept by name and Domain, and Max-Age=0 removes it. */
const jarOf = (...responses: Response[]) => {
  const jar = new Map<string, string>();
  for (const line of responses.flatMap((r) => r.headers.getSetCookie())) {
    const [pair = "", ...attributes] = line.split("; ");
    const name = pair.split("=")[0] ?? "";
    const domain =
      attributes.find((a) => a.startsWith("Domain="))?.slice(7) ?? "";
    const key = `${name};${domain}`;
    if (attributes.includes("Max-Age=0")) jar.delete(key);
    else jar.set(key, pair);
  }
  return [...jar.values()].join("; ");
};
// RFC 6265 domain-match: the cookie reaches a host equal to its Domain or beneath it.
const domainMatches = (domain: string, host: string) =>
  host === domain || host.endsWith(`.${domain}`);
const cookies = (response: Response) => response.headers.getSetCookie();

/** The browser sign-in: start, Discord answers, the library's callback, the finish route. `done` is where the browser ends up. */
async function signIn(host: string, next: string) {
  let start = await visit(
    at(host, `/auth/discord?next=${encodeURIComponent(next)}`),
    { redirect: "manual" },
  );
  // A host that does not start sign-in sends the browser to the one that does.
  if (
    new URL(start.headers.get("Location") ?? "", "https://x.invalid").host !==
    "discord.com"
  )
    start = await visit(start.headers.get("Location") ?? "", {
      redirect: "manual",
    });
  expect(start.status).toBe(302);
  const target = new URL(start.headers.get("Location") ?? "");
  expect(target.host).toBe("discord.com");
  const login =
    cookies(start).find((c) => c.startsWith("__Host-sharpen_login=")) ?? "";
  const callbackOrigin = new URL(target.searchParams.get("redirect_uri") ?? "")
    .origin;
  discordOk();
  const callback = await visit(
    `${callbackOrigin}/auth/callback/discord?code=c&state=${target.searchParams.get("state")}`,
    { headers: { Cookie: jarOf(start) }, redirect: "manual" },
  );
  const done = await visit(
    new URL(callback.headers.get("Location") ?? "", callbackOrigin),
    { headers: { Cookie: jarOf(start, callback) }, redirect: "manual" },
  );
  return { start, login, callback, done, callbackOrigin };
}
const sessionOf = (response: Response) =>
  cookies(response)
    .find((c) => c.startsWith(`${TOKEN}=`) && !c.includes("Max-Age=0"))
    ?.split(";")[0]
    ?.split("=")
    .slice(1)
    .join("=") ?? "";

describe("one sign-in on every host", () => {
  it("starts each session with a marker every host's page can read", async () => {
    const marker = async () => {
      const { callback } = await signIn("rally.sharpen.here", "/");
      const [value = "", copy] = cookies(callback).filter((c) =>
        c.startsWith("sharpen_marker="),
      );
      expect(value).toMatch(
        /^sharpen_marker=[A-Za-z0-9_-]{22}; Domain=sharpen\.here; /,
      );
      expect(value).not.toContain("HttpOnly");
      expect(copy).toBe(
        "sharpen_marker=; Path=/; Max-Age=0; Secure; SameSite=Lax",
      );
      expect(sessionOf(callback)).not.toContain(value.slice(15, 37));
      return value;
    };
    expect(await marker()).not.toBe(await marker());
  });

  it("returns a browser directly to the account deletion page after Discord", async () => {
    const { callback, done } = await signIn(
      "auth.sharpen.here",
      "/signin?delete=account",
    );
    const address = "https://auth.sharpen.here/?delete=account";
    expect(done.headers.get("Location")).toBe(address);
    const page = await visit(address, {
      headers: { Cookie: jarOf(callback, done) },
    });
    expect(await page.text()).toContain("Request deletion");
  });

  it("sets one Domain cookie at the callback", async () => {
    const { start, login, callback, done, callbackOrigin } = await signIn(
      "sharpen.here",
      "/apps/gameday",
    );
    expect(
      new URL(start.headers.get("Location") ?? "").searchParams.get(
        "redirect_uri",
      ),
    ).toBe("https://auth.sharpen.here/auth/callback/discord");
    expect(callbackOrigin).toBe("https://auth.sharpen.here");
    expect(login).toBe(
      `__Host-sharpen_login=${login.split(";")[0]?.split("=").slice(1).join("=")}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax`,
    );
    const token = sessionOf(callback);
    expect(token).not.toBe("");
    const issued = cookies(callback).filter(
      (c) => c.startsWith(`${TOKEN}=`) && !c.includes("Max-Age=0"),
    );
    expect(issued).toHaveLength(1);
    // The old cookies and a host-only copy that would sit beside the shared one are dropped.
    expect(cookies(callback).filter((c) => c.includes("Max-Age=0"))).toEqual([
      libraryClear("__Secure-sharpen.state"),
      ...legacyClears,
      gone(TOKEN),
      gone(DATA),
      MARKER_COPY,
    ]);
    expect(issued[0]).toMatch(
      /Max-Age=2592000; Domain=sharpen\.here; Path=\/; HttpOnly; Secure; SameSite=Lax$/,
    );
    expect(cookies(done)).toContain(
      "__Host-sharpen_login=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax",
    );
    expect(done.headers.get("Location")).toBe("https://rally.sharpen.here/");
  });

  it("starts on auth from every host but auth, the apex included, query kept", async () => {
    for (const host of HOSTS.filter((h) => h !== "auth.sharpen.here")) {
      const response = await visit(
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
      const response = await visit(
        at(host, "/auth/callback/discord?code=c&state=s"),
        { redirect: "manual" },
      );
      expect(response.status, host).toBe(302);
      expect(response.headers.get("Location"), host).toBe(
        "https://auth.sharpen.here/auth/callback/discord?code=c&state=s",
      );
      expect(cookies(response), host).toEqual([]);
    }
  });

  it("refuses OAuth on a non-auth host however the request is framed or sent", async () => {
    const hosts = [
      "sharpen.here",
      "rally.sharpen.here",
      "rally.sharpen.localhost:8787",
    ];
    for (const host of hosts)
      for (const path of [
        "/auth/discord?frame_id=1",
        "/auth/callback/discord?code=c&state=s&frame_id=1",
      ])
        for (const init of [
          { method: "GET", headers: { "Sec-Fetch-Dest": "iframe" } },
          { method: "GET" },
          { method: "HEAD" },
          { method: "POST" },
        ]) {
          const response = await visit(at(host, path), {
            ...init,
            redirect: "manual",
          });
          const label = `${host} ${path} ${init.method}`;
          expect(response.status, label).toBe(404);
          expect(cookies(response), label).toEqual([]);
          expect(response.headers.get("Location"), label).toBeNull();
        }
    const dev = await visit(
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
        "https://auth.sharpen.here/auth/callback/discord",
      );
      expect(callbackOrigin, host).toBe("https://auth.sharpen.here");
    }
  });

  it("ends a round trip on the host and page that asked", async () => {
    const asked: Record<string, string> = {
      "rally.sharpen.here": "/apps/gameday?guild=100000000000000001",
      "stride.sharpen.here": "/apps/player",
      "grind.sharpen.here": "/apps/sharpening",
      "frontoffice.sharpen.here": "/dashboard",
      "home.sharpen.here": "/apps",
      "go.sharpen.here": "/go",
    };
    const landed: Record<string, string> = {
      "rally.sharpen.here":
        "https://rally.sharpen.here/?guild=100000000000000001",
      "stride.sharpen.here": "https://stride.sharpen.here/",
      "grind.sharpen.here": "https://grind.sharpen.here/",
      "frontoffice.sharpen.here": "https://frontoffice.sharpen.here/",
      "home.sharpen.here": "https://home.sharpen.here/",
      "go.sharpen.here": "https://go.sharpen.here/",
    };
    for (const [host, next] of Object.entries(asked)) {
      const { callback, done } = await signIn(host, next);
      expect(done.status, host).toBe(302);
      expect(done.headers.get("Location"), host).toBe(landed[host]);
      expect(sessionOf(callback), host).not.toBe("");
    }
  });

  it("preserves the selected game, person or editor and the signed server on return", async () => {
    const guild = "100000000000000002";
    const server = `guild=${guild}&sig=${signServer(secret, guild)}`;
    const game = "123e4567-e89b-42d3-a456-426614174000";
    for (const [next, landed] of [
      [
        `/apps/gameday/${game}?${server}`,
        `https://rally.sharpen.here/${game}?${server}`,
      ],
      [
        `/apps/player/profile?${server}`,
        `https://stride.sharpen.here/apps/player/profile?${server}`,
      ],
      [
        `/profile?id=${USER}&${server}`,
        `https://frontoffice.sharpen.here/profile?id=${USER}&${server}`,
      ],
      [`/rules?${server}`, `https://frontoffice.sharpen.here/rules?${server}`],
    ] as const) {
      const { done } = await signIn("auth.sharpen.here", next);
      expect(done.headers.get("Location"), next).toBe(landed);
    }
  });

  it("is accepted on every host with an API, then ended on all by one sign-out", async () => {
    const cookie = (await signedIn({ id: USER, name: "Skater" })).cookie;
    const domain = "sharpen.here";
    let csrf = "";
    for (const host of API_HOSTS) {
      expect(domainMatches(domain, host), host).toBe(true);
      const response = await visit(at(host, "/api/session"), {
        headers: { Cookie: cookie },
      });
      expect(response.status, host).toBe(200);
      csrf = ((await response.json()) as { csrf: string }).csrf;
    }
    const out = await visit(at("rally.sharpen.here", "/api/logout"), {
      method: "POST",
      headers: {
        Cookie: cookie,
        Origin: "https://rally.sharpen.here",
        "Sec-Fetch-Site": "same-origin",
        "X-CSRF-Token": csrf,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(out.status).toBe(200);
    expect(cookies(out)).toEqual(signOutClears);
    for (const host of API_HOSTS) {
      const response = await visit(at(host, "/api/session"), {
        headers: { Cookie: cookie },
      });
      expect(response.status, host).toBe(401);
    }
  });

  it("signs out from the form on any host too", async () => {
    const cookie = (await signedIn({ id: USER, name: "Skater" })).cookie;
    const session = await visit(at("home.sharpen.here", "/api/session"), {
      headers: { Cookie: cookie },
    });
    const { csrf } = (await session.json()) as { csrf: string };
    const out = await visit(at("home.sharpen.here", "/auth/logout"), {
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
    expectMoved(out);
    expect(cookies(out)).toEqual(signOutClears);
    const after = await visit(at("frontoffice.sharpen.here", "/api/session"), {
      headers: { Cookie: cookie },
    });
    expect(after.status).toBe(401);
  });

  it("never reads the old signed cookie", async () => {
    const old = await signCookie(
      {
        id: USER,
        name: "Skater",
        csrf: "c",
        expires: Date.now() + 600000,
      },
      env.SESSION_SECRET,
    );
    for (const host of API_HOSTS)
      for (const name of LEGACY) {
        const response = await visit(at(host, "/api/session"), {
          headers: { Cookie: `${name}=${old}` },
        });
        expect(response.status, `${host} ${name}`).toBe(401);
      }
  });

  it("keeps no Domain in single-host mode and Domain=sharpen.localhost in dev", async () => {
    const tokenOf = (response: Response) =>
      cookies(response).find((c) => c.startsWith(`${TOKEN}=`)) ?? "";
    const single = await signIn("sharpen.example", "/profile");
    expect(tokenOf(single.callback)).toMatch(
      /^[^;]+; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/,
    );
    expect(single.done.headers.get("Location")).toBe("/profile");
    const dev = await signIn("sharpen.localhost", "/apps/gameday");
    expect(tokenOf(dev.callback)).toMatch(
      /^[^;]+; Max-Age=2592000; Domain=sharpen\.localhost; Path=\/; HttpOnly; Secure; SameSite=Lax$/,
    );
    expect(dev.done.headers.get("Location")).toBe(
      "https://rally.sharpen.localhost/",
    );
  });
});

describe("writes must be same-origin", () => {
  const post = async (
    host: string,
    headers: Record<string, string>,
    csrf?: string,
  ) => {
    const session = await signedIn({ id: USER, name: "Skater" });
    return {
      token: session.cookie,
      response: await visit(at(host, "/api/logout"), {
        method: "POST",
        headers: {
          Cookie: session.cookie,
          "X-CSRF-Token": csrf ?? session.csrf,
          "Content-Type": "application/json",
          ...headers,
        },
        body: "{}",
      }),
    };
  };
  it("refuses a wrong, missing, sibling or cross-site request on every host", async () => {
    for (const host of API_HOSTS) {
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
        const { response } = await post(host, headers);
        expect(response.status, `${host} ${JSON.stringify(headers)}`).toBe(403);
        expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
        expect(cookies(response)).toEqual([]);
      }
    }
  });
  it.each(API_HOSTS)(
    "accepts a same-origin write with and without fetch metadata on %s",
    async (host) => {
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
    },
  );
  it.each(PUBLIC_HOSTS)(
    "answers 404 to a same-origin write on %s and keeps the session",
    async (host) => {
      const session = await signedIn({ id: USER, name: "Skater" });
      for (const [path, type] of [
        ["/api/logout", "application/json"],
        ["/auth/logout", "application/x-www-form-urlencoded"],
      ] as const) {
        const response = await visit(at(host, path), {
          method: "POST",
          headers: {
            Cookie: session.cookie,
            Origin: at(host, ""),
            "Sec-Fetch-Site": "same-origin",
            "X-CSRF-Token": session.csrf,
            "Content-Type": type,
          },
          body:
            type === "application/json"
              ? "{}"
              : new URLSearchParams({ csrf: session.csrf }),
          redirect: "manual",
        });
        expect(response.status, path).toBe(404);
        expect(cookies(response), path).toEqual([]);
      }
      const after = await visit(at("home.sharpen.here", "/api/session"), {
        headers: { Cookie: session.cookie },
      });
      expect(after.status).toBe(200);
    },
  );
  it("refuses a cross-origin form sign-out", async () => {
    const session = await signedIn({ id: USER, name: "Skater" });
    for (const headers of [
      { Origin: "https://home.sharpen.here" } as Record<string, string>,
      { Origin: "https://rally.sharpen.here", "Sec-Fetch-Site": "same-site" },
    ]) {
      const response = await visit(at("rally.sharpen.here", "/auth/logout"), {
        method: "POST",
        headers: {
          Cookie: session.cookie,
          "Content-Type": "application/x-www-form-urlencoded",
          ...headers,
        },
        body: new URLSearchParams({ csrf: session.csrf }),
        redirect: "manual",
      });
      expect(response.status).toBe(403);
    }
  });
  it("sends no CORS header on any host", async () => {
    for (const host of HOSTS) {
      const response = await visit(at(host, "/api/session"), {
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
    "https://rally.sharpen.here/x",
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
  it.each(HOSTS)(
    "%s lands on the default page of the same fixed host for every hostile value",
    async (host) => {
      for (const next of hostile) {
        // Each is a different person signing in once.
        address = (address % 250) + 1;
        const { done } = await signIn(host, next);
        expect(done.status, `${host} ${next}`).toBe(302);
        expect(done.headers.get("Location"), `${host} ${next}`).toBe(
          "https://go.sharpen.here/",
        );
      }
    },
  );
  it("carries a valid destination, query and all", async () => {
    const next = "/apps/gameday?guild=100000000000000001";
    const { done } = await signIn("sharpen.here", next);
    expect(done.headers.get("Location")).toBe(
      "https://rally.sharpen.here/?guild=100000000000000001",
    );
  });
});

describe("a signed-out visit to an app host returns to the exact page", () => {
  it("goes through sign-in and comes back to the page asked for", async () => {
    const asked = "/apps/gameday?guild=100000000000000001";
    for (const host of ["rally.sharpen.here", "sharpen.here"]) {
      const first = await visit(
        at(host, `/signin?next=${encodeURIComponent(asked)}`),
        {
          redirect: "manual",
        },
      );
      // Every host's /signin ends on the auth page, with `next` kept.
      expect(first.status, host).toBe(301);
      const page = await visit(first.headers.get("Location") ?? "", {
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
        "https://rally.sharpen.here/?guild=100000000000000001",
      );
    }
  });
  it("serves an app host's own address as the page it stands for", async () => {
    const response = await visit(at("rally.sharpen.here", "/"), {
      redirect: "manual",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Location")).toBeNull();
  });
});

describe("a doubled session cookie", () => {
  const twice = async (idA: string, idB: string) => {
    const a = await signedIn({ id: idA, name: "Skater" });
    const b = await signedIn({ id: idB, name: "Skater" });
    return { a, b, both: `${a.cookie}; ${b.cookie}` };
  };
  it("reads as no session when another person's valid session comes first", async () => {
    const { a, both } = await twice("100000000000000042", USER);
    const alone = await visit(at("rally.sharpen.here", "/api/session"), {
      headers: { Cookie: a.cookie },
    });
    expect(alone.status).toBe(200);
    const planted = await visit(at("rally.sharpen.here", "/api/session"), {
      headers: { Cookie: both },
    });
    expect(planted.status).toBe(401);
  });
  it("reads as no session on any path and sets no session cookie", async () => {
    const { both } = await twice(USER, "100000000000000042");
    for (const path of ["/api/team/game", `/api/${"parent/".repeat(256)}`]) {
      const response = await visit(at("rally.sharpen.here", path), {
        headers: { Cookie: both },
      });
      expect(response.status, path).not.toBe(200);
      expect(
        cookies(response).filter(
          (c) => c.startsWith(`${TOKEN}=`) && !c.includes("Max-Age=0"),
        ),
        path,
      ).toEqual([]);
    }
  });
  it("writes no cookie that could carry a path attribute", async () => {
    const { both } = await twice(USER, "100000000000000042");
    const response = await visit(at("rally.sharpen.here", "/api/x;evil=1/y"), {
      headers: { Cookie: both },
    });
    for (const c of cookies(response)) expect(c).not.toContain("evil");
  });
  it("leaves the session the callback just issued alone", async () => {
    const { both } = await twice("100000000000000042", "100000000000000043");
    const start = await visit(
      at("auth.sharpen.here", "/auth/discord?next=%2Fprofile"),
      { redirect: "manual" },
    );
    const target = new URL(start.headers.get("Location") ?? "");
    discordOk();
    const done = await visit(
      at(
        "auth.sharpen.here",
        `/auth/callback/discord?code=c&state=${target.searchParams.get("state")}`,
      ),
      {
        headers: { Cookie: `${jarOf(start)}; ${both}` },
        redirect: "manual",
      },
    );
    const set = cookies(done);
    expect(set.find((c) => c.startsWith(`${TOKEN}=`))).toMatch(
      new RegExp(
        `^${TOKEN}=[^;]+; Max-Age=2592000; Domain=sharpen\\.here; Path=/;`,
      ),
    );
    expect(set.filter(cleared).filter((c) => c.includes("Domain="))).toEqual(
      [],
    );
  });
});

describe("a doubled session cookie, then sign-in and sign-out", () => {
  const twice = async () => {
    const a = await signedIn({ id: "100000000000000042", name: "Skater" });
    const b = await signedIn({ id: "100000000000000043", name: "Skater" });
    return { a, b, both: `${a.cookie}; ${b.cookie}` };
  };
  const readClears = [TOKEN, DATA].flatMap(both);
  it("clears both scopes on a read, and signing in then works", async () => {
    const { a, both: doubled } = await twice();
    const read = await visit(at("rally.sharpen.here", "/api/session"), {
      headers: { Cookie: doubled },
    });
    expect(read.status).toBe(401);
    expect(cookies(read)).toEqual(readClears);
    // The browser dropped both copies; the next sign-in is the only cookie it sends.
    expect(jarOf(read)).toBe("");
    const { callback } = await signIn("auth.sharpen.here", "/profile");
    const next = await visit(at("rally.sharpen.here", "/api/session"), {
      headers: { Cookie: `${TOKEN}=${sessionOf(callback)}` },
    });
    expect(next.status).toBe(200);
    const alone = await visit(at("rally.sharpen.here", "/api/session"), {
      headers: { Cookie: a.cookie },
    });
    expect(alone.status).toBe(200);
  });
  it("ends every session that verifies on /api/logout and clears both scopes", async () => {
    const { a, b, both: doubled } = await twice();
    const out = await visit(at("rally.sharpen.here", "/api/logout"), {
      method: "POST",
      headers: {
        Cookie: doubled,
        Origin: "https://rally.sharpen.here",
        "Sec-Fetch-Site": "same-origin",
        "X-CSRF-Token": b.csrf,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(out.status).toBe(200);
    const set = cookies(out);
    for (const clear of [...readClears, ...legacyClears])
      expect(set).toContain(clear);
    for (const one of [a, b])
      expect(
        (
          await visit(at("rally.sharpen.here", "/api/session"), {
            headers: { Cookie: one.cookie },
          })
        ).status,
      ).toBe(401);
  });
  it("ends every session that verifies on /auth/logout and clears both scopes", async () => {
    const { a, b, both: doubled } = await twice();
    const out = await visit(at("home.sharpen.here", "/auth/logout"), {
      method: "POST",
      headers: {
        Cookie: doubled,
        Origin: "https://home.sharpen.here",
        "Sec-Fetch-Site": "same-origin",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ csrf: a.csrf }),
      redirect: "manual",
    });
    expectMoved(out);
    const set = cookies(out);
    for (const clear of [...readClears, ...legacyClears])
      expect(set).toContain(clear);
    for (const one of [a, b])
      expect(
        (
          await visit(at("rally.sharpen.here", "/api/session"), {
            headers: { Cookie: one.cookie },
          })
        ).status,
      ).toBe(401);
  });
  it("still clears when a copy does not verify", async () => {
    const { a } = await twice();
    const out = await visit(at("rally.sharpen.here", "/api/logout"), {
      method: "POST",
      headers: {
        Cookie: `${a.cookie}; ${TOKEN}=garbage.value`,
        Origin: "https://rally.sharpen.here",
        "Sec-Fetch-Site": "same-origin",
        "X-CSRF-Token": a.csrf,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(out.status).toBe(200);
    for (const clear of readClears) expect(cookies(out)).toContain(clear);
    expect(
      (
        await visit(at("rally.sharpen.here", "/api/session"), {
          headers: { Cookie: a.cookie },
        })
      ).status,
    ).toBe(401);
  });
});

describe("a write the way the Discord Activity proxy sends it", () => {
  const activity = (site?: string) =>
    visit("https://sharpen.example/auth/activity", {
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
