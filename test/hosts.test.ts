import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  cookieDomain,
  hostMode,
  hostRole,
  internalPath,
  oauthHost,
  ownerOf,
  PAGE_HOSTS,
  publicUrl,
} from "../src/hosts";
import { dashboardPage } from "../src/web-routes";

const HOSTS = [
  "sharpen.here",
  "go.sharpen.here",
  "auth.sharpen.here",
  "home.sharpen.here",
  "admin.sharpen.here",
  "gameday.sharpen.here",
  "player.sharpen.here",
  "sharpening.sharpen.here",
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
  "/apps/gameday/abc",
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

  it("runs OAuth on five hosts", () => {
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
        ] as const
      ).filter(oauthHost),
    ).toEqual(["apex", "auth", "gameday", "player", "sharpening"]);
  });

  it("covers every route the router and the server know", () => {
    for (const path of ROUTES)
      if (path !== "/") expect(dashboardPage(path), path).toBe(true);
  });

  it("round trips every route on its public address", () => {
    for (const path of ROUTES) {
      const url = new URL(publicUrl(path, "https://sharpen.here"));
      expect(internalPath(url), path).toBe(path);
    }
    expect(publicUrl("/apps", "https://sharpen.example")).toBe("/apps");
  });

  it("maps a host-rooted path onto its app", () => {
    const at = (host: string, path: string) =>
      internalPath(new URL(`https://${host}${path}`));
    expect(at("gameday.sharpen.here", "/")).toBe("/apps/gameday");
    expect(at("gameday.sharpen.here", "/abc")).toBe("/apps/gameday/abc");
    expect(at("admin.sharpen.here", "/")).toBe("/dashboard");
    expect(at("admin.sharpen.here", "/teams/abc")).toBe("/teams/abc");
    expect(at("player.sharpen.here", "/")).toBe("/profile");
    expect(at("sharpening.sharpen.here", "/")).toBe("/apps/sharpening");
    expect(at("sharpening.sharpen.here", "/s/0123456789AB")).toBe(
      "/s/0123456789AB",
    );
    expect(at("home.sharpen.here", "/")).toBe("/apps");
    expect(at("auth.sharpen.here", "/")).toBe("/signin");
    expect(at("sharpen.here", "/apps/gameday")).toBe("/apps/gameday");
    for (const path of ROUTES) expect(ownerOf(path)).toBeTruthy();
  });

  it("serves pages from the apex only, for now", () => {
    expect([...PAGE_HOSTS]).toEqual(["apex"]);
  });
});

describe("hosts answer today", () => {
  const get = (url: string, init?: RequestInit) =>
    SELF.fetch(url, { redirect: "manual", ...init });
  const location = async (url: string) => {
    const response = await get(url);
    expect(response.status, url).toBe(302);
    return response.headers.get("Location");
  };

  it("answers /health on every host", async () => {
    for (const host of HOSTS) {
      const response = await get(`https://${host}/health`);
      expect(response.status, host).toBe(200);
    }
  });

  it("sends each root to the equivalent page on the apex", async () => {
    const apex = "https://sharpen.here";
    expect(await location("https://go.sharpen.here/?guild=1")).toBe(
      `${apex}/?guild=1`,
    );
    expect(await location("https://auth.sharpen.here/?next=%2Fprofile")).toBe(
      `${apex}/signin?next=%2Fprofile`,
    );
    expect(await location("https://home.sharpen.here/?from=app")).toBe(
      `${apex}/apps?from=app`,
    );
    expect(await location("https://admin.sharpen.here/")).toBe(
      `${apex}/dashboard`,
    );
    expect(await location("https://admin.sharpen.here/teams/abc")).toBe(
      `${apex}/teams/abc`,
    );
    expect(await location("https://gameday.sharpen.here/")).toBe(
      `${apex}/apps/gameday`,
    );
    expect(await location("https://gameday.sharpen.here/abc")).toBe(
      `${apex}/apps/gameday/abc`,
    );
    expect(await location("https://player.sharpen.here/")).toBe(
      `${apex}/profile`,
    );
    expect(await location("https://sharpening.sharpen.here/")).toBe(
      `${apex}/apps/sharpening`,
    );
    expect(
      await location("https://sharpening.sharpen.here/s/0123456789AB"),
    ).toBe(`${apex}/s/0123456789AB`);
    expect(
      await location("https://go.sharpen.here/auth/discord?next=%2F"),
    ).toBe(`${apex}/auth/discord?next=%2F`);
  });

  it("does not redirect framed requests or APIs", async () => {
    expect(
      (await get("https://gameday.sharpen.here/?frame_id=1")).status,
    ).not.toBe(302);
    expect((await get("https://admin.sharpen.here/api/session")).status).toBe(
      401,
    );
  });

  it("refuses a name nobody owns", async () => {
    expect((await get("https://app.sharpen.here/")).status).toBe(404);
  });

  it("leaves the apex and single-host origins as they were", async () => {
    expect((await get("https://sharpen.here/")).status).toBe(200);
    expect((await get("https://sharpen.example/")).status).toBe(200);
  });
});
