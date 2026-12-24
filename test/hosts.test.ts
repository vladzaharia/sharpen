import {
  createExecutionContext,
  env,
  SELF,
  waitOnExecutionContext,
} from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { accountOrigins } from "../src/accounts/options";
import type { Env } from "../src/env";
import {
  cookieDomain,
  hostMode,
  hostRole,
  internalPath,
  originOf,
  ownerOf,
  productionOrigins,
  publicUrl,
} from "../src/hosts";
import worker, { hostRedirect } from "../src/index";
import { dashboardPage } from "../src/web-routes";

const GAME = "123e4567-e89b-42d3-a456-426614174000";
const HOSTS = [
  "sharpen.here",
  "go.sharpen.here",
  "auth.sharpen.here",
  "home.sharpen.here",
  "frontoffice.sharpen.here",
  "rally.sharpen.here",
  "stride.sharpen.here",
  "grind.sharpen.here",
  "docs.sharpen.here",
  "guide.sharpen.here",
  "guides.sharpen.here",
  "rinks.sharpen.here",
];

// Every route in web/router.tsx, with sample parameters.
const ROUTES = [
  "/",
  "/dashboard",
  "/sync-history",
  "/sessions",
  "/hollows",
  "/requests",
  "/settings",
  "/settings/team",
  "/profiles",
  "/profile",
  "/teams",
  "/teams/abc",
  "/games",
  "/games/abc",
  "/players",
  "/league",
  "/league/seasons/abc",
  "/labels",
  "/events/abc",
  "/apps",
  "/apps/sharpening",
  "/apps/gameday",
  `/apps/gameday/${GAME}`,
  "/apps/player",
  "/s/0123456789AB",
];

describe("host table", () => {
  it("gives every host its role", () => {
    expect(HOSTS.map(hostRole)).toEqual([
      "apex",
      "go",
      "auth",
      "home",
      "admin",
      "gameday",
      "player",
      "sharpening",
      "docs",
      "docs",
      "docs",
      "rinks",
    ]);
    expect(hostRole("app.sharpen.here")).toBeNull();
    expect(hostRole("evil.sharpen.here.example")).toBe("apex");
    expect(hostMode("evil.sharpen.here.example")).toBe("single");
  });

  it("separates production, dev and single-host", () => {
    expect(hostMode("rally.sharpen.here")).toBe("production");
    expect(hostMode("rally.sharpen.localhost")).toBe("dev");
    expect(hostRole("rally.sharpen.localhost")).toBe("gameday");
    for (const host of ["127.0.0.1", "sharpen.example", "x.workers.dev"])
      expect(hostMode(host)).toBe("single");
    expect(cookieDomain("auth.sharpen.here")).toBe("sharpen.here");
    expect(cookieDomain("sharpen.example")).toBeUndefined();
  });

  it("covers every route the router and the server know", () => {
    for (const path of ROUTES)
      if (path !== "/") expect(dashboardPage(path), path).toBe(true);
  });

  it("round trips every route and query once every host serves its pages", () => {
    for (const path of [
      ...ROUTES,
      "/docs",
      "/docs/admin/games",
      "/rinks",
      "/rinks/everett",
    ]) {
      for (const tail of ["", "?guild=1&sig=ab", "?from=app#top"]) {
        const full = `${path}${tail}`;
        const url = new URL(publicUrl(full, "https://sharpen.here"));
        expect(`${internalPath(url)}${url.search}${url.hash}`, full).toBe(full);
        expect(url.hostname, full).toBe(
          new URL(originOf("https://sharpen.here", ownerOf(path))).hostname,
        );
      }
    }
    expect(publicUrl("/go", "https://sharpen.here")).toBe(
      "https://go.sharpen.here/",
    );
    expect(publicUrl("/apps/gameday?guild=1", "https://sharpen.here")).toBe(
      "https://rally.sharpen.here/?guild=1",
    );
  });

  it("keeps single-host paths relative and identifies the app that owns a link", () => {
    expect(publicUrl("/apps", "https://sharpen.example")).toBe("/apps");
    expect(ownerOf("/apps/gameday?guild=1")).toBe("gameday");
    expect(ownerOf("/profile#x")).toBe("player");
  });

  it("maps a host-rooted path onto its app", () => {
    const at = (host: string, path: string) =>
      internalPath(new URL(`https://${host}${path}`));
    expect(at("rally.sharpen.here", "/")).toBe("/apps/gameday");
    expect(at("rally.sharpen.here", `/${GAME}`)).toBe(`/apps/gameday/${GAME}`);
    expect(at("frontoffice.sharpen.here", "/")).toBe("/dashboard");
    expect(at("frontoffice.sharpen.here", "/teams/abc")).toBe("/teams/abc");
    expect(at("stride.sharpen.here", "/")).toBe("/apps/player");
    expect(at("grind.sharpen.here", "/")).toBe("/apps/sharpening");
    expect(at("grind.sharpen.here", "/s/0123456789AB")).toBe("/s/0123456789AB");
    expect(at("home.sharpen.here", "/")).toBe("/apps");
    expect(at("auth.sharpen.here", "/")).toBe("/signin");
    expect(at("sharpen.here", "/apps/gameday")).toBe("/apps/gameday");
    expect(at("rally.sharpen.here", "/settings")).toBe("/settings");
    expect(at("rally.sharpen.here", "/apps")).toBe("/apps");
    expect(at("rally.sharpen.here", `/${GAME}`)).toBe(`/apps/gameday/${GAME}`);
    expect(at("go.sharpen.here", "/")).toBe("/go");
  });
});

