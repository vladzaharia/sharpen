import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  cookieDomain,
  type HostRole,
  hostMode,
  hostRole,
  internalPath,
  oauthHost,
  ownerOf,
  PAGE_HOSTS,
  publicUrl,
} from "../src/hosts";
import { hostRedirect } from "../src/index";
import { dashboardPage } from "../src/web-routes";

const GAME = "123e4567-e89b-42d3-a456-426614174000";
const ALL_ROLES: HostRole[] = [
  "apex",
  "go",
  "auth",
  "home",
  "admin",
  "gameday",
  "player",
  "sharpening",
  "docs",
];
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

// Every route in web/router.tsx, with sample parameters.
const ROUTES = [
  "/",
  "/dashboard",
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
    ]);
    expect(hostRole("app.sharpen.here")).toBeNull();
    expect(hostRole("evil.sharpen.here.example")).toBe("apex");
    expect(hostMode("evil.sharpen.here.example")).toBe("single");
  });

  it("separates production, dev and single-host", () => {
    expect(hostMode("gameday.sharpen.here")).toBe("production");
    expect(hostMode("gameday.sharpen.localhost")).toBe("dev");
    expect(hostRole("gameday.sharpen.localhost")).toBe("gameday");
    for (const host of ["127.0.0.1", "sharpen.example", "x.workers.dev"])
      expect(hostMode(host)).toBe("single");
    expect(cookieDomain("auth.sharpen.here")).toBe("sharpen.here");
    expect(cookieDomain("sharpen.example")).toBeUndefined();
  });

  it("runs OAuth on auth only", () => {
    expect(
      (
        [
          "apex",
          "go",
          "auth",
          "home",
          "admin",
          "gameday",
          "player",
          "sharpening",
          "docs",
        ] as const
      ).filter(oauthHost),
    ).toEqual(["auth"]);
  });

  it("covers every route the router and the server know", () => {
    for (const path of ROUTES)
      if (path !== "/") expect(dashboardPage(path), path).toBe(true);
  });

  it("round trips every route and query once every host serves its pages", () => {
    const every = new Set<HostRole>(ALL_ROLES);
    for (const path of [...ROUTES, "/docs", "/docs/admin/games"]) {
      for (const tail of ["", "?guild=1&sig=ab", "?from=app#top"]) {
        const full = `${path}${tail}`;
        const url = new URL(publicUrl(full, "https://sharpen.here", every));
        expect(`${internalPath(url)}${url.search}${url.hash}`, full).toBe(full);
        expect(url.hostname, full).toBe(
          ownerOf(path) === "apex"
            ? "sharpen.here"
            : `${ownerOf(path)}.sharpen.here`,
        );
      }
    }
    expect(publicUrl("/go", "https://sharpen.here", every)).toBe(
      "https://go.sharpen.here/",
    );
    expect(
      publicUrl("/apps/gameday?guild=1", "https://sharpen.here", every),
    ).toBe("https://gameday.sharpen.here/?guild=1");
  });

  it("leaves pages on the apex while only the apex serves them", () => {
    expect(
      publicUrl(
        "/apps/gameday?guild=1",
        "https://sharpen.here",
        new Set<HostRole>(["apex"]),
      ),
    ).toBe("https://sharpen.here/apps/gameday?guild=1");
    expect(publicUrl("/apps", "https://sharpen.example")).toBe("/apps");
    expect(ownerOf("/apps/gameday?guild=1")).toBe("gameday");
    expect(ownerOf("/profile#x")).toBe("player");
  });

  it("maps a host-rooted path onto its app", () => {
    const at = (host: string, path: string) =>
      internalPath(new URL(`https://${host}${path}`));
    expect(at("gameday.sharpen.here", "/")).toBe("/apps/gameday");
    expect(at("gameday.sharpen.here", `/${GAME}`)).toBe(
      `/apps/gameday/${GAME}`,
    );
    expect(at("admin.sharpen.here", "/")).toBe("/dashboard");
    expect(at("admin.sharpen.here", "/teams/abc")).toBe("/teams/abc");
    expect(at("player.sharpen.here", "/")).toBe("/apps/player");
    expect(at("sharpening.sharpen.here", "/")).toBe("/apps/sharpening");
    expect(at("sharpening.sharpen.here", "/s/0123456789AB")).toBe(
      "/s/0123456789AB",
    );
    expect(at("home.sharpen.here", "/")).toBe("/apps");
    expect(at("auth.sharpen.here", "/")).toBe("/signin");
    expect(at("sharpen.here", "/apps/gameday")).toBe("/apps/gameday");
    expect(at("gameday.sharpen.here", "/settings")).toBe("/settings");
    expect(at("gameday.sharpen.here", "/apps")).toBe("/apps");
    expect(at("gameday.sharpen.here", `/${GAME}`)).toBe(
      `/apps/gameday/${GAME}`,
    );
    expect(at("go.sharpen.here", "/")).toBe("/go");
  });

  it("serves pages from every host", () => {
    expect([...PAGE_HOSTS]).toEqual([...ALL_ROLES]);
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

  it("answers /health on every host", async () => {
    for (const host of HOSTS) {
      const response = await get(`https://${host}/health`);
      expect(response.status, host).toBe(200);
    }
  });

  it("sends a page to the host that owns it", async () => {
    expect(await location("https://go.sharpen.here/?guild=1", 302)).toBe(
      "https://auth.sharpen.here/?next=%2Fgo",
    );
    expect(await location("https://auth.sharpen.here/dashboard?x=1", 302)).toBe(
      "https://admin.sharpen.here/?x=1",
    );
    expect(await location("https://admin.sharpen.here/dashboard", 301)).toBe(
      "https://admin.sharpen.here/",
    );
    expect(await location("https://admin.sharpen.here/apps/gameday", 301)).toBe(
      "https://gameday.sharpen.here/",
    );
    expect(
      await location("https://gameday.sharpen.here/settings?x=1", 302),
    ).toBe("https://admin.sharpen.here/settings?x=1");
    expect(await location("https://gameday.sharpen.here/index.html", 302)).toBe(
      "https://gameday.sharpen.here/",
    );
    expect(await location("https://gameday.sharpen.here/auth//evil", 302)).toBe(
      "https://auth.sharpen.here/auth//evil",
    );
    expect(
      await location("https://gameday.sharpen.localhost/settings?guild=1", 302),
    ).toBe("https://admin.sharpen.localhost/settings?guild=1");
    expect(
      await location("https://go.sharpen.here/auth/discord?next=%2F", 302),
    ).toBe("https://auth.sharpen.here/auth/discord?next=%2F");
  });

  it("does not redirect framed requests, APIs, POSTs or the activity login", async () => {
    const framed = await get("https://gameday.sharpen.here/?frame_id=1");
    expect(framed.headers.get("Location")).toBeNull();
    const iframe = await get("https://gameday.sharpen.here/", {
      headers: { "Sec-Fetch-Dest": "iframe" },
    });
    expect(iframe.headers.get("Location")).toBeNull();
    expect((await get("https://admin.sharpen.here/api/session")).status).toBe(
      401,
    );
    const interactions = await get("https://go.sharpen.here/interactions", {
      method: "POST",
      body: "{}",
    });
    expect(interactions.headers.get("Location")).toBeNull();
    expect(interactions.status).toBe(401);
    const activity = await get("https://gameday.sharpen.here/auth/activity", {
      method: "POST",
      body: "{}",
    });
    expect(activity.headers.get("Location")).toBeNull();
    expect(
      (await get("https://gameday.sharpen.here/auth/activity")).status,
    ).toBe(405);
  });

  it("redirects HEAD like GET", async () => {
    const response = await get("https://admin.sharpen.here/dashboard", {
      method: "HEAD",
    });
    expect(response.status).toBe(301);
    expect(response.headers.get("Location")).toBe(
      "https://admin.sharpen.here/",
    );
  });

  it("refuses a name nobody owns", async () => {
    expect((await get("https://app.sharpen.here/")).status).toBe(404);
    expect((await get("https://foo.sharpen.localhost/")).status).toBe(404);
  });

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
    expect(go("/", "gameday.sharpen.here")).toBeNull();
    expect(go("/auth/discord?next=%2F", "gameday.sharpen.here")).toBe(
      "https://auth.sharpen.here/auth/discord?next=%2F",
    );
    expect(go("/dashboard", "auth.sharpen.here")).toBe(
      "https://admin.sharpen.here/",
    );
  });
});
