import { SELF } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  INSTALLABLE as APPS,
  appInstallRoute,
  appManifest,
} from "../src/app-install";
import { appGround, type Product } from "../src/core/app-names";
import { legacyAppRole, originOf } from "../src/hosts";
import { volumeOf } from "../src/shell/volume";

const get = (path: string) => SELF.fetch(`https://sharpen.example${path}`);
const manifest = async (id: string) =>
  (await (await get(`/apps/${id}/manifest.webmanifest`)).json()) as ReturnType<
    typeof appManifest
  >;

// A day with no holiday on: pages are asserted in the chosen theme.
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date"],
    now: Date.parse("2027-04-15T20:00:00Z"),
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("app manifests", () => {
  it("serves each app its own manifest without sign-in", async () => {
    const response = await get("/apps/gameday/manifest.webmanifest");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "application/manifest+json",
    );
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(await response.json()).toEqual({
      id: "/apps/gameday",
      name: "Rally",
      short_name: "Rally",
      start_url: "/apps/gameday",
      scope: "/apps/gameday",
      display: "fullscreen",
      launch_handler: { client_mode: "navigate-existing" },
      theme_color: "#000000",
      background_color: "#000000",
      icons: [
        {
          src: "/app-icons/gameday/192.png",
          sizes: "192x192",
          type: "image/png",
          purpose: "any",
        },
        {
          src: "/app-icons/gameday/512.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "any",
        },
        {
          src: "/app-icons/gameday/512-maskable.png",
          sizes: "512x512",
          type: "image/png",
          purpose: "maskable",
        },
      ],
    });
    const other = await manifest("sharpening");
    expect(other.name).toBe("Grind");
    expect(other.icons[0]?.src).toBe("/app-icons/sharpening/192.png");
    const player = await manifest("player");
    expect(player).toMatchObject({
      id: "/apps/player",
      name: "Stride",
      short_name: "Stride",
      start_url: "/apps/player",
      scope: "/apps/player",
    });
    expect(player.icons[0]?.src).toBe("/app-icons/player/192.png");
  });

  it("answers 404 for an unknown app", async () => {
    expect((await get("/apps/nope/manifest.webmanifest")).status).toBe(404);
  });

  it.each([
    ["launcher", "Sharpen Home", "/apps/home", "/apps/home?from=app"],
    ["auth", "Sharpen Auth", "/account", "/account"],
    ["dashboard", "Front Office", "/dashboard", "/dashboard"],
  ])(
    "pins %s independently of any user, server or deep link",
    async (id, name, scope, start_url) => {
      const body = await manifest(id);
      expect(body).toMatchObject({
        id: scope,
        name,
        short_name: name,
        start_url,
        scope,
        display: "fullscreen",
        launch_handler: { client_mode: "navigate-existing" },
      });
      const deep = await get(
        `/apps/${id}/manifest.webmanifest?guild=123&next=%2Fsettings&code=abc`,
      );
      expect(await deep.json()).toEqual(body);
    },
  );

  it("scopes each app to contain its own start_url and not another's", () => {
    for (const app of APPS) {
      const own = appManifest(app);
      expect(own.start_url.startsWith(own.scope)).toBe(true);
      for (const rival of APPS.filter(({ id }) => id !== app.id)) {
        const { start_url } = appManifest(rival);
        expect(start_url.startsWith(own.scope)).toBe(false);
      }
    }
  });
});