describe("hosts answer", () => {
  const get = (url: string, init?: RequestInit) =>
    SELF.fetch(url, { redirect: "manual", ...init });
  const location = async (url: string, status: number) => {
    const response = await get(url);
    expect(response.status, url).toBe(status);
    return response.headers.get("Location");
  };

  it("answers /health on every origin the deploy checks, without a redirect", async () => {
    const checked = productionOrigins().map((at) => new URL(at).hostname);
    expect(checked).toContain("docs.sharpen.here");
    expect(checked).toContain("guide.sharpen.here");
    for (const host of new Set([...checked, ...HOSTS])) {
      const ctx = createExecutionContext();
      const response = await worker.fetch(
        new Request(`https://${host}/health`, { redirect: "manual" }),
        env as unknown as Env,
        ctx,
      );
      // Finish the directory bootstrap before the test resets storage.
      await waitOnExecutionContext(ctx);
      expect(response.status, host).toBe(200);
    }
  });

  it("sends a page to the host that owns it", async () => {
    expect(await location("https://go.sharpen.here/?guild=1", 302)).toBe(
      "https://auth.sharpen.here/?next=%2Fgo",
    );
    expect(await location("https://auth.sharpen.here/dashboard?x=1", 302)).toBe(
      "https://frontoffice.sharpen.here/?x=1",
    );
    expect(
      await location("https://frontoffice.sharpen.here/dashboard", 301),
    ).toBe("https://frontoffice.sharpen.here/");
    expect(
      await location("https://frontoffice.sharpen.here/apps/gameday", 301),
    ).toBe("https://rally.sharpen.here/");
    expect(await location("https://rally.sharpen.here/settings?x=1", 302)).toBe(
      "https://frontoffice.sharpen.here/settings?x=1",
    );
    expect(await location("https://rally.sharpen.here/index.html", 302)).toBe(
      "https://rally.sharpen.here/",
    );
    expect(await location("https://rally.sharpen.here/auth//evil", 302)).toBe(
      "https://auth.sharpen.here/auth//evil",
    );
    expect(
      await location("https://rally.sharpen.localhost/settings?guild=1", 302),
    ).toBe("https://frontoffice.sharpen.localhost/settings?guild=1");
    expect(
      await location("https://go.sharpen.here/auth/discord?next=%2F", 302),
    ).toBe("https://auth.sharpen.here/auth/discord?next=%2F");
  });

  it("sends the old addresses to the guides and the rinks", async () => {
    for (const [from, to] of [
      [
        "docs.sharpen.here/player/app?x=1",
        "guides.sharpen.here/player/app?x=1",
      ],
      ["docs.sharpen.here/", "guides.sharpen.here/"],
      ["guide.sharpen.here/", "guides.sharpen.here/"],
      [
        "guide.sharpen.here/player/app?x=1",
        "guides.sharpen.here/player/app?x=1",
      ],
      ["guide.sharpen.here/hone+", "guides.sharpen.here/hone+"],
      ["guide.sharpen.localhost/player", "guides.sharpen.localhost/player"],
      ["docs.sharpen.here/sitemap.xml", "guides.sharpen.here/sitemap.xml"],
      ["docs.sharpen.here/docs/start", "guides.sharpen.here/docs/start"],
      ["guides.sharpen.here/docs/start/apps", "guides.sharpen.here/start/apps"],
      ["docs.sharpen.here//evil.example", "guides.sharpen.here//evil.example"],
      ["docs.sharpen.localhost/player", "guides.sharpen.localhost/player"],
      [
        "sharpen.here/docs/admin/games?x=1",
        "guides.sharpen.here/admin/games?x=1",
      ],
      ["sharpen.here/rinks", "rinks.sharpen.here/"],
      [
        "sharpen.here/rinks/everett?sheet=2",
        "rinks.sharpen.here/everett?sheet=2",
      ],
      ["guides.sharpen.here/rinks/everett", "rinks.sharpen.here/everett"],
    ])
      expect(await location(`https://${from}`, 301), from).toBe(
        `https://${to}`,
      );
    for (const url of [
      "https://rinks.sharpen.here/terms",
      "https://guides.sharpen.here/privacy",
    ])
      expect(await location(url, 301)).toBe(
        `https://sharpen.here${new URL(url).pathname}`,
      );
  });

  it("lets no session travel from the public hosts", () => {
    const trusted = accountOrigins("https://auth.sharpen.here");
    for (const host of ["guides", "rinks", "docs", "guide"])
      expect(trusted).not.toContain(`https://${host}.sharpen.here`);
    expect(trusted).toContain("https://sharpen.here");
    expect(trusted).toContain("https://stride.sharpen.here");
  });

  it("answers the guides' other host as their first one, whatever is asked", async () => {
    const ask = async (label: string, method: string, path: string) => {
      const ctx = createExecutionContext();
      const response = await worker.fetch(
        new Request(`https://${label}.sharpen.here${path}`, {
          method,
          redirect: "manual",
        }),
        env as Env,
        ctx,
      );
      await waitOnExecutionContext(ctx);
      return [
        response.status,
        response.headers.get("Location"),
        response.headers.has("Set-Cookie"),
      ];
    };
    for (const [method, path] of [
      ["GET", "/start"],
      ["GET", "/api/session"],
      ["GET", "/auth/discord"],
      ["POST", "/"],
      ["POST", "/api/logout"],
      ["POST", "/interactions"],
    ] as const) {
      const other = await ask("guide", method, path);
      expect(other, `${method} ${path}`).toEqual(
        await ask("docs", method, path),
      );
      expect(other).toEqual([301, `https://guides.sharpen.here${path}`, false]);
    }
  });

  it.each(["guides.sharpen.here", "rinks.sharpen.here"])(
    "answers 404 to every API address and write on %s",
    async (host) => {
      for (const [method, path] of [
        ["GET", "/api"],
        ["GET", "/api/session"],
        ["HEAD", "/api/session"],
        ["GET", "/api/emojis"],
        ["POST", "/api/logout"],
        ["POST", "/"],
        ["PUT", "/"],
        ["PATCH", "/everett"],
        ["DELETE", "/everett"],
        ["POST", "/interactions"],
        ["POST", "/auth/logout"],
      ] as const) {
        const response = await get(`https://${host}${path}`, { method });
        expect(response.status, `${method} ${path}`).toBe(404);
        expect(response.headers.getSetCookie()).toEqual([]);
      }
    },
  );

  it("serves a rink page that is not stored, sets no cookie and cannot be framed", async () => {
    const framed: Record<string, string>[] = [
      {},
      { "Sec-Fetch-Dest": "iframe" },
    ];
    for (const path of ["/", "/everett", "/everett?frame_id=1"])
      for (const headers of framed) {
        const response = await get(`https://rinks.sharpen.here${path}`, {
          headers,
        });
        expect(response.status, path).toBe(200);
        expect(response.headers.get("Cache-Control")).toBe("private, no-store");
        expect(response.headers.getSetCookie()).toEqual([]);
        expect(response.headers.get("Content-Security-Policy")).toContain(
          "frame-ancestors 'none'",
        );
      }
  });

  it("does not redirect framed requests, APIs, POSTs or the activity login", async () => {
    const framed = await get("https://rally.sharpen.here/?frame_id=1");
    expect(framed.headers.get("Location")).toBeNull();
    const iframe = await get("https://rally.sharpen.here/", {
      headers: { "Sec-Fetch-Dest": "iframe" },
    });
    expect(iframe.headers.get("Location")).toBeNull();
    expect(
      (await get("https://frontoffice.sharpen.here/api/session")).status,
    ).toBe(401);
    const interactions = await get("https://go.sharpen.here/interactions", {
      method: "POST",
      body: "{}",
    });
    expect(interactions.headers.get("Location")).toBeNull();
    expect(interactions.status).toBe(401);
    const activity = await get("https://rally.sharpen.here/auth/activity", {
      method: "POST",
      body: "{}",
    });
    expect(activity.headers.get("Location")).toBeNull();
    expect((await get("https://rally.sharpen.here/auth/activity")).status).toBe(
      405,
    );
  });

  it("redirects HEAD like GET", async () => {
    const response = await get("https://frontoffice.sharpen.here/dashboard", {
      method: "HEAD",
    });
    expect(response.status).toBe(301);
    expect(response.headers.get("Location")).toBe(
      "https://frontoffice.sharpen.here/",
    );
  });

  it("refuses a name nobody owns", async () => {
    expect((await get("https://app.sharpen.here/")).status).toBe(404);
    expect((await get("https://foo.sharpen.localhost/")).status).toBe(404);
  });

  it.each(["stride", "rally", "home", "frontoffice", "grind"])(
    "answers 404 on %s to a path that begins with two slashes",
    async (host) => {
      for (const path of ["//", "//[", "//x:99999/"])
        expect(
          (await get(`https://${host}.sharpen.here${path}`)).status,
          path,
        ).toBe(404);
    },
  );

  it.each(HOSTS)(
    "keeps an odd address of My profile on our hosts: %s",
    (host) => {
      for (const path of [
        "//[",
        "//x:99999/apps?side=profile",
        "//evil.example/apps/player?side=profile",
        "/apps/player//evil.example?side=profile",
        "/profile?next=//evil.example",
      ]) {
        const url = new URL(`https://${host}${path}`);
        const to = hostRedirect(new Request(url), url)?.headers.get("location");
        if (to) expect(new URL(to).host, path).toMatch(/(^|\.)sharpen\.here$/);
      }
    },
  );

  it("leaves the apex and single-host origins as they were", async () => {
    expect((await get("https://sharpen.here/")).status).toBe(200);
    expect((await get("https://sharpen.example/")).status).toBe(200);
  });
});

describe("host redirect", () => {
  const go = (path: string, host: string) =>
    hostRedirect(
      new Request(`https://${host}${path}`),
      new URL(`https://${host}${path}`),
    )?.headers.get("location") ?? null;
  it("leaves an app host's page alone but still moves auth paths and the auth host's other pages", () => {
    expect(go("/", "rally.sharpen.here")).toBeNull();
    expect(go("/auth/discord?next=%2F", "rally.sharpen.here")).toBe(
      "https://auth.sharpen.here/auth/discord?next=%2F",
    );
    expect(go("/dashboard", "auth.sharpen.here")).toBe(
      "https://frontoffice.sharpen.here/",
    );
  });
});
