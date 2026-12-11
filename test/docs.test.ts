import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import sitemap from "../public/sitemap.xml?raw";
import { appUrl, authUrl } from "../src/hosts";
import { hostRedirect } from "../src/index";
import docs from "../web/generated/docs.json";
import page from "../web/site/page.html?raw";
import { outbound } from "./setup";

const origin = "https://sharpen.example";
const pages = docs.pages as Record<string, string>;
const paths = Object.keys(pages);

// Served from public/, so a file listed here is a served file.
const images = new Set(
  Object.keys(
    import.meta.glob("../public/docs/img/**/*", {
      eager: true,
      query: "?url",
      import: "default",
    }),
  ).map((file) => file.replace("../public", "")),
);

const sha = async (body: string) => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(body),
  );
  return `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`;
};

const rootVars = (css: string) => {
  const block = /:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [
      m[1],
      (m[2] ?? "").trim(),
    ]),
  );
};

const fetchPage = async (path: string, base = origin) => {
  const response = await SELF.fetch(`${base}${path}`, { redirect: "manual" });
  return { response, html: await response.text() };
};

describe("the guides under /docs", () => {
  it("serves every page with its own hash policy and no leftover token", async () => {
    expect(paths).toContain("/docs");
    expect(paths).toContain("/docs/kit");
    for (const path of paths) {
      const { response, html } = await fetchPage(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get("Content-Type"), path).toContain("text/html");
      expect(html, path).not.toContain("{{");
      expect(html, path).not.toContain('href="#"');
      expect(html.match(/<h1[\s>]/g), path).toHaveLength(1);
      const policy = response.headers.get("Content-Security-Policy") ?? "";
      expect(policy, path).not.toContain("nonce-");
      expect(policy, path).toContain("frame-ancestors 'none'");
      const scriptSrc = /script-src ([^;]+)/.exec(policy)?.[1] ?? "";
      const styleSrc = /style-src-elem ([^;]+)/.exec(policy)?.[1] ?? "";
      expect(scriptSrc).not.toContain("'self'");
      expect(styleSrc).not.toContain("'self'");
      for (const [tag, src] of [
        ["script", scriptSrc],
        ["style", styleSrc],
      ] as const) {
        const bodies = [
          ...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g")),
        ];
        expect(bodies, `${path} ${tag}`).toHaveLength(1);
        for (const [, body] of bodies)
          expect(src, path).toContain(await sha(body ?? ""));
      }
    }
    expect(outbound).not.toHaveBeenCalled();
  });

  it("links only to pages, headings and images that exist", () => {
    const ids = (html: string) =>
      new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    for (const [path, html] of Object.entries(pages)) {
      for (const [, href] of html.matchAll(/href="(\/docs[^"]*|#[^"]+)"/g)) {
        const [target = "", hash] = (href ?? "").split("#");
        if (target.startsWith("/docs/img/")) {
          expect(images, `${path} -> ${href}`).toContain(target);
          continue;
        }
        const linked = target === "" ? path : target;
        expect(pages[linked], `${path} -> ${href}`).toBeDefined();
        if (hash)
          expect(ids(pages[linked] ?? ""), `${path} -> ${href}`).toContain(
            hash,
          );
      }
      for (const [, src] of html.matchAll(/src="(\/docs\/img\/[^"]+)"/g))
        expect(images, `${path} -> ${src}`).toContain(src);
    }
  });

  it("keeps the sitemap in step with the guide list, without the kit", () => {
    const listed = [
      ...sitemap.matchAll(/<loc>https:\/\/sharpen\.here(\/docs[^<]*)<\/loc>/g),
    ].map((m) => m[1]);
    expect(listed.sort()).toEqual([...docs.index].sort());
    expect(docs.index).not.toContain("/docs/kit");
    expect(pages["/docs/kit"]).toContain(
      '<meta name="robots" content="noindex">',
    );
    expect(pages["/docs"]).not.toContain("noindex");
    expect(pages["/docs"]).not.toContain('href="/docs/kit"');
  });

  it("serves the marketing page's tokens, value for value", () => {
    const site = rootVars(page);
    const guides = rootVars(
      /<style>([\s\S]*?)<\/style>/.exec(pages["/docs"] ?? "")?.[1] ?? "",
    );
    expect(Object.keys(site).length).toBeGreaterThan(5);
    for (const [name, value] of Object.entries(site))
      expect(guides[name], name).toBe(value);
  });

  it("never explains how Hone works", () => {
    // Hone may be named ("the Hone switch", "Hone or Traditional") and said to
    // learn from previous games and league records; a sentence that names it
    // never also says how it judges players or builds lines.
    const mechanism =
      /\b(rat(e|es|ed|ing|ings)|scor\w*|rank\w*|skill\w*|strong\w*|strength\w*|weak\w*|balanc\w*|pair\w*|algorithm\w*|models?|calculat\w*|weigh\w*|predict\w*|optimi\w*|match(es|ed|ing)? (them |players )?up|formula\w*|statistic\w*|probab\w*|averag\w*|compar\w*|machine learning|artificial intelligence|AI|neural)\b/i;
    const visible = (html: string) =>
      html
        .replace(/<(style|script)[\s\S]*?<\/\1>/g, " ")
        .replace(/\s(?:alt|aria-label)="([^"]*)"/g, ">$1. <")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&#39;|&rsquo;/g, "'")
        .replace(/\s+/g, " ");
    const sentences = (html: string) =>
      visible(html)
        .split(/(?<=[.!?])\s+/)
        .filter((sentence) => /\bHone\b/.test(sentence));
    const explains = (sentence: string) => mechanism.test(sentence);
    expect(
      explains("Hone learns from previous games and league records."),
    ).toBe(false);
    expect(
      explains("Turn on the Hone switch, or choose Hone or Traditional."),
    ).toBe(false);
    expect(explains("Hone balances lines by each player's rating.")).toBe(true);
    expect(explains("Hone weighs who played together.")).toBe(true);
    let named = 0;
    for (const [path, html] of Object.entries(pages))
      for (const sentence of sentences(html)) {
        named += 1;
        expect(explains(sentence), `${path}: ${sentence}`).toBe(false);
      }
    expect(named).toBeGreaterThan(0);
  });

  it("sends sign-in to the auth host and each app to its own host in production", async () => {
    const apex = "https://sharpen.here";
    const { html } = await fetchPage("/docs/kit", apex);
    expect(html).toContain(
      `href="${authUrl(apex, "/apps").replaceAll("&", "&amp;")}"`,
    );
    expect(html).toContain('href="https://auth.sharpen.here/?next=%2Fapps"');
    for (const route of [
      "/dashboard",
      "/apps/gameday",
      "/apps/player",
      "/apps/sharpening",
    ])
      expect(html, route).toContain(`href="${appUrl(route, apex)}"`);
  });

  it("keeps sign-in and app links on the one host in single-host mode", async () => {
    const { html } = await fetchPage("/docs/kit");
    expect(html).toContain(`href="${authUrl(origin, "/apps")}"`);
    expect(authUrl(origin, "/apps")).toContain("/signin?next=%2Fapps");
    for (const route of ["/dashboard", "/apps/gameday"])
      expect(html, route).toContain(`href="${appUrl(route, origin)}"`);
  });

  it("moves /docs from any subdomain to the apex", () => {
    for (const host of [
      "admin.sharpen.here",
      "gameday.sharpen.here",
      "auth.sharpen.here",
    ]) {
      const url = new URL(`https://${host}/docs/kit`);
      expect(
        hostRedirect(new Request(url), url)?.headers.get("location"),
        host,
      ).toBe("https://sharpen.here/docs/kit");
    }
  });

  it("answers an unknown guide with 404 and a trailing slash with a redirect", async () => {
    expect((await fetchPage("/docs/nowhere")).response.status).toBe(404);
    const { response } = await fetchPage("/docs/kit/");
    expect(response.status).toBe(301);
    expect(response.headers.get("Location")).toBe(`${origin}/docs/kit`);
  });
});
