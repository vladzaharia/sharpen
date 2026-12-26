import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  eventRinkGuide,
  gameRinkPath,
  gameSheet,
  guideId,
  publicRinkPath,
  RINK_GUIDES,
  rinkGuide,
  rinkGuideFor,
  scheduleRinkGuide,
} from "../src/core/rink-guides";
import type { Env } from "../src/env";
import { publicUrl } from "../src/hosts";
import worker from "../src/index";
import { rinkPage } from "../src/rink-page";
import { pageLook } from "../src/shell/look";
import { themeLink } from "../src/shell/theme-sheet";
import { SEATTLE } from "../src/stick-puck/packs";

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

describe("Seattle guide selection", () => {
  it("matches every supported public schedule, including the surface names from the rink", () => {
    for (const rink of SEATTLE.rinks) {
      const guide = scheduleRinkGuide(rink.id);
      expect(guide?.name, rink.id).toEqual(rink.name);
      expect(rinkGuideFor(rink.name)).toBe(guide);
      if (!guide) throw new Error(rink.name);
      for (const [surface, alias] of Object.entries(rink.surfaces ?? {})) {
        const sheet = gameSheet(guide, rink.name, surface);
        expect(sheet, surface).toBeDefined();
        expect(gameSheet(guide, rink.name, alias)).toBe(sheet);
      }
    }
    for (const guide of RINK_GUIDES) {
      expect(rinkGuideFor(guide.name), guide.id).toBe(guide);
      for (const [index, surface] of guide.sheets.entries())
        expect(gameSheet(guide, guide.name, surface), surface).toBe(index + 1);
    }
  });

  it.each([
    ["KCI Star", "iceplex", 1],
    ["KCI Smrt", "iceplex", 2],
    ["Iceplex, Rink 2", "iceplex", 2],
    ["KCI VMFH", "iceplex", 3],
    ["Kraken Community Iceplex · Rink 3", "iceplex", 3],
    ["KCI", "iceplex", undefined],
    ["Sno-King Kirkland", "kirkland", 1],
    ["Sno-King Renton Large", "renton", 1],
    ["Renton Small Ice", "renton", 2],
    ["Sno-King Renton", "renton", undefined],
    ["Snoqualmie · Rink B", "snoqualmie", 2],
    ["Sno-King Snoqualmie A", "snoqualmie", 1],
    ["LIC", "lynnwood", 1],
    ["OVA", "olympicview", 1],
    ["EVT COMM", "everett", 1],
    ["ANGEL", "angel", 1],
    ["Everett Community Ice Rink, Main Rink", "angel", 1],
    ["Angel of the Winds Arena · Community Rink", "everett", 1],
    ["SHOW", "showare", 1],
    ["KVIC", "kent-valley", 1],
  ] as const)(
    "resolves %s without guessing an unspecified sheet",
    (name, id, number) => {
      expect(rinkGuideFor(name)?.id).toBe(id);
      expect(gameSheet(rinkGuide(id), name)).toBe(number);
    },
  );
  it("takes a named Everett sheet over the enclosing venue and keeps Kent's two buildings separate", () => {
    expect(rinkGuideFor("everett", "Main Rink")?.id).toBe("angel");
    expect(
      rinkGuideFor("Angel of the Winds Arena", "Community Ice Rink")?.id,
    ).toBe("everett");
    expect(gameSheet(rinkGuide("snoqualmie"), "Snoqualmie", "B")).toBe(2);
    expect(gameSheet(rinkGuide("iceplex"), "KCI", "2")).toBe(2);
    for (const name of [
      "Everett",
      "everett",
      "Kent",
      "Rink B",
      "SHOW UP EARLY",
      "Away at KCI",
      "Sprinker",
      "Main Rink",
      null,
    ])
      expect(rinkGuideFor(name), name ?? "missing").toBeUndefined();
    expect(guideId("constructor")).toBeUndefined();
    expect(guideId("iceplex/rooms")).toBeUndefined();
  });
  it("requires a named facility or a specific sheet for a gathering", () => {
    for (const guide of RINK_GUIDES)
      expect(eventRinkGuide(guide.name), guide.id).toBe(guide);
    for (const place of [
      "Kirkland Grill",
      "Lynnwood",
      "Kent Valley Park",
      "Everett Community Center",
      "Renton Community Center",
      "Snoqualmie Falls",
      "Kraken",
      "Angel",
      null,
    ])
      expect(eventRinkGuide(place), place ?? "missing").toBeUndefined();
    expect(eventRinkGuide("KCI · 32 Bar & Grill")?.id).toBe("iceplex");
    expect(eventRinkGuide("Renton · Small Ice")?.id).toBe("renton");
    expect(eventRinkGuide("Snoqualmie Rink B")?.id).toBe("snoqualmie");
    expect(eventRinkGuide("Sno-King Kirkland · Lobby")?.id).toBe("kirkland");
    expect(eventRinkGuide("Everett Main Rink")?.id).toBe("angel");
  });

  it("keeps room values out of public links and uses the signed game route for team guides", () => {
    expect(publicRinkPath("iceplex", 2)).toBe("/rinks/iceplex?sheet=2");
    for (const n of [-1, 0, 1.2, 4, Number.NaN])
      expect(publicRinkPath("iceplex", n)).toBe("/rinks/iceplex");
    expect(publicRinkPath("everett", 1)).toBe("/rinks/everett");
    expect(publicUrl(gameRinkPath("a/b"), "https://sharpen.here")).toBe(
      "https://stride.sharpen.here/apps/player/games/a%2Fb?tab=rink",
    );
  });
});

