import { createExecutionContext, env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { endSession } from "../src/accounts/session";
import type { Env } from "../src/env";
import worker from "../src/index";
import { creation, guildId, registeredHandle } from "./helpers";
import { signedIn } from "./session";
import { outbound } from "./setup";

const HOSTS = [
  "sharpen.here",
  "go.sharpen.here",
  "auth.sharpen.here",
  "home.sharpen.here",
  "frontoffice.sharpen.here",
  "rally.sharpen.here",
  "stride.sharpen.here",
  "grind.sharpen.here",
];
const GAME = "123e4567-e89b-42d3-a456-426614174000";
const LABEL = "0123456789AB";
const get = (url: string, init?: RequestInit) =>
  SELF.fetch(url, { redirect: "manual", ...init });
const answer = async (url: string, init?: RequestInit) => {
  const response = await get(url, init);
  return {
    status: response.status,
    location: response.headers.get("Location"),
    response,
  };
};
const signedInCookie = async () =>
  (await signedIn({ id: "100000000000000041", name: "Skater" })).cookie;

describe("production HTTPS", () => {
  it("upgrades every production host before handling its page", async () => {
    for (const host of HOSTS) {
      const { status, location } = await answer(`http://${host}/`, {
        headers: { "X-Forwarded-Proto": "https" },
      });
      expect(status, host).toBe(308);
      expect(location, host).toBe(`https://${host}/`);
    }
    const path = "//other.example/game?guild=100000000000000001";
    expect((await answer(`http://rally.sharpen.here${path}`)).location).toBe(
      `https://rally.sharpen.here${path}`,
    );
  });

  it("keeps the OAuth callback path and exact query on the secure host", async () => {
    const callback = "/auth/callback?code=a%2Bb&state=c%2Fd";
    const { status, location, response } = await answer(
      `http://auth.sharpen.here:8080${callback}`,
    );
    expect(status).toBe(308);
    expect(location).toBe(`https://auth.sharpen.here${callback}`);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("upgrades a write before consuming its body or cleaning up cookies", async () => {
    const request = new Request("http://stride.sharpen.here/api/logout", {
      method: "POST",
      headers: {
        Cookie:
          "__Secure-sharpen.session_token=first; __Secure-sharpen.session_token=second",
      },
      body: "{}",
    });
    const response = await worker.fetch(
      request,
      env as unknown as Env,
      createExecutionContext(),
    );
    expect(response.status).toBe(308);
    expect(response.headers.get("Location")).toBe(
      "https://stride.sharpen.here/api/logout",
    );
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(request.bodyUsed).toBe(false);
  });

  it("upgrades production health, preserves local HTTP, and refuses unowned hosts", async () => {
    const secure = "https://rally.sharpen.here/health";
    const plaintext = await answer("http://rally.sharpen.here/health");
    expect(plaintext.status).toBe(308);
    expect(plaintext.location).toBe(secure);
    expect(
      (
        await answer("https://rally.sharpen.here/", {
          headers: { "X-Forwarded-Proto": "http" },
        })
      ).status,
    ).toBe(200);
    for (const host of ["rally.sharpen.localhost:8787", "127.0.0.1:8787"])
      expect((await answer(`http://${host}/`)).status, host).toBe(200);
    const unknown = await answer("http://app.sharpen.here/");
    expect(unknown.status).toBe(404);
    expect(unknown.location).toBeNull();
  });
});

describe("redirect table", () => {
  const rows: [string, string, number, string][] = [
    // /signin on any host but auth
    [
      "https://sharpen.here/signin?next=%2Fgo",
      "https://auth.sharpen.here/?next=%2Fgo",
      301,
      "apex signin",
    ],
    [
      "https://go.sharpen.here/signin?x=1",
      "https://auth.sharpen.here/?x=1",
      301,
      "go signin",
    ],
    [
      "https://rally.sharpen.here/signin?next=%2Fapps%2Fgameday",
      "https://auth.sharpen.here/?next=%2Fapps%2Fgameday",
      301,
      "gameday signin",
    ],
    [
      "https://frontoffice.sharpen.here/signin",
      "https://auth.sharpen.here/",
      301,
      "admin signin",
    ],
    // old Open Sharpen links
    [
      "https://sharpen.here/?guild=100000000000000001&sig=ab",
      "https://go.sharpen.here/?guild=100000000000000001&sig=ab",
      302,
      "apex guild",
    ],
    [
      "https://sharpen.here/?next=%2Fapps",
      "https://go.sharpen.here/?next=%2Fapps",
      302,
      "apex next",
    ],
    // dashboard paths
    [
      "https://sharpen.here/dashboard",
      "https://frontoffice.sharpen.here/",
      301,
      "apex dashboard",
    ],
    [
      "https://sharpen.here/sessions?x=1",
      "https://frontoffice.sharpen.here/sessions?x=1",
      301,
      "apex sessions",
    ],
    [
      "https://sharpen.here/settings/team",
      "https://frontoffice.sharpen.here/settings/team",
      301,
      "apex settings",
    ],
    [
      "https://sharpen.here/teams/abc",
      "https://frontoffice.sharpen.here/teams/abc",
      301,
      "apex team",
    ],
    [
      "https://sharpen.here/platform",
      "https://frontoffice.sharpen.here/platform",
      301,
      "apex platform",
    ],
    [
      "https://sharpen.here/setup",
      "https://frontoffice.sharpen.here/setup",
      301,
      "apex setup",
    ],
    [
      "https://frontoffice.sharpen.here/dashboard",
      "https://frontoffice.sharpen.here/",
      301,
      "admin dashboard",
    ],
    [
      "https://sharpen.here/rules?guild=100000000000000002",
      "https://frontoffice.sharpen.here/rules?guild=100000000000000002",
      301,
      "apex rulebook editor",
    ],
    [
      "https://stride.sharpen.here/profile?guild=100000000000000002&id=100000000000000041",
      "https://frontoffice.sharpen.here/profile?guild=100000000000000002&id=100000000000000041",
      302,
      "dashboard person",
    ],
    // My apps
    [
      "https://sharpen.here/apps?from=app",
      "https://home.sharpen.here/?from=app",
      301,
      "apex apps",
    ],
    [
      "https://home.sharpen.here/apps?x=1",
      "https://home.sharpen.here/?x=1",
      301,
      "home apps",
    ],
    // /apps/<id> on home or admin
    [
      "https://home.sharpen.here/apps/gameday?guild=1",
      "https://rally.sharpen.here/?guild=1",
      301,
      "home gameday",
    ],
    [
      "https://frontoffice.sharpen.here/apps/sharpening",
      "https://grind.sharpen.here/",
      301,
      "admin sharpening",
    ],
    [
      "https://home.sharpen.here/apps/player",
      "https://stride.sharpen.here/",
      301,
      "home player",
    ],
    [
      `https://frontoffice.sharpen.here/apps/gameday/${GAME}`,
      `https://rally.sharpen.here/${GAME}`,
      301,
      "admin game",
    ],
    // My profile's old addresses, one hop each
    [
      "https://stride.sharpen.here/profile?guild=1",
      "https://stride.sharpen.here/apps/player/me?guild=1",
      302,
      "player profile",
    ],
    [
      "https://stride.sharpen.here/apps/player/schedule?guild=1&side=profile",
      "https://stride.sharpen.here/apps/player/me?guild=1",
      302,
      "profile beside Stride",
    ],
    [
      "https://home.sharpen.here/?from=app&guild=1&side=profile",
      "https://home.sharpen.here/apps/me?guild=1",
      302,
      "profile beside Home",
    ],
    [
      "https://home.sharpen.here/apps?side=profile",
      "https://home.sharpen.here/apps/me",
      302,
      "profile beside Home, long form",
    ],
    // profile and labels
    [
      "https://sharpen.here/profile",
      "https://home.sharpen.here/apps/me",
      302,
      "apex profile",
    ],
    [
      `https://sharpen.here/s/${LABEL}`,
      `https://grind.sharpen.here/s/${LABEL}`,
      302,
      "label",
    ],
    // /auth/* off the auth host
    [
      "https://go.sharpen.here/auth/discord?next=%2Fgo",
      "https://auth.sharpen.here/auth/discord?next=%2Fgo",
      302,
      "go auth",
    ],
    [
      "https://home.sharpen.here/auth/logout",
      "https://auth.sharpen.here/auth/logout",
      302,
      "home auth",
    ],
    [
      "https://frontoffice.sharpen.here/auth/callback?code=1",
      "https://auth.sharpen.here/auth/callback?code=1",
      302,
      "admin auth",
    ],
    // legal pages belong to the apex
    [
      "https://home.sharpen.here/terms",
      "https://sharpen.here/terms",
      301,
      "terms",
    ],
    [
      "https://rally.sharpen.here/privacy",
      "https://sharpen.here/privacy",
      301,
      "privacy",
    ],
    [
      "https://frontoffice.sharpen.here/bot",
      "https://sharpen.here/bot",
      301,
      "bot",
    ],
    // /index.html
    [
      "https://sharpen.here/index.html",
      "https://sharpen.here/",
      302,
      "apex index",
    ],
    [
      "https://rally.sharpen.here/index.html?x=1",
      "https://rally.sharpen.here/?x=1",
      302,
      "gameday index",
    ],
    // a path a host does not own
    [
      "https://rally.sharpen.here/settings",
      "https://frontoffice.sharpen.here/settings",
      302,
      "gameday settings",
    ],
    [
      "https://stride.sharpen.here/sessions",
      "https://frontoffice.sharpen.here/sessions",
      302,
      "player sessions",
    ],
    [
      `https://frontoffice.sharpen.here/s/${LABEL}`,
      `https://grind.sharpen.here/s/${LABEL}`,
      302,
      "admin label",
    ],
    [
      "https://auth.sharpen.here/dashboard?x=1",
      "https://frontoffice.sharpen.here/?x=1",
      302,
      "auth dashboard",
    ],
    [
      "https://rally.sharpen.localhost/settings?guild=1",
      "https://frontoffice.sharpen.localhost/settings?guild=1",
      302,
      "dev host",
    ],
  ];
  for (const [from, to, status, name] of rows)
    it(`${name}: ${from}`, async () => {
      const result = await answer(from);
      expect(result.status).toBe(status);
      expect(result.location).toBe(to);
    });

  it("keeps a signed-in person on the public homepage with access to My apps", async () => {
    const { status, location, response } = await answer(
      "https://sharpen.here/",
      {
        headers: { Cookie: await signedInCookie() },
      },
    );
    expect(status).toBe(200);
    expect(location).toBeNull();
    expect(await response.text()).toContain(
      'href="https://home.sharpen.here/?from=app">My apps</a>',
    );
  });

  it("keeps the marketing page on the apex root for a signed-out visitor", async () => {
    const { status, location, response } = await answer(
      "https://sharpen.here/",
    );
    expect(status).toBe(200);
    expect(location).toBeNull();
    expect(await response.text()).toContain(
      'href="https://auth.sharpen.here/">Sign in</a>',
    );
  });

  it("sends a signed-out visit to go on to auth and back through go", async () => {
    const { location } = await answer("https://go.sharpen.here/");
    expect(location).toBe("https://auth.sharpen.here/?next=%2Fgo");
  });
});

describe("the apex keeps the old app paths", () => {
  for (const path of [
    "/apps/gameday",
    "/apps/player",
    "/apps/sharpening",
    `/apps/gameday/${GAME}`,
    "/apps/gameday/team/lineup",
  ])
    it(`serves ${path}`, async () => {
      const { status, location } = await answer(`https://sharpen.here${path}`);
      expect(status).toBe(200);
      expect(location).toBeNull();
    });
});

describe("each app is served on its own host", () => {
  for (const [host, path] of [
    ["frontoffice.sharpen.here", "/"],
    ["frontoffice.sharpen.here", "/sessions"],
    ["rally.sharpen.here", "/"],
    ["rally.sharpen.here", `/${GAME}`],
    ["stride.sharpen.here", "/"],
    ["grind.sharpen.here", "/"],
    ["grind.sharpen.here", `/s/${LABEL}`],
    ["home.sharpen.here", "/?from=app"],
    ["admin.sharpen.here", "/sessions"],
    ["gameday.sharpen.here", `/${GAME}`],
    ["player.sharpen.here", "/apps/player/schedule"],
    ["sharpening.sharpen.here", `/s/${LABEL}`],
  ])
    it(`${host}${path}`, async () => {
      const { status, location, response } = await answer(
        `https://${host}${path}`,
      );
      expect(status).toBe(200);
      expect(location).toBeNull();
      const html = await response.text();
      expect(html).toMatch(/<!doctype html>|<html/i);
      expect(html).not.toContain('aria-label="Explore the apps"');
    });

  it("player root is the player app, not a redirect to the apex", async () => {
    const { status, location } = await answer("https://stride.sharpen.here/");
    expect(status).toBe(200);
    expect(location).toBeNull();
  });
});

describe("exemptions", () => {
  it("never redirects frame_id or iframe requests", async () => {
    for (const url of [
      "https://frontoffice.sharpen.here/settings?frame_id=1",
      "https://rally.sharpen.here/sessions?frame_id=1",
      "https://sharpen.here/dashboard?frame_id=1",
      "https://home.sharpen.here/terms?frame_id=1",
    ])
      expect((await answer(url)).location, url).toBeNull();
    for (const url of [
      "https://sharpen.here/dashboard",
      "https://rally.sharpen.here/settings",
      "https://home.sharpen.here/apps/gameday",
    ])
      expect(
        (await answer(url, { headers: { "Sec-Fetch-Dest": "iframe" } }))
          .location,
        url,
      ).toBeNull();
  });

  it("still frames the Activity root", async () => {
    for (const url of [
      "https://sharpen.here/?frame_id=1",
      "https://sharpen.example/?frame_id=1",
    ]) {
      const { response } = await answer(url);
      expect(response.status, url).toBe(200);
      expect(response.headers.get("Content-Security-Policy"), url).toContain(
        "frame-ancestors 'self' https://discord.com",
      );
    }
  });

  it("never frames the auth host or a bare page root", async () => {
    for (const url of ["https://auth.sharpen.here/", "https://sharpen.here/"]) {
      const { response } = await answer(url);
      expect(response.headers.get("Content-Security-Policy"), url).toContain(
        "frame-ancestors 'none'",
      );
    }
  });

  it("answers APIs and the health check on every host without a redirect", async () => {
    for (const host of HOSTS) {
      const api = await answer(`https://${host}/api/session`);
      expect(api.status, host).toBe(401);
      expect(api.location, host).toBeNull();
      const health = await answer(`https://${host}/health`);
      expect(health.status, host).toBe(200);
      const emojis = await answer(`https://${host}/emojis.js`);
      expect(emojis.status, host).toBe(200);
      expect(emojis.location, host).toBeNull();
    }
  });

  it("leaves a POST alone on any host", async () => {
    const { status, location } = await answer(
      "https://rally.sharpen.here/signin",
      {
        method: "POST",
        body: "{}",
      },
    );
    expect(location).toBeNull();
    expect(status).not.toBe(302);
  });

  it("behaves as before on one origin", async () => {
    for (const path of ["/dashboard", "/apps/gameday", "/profile", "/signin"]) {
      const { location } = await answer(`https://sharpen.example${path}`);
      expect(location?.startsWith("https://"), path).not.toBe(true);
    }
    expect((await answer("https://sharpen.example/dashboard")).status).toBe(
      200,
    );
  });
});

describe("the public guides and rinks", () => {
  const PUBLIC = ["guides.sharpen.here", "rinks.sharpen.here"];

  it("answer no API and take no write, also for a signed-in administrator", async () => {
    await registeredHandle(creation());
    outbound.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/users/@me/guilds"))
        return Response.json([
          { id: guildId, name: "Server", permissions: "8" },
        ]);
      if (/\/guilds\/\d+\/members\/\d+$/.test(url))
        return Response.json({
          roles: ["1"],
          user: { id: "100000000000000301", username: "Viewer" },
        });
      if (url.endsWith("/roles"))
        return Response.json([
          { id: guildId, name: "Everyone", permissions: "0" },
          { id: "1", name: "Admin", permissions: "8" },
        ]);
      if (/\/guilds\/\d+$/.test(url))
        return Response.json({ id: guildId, owner_id: "100000000000000099" });
      if (url.endsWith("/channels")) return Response.json([]);
      return new Response("{}", { status: 404 });
    });
    const { cookie } = await signedIn({ id: "100000000000000301" });
    const read = { Cookie: cookie, "X-Sharpen-Guild": guildId };
    const status = async (url: string, init?: RequestInit) => {
      const response = await get(url, init);
      await response.body?.cancel();
      return response.status;
    };
    expect(
      await status("https://stride.sharpen.here/api/dashboard", {
        headers: read,
      }),
    ).toBe(200);
    for (const host of PUBLIC) {
      const origin = `https://${host}`;
      for (const path of ["/api", "/api/dashboard", "/api/me"])
        expect(await status(origin + path, { headers: read }), path).toBe(404);
      for (const path of ["/api/player/action", "/interactions", "/"])
        expect(
          await status(origin + path, {
            method: "POST",
            headers: {
              ...read,
              Origin: origin,
              "Content-Type": "application/json",
            },
            body: "{}",
          }),
          `${host}${path}`,
        ).toBe(404);
      expect(await status(`${origin}/`), host).toBe(200);
      expect(await status(`${origin}/`, { method: "HEAD" }), host).toBe(200);
      expect(await status(`${origin}/health`), host).toBe(200);
    }
  });

  it("are never framed", async () => {
    for (const url of [
      "https://guides.sharpen.here/",
      "https://rinks.sharpen.here/",
      "https://rinks.sharpen.here/everett",
      "https://rinks.sharpen.here/everett?frame_id=1",
      "https://rinks.sharpen.here/?frame_id=1",
    ]) {
      const response = await get(url);
      await response.body?.cancel();
      expect(response.headers.get("Content-Security-Policy"), url).toContain(
        "frame-ancestors 'none'",
      );
    }
  });
});

describe("unknown paths", () => {
  it("answer 404 on every host", async () => {
    for (const host of HOSTS) {
      const { status, location } = await answer(`https://${host}/no-such-page`);
      expect(status, host).toBe(404);
      expect(location, host).toBeNull();
    }
  });
  it("refuse a host nobody owns", async () => {
    expect((await answer("https://app.sharpen.here/")).status).toBe(404);
  });
});

describe("sign-in round trip through auth and back", () => {
  const asked = "/apps/gameday?guild=100000000000000001";
  it("an app host sends a signed-out visitor to auth with the page it asked for", async () => {
    const { location } = await answer(
      `https://rally.sharpen.here/signin?next=${encodeURIComponent(asked)}`,
    );
    expect(location).toBe(
      `https://auth.sharpen.here/?next=${encodeURIComponent(asked)}`,
    );
    const page = await answer(location ?? "");
    expect(page.status).toBe(200);
    expect(await page.response.text()).toContain(
      `/auth/discord?next=${encodeURIComponent(asked)}`,
    );
  });

  it("auth sends a signed-in person back to the app's own host", async () => {
    const { location } = await answer(
      `https://auth.sharpen.here/?next=${encodeURIComponent(asked)}`,
      { headers: { Cookie: await signedInCookie() } },
    );
    expect(location).toBe(
      "https://rally.sharpen.here/?guild=100000000000000001",
    );
  });

  it("never sends a person to a host outside the table", async () => {
    const hostile = [
      "https://evil.example/",
      "https://rally.sharpen.here/x",
      "//evil.example",
      "//home.sharpen.here/x",
      "https://sharpen.here.evil.example/",
      "/%2F%2Fevil.example",
      "/\tevil",
      "/apps/gameday/..%2F..%2F/evil",
    ];
    const cookie = await signedInCookie();
    for (const next of hostile) {
      const { location } = await answer(
        `https://auth.sharpen.here/?next=${encodeURIComponent(next)}`,
        { headers: { Cookie: cookie } },
      );
      const host = location ? new URL(location).host : null;
      expect(host && HOSTS.includes(host), `${next} -> ${location}`).toBe(true);
    }
  });
});

const hopLimit = 8;
/** Follow redirects by hand, carrying the cookie, and return every URL visited. */
const follow = async (start: string, cookie?: string) => {
  const chain = [start];
  let url = start;
  for (let hop = 0; hop < hopLimit; hop++) {
    const { status, location } = await answer(
      url,
      cookie ? { headers: { Cookie: cookie } } : undefined,
    );
    if (status < 300 || status > 399 || !location) return { chain, status };
    url = new URL(location, url).href;
    chain.push(url);
  }
  return { chain, status: -1 };
};
const revokedCookie = async () => {
  const gone = await signedIn({ id: "100000000000000042", name: "Gone" });
  await endSession(
    new Request("https://sharpen.example/api/session", {
      headers: { Cookie: gone.cookie },
    }),
    env as unknown as Env,
  );
  return gone.cookie;
};

describe("hostile paths on app hosts", () => {
  it("never redirect outside the host table", async () => {
    const paths = [
      "/%2F%2Fevil.example",
      "/\\evil.example/settings",
      "//evil.example/sessions",
      "/@evil.example",
    ];
    for (const host of HOSTS) {
      for (const path of paths) {
        const { location } = await answer(`https://${host}${path}`);
        if (location)
          expect(HOSTS, `${host}${path} -> ${location}`).toContain(
            new URL(location).host,
          );
      }
    }
  });
});

describe("host variants", () => {
  it("treats a trailing dot and upper case as the same host", async () => {
    for (const host of [
      "go.sharpen.here.",
      "GO.Sharpen.Here",
      "rally.sharpen.here.",
    ]) {
      const { status } = await answer(`https://${host}/no-such-page`);
      expect(status, host).toBe(404);
    }
    const dotted = await answer("https://sharpen.here./dashboard");
    expect(dotted.location).toBe("https://frontoffice.sharpen.here/");
    const upper = await answer("https://SHARPEN.HERE/dashboard");
    expect(upper.location).toBe("https://frontoffice.sharpen.here/");
  });

  it("keeps the port out of the decision", async () => {
    const { location } = await answer("https://sharpen.here:8443/dashboard");
    expect(location).toBe("https://frontoffice.sharpen.here:8443/");
  });

  it("answers 404 for a subdomain of a role, on every path", async () => {
    for (const path of ["/", "/go", "/signin", "/dashboard", "/no-such-page"]) {
      const { status, location } = await answer(
        `https://x.rally.sharpen.here${path}`,
      );
      expect(status, path).toBe(404);
      expect(location, path).toBeNull();
    }
    expect((await answer("https://nobody.sharpen.here/go")).status).toBe(404);
  });
});

describe("redirect chains end", () => {
  const starts = [
    "https://sharpen.here/dashboard",
    "https://sharpen.here/apps",
    "https://sharpen.here/profile",
    "https://sharpen.here/signin",
    "https://go.sharpen.here/",
    "https://go.sharpen.here/go",
    "https://home.sharpen.here/",
    "https://home.sharpen.here/apps",
    "https://auth.sharpen.here/",
    "https://auth.sharpen.here/signin",
    "https://rally.sharpen.here/signin",
    "https://rally.sharpen.here/settings",
  ];
  const states = {
    "signed in": signedInCookie,
    "signed out": async () => undefined,
    revoked: revokedCookie,
  };
  for (const [name, cookie] of Object.entries(states)) {
    it(`ends within the hop limit and inside the host table, ${name}`, async () => {
      const value = await cookie();
      for (const start of starts) {
        const { chain, status } = await follow(start, value);
        expect(status, `${start}: ${chain.join(" > ")}`).not.toBe(-1);
        for (const url of chain)
          expect(HOSTS, `${start}: ${chain.join(" > ")}`).toContain(
            new URL(url).host,
          );
      }
    });
  }

  it("sends a revoked session to auth, never into a loop", async () => {
    const { chain } = await follow(
      "https://go.sharpen.here/",
      await revokedCookie(),
    );
    expect(chain.at(-1)).toContain("https://auth.sharpen.here/");
  });
});

describe("methods and CSP", () => {
  it("does not redirect a POST to /dashboard on the apex", async () => {
    const { location } = await answer("https://sharpen.here/dashboard", {
      method: "POST",
      body: "{}",
    });
    expect(location).toBeNull();
  });

  it("sends the framing policy with every app-host root", async () => {
    for (const host of HOSTS.slice(1)) {
      const { response } = await answer(`https://${host}/`);
      const csp = response.headers.get("Content-Security-Policy");
      expect(csp, host).toContain("default-src 'self'");
      // App roots can open inside Discord; the auth host is never framed.
      expect(csp, host).toContain(
        host === "auth.sharpen.here"
          ? "frame-ancestors 'none'"
          : "frame-ancestors 'self' https://discord.com",
      );
    }
  });
});