describe("app document head", () => {
  it.each([
    ["https://stride.sharpen.here/profile", "player", "Stride"],
    ["https://rally.sharpen.here/", "gameday", "Rally"],
    ["https://grind.sharpen.here/", "sharpening", "Grind"],
    ["https://frontoffice.sharpen.here/", "dashboard", "Front Office"],
    ["https://frontoffice.sharpen.here/settings", "dashboard", "Front Office"],
    [
      "https://frontoffice.sharpen.here/profile?id=1",
      "dashboard",
      "Front Office",
    ],
    ["https://grind.sharpen.here/s/0123456789AB", "sharpening", "Grind"],
    [
      "https://rally.sharpen.here/0123abcd-0123-4abc-8abc-0123456789ab",
      "gameday",
      "Rally",
    ],
  ])("%s shows its own mark in a tab or bookmark", async (url, id, name) => {
    const html = await (await SELF.fetch(url)).text();
    expect(html).toContain(`<title>${name}</title>`);
    expect(html).toContain(
      '<link rel="manifest" href="/manifest.webmanifest">',
    );
    expect(html).toContain(
      `<meta name="theme-color" content="${appGround(id as Product)}"`,
    );
    expect(html).toContain(
      `<html lang="en" data-app="${id}" data-volume="${volumeOf(id as Product, "/")}" data-theme="app"`,
    );
    expect(html).not.toContain('href="/app-icons/launcher/');
    expect(html.match(/rel="apple-touch-icon"/g)).toHaveLength(1);
    for (const size of [16, 32, 180])
      expect(html).toContain(`href="/app-icons/${id}/${size}.png"`);
    expect(html).toContain(`href="/app-icons/${id}/favicon.svg"`);
  });
  it.each([
    ["/apps/player", "app", "loud", ""],
    ["/apps/player/settings", "app", "loud", ""],
    ["/apps/gameday/team/settings", "app", "loud", ""],
    ["/apps/gameday/team/settings?tab=extra-usage", "app", "loud", ""],
    ["/apps/sharpening/hollows", "lime", "working", ""],
    ["/teams", "kraken", "calm", "dark"],
    ["/apps/player", "team", "loud", ""],
    ["/apps/gameday", "team-light", "loud", "light"],
    ["/apps/gameday", "team-dark", "loud", "dark"],
    ["/apps/gameday", "pride", "loud", "dark"],
    ["/apps/gameday", "made-up", "loud", ""],
  ])(
    "%s in %s is right before a style or script runs",
    async (path, theme, volume, scheme) => {
      const response = await SELF.fetch(`https://sharpen.example${path}`, {
        headers: { Cookie: `sharpen_theme=${theme}` },
      });
      const root = /<html[^>]*>/.exec(await response.text())?.[0] ?? "";
      expect(root).toContain(`data-volume="${volume}"`);
      expect(root).toContain(
        `data-theme="${theme === "made-up" ? "app" : theme}"`,
      );
      expect(root.includes("data-scheme")).toBe(!!scheme);
      if (scheme) expect(root).toContain(`data-scheme="${scheme}"`);
      expect(root).not.toContain("style");
    },
  );
  it.each([
    "/apps/gameday",
    "/apps/gameday/abc",
    "/apps/gameday/team/players?team=x",
  ])("%s carries the Rally head", async (path) => {
    const response = await get(path);
    expect(response.headers.get("content-type")).toContain("text/html");
    const html = await response.text();
    expect(html).toContain(
      '<link rel="manifest" href="/apps/gameday/manifest.webmanifest">',
    );
    expect(html).toContain(
      '<link rel="apple-touch-icon" sizes="180x180" href="/app-icons/gameday/180.png">',
    );
    expect(html).toContain(
      '<meta name="apple-mobile-web-app-title" content="Rally">',
    );
    expect(html).toContain(
      '<meta name="mobile-web-app-capable" content="yes">',
    );
    expect(html).toContain(
      '<meta name="apple-mobile-web-app-capable" content="yes">',
    );
    expect(html).not.toContain("apple-mobile-web-app-status-bar-style");
    expect(html).toContain("<title>Rally</title>");
  });

  it.each([
    "/apps/player",
    "/apps/player/games/abc",
    "/apps/player/players/p1",
  ])("%s carries the Stride head", async (path) => {
    const html = await (await get(path)).text();
    expect(html).toContain("/apps/player/manifest.webmanifest");
    expect(html).toContain("<title>Stride</title>");
    expect(html).not.toContain("/apps/gameday/");
  });

  it("carries the Grind head under its own route", async () => {
    const html = await (await get("/apps/sharpening")).text();
    expect(html).toContain("/apps/sharpening/manifest.webmanifest");
    expect(html).not.toContain("/apps/gameday/");
  });

  it.each([
    "/",
    "/docs",
    "/terms",
    "/apps/gameday?frame_id=1",
    "/auth/callback?error=access_denied",
  ])("%s has no manifest link", async (path) => {
    const response = await get(path);
    expect(await response.text()).not.toContain('rel="manifest"');
  });

  it.each(APPS.map(({ id, route }) => [id, route]))(
    "every icon the %s manifest and head list is a file in public/",
    async (id, route) => {
      const files = new Set(
        Object.keys(
          (
            import.meta as unknown as {
              glob(pattern: string): Record<string, unknown>;
            }
          ).glob("../public/app-icons/*/*.png"),
        ).map((path) => path.replace("../public", "")),
      );
      const listed = (await manifest(id)).icons.map(({ src }) => src);
      const page = await get(route);
      expect(page.status).toBe(200);
      expect(page.headers.get("Cache-Control")).toBe("no-store");
      const html = await page.text();
      expect(html).toContain(
        `<link rel="manifest" href="/apps/${id}/manifest.webmanifest">`,
      );
      expect(html.match(/rel="manifest"/g)).toHaveLength(1);
      const touch = /rel="apple-touch-icon"[^>]*href="([^"]+)"/.exec(html)?.[1];
      expect(touch).toBeDefined();
      for (const src of [...listed, touch as string])
        expect(files.has(src), src).toBe(true);
    },
  );

  it("keeps the manifest's own cache lifetime", async () => {
    const response = await get("/apps/gameday/manifest.webmanifest");
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=3600");
  });

  it.each([
    "/apps/player",
    "/apps/player/games/abc",
    "/apps/gameday",
    "/apps/gameday/team/players",
    "/apps/sharpening",
    "/apps/sharpening/sessions/s1",
    "/apps/home?from=app",
    "/dashboard",
  ])("%s returns there after sign-in", async (path) => {
    const next = encodeURIComponent(path);
    const signin = await get(`/signin?next=${next}`);
    expect(await signin.text()).toContain(`href="/auth/discord?next=${next}"`);
    const ip = { "CF-Connecting-IP": "203.0.113.7" };
    const begin = await SELF.fetch(
      `https://sharpen.example/auth/discord?next=${next}&interactive=1`,
      { headers: ip, redirect: "manual" },
    );
    const state = new URL(begin.headers.get("Location") ?? "").searchParams.get(
      "state",
    );
    const cookie = begin.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
    const denied = await SELF.fetch(
      `https://sharpen.example/auth/callback/discord?error=access_denied&state=${state}`,
      { headers: { ...ip, Cookie: cookie }, redirect: "manual" },
    );
    const cancelled = await SELF.fetch(
      new URL(denied.headers.get("Location") ?? "", "https://sharpen.example"),
      { headers: { ...ip, Cookie: cookie } },
    );
    expect(await cancelled.text()).toContain(`next=${next}`);
  });
});