const origin = "https://sharpen.here";
async function visit(
  path: string,
  method = "GET",
  host = origin,
  cookie = "private=private-cookie",
) {
  const assets: Request[] = [];
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(host + path, {
      method,
      headers: { Cookie: cookie },
      redirect: "manual",
    }),
    {
      ...env,
      ASSETS: {
        fetch: async (request: Request) => {
          assets.push(request);
          return new Response(
            '<html lang="en"><head><meta name="color-scheme" content="dark"><meta name="theme-color" content="#000000"><title>Default</title></head><body><noscript>Old</noscript></body></html>',
            { headers: { "Content-Type": "text/html;charset=utf-8" } },
          );
        },
      },
    } as unknown as Env,
    ctx,
  );
  const html = await response.text();
  await waitOnExecutionContext(ctx);
  return { response, html, assets };
}
const rinks = "https://rinks.sharpen.here";
describe("public rink pages", () => {
  it("provides all entrances without an account or JavaScript", async () => {
    const { response, html } = await visit("/", "GET", rinks);
    expect(response.status).toBe(200);
    for (const guide of RINK_GUIDES) {
      expect(html).toContain(guide.name);
      expect(html).toContain(`${rinks}/${guide.id}`);
    }
    const head = await visit("/iceplex", "HEAD", rinks);
    expect(head.response.status).toBe(200);
    expect(head.html).toBe("");
  });
  it("sends only the clean shell to Assets and no game data or query parameters to link previews", async () => {
    const { response, html, assets } = await visit(
      "/iceplex?guild=private-club&room=private-room&sheet=3",
      "GET",
      rinks,
    );
    expect(assets.map((r) => r.url)).toEqual([`${rinks}/index.html`]);
    expect(assets[0]?.headers.has("cookie")).toBe(false);
    expect(response.status).toBe(200);
    expect(html).toContain(
      "<title>Kraken Community Iceplex · Rink guide</title>",
    );
    expect(html).toContain(`rel="canonical" href="${rinks}/iceplex"`);
    expect(html).toContain(rinkGuide("iceplex").address);
    expect(html).toContain(rinkGuide("iceplex").checkIn);
    expect(html).toContain(`tel:${rinkGuide("iceplex").phone}`);
    expect(html).toContain(
      `property="og:image" content="${rinks}/rink-cards/iceplex.jpg"`,
    );
    expect(html).not.toMatch(/private-|[?&]sheet|Old/);
    expect(response.headers.get("Set-Cookie")).toBeNull();
  });
  it.each([
    ["a saved theme", "sharpen_theme=team-light", "team-light"],
    ["no saved theme", "", "app"],
    ["an unknown theme", 'sharpen_theme="><script>', "app"],
  ] as const)("paints the page first for %s", async (_, cookie, theme) => {
    const { response, html } = await visit("/iceplex", "GET", rinks, cookie);
    const { attributes, ground } = pageLook("launcher", "loud", theme, null);
    for (const [name, value] of Object.entries(attributes))
      expect(html).toContain(`${name}="${value}"`);
    expect(html.includes("data-scheme")).toBe("data-scheme" in attributes);
    expect(html).toContain(
      `name="color-scheme" content="${attributes["data-scheme"] ?? "dark"}"`,
    );
    expect(html).toContain(`name="theme-color" content="${ground}"`);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("Stride");
    expect(html).toContain('property="og:site_name" content="Sharpen"');
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });
  it.each([
    ["a chosen theme", "sharpen_theme=pride", "2027-04-15T20:00:00Z"],
    ["the day's holiday", "", "2027-06-01T20:00:00Z"],
  ])("wears %s on the rinks' host", async (_, cookie, now) => {
    vi.setSystemTime(Date.parse(now));
    for (const path of ["/", "/iceplex"]) {
      const { html } = await visit(path, "GET", rinks, cookie);
      expect(html, path).toContain(themeLink("pride"));
    }
  });
  it("redirects the old and misplaced addresses, with the query", async () => {
    for (const host of [origin, "https://stride.sharpen.here"]) {
      const { response, assets } = await visit(
        "/rinks/renton?sheet=2",
        "GET",
        host,
      );
      expect(response.status, host).toBe(301);
      expect(response.headers.get("location")).toBe(`${rinks}/renton?sheet=2`);
      expect(assets).toHaveLength(0);
    }
    const list = await visit("/rinks/");
    expect(list.response.status).toBe(301);
    expect(list.response.headers.get("location")).toBe(`${rinks}/`);
    const prefixed = await visit("/rinks/everett?sheet=1", "GET", rinks);
    expect(prefixed.response.headers.get("location")).toBe(
      `${rinks}/everett?sheet=1`,
    );
  });
  it("rejects unknown or nested slugs and dashboard paths", async () => {
    for (const path of [
      "/unknown",
      "/iceplex/private",
      "/constructor",
      "/dashboard",
    ]) {
      const missing = await visit(path, "GET", rinks);
      expect(missing.response.status, path).toBe(404);
      expect(missing.assets).toHaveLength(0);
    }
  });
  it("lists the pages for crawlers on their own host", async () => {
    const sitemap = await visit("/sitemap.xml", "GET", rinks);
    expect(sitemap.assets).toHaveLength(0);
    expect(sitemap.response.headers.get("Content-Type")).toContain("xml");
    expect(sitemap.html).toContain(`<loc>${rinks}/</loc>`);
    for (const guide of RINK_GUIDES)
      expect(sitemap.html).toContain(`<loc>${rinks}/${guide.id}</loc>`);
    const robots = await visit("/robots.txt", "GET", rinks);
    expect(robots.assets).toHaveLength(0);
    expect(robots.html).toContain(`Sitemap: ${rinks}/sitemap.xml`);
  });
});

describe("a public rink page in a theme", () => {
  it("links the worn theme's sheet before its first paint", async () => {
    const response = (await rinkPage(
      new Request(`${origin}/rinks`, {
        headers: { cookie: "sharpen_theme=pride" },
      }),
      {
        fetch: async () =>
          new Response("<html><head><title></title></head></html>"),
      } as unknown as Fetcher,
    )) as Response;
    const html = await response.text();
    expect([response.status, html]).toEqual([
      200,
      expect.stringContaining("data-theme-sheet"),
    ]);
  });
});
