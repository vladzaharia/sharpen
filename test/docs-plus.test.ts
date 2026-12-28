import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import robots from "../public/robots.txt?raw";
import sitemap from "../public/sitemap.xml?raw";
import { publicUrl } from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";
import samples from "../web/docs/discord-examples.json";
import plusSamples from "../web/docs/discord-examples-plus.json";
import docs from "../web/generated/docs.json";

const origin = "https://sharpen.example";
const pages = docs.pages as Record<string, string>;
const unlisted = [
  "/docs/hone+",
  "/docs/hone+/player",
  "/docs/hone+/goalie",
  "/docs/hone+/captain",
  "/docs/hone+/practice",
  "/docs/hone+/discord",
  "/docs/hone+/credits",
];
const named = /hone\+|hone%2b/i;

const get = (path: string) =>
  SELF.fetch(`${origin}${path}`, { redirect: "manual" });

describe("the unlisted Hone+ guide", () => {
  it("is served, kept out of search engines, and reached by %2B and a slash", async () => {
    for (const path of unlisted) {
      const response = await get(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get("X-Robots-Tag"), path).toBe("noindex");
      expect(await response.text()).toContain(
        '<meta name="robots" content="noindex">',
      );
    }
    for (const path of ["/docs/hone%2B", "/docs/hone+/", "/docs/hone%2b/"]) {
      const response = await get(path);
      expect(response.status, path).toBe(301);
      expect(
        new URL(response.headers.get("Location") ?? "", origin).pathname,
      ).toBe("/docs/hone+");
    }
  });

  it("sends the manager's guide on to the front one", async () => {
    for (const path of ["/docs/hone+/manager", "/docs/hone%2B/manager/"]) {
      const response = await get(path);
      expect(response.status, path).toBe(301);
      expect(
        new URL(response.headers.get("Location") ?? "", origin).pathname,
      ).toBe("/docs/hone+");
    }
  });

  it("lists, links and steps through only its own pages", () => {
    for (const path of unlisted) {
      const rail = /<nav class="rail38"[\s\S]*?<\/nav>/.exec(pages[path] ?? "");
      const links = [...(rail?.[0] ?? "").matchAll(/href="(\/[^"#]*)"/g)];
      expect(links.map((m) => m[1])).toEqual(unlisted);
      for (const [, href] of (pages[path] ?? "").matchAll(
        /<a rel="(?:prev|next)" href="([^"]+)"/g,
      ))
        expect(unlisted).toContain(href);
    }
  });

  it("has short addresses on the guides' own host", async () => {
    const guides = publicUrl("/docs", CANONICAL_ORIGIN);
    for (const path of unlisted) {
      const address = publicUrl(path, CANONICAL_ORIGIN);
      expect(address).toBe(
        new URL(path.slice("/docs".length), guides).toString(),
      );
      const response = await SELF.fetch(address, { redirect: "manual" });
      expect(response.status, address).toBe(200);
      const html = await response.text();
      expect(html).toContain(`rel="canonical" href="${address}"`);
      expect(html).not.toContain('href="/docs/hone+');
    }
  });

  it("shares its own title and picture", () => {
    const picture = publicUrl("/brand/hone-plus-og.png", CANONICAL_ORIGIN);
    for (const path of unlisted) {
      expect(pages[path]).toMatch(/"og:title" content="[^"]*Hone\+/);
      expect(pages[path]).toContain(`"og:image" content="${picture}"`);
    }
  });

  it("keeps its pictures to its own pages", () => {
    for (const [path, html] of Object.entries(pages))
      if (!unlisted.includes(path))
        expect(html, path).not.toMatch(/\/docs\/img\/hone-plus-/);
  });

  it("is named in no list", async () => {
    // Every other guide, with its menu, search and links; the home page is one.
    for (const [path, html] of Object.entries(pages))
      if (!unlisted.includes(path)) expect(html, path).not.toMatch(named);
    const lists = [
      docs.index.join("\n"),
      // The offline worker's list of guide pages.
      Object.keys(docs.offline).join("\n"),
      // llms.txt, AGENTS.md and the markdown downloads.
      Object.entries(docs.files).flat().join("\n"),
      robots,
      sitemap,
      await (await get("/docs/sitemap.xml")).text(),
      await (await get("/docs/robots.txt")).text(),
    ];
    for (const list of lists) expect(list).not.toMatch(named);
  });

  it("keeps its Discord samples to its own pages", () => {
    const names = Object.keys(plusSamples);
    for (const name of names) expect(samples).not.toHaveProperty(name);
    expect(JSON.stringify(samples)).not.toMatch(named);
    for (const [path, html] of Object.entries(pages))
      if (!unlisted.includes(path))
        for (const name of names)
          expect(html, path).not.toContain(`data-message="${name}"`);
    // Every sample is shown, and none carries a picture or an address.
    for (const name of names)
      expect(pages["/docs/hone+/discord"]).toContain(`data-message="${name}"`);
    expect(JSON.stringify(plusSamples)).not.toMatch(
      /https?:|\.(?:jpe?g|webp|mp4)/,
    );
  });
});
