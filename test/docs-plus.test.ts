import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import robots from "../public/robots.txt?raw";
import sitemap from "../public/sitemap.xml?raw";
import docs from "../web/generated/docs.json";

const origin = "https://sharpen.example";
const pages = docs.pages as Record<string, string>;
const unlisted = [
  "/docs/hone+",
  "/docs/hone+/player",
  "/docs/hone+/goalie",
  "/docs/hone+/captain",
  "/docs/hone+/manager",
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
});
