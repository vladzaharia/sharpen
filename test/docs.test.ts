import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { appUrl, authUrl, publicUrl } from "../src/hosts";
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

  it("gives each page a policy of exactly its own hashes", async () => {
    const hashes = docs.csp as Record<
      string,
      { script: string; style: string }
    >;
    expect(Object.keys(hashes).sort()).toEqual([...paths].sort());
    for (const path of paths) {
      const { response, html } = await fetchPage(path);
      const policy = response.headers.get("Content-Security-Policy") ?? "";
      const directive = (name: string) =>
        policy.split("; ").find((part) => part.startsWith(`${name} `)) ?? "";
      const shaOf = (part: string) => part.match(/'sha256-[^']+'/g) ?? [];
      const body = (tag: string) =>
        new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(html)?.[1] ?? "";
      const script = await sha(body("script"));
      const style = await sha(body("style"));
      expect(hashes[path], path).toEqual({ script, style });
      expect(shaOf(directive("script-src")), path).toEqual([script]);
      expect(shaOf(directive("style-src-elem")), path).toEqual([style]);
      expect(shaOf(policy), path).toHaveLength(2);
      for (const part of policy.split("; ")) {
        if (part.startsWith("style-src-attr")) continue;
        expect(part, path).not.toContain("'unsafe-inline'");
      }
      expect(policy, path).not.toMatch(/\*/);
      expect(response.headers.get("X-Content-Type-Options"), path).toBe(
        "nosniff",
      );
      expect(response.headers.get("Referrer-Policy"), path).toBe("no-referrer");
    }
    expect(
      new Set(paths.map((path) => hashes[path]?.style)).size,
    ).toBeGreaterThan(1);
  });

  it("answers an unknown guide with the strict default policy", async () => {
    const { response } = await fetchPage("/docs/nowhere");
    expect(response.status).toBe(404);
    const policy = response.headers.get("Content-Security-Policy") ?? "";
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("style-src 'self'");
    expect(policy).not.toContain("sha256-");
    expect(policy).not.toContain("'unsafe-inline'");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("shows every screenshot on some page", () => {
    const shown = new Set(
      Object.values(pages).flatMap((html) =>
        [...html.matchAll(/(?:src|href)="(\/docs\/img\/[^"]+)"/g)].map(
          (m) => m[1],
        ),
      ),
    );
    expect([...images].filter((src) => !shown.has(src)).sort()).toEqual([]);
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

  it("publishes a sitemap and robots file for the guides' own host", async () => {
    const base = "https://docs.sharpen.here";
    const { response, html: sitemap } = await fetchPage("/sitemap.xml", base);
    expect(response.headers.get("Content-Type")).toContain("xml");
    const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
      (m) => m[1],
    );
    expect(listed.sort()).toEqual(
      docs.index.map((path) => publicUrl(path, base)).sort(),
    );
    expect((await fetchPage("/robots.txt", base)).html).toContain(
      `Sitemap: ${base}/sitemap.xml`,
    );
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
    // A sentence naming Hone is either the approved line about learning from
    // previous games and league records, or uses Hone purely as a label. The
    // sentence after it must not explain either.
    const approved =
      /^(?:Hone |Hone A way to build a lineup that )?learns from previous games,? (?:and )?league records(?: when the team has a league)?[.!?]?$/i;
    const labels = [
      /\bthe Hone switch\b/g,
      /\bHone or Traditional\b/g,
      /\bswitch labelled Hone\b/g,
      /\bset to Hone\b/gi,
      /\bSwitch to Hone\b/gi,
    ];
    const explains =
      /\b(?:rat(?:e|es|ed|ing|ings)|scor\w*|rank\w*|skill\w*|strong\w*|strength\w*|weak\w*|balanc\w*|pair\w*|algorithm\w*|models?|calculat\w*|weigh\w*|predict\w*|optimi\w*|formula\w*|statistic\w*|stats|probab\w*|averag\w*|compar\w*|machine learning|artificial intelligence|AI|neural|uses?|using|sorts?|grades?|builds?|goals?|assists?|points?|plus-minus|looks? at|analy\w*|decides?|matches|learns?)\b/i;
    const visible = (html: string) =>
      html
        .replace(/<(style|script)[\s\S]*?<\/\1>/g, " ")
        .replace(
          /\s(?:alt|aria-label|title|content)="([^"]*)"/g,
          (_, text: string) => `> ${text}. <`,
        )
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&#39;|&rsquo;/g, "'")
        .replace(/\s+/g, " ");
    const problems = (html: string) => {
      const all = visible(html)
        .split(/(?<=[.!?])\s+/)
        .map((sentence) => sentence.trim());
      const found: string[] = [];
      all.forEach((sentence, at) => {
        if (!/\bHone\b/.test(sentence)) return;
        if (approved.test(sentence)) return;
        let rest = sentence;
        for (const label of labels) rest = rest.replace(label, " ");
        if (/\bHone\b/.test(rest) || explains.test(rest)) {
          found.push(sentence);
          return;
        }
        const after = all[at + 1];
        if (
          after !== undefined &&
          explains.test(after) &&
          !approved.test(after)
        )
          found.push(after);
      });
      return found;
    };
    for (const bad of [
      "<p>Hone uses each player stats and plus-minus.</p>",
      "<p>Hone sorts players by points.</p>",
      "<p>Hone grades every skater.</p>",
      "<p>Hone builds lines. It uses goals and assists.</p>",
      '<meta name="description" content="Hone grades every skater.">',
      '<img alt="Hone sorts players by points">',
      "<p>Turn on the Hone switch. Hone grades every skater.</p>",
    ])
      expect(problems(bad), bad).not.toHaveLength(0);
    for (const good of [
      "<p>Hone learns from previous games and league records.</p>",
      "<p>Turn on the Hone switch, or choose Hone or Traditional.</p>",
      "<p>Set to Hone. Next, pick the date.</p>",
    ])
      expect(problems(good), good).toHaveLength(0);
    let named = 0;
    for (const [path, html] of Object.entries(pages)) {
      if (/\bHone\b/.test(visible(html))) named += 1;
      expect(problems(html), path).toEqual([]);
    }
    expect(named).toBeGreaterThan(0);
  });

  it("sends sign-in to the auth host and each app to its own host in production", async () => {
    const apex = "https://sharpen.here";
    const { html } = await fetchPage("/kit", "https://docs.sharpen.here");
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

  it("serves each guide at its canonical URL with direct navigation", async () => {
    const base = "https://docs.sharpen.here";
    for (const path of paths) {
      const url = new URL(publicUrl(path, base));
      const { response, html } = await fetchPage(url.pathname, base);
      expect(response.status, path).toBe(200);
      expect(html).toContain(`rel="canonical" href="${url.href}"`);
      expect(html).toContain(`property="og:url" content="${url.href}"`);
      expect(html).toContain(`href="${base}/start/apps"`);
      expect(html).toContain('class="lockup" href="https://sharpen.here/"');
      expect(html).not.toMatch(/<a [^>]*href="\/docs(?:["#]|\/(?!img\/))/);
      expect(response.headers.get("Content-Security-Policy")).toContain(
        "frame-ancestors 'none'",
      );
    }
    expect((await fetchPage("/missing-guide", base)).response.status).toBe(404);
    const dev = await fetchPage(
      "/start/apps",
      "http://docs.sharpen.localhost:8787",
    );
    expect(dev.html).toContain('href="http://player.sharpen.localhost:8787/"');
    expect(dev.html).toContain(
      'href="http://docs.sharpen.localhost:8787/player"',
    );
  });

  it("permanently redirects old bookmarks and trailing slashes with their query", async () => {
    const base = "https://docs.sharpen.here";
    for (const host of [
      "sharpen.here",
      "admin.sharpen.here",
      "auth.sharpen.here",
      "docs.sharpen.here",
    ]) {
      for (const [old, clean] of [
        ["/docs", "/"],
        ["/docs/", "/"],
        ["/docs/player/team/", "/player/team"],
      ]) {
        const { response } = await fetchPage(
          `${old}?from=team`,
          `https://${host}`,
        );
        expect(response.status).toBe(301);
        expect(response.headers.get("Location")).toBe(
          `${base}${clean}?from=team`,
        );
      }
    }
    const { response } = await fetchPage("/kit/?x=1", base);
    expect(response.headers.get("Location")).toBe(`${base}/kit?x=1`);
  });

  it("answers an unknown guide with 404 and a trailing slash with a redirect", async () => {
    expect((await fetchPage("/docs/nowhere")).response.status).toBe(404);
    const { response } = await fetchPage("/docs/kit/");
    expect(response.status).toBe(301);
    expect(response.headers.get("Location")).toBe(`${origin}/docs/kit`);
  });
});