describe("host-rooted manifests", () => {
  it.each([
    ["stride", "player"],
    ["rally", "gameday"],
    ["grind", "sharpening"],
    ["frontoffice", "dashboard"],
    ["auth", "auth"],
    ["home", "launcher"],
    ["docs", "launcher"],
  ])(
    "routes conventional root icons on %s without forwarding the visitor’s request",
    async (host, id) => {
      const origin = `https://${host}.sharpen.here`;
      const env = {
        ASSETS: {
          fetch: (req: Request) =>
            new Response(req.headers.has("cookie") ? "private" : req.url),
        },
      } as unknown as Env;
      for (const [path, file] of [
        ["favicon.ico", "favicon.ico"],
        ["apple-touch-icon.png", "180.png"],
        ["apple-touch-icon-precomposed.png", "180.png"],
      ]) {
        const page = new Request(`${origin}/${path}?guild=12`, {
          headers: { Cookie: "choice=12" },
        });
        const result = await appInstallRoute(page, env);
        expect(await result?.text()).toBe(`${origin}/app-icons/${id}/${file}`);
        expect(result?.headers.get("cache-control")).toBe(
          "public, max-age=3600",
        );
      }
    },
  );

  const hosted = (id: (typeof APPS)[number]["id"], path: string) =>
    SELF.fetch(
      `${originOf("https://sharpen.here", id === "dashboard" ? "admin" : id === "launcher" ? "home" : id)}${path}`,
      { redirect: "manual" },
    );

  it.each(APPS.map(({ id }) => id))(
    "%s serves a manifest rooted at its host",
    async (id) => {
      const response = await hosted(id, "/manifest.webmanifest");
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe(
        "application/manifest+json",
      );
      expect(response.headers.get("cache-control")).toBe(
        "public, max-age=3600",
      );
      const body = (await response.json()) as ReturnType<typeof appManifest>;
      expect(body).toMatchObject({
        id: "/",
        start_url: id === "launcher" ? "/?from=app" : "/",
        scope: "/",
        display: "fullscreen",
      });
      const app = APPS.find((candidate) => candidate.id === id);
      expect(body.name).toBe(app?.install.name);
      expect(body.icons.length).toBe(3);
      for (const icon of body.icons)
        expect(icon.src.startsWith(`/app-icons/${id}/`)).toBe(true);
    },
  );

  it.each(APPS.map(({ id }) => id))(
    "%s's document on its host links the host manifest",
    async (id) => {
      const page = await hosted(id, id === "launcher" ? "/?from=app" : "/");
      expect(page.status).toBe(200);
      expect(page.headers.get("cache-control")).toBe("no-store");
      const html = await page.text();
      expect(html).toContain(
        '<link rel="manifest" href="/manifest.webmanifest">',
      );
      expect(html).not.toContain(`/apps/${id}/manifest.webmanifest`);
      expect(html).toContain('rel="apple-touch-icon"');
      expect(html).not.toContain("apple-mobile-web-app-status-bar-style");
      for (const [orientation, dimensions] of [
        ["portrait", "1170x2532"],
        ["landscape", "2532x1170"],
      ]) {
        expect(html).toContain(
          `<link rel="apple-touch-startup-image" media="(device-width: 390px) and (device-height: 844px) and (-webkit-device-pixel-ratio: 3) and (orientation: ${orientation})" href="/app-icons/${id}/startup/${dimensions}.png">`,
        );
      }
    },
  );

  it.each(["sharpen.here", "go", "guides", "rinks"])(
    "%s has no host manifest",
    async (name) => {
      const host = name === "sharpen.here" ? name : `${name}.sharpen.here`;
      const response = await SELF.fetch(
        `https://${host}/manifest.webmanifest`,
        {
          redirect: "manual",
        },
      );
      expect(response.status).toBe(404);
    },
  );

  it.each(
    APPS.filter(({ route }) => legacyAppRole(route)).map(({ id, route }) => [
      id,
      route,
    ]),
  )(
    "the apex keeps the old %s manifest and document without a redirect",
    async (id, route) => {
      const response = await SELF.fetch(
        `https://sharpen.here/apps/${id}/manifest.webmanifest`,
        { redirect: "manual" },
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        id: route,
        start_url: route,
        scope: route,
      });
      const page = await SELF.fetch(`https://sharpen.here${route}`, {
        redirect: "manual",
      });
      expect(page.status).toBe(200);
      expect(await page.text()).toContain(
        `<link rel="manifest" href="/apps/${id}/manifest.webmanifest">`,
      );
    },
  );

  it.each([
    ["admin", "dashboard"],
    ["player", "player"],
    ["gameday", "gameday"],
    ["sharpening", "sharpening"],
  ])(
    "preserves %s host installs and refuses sibling manifests",
    async (host, id) => {
      const base = `https://${host}.sharpen.here`;
      expect(
        await (await SELF.fetch(`${base}/manifest.webmanifest`)).json(),
      ).toMatchObject({
        id: "/",
        start_url: "/",
        scope: "/",
        icons: expect.arrayContaining([
          expect.objectContaining({ src: `/app-icons/${id}/192.png` }),
        ]),
      });
      expect(
        (await SELF.fetch(`${base}/apps/auth/manifest.webmanifest`)).status,
      ).toBe(404);
    },
  );

  it("single-host mode has no host-rooted manifest", async () => {
    const response = await get("/manifest.webmanifest");
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).not.toContain("manifest+json");
  });
});
