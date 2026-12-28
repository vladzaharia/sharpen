import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import headers from "../public/_headers?raw";
import { ROLE_SLOT_COPY, SLOT_COPY } from "../src/copy";
import { DELETE_ACCOUNT } from "../src/core/app-head";
import {
  APP_ACCENT,
  APP_NAMES,
  APP_SNOW,
  type AppId,
  appGround,
  interfaceMarkPath,
} from "../src/core/app-names";
import { DOWNLOADS_URL, FDROID_URL, TESTFLIGHT } from "../src/core/downloads";
import { playerPaths } from "../src/core/player-paths";
import { RINK_GUIDES } from "../src/core/rink-guides";
import { TOURS } from "../src/core/tours";
import { authUrl, hostRole, publicUrl } from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";
import messages from "../web/docs/discord-examples.json" with { type: "json" };
import plusMessages from "../web/docs/discord-examples-plus.json";
import { normalize, partAt, ranked } from "../web/docs/find.mjs";
import docs from "../web/generated/docs.json";
import { outbound } from "./setup";

const origin = "https://sharpen.example";
const pages = docs.pages as Record<string, string>;
const paths = Object.keys(pages);
const unlisted = (path: string) => path.startsWith("/docs/hone+");
// Check the instructions themselves, excluding sidebar, search terms and next-page links.
const article = (path: string) =>
  /<article\b[^>]*>([\s\S]*?)<\/article>/.exec(pages[path] ?? "")?.[1] ?? "";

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

/** Made by scripts/guide-cards.mjs. */
const cards = Object.keys(
  import.meta.glob("../public/guide-cards/*", {
    eager: true,
    query: "?url",
    import: "default",
  }),
).map((file) => file.replace("../public", ""));

const sha = async (body: string) => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(body),
  );
  return `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`;
};

const variables = (block: string) => {
  return Object.fromEntries(
    [...block.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)].map((m) => [
      m[1],
      (m[2] ?? "").trim(),
    ]),
  );
};

const policies = docs.csp as Record<
  string,
  { script: string; style: string; bundle?: string; sheet?: string }
>;
// The component guide's pages share one stylesheet, served as a static file.
const sheetFile = async (path: string) => {
  const src = policies[path]?.sheet;
  return src ? env.ASSETS.fetch(new URL(src, origin)) : null;
};
const sheetText = async (path: string) =>
  (await (await sheetFile(path))?.text()) ?? "";

// Later rules stand in media queries, so the first value is the usual one.
const rootVars = (css: string) =>
  Object.assign(
    {},
    ...[
      ...css.matchAll(
        /:root(?::where\(\[data-sharpen-ui\]\))?\s*(?:,[^{}]*)?\{([^}]*)\}/g,
      ),
    ]
      .map((match) => variables(match[1] ?? ""))
      .reverse(),
  ) as Record<string, string>;

const fetchPage = async (path: string, base = origin) => {
  const response = await SELF.fetch(`${base}${path}`, { redirect: "manual" });
  return { response, html: await response.text() };
};

describe("the guides under /docs", () => {
  it("frames the emojis as a page about Discord messages, and searches from their host", async () => {
    const { html } = await fetchPage("/emojis");
    expect(html).toContain('data-paint="ice-owls-dark"');
    expect(html).toMatch(/<a [^>]*aria-current="[^"]+"[^>]*>Guides<\/a>/);
    expect(html).toContain('id="drawer"');
    expect(html).toContain('href="/emojis/guides.json"');
    const [own, guides] = await Promise.all(
      ["/emojis/guides.json", "/docs/search.json"].map(async (path) =>
        (await SELF.fetch(`${origin}${path}`)).json(),
      ),
    );
    expect(own).toEqual(guides);
  });

  it("keeps the drill library and team film out of public guides and search", () => {
    expect(paths).not.toContain("/docs/training");
    const privateText =
      /\bHone\s*(?:\+|plus\b|&plus;|&#(?:43|x2b);)|\bLiveBarn\b|\/docs\/training\b|\bOn-ice drills\b|#(?:training|film-reports|game-film)\b/i;
    // The unlisted Hone+ guide is the one place that names them.
    for (const [path, page] of Object.entries(pages)) {
      if (!unlisted(path)) expect(page, path).not.toMatch(privateText);
    }
    expect(JSON.stringify(docs.index)).not.toMatch(privateText);
  });

  it("gives a pasted link to each guide a picture of its own", () => {
    const shown = paths
      .filter((path) => path !== "/docs" && !unlisted(path))
      .map(
        (path) =>
          /property="og:image" content="([^"]+)"/.exec(pages[path] ?? "")?.[1],
      );
    expect(shown.toSorted()).toEqual(
      cards.map((file) => publicUrl(file, CANONICAL_ORIGIN)).toSorted(),
    );
  });

  it("leads players and captains from the app guides to the right practice flow", () => {
    const stride = article("/docs/player/app");
    const rally = article("/docs/captain/game-day");
    expect(stride).toContain('id="personal-log"');
    expect(rally).toContain('id="practice"');
    const practice = "/docs/captain/practice";
    const plan = "/docs/player/ice-plan";
    for (const path of ["/docs/player/onice", plan, "/docs/player/goalies"]) {
      expect(stride, path).toContain(`href="${path}"`);
      expect(article(path), path).toContain("Done");
    }
    expect(rally).toContain(`href="${practice}"`);
    expect(article(practice)).toContain(`href="${plan}#shared"`);
    expect(article(practice)).toContain("End session");
    expect(article(plan)).toContain("Log what you did");
    expect(article(plan)).toContain(
      'href="/docs/start/shortcuts#save-workout"',
    );
  });

  it("takes old drill bookmarks to Stride without forwarding query parameters", async () => {
    for (const host of [origin, "https://sharpen.here"]) {
      const page = new URL(publicUrl("/docs/training", host), host);
      const app = new URL(
        publicUrl(`${playerPaths.hone}?section=library`, host),
        host,
      );
      for (const suffix of ["", "/?team=other&section=video"]) {
        const { response, html } = await fetchPage(
          page.pathname + suffix,
          page.origin,
        );
        expect(response.status).toBe(302);
        expect(response.headers.get("Location")).toBe(app.href);
        expect(html).toBe("");
      }
    }
    expect(outbound).not.toHaveBeenCalled();
  });

  it("sends each role to its own TestFlight app and the shared Android downloads", () => {
    const html = pages["/docs/start/apps"] ?? "";
    expect(html).toContain(`href="${TESTFLIGHT.player}">Stride</a>`);
    expect(html).toContain(`href="${TESTFLIGHT.gameday}">Rally</a>`);
    expect(html).toContain(`href="${DOWNLOADS_URL}">Sharpen downloads</a>`);
    expect(html).toContain(`href="${FDROID_URL}">F-Droid</a>`);
    expect(html).toMatch(
      /<h3 id="android"[^>]*><svg [^>]*platform-mark--android"[^>]*>.*?<\/svg>Android<\/h3>/,
    );
    expect(html).toMatch(
      /<h3 id="iphone-and-ipad"[^>]*><svg [^>]*platform-mark--ios"[^>]*>.*?<\/svg>iPhone and iPad<\/h3>/,
    );
  });

  it("lets a signed-out reader reach the account request page without making a request", async () => {
    for (const base of [origin, "https://guides.sharpen.here"]) {
      const guide = new URL(publicUrl("/docs/start/account", base), base);
      const account = publicUrl(DELETE_ACCOUNT, base);
      const { html, response } = await fetchPage(guide.pathname, guide.origin);
      expect(response.status).toBe(200);
      expect(html).toContain(`href="${account}">Delete account</a>`);
      const request = await SELF.fetch(new URL(account, guide), {
        redirect: "manual",
      });
      expect(request.status).toBe(200);
      expect(await request.text()).toContain("Sign in to request deletion");
    }
    expect(outbound).not.toHaveBeenCalled();
  });

  it("connects both game views to the shared phone instructions", () => {
    const stride = "/docs/player/app";
    const rally = "/docs/captain/game-day";
    for (const source of [stride, rally]) {
      expect(article(source)).toContain('href="/docs/start/game-day"');
      expect(article(source)).toContain(
        'href="/docs/start/shortcuts#next-game"',
      );
    }
    const day = article("/docs/start/game-day");
    expect(day).toContain(`href="${stride}#follow-trip"`);
    expect(day).toContain(`href="${rally}#follow-team"`);
  });

  it("names each in-app tour in the guide for the app that offers it", () => {
    const guides = {
      player: "/docs/player/app",
      gameday: "/docs/captain/game-day",
      sharpening: "/docs/sharpeners",
      dashboard: "/docs/admin",
    };
    for (const { surface, label } of TOURS) {
      if (!label) continue;
      const path = guides[surface ?? "dashboard"];
      const text = article(path)
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&");
      expect(text, path).toContain(label);
    }
  });

  it("covers every role and channel before installation", () => {
    const setup = pages["/docs/start"] ?? "";
    const path = "/docs/start/requirements";
    expect(setup).toContain(`href="${path}"`);
    const html = pages[path] ?? "";
    const roles = html.split('id="roles"')[1]?.split('id="channels"')[0] ?? "";
    const channels =
      html.split('id="channels"')[1]?.split('id="permissions"')[0] ?? "";
    for (const { label } of Object.values(ROLE_SLOT_COPY))
      expect(roles).toContain(`>${label}<`);
    for (const { label } of Object.values(SLOT_COPY))
      expect(channels).toContain(`>${label}<`);
    for (const permission of [
      "Manage Server",
      "Administrator",
      "View Channels",
      "Send Messages",
      "Embed Links",
      "Attach Files",
      "Read Message History",
      "Pin Messages",
      "Create Private Threads",
      "Send Messages in Threads",
    ])
      expect(html).toContain(`>${permission}<`);
  });
  it("shows each message in its destination without working Discord controls", () => {
    // A message stands in the Discord guides and in the guide of the role that
    // reads it.
    const samples = Object.values(pages).flatMap((html) => [
      ...html.matchAll(
        /<figure class="dc example" data-message="(\w+)">[\s\S]*?<\/figure>/g,
      ),
    ]);
    expect([...new Set(samples.map((match) => match[1]))].sort()).toEqual(
      // The unlisted Hone+ guide reads a file of its own.
      Object.keys({ ...messages, ...plusMessages }).sort(),
    );
    for (const [figure, name] of samples) {
      expect(figure, name).toContain('<figcaption class="dc-head">');
      // A message of one sentence says it in bold, without a heading.
      expect(figure, name).toMatch(/class="title"|<b>/);
      expect(figure, name).toContain('class="btns"');
      expect(figure, name).not.toMatch(
        /<button|<a\s|custom_id|discord\.com|\d{16,}/,
      );
    }
    const requirements =
      (pages["/docs/start/requirements"] ?? "")
        .split('id="channels"')[1]
        ?.split('id="permissions"')[0] ?? "";
    const rows = Array.from(
      requirements.matchAll(/<tr>(.*?)<\/tr>/g),
      (match) => match[1] ?? "",
    ).filter((row) => row.includes("<td"));
    expect(rows.length).toBe(Object.keys(SLOT_COPY).length);
    for (const row of rows) expect(row).toContain('href="/docs/discord');
  });

  it("keeps the words of a labelled cell in one element", () => {
    // On a phone the label and the words are two columns: a loose link would be a third.
    let cells = 0;
    for (const [path, html] of Object.entries(pages)) {
      if (path.startsWith("/docs/development/")) continue;
      for (const [, words = ""] of html.matchAll(
        /<td data-label="[^"]*">(.*?)<\/td>/gs,
      )) {
        cells += 1;
        expect(words, path).toMatch(/^<div>(?:(?!<\/?div).)*<\/div>$/s);
      }
    }
    expect(cells).toBeGreaterThan(50);
  });

  it("serves every page with its own hash policy and no leftover token", async () => {
    expect(paths).toContain("/docs");
    expect(paths).toContain("/docs/kit");
    expect(paths).toContain("/docs/development/sharpen-ui");
    const hashes = policies;
    const sheets = new Set<string>();
    expect(Object.keys(hashes).sort()).toEqual([...paths].sort());
    const runtimes = new Set<string>();
    const articles = new Set<string>();
    for (const path of paths) {
      const { response, html } = await fetchPage(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get("Content-Type"), path).toContain("text/html");
      expect(html, path).not.toContain("{{");
      expect(html, path).not.toContain('href="#"');
      expect(html.match(/<h1[\s>]/g), path).toHaveLength(1);
      const policy = response.headers.get("Content-Security-Policy") ?? "";
      expect(policy, path).toContain("frame-ancestors 'none'");
      expect(policy, path).not.toMatch(/nonce-|\*/);
      const directives = policy.split("; ");
      for (const [tag, directive] of [
        ["script", "script-src"],
        ["style", "style-src-elem"],
      ] as const) {
        const blocks = [
          ...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g")),
        ];
        expect(blocks, path).toHaveLength(1);
        const hash = await sha(blocks[0]?.[1] ?? "");
        expect(hashes[path]?.[tag], path).toBe(hash);
        const allowed = directives.find((entry) =>
          entry.startsWith(`${directive} `),
        );
        expect(allowed?.match(/'sha256-[^']+'/g), path).toEqual([hash]);
        const sources =
          tag === "script"
            ? [
                hash,
                hashes[path]?.bundle,
                "https://static.cloudflareinsights.com",
              ]
            : [
                hash,
                hashes[path]?.sheet && new URL(hashes[path].sheet, origin).href,
              ];
        expect(allowed, path).toBe(
          [directive, ...sources].filter(Boolean).join(" "),
        );
      }
      expect(policy.match(/'sha256-[^']+'/g), path).toHaveLength(2);
      const external = [
        ...html.matchAll(
          /<script [^>]*src="([^"]+)" integrity="([^"]+)"[^>]*>/g,
        ),
      ];
      const admitted = policy.match(/'sha384-[^']+'/g) ?? [];
      if (path.startsWith("/docs/development/")) {
        expect(external).toHaveLength(2);
        for (const [index, [tag, src, integrity]] of external.entries()) {
          expect(tag).toMatch(/^<script defer /);
          expect(src).toMatch(/^\/assets\/[a-z0-9-]+-[0-9a-f]{8}\.js$/);
          expect(integrity).toMatch(/^sha384-[A-Za-z0-9+/]{64}$/);
          (index === 0 ? runtimes : articles).add(tag);
        }
        expect(hashes[path]?.bundle).toBe(admitted.join(" "));
        expect(admitted).toEqual(external.map(([, , hash]) => `'${hash}'`));
      } else {
        expect(external).toHaveLength(0);
        expect(admitted).toEqual([]);
        expect(hashes[path]?.bundle).toBeUndefined();
      }
      expect(html.match(/<script[ >]/g), path).toHaveLength(
        1 + external.length,
      );
      expect(html.match(/<style[ >]/g), path).toHaveLength(1);
      const links = [...html.matchAll(/<link rel="stylesheet"[^>]*>/g)];
      if (path.startsWith("/docs/development/")) {
        const src = hashes[path]?.sheet ?? "";
        expect(src, path).toMatch(/^\/assets\/sharpen-ui-[0-9a-f]{8}\.css$/);
        expect(links, path).toHaveLength(1);
        const link = links[0]?.[0] ?? "";
        expect(link, path).toContain(` href="${src}" `);
        expect(html.indexOf(link), path).toBeLessThan(html.indexOf("<style>"));
        const file = await sheetFile(path);
        expect(file?.status, path).toBe(200);
        expect(file?.headers.get("Content-Type"), path).toContain("text/css");
        const digest = await crypto.subtle.digest(
          "SHA-384",
          (await file?.arrayBuffer()) ?? new ArrayBuffer(0),
        );
        expect(link, path).toContain(
          ` integrity="sha384-${btoa(String.fromCharCode(...new Uint8Array(digest)))}"`,
        );
        sheets.add(link);
      } else {
        expect(links, path).toHaveLength(0);
        expect(hashes[path]?.sheet, path).toBeUndefined();
      }
      expect(policy, path).not.toContain("'unsafe-eval'");
      for (const part of directives) {
        if (!part.startsWith("style-src-attr"))
          expect(part, path).not.toContain("'unsafe-inline'");
      }
      expect(response.headers.get("X-Content-Type-Options"), path).toBe(
        "nosniff",
      );
      expect(response.headers.get("Referrer-Policy"), path).toBe("no-referrer");
    }
    expect(runtimes.size).toBe(1);
    expect(sheets.size).toBe(1);
    // Its name changes with its contents, so it stays cached.
    expect(headers).toMatch(
      /\/assets\/\*\n\s+Cache-Control: public, max-age=31536000, immutable/,
    );
    expect(articles.size).toBe(
      paths.filter((path) => path.startsWith("/docs/development/")).length,
    );
    expect(
      new Set(paths.map((path) => hashes[path]?.style)).size,
    ).toBeGreaterThan(1);
    expect(outbound).not.toHaveBeenCalled();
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

  it("serves exactly the screenshots used by the guides", () => {
    const shown = new Set(
      Object.values(pages).flatMap((html) =>
        [...html.matchAll(/(?:src|href|srcset)="(\/docs\/img\/[^"]+)"/g)].map(
          (m) => m[1],
        ),
      ),
    );
    expect(shown).toEqual(images);
  });

  it("serves a printable Stride tag sheet without sign-in", async () => {
    const link = new URL(publicUrl(docs.tags.path, origin), origin);
    const response = await SELF.fetch(link);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect(response.headers.get("Content-Disposition")).toBe(
      'inline; filename="stride-tags.pdf"',
    );
    const bytes = await response.arrayBuffer();
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    expect(btoa(String.fromCharCode(...new Uint8Array(hash)))).toBe(
      docs.tags.digest,
    );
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
        if (
          Object.hasOwn(docs.files, target) ||
          docs.search.path === target ||
          docs.tags.path === target ||
          docs.archive.path === target ||
          docs.starter.path === target
        ) {
          expect(hash).toBeUndefined();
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
    const base = "https://guides.sharpen.here";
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

  it("uses the launcher colors and interface marks across the guides", async () => {
    for (const [path, html] of Object.entries(pages)) {
      const guide = rootVars((await sheetText(path)) + html);
      // The page's own ground stands outside the kit's layer, so it wins.
      const ground = /\}:root\{--ground:\s*#(\w)(\w)(\w);/.exec(html) ?? [];
      expect(
        `#${ground
          .slice(1)
          .map((digit) => digit.repeat(2))
          .join("")}`,
        path,
      ).toBe(appGround("launcher"));
      expect(guide["--snow"], path).toContain(APP_SNOW);
      expect(guide["--accent"], path).toContain(APP_ACCENT);
      expect(html).toContain("data-sharpen-ui");
      expect(html).toContain(
        `name="theme-color" content="${appGround("launcher")}"`,
      );
      expect(html.match(/class="h-logo"/g), path).toHaveLength(1);
      expect(html).toContain('href="/app-icons/launcher/favicon.svg"');
      expect(html).toContain('href="/fonts/archivo-latin.woff2"');
      expect(html).toContain('href="/fonts/inter-text.woff2"');
    }
    for (const app of Object.keys(APP_NAMES) as AppId[])
      expect(pages["/docs/start/apps"]).toContain(
        `src="${interfaceMarkPath(app, "snow")}"`,
      );
  });

  it("draws no people, and a rink where a guide explains a faceoff", () => {
    for (const html of Object.values(pages)) {
      expect(html).not.toContain('class="ice-art"');
      expect(html).not.toContain("sharpenIce");
    }
    const hone = pages["/docs/hone+/player"];
    expect(hone).toContain('<div class="rink-play">');
    expect(hone).toContain('class="ice__pass"');
    expect(hone).toContain('class="ice__done"');
    // Under "Publish" stands the lineup going out, not a play.
    expect(pages["/docs/captain/lineups"]).not.toContain("rink-play");
  });

  it("ships interactive menu styles only with the component guide", async () => {
    const base = "/docs/development/sharpen-ui";
    expect(await sheetText(`${base}/overlays`)).toContain(".row-menu-popup");
    expect(pages[`${base}/overlays`]).not.toContain(".row-menu-popup");
    expect(pages["/docs/kit"]).not.toContain(".row-menu-popup");
  });

  it("links the component index, grouped examples and typed references", () => {
    const guide = "/docs/development/sharpen-ui";
    const index = pages[guide] ?? "";
    const markdown = docs.files[`${guide}.md`];
    for (const [group, name] of [
      ["inputs", "SelectField"],
      ["overlays", "ConfirmDialog"],
      ["motion", "useChangeMotion"],
      ["display", "RowList"],
      ["dates", "DateField"],
      ["dates", "DateTimeField"],
      ["hockey", "JerseyDisc"],
    ] as const) {
      const path = `${guide}/${group}`;
      expect(docs.index).toContain(path);
      expect(index).toContain(`href="${path}#${name}"`);
      expect(pages[path]).toContain(`<h2 id="${name}"`);
      const link = `[${name}](${publicUrl(`${path}#${name}`, "https://sharpen.here")})`;
      expect(markdown).toContain(link);
      expect(docs.files["/docs/llms.txt"]).toContain(link);
    }
    for (const [group, name] of [
      ["dates", "LocalDateTime"],
      ["display", "palette"],
    ] as const) {
      const path = `${guide}/${group}`;
      expect(index).not.toContain(`href="${path}#${name}"`);
      expect(pages[path]).toContain(`<dt id="${name}"`);
      expect(pages[path]).not.toContain(`href="#${name}"`);
      expect(markdown).toContain(`- \`${name}\` —`);
      expect(markdown).not.toContain(`[${name}](`);
      expect(docs.files["/docs/llms.txt"]).not.toContain(name);
    }
    expect(index).toContain(docs.archive.name);
  });

  it("publishes the component guide, sources and downloads only at Guide addresses", async () => {
    const base = "https://guides.sharpen.here";
    const guide = "/docs/development/sharpen-ui";
    expect(docs.index).toContain(guide);
    const files = Object.keys(docs.files);
    for (const resource of [
      "/docs/llms.txt",
      "/docs/development/AGENTS.md",
      `${guide}.md`,
    ])
      expect(files).toContain(resource);
    for (const host of [base, "http://guides.sharpen.localhost:8787", origin]) {
      const url = (path: string) => new URL(publicUrl(path, host), host).href;
      const html = await (await SELF.fetch(url(guide))).text();
      expect(html).toContain(`href="${publicUrl(`${guide}.md`, host)}"`);
      for (const path of files) {
        expect(docs.index).not.toContain(path);
        const response = await SELF.fetch(url(path));
        expect(response.status, path).toBe(200);
        const mime = path.endsWith(".md") ? "text/markdown" : "text/plain";
        expect(response.headers.get("Content-Type")).toBe(
          `${mime}; charset=utf-8`,
        );
        const contents = await response.text();
        expect(contents.trim()).toBeTruthy();
        expect(contents).not.toMatch(/<!DOCTYPE html>/i);
        if (path === "/docs/llms.txt")
          for (const target of [
            guide,
            `${guide}.md`,
            "/docs/development/AGENTS.md",
            docs.archive.path,
            docs.starter.path,
          ])
            expect(contents).toContain(`(${url(target)})`);
        if (host === base)
          expect(contents).toBe((docs.files as Record<string, string>)[path]);
        else expect(contents).not.toContain(`${base}/`);
      }
      for (const { path } of [docs.archive, docs.starter])
        expect(html).toContain(`href="${publicUrl(path, host)}"`);
    }
    expect(docs.starter.path).toBe(`${guide}-starter.zip`);
    for (const [file, type] of [
      [docs.archive, "application/gzip"],
      [docs.starter, "application/zip"],
    ] as const) {
      const download = await SELF.fetch(new URL(publicUrl(file.path, base)));
      expect(download.status).toBe(200);
      expect(download.headers.get("Content-Type")).toBe(type);
      expect(download.headers.get("Content-Disposition")).toBe(
        `attachment; filename="${file.name}"`,
      );
      const digest = await crypto.subtle.digest(
        "SHA-256",
        await download.arrayBuffer(),
      );
      const encoded = btoa(String.fromCharCode(...new Uint8Array(digest)));
      expect(download.headers.get("Content-Digest")).toBe(
        `sha-256=:${encoded}:`,
      );
      expect(encoded).toBe(file.digest);
    }
    for (const path of [...files, docs.archive.path, docs.starter.path]) {
      expect(docs.index).not.toContain(path);
      const clean = new URL(publicUrl(path, base)).pathname;
      for (const other of [
        "https://sharpen.here",
        "https://stride.sharpen.here",
      ]) {
        const { response } = await fetchPage(clean, other);
        expect(response.status, path).toBe(404);
        const old = await fetchPage(path, other);
        expect(old.response.status).toBe(301);
        expect(old.response.headers.get("Location")).toBe(
          publicUrl(path, base),
        );
      }
    }
    expect(outbound).not.toHaveBeenCalled();
  });

  it("does not pass off a missing asset or HTML fallback as a download", async () => {
    const fetchAsset = vi.spyOn(env.ASSETS, "fetch");
    // Workerd binds a response stream to the request that created it.
    fetchAsset.mockImplementationOnce(
      async () => new Response(null, { status: 404 }),
    );
    fetchAsset.mockImplementationOnce(
      async () =>
        new Response("<!doctype html>", {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }),
    );
    for (const { path } of [docs.starter, docs.archive]) {
      const { response } = await fetchPage(path);
      expect(response.status).toBe(502);
      expect(response.headers.has("Content-Disposition")).toBe(false);
    }
    expect(outbound).not.toHaveBeenCalled();
  });

  it("never explains how Hone works", () => {
    // A sentence naming Hone is either the approved line about learning from
    // previous games and league records, or uses Hone purely as a label. The
    // sentence after it must not explain either.
    const approved =
      /^(?:Hone |Hone A way to build a lineup that )?learns from previous games,? (?:and )?league records(?: when the team has a league)?[.!?]?$/i;
    const labels = [
      /\bAllow Hone\b/g,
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
        // The list of a page's headings is not the start of its first sentence.
        .replace(/<\/nav>/g, " . ")
        .replace(
          /\s(?:alt|aria-label|title|content)="([^"]*)"/g,
          (_, text: string) => `> ${text}. <`,
        )
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&#39;|&rsquo;/g, "'")
        .replace(/\s+/g, " ");
    const problems = (html: string, names: RegExp[] = []) => {
      const all = visible(html)
        .split(/(?<=[.!?])\s+/)
        .map((sentence) => sentence.trim());
      const found: string[] = [];
      all.forEach((sentence, at) => {
        if (!/\bHone\b/.test(sentence)) return;
        if (approved.test(sentence)) return;
        let rest = sentence;
        for (const label of [...names, ...labels])
          rest = rest.replace(label, " ");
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
      "<p>Hone+ grades every skater.</p>",
      "<p>Turn on Allow Hone. Hone+ is off by default.</p>",
      "<p>Turn on Allow Hone. It sorts players by points.</p>",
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
      // On the unlisted guide the product's name is a label; its sentence is
      // still read for explanations.
      const names = unlisted(path) ? [/\bHone\+/g] : [];
      expect(problems(html, names), path).toEqual([]);
    }
    expect(named).toBeGreaterThan(0);
  });

  it.each([
    ["https://guides.sharpen.here", "/start/apps"],
    ["http://guides.sharpen.localhost:8787", "/start/apps"],
    [origin, "/docs/start/apps"],
  ])(
    "links the app directory to public guides and member sign-in on %s",
    async (base, path) => {
      const { html } = await fetchPage(path, base);
      expect(html).toContain(
        `href="${authUrl(base, "/apps").replaceAll("&", "&amp;")}"`,
      );
      for (const guide of [
        "/docs/admin",
        "/docs/captain/game-day",
        "/docs/player/app",
        "/docs/sharpeners",
      ])
        expect(html, guide).toContain(`href="${publicUrl(guide, base)}"`);
    },
  );

  it("serves each guide at its canonical URL with direct navigation", async () => {
    const base = "https://guides.sharpen.here";
    const ways = [
      "/apps/player",
      "/apps/gameday",
      "/apps/sharpening",
      "/dashboard",
    ].map((path) => publicUrl(path, base));
    for (const path of paths) {
      const url = new URL(publicUrl(path, base));
      const { response, html } = await fetchPage(url.pathname, base);
      expect(response.status, path).toBe(200);
      expect(html).toContain(`rel="canonical" href="${url.href}"`);
      expect(html).toContain(`property="og:url" content="${url.href}"`);
      // The unlisted guide's menu holds only its own pages.
      if (!unlisted(path)) expect(html).toContain(`href="${base}/start/apps"`);
      expect(html).toContain('class="h-logo" href="https://sharpen.here/"');
      for (const [, href] of html.matchAll(/<a\b[^>]*\shref="([^"]+)"/g)) {
        const { hostname } = new URL(href ?? "", url);
        // A role's guide ends on the way into its app.
        if (ways.includes(href ?? "")) continue;
        expect(["apex", "docs", "auth", "rinks"], `${path}: ${href}`).toContain(
          hostRole(hostname),
        );
      }
      expect(html).not.toMatch(/<a [^>]*href="\/docs(?:["#]|\/(?!img\/))/);
      expect(response.headers.get("Content-Security-Policy")).toContain(
        "frame-ancestors 'none'",
      );
    }
    expect((await fetchPage("/missing-guide", base)).response.status).toBe(404);
    const missing = await SELF.fetch(`${base}/missing-guide`, {
      headers: { Accept: "text/html", "Sec-Fetch-Mode": "navigate" },
    });
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain('data-scene="missing"');
    const dev = await fetchPage(
      "/start/apps",
      "http://guides.sharpen.localhost:8787",
    );
    expect(dev.html).toContain(
      'href="http://guides.sharpen.localhost:8787/player"',
    );
  });

  it("retires Words from the guides and sends old bookmarks to the index", async () => {
    const old = "/docs/reference/words";
    expect(paths).not.toContain(old);
    expect(docs.index).not.toContain(old);
    for (const [path, html] of Object.entries(pages)) {
      expect(html, path).not.toContain("/reference/words");
      expect(html, path).not.toContain('data-name="Reference"');
    }
    for (const [base, path] of [
      [origin, old],
      ["https://sharpen.here", old],
      ["https://guides.sharpen.here", "/reference/words/"],
    ] as const) {
      const { response } = await fetchPage(`${path}?from=team`, base);
      expect(response.status).toBe(301);
      expect(response.headers.get("Location")).toBe(
        new URL(publicUrl("/docs?from=team", base), base).href,
      );
    }
  });

  it("permanently redirects old bookmarks and trailing slashes with their query", async () => {
    const base = "https://guides.sharpen.here";
    for (const host of [
      "sharpen.here",
      "frontoffice.sharpen.here",
      "auth.sharpen.here",
      "guides.sharpen.here",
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

describe("the way on and the dates", () => {
  it("leads no player from the last guide to a developers' page", () => {
    for (const [path, html] of Object.entries(pages)) {
      if (path.startsWith("/docs/development")) continue;
      const next = /rel="?next"? href="?([^" >]+)/.exec(html)?.[1] ?? "";
      expect(next, path).not.toContain("/development");
    }
  });

  it("writes the date above every message as the apps do", () => {
    for (const [path, html] of Object.entries(pages))
      expect(html, path).not.toMatch(/class="?when"?>\d+\/\d+\/\d{4}/);
  });
});

describe("the guides' search", () => {
  const attr = (tag: string, name: string) =>
    new RegExp(`data-${name}="([^"]*)"`).exec(tag)?.[1] ?? "";
  let current: string;
  // As docs.js reads them: every listed guide once, under its group.
  const guides = [
    ...(pages["/docs"] ?? "").matchAll(
      /data-group="([^"]*)"|<a href="(\/[^"]*)"([^>]*)>([^<]*)<\/a>/g,
    ),
  ].reduce<
    {
      href: string;
      group: string;
      name: string;
      words: string[];
      text: string;
    }[]
  >((all, [, group, href, rest = "", title = ""]) => {
    if (group !== undefined) current = group;
    else if (href && current && !all.some((guide) => guide.href === href)) {
      const words = attr(rest, "words");
      all.push({
        href,
        group: current,
        name: normalize(title),
        words: words.split(",").map(normalize),
        text: normalize(
          `${current} ${title}, ${attr(rest, "aliases")}, ${words}`,
        ),
      });
    }
    return all;
  }, []);
  it.each([
    ["add bot", "/docs/start"],
    ["add to discord", "/docs/start"],
    ["remove", "/docs/start/requirements"],
    ["delete", "/docs/start/account"],
    ["price", "/docs/start"],
    ["cost", "/docs/start"],
    ["free", "/docs/start"],
    ["locker", "/docs/player/games"],
    ["parking", "/docs/player/app"],
    ["late", "/docs/player/games"],
    ["sub", "/docs/player/team"],
    ["beer", "/docs/player/team"],
  ])("finds %s first", (word, first) => {
    expect(ranked(guides, normalize(word))[0]?.href).toBe(first);
  });

  type Entry = {
    href: string;
    title?: string;
    parts: [name: string, at: string, words: string][];
  };
  const read = async (base: string, path: string) => {
    const response = await SELF.fetch(`${base}${path}`);
    expect(response.status).toBe(200);
    return (await response.json()) as Entry[];
  };
  it("names a heading of each guide and leads to it", async () => {
    const all = await read(origin, "/docs/search.json");
    const own = all.filter(({ title }) => !title);
    // The page of emojis has no headings of its own.
    const listed = guides.filter(
      ({ group, href }) => group !== "Development" && href !== "/emojis",
    );
    expect(own.map(({ href }) => href).sort()).toEqual(
      listed.map(({ href }) => href).sort(),
    );
    for (const { href, parts } of own)
      for (const [name, at] of parts) {
        expect(name, href).not.toMatch(/[<&]/);
        expect(pages[href], `${href}${at}`).toContain(`id="${at.slice(1)}"`);
      }
    const games = own.find(({ href }) => href === "/docs/player/games");
    const parts = games?.parts.map(([name, at, words]) => ({
      name: normalize(name),
      at,
      words: words.split(",").map(normalize),
    }));
    expect(partAt({ name: "answering for games", parts }, "locker room")).toBe(
      parts?.find(({ at }) => at === "#locker-room"),
    );
    // A guide's own title leads to its top.
    expect(partAt({ name: "locker room", parts }, "locker")).toBeUndefined();
  });

  it("finds every rink and its places on the rinks' own host", async () => {
    const all = await read("https://guides.sharpen.here", "/search.json");
    const rinks = all.filter(({ title }) => title);
    expect(rinks.map(({ title }) => title)).toEqual(
      RINK_GUIDES.map(({ name }) => name),
    );
    for (const { href, parts } of rinks) {
      expect(href).toMatch(/^https:\/\/rinks\.sharpen\.here\/[a-z-]+$/);
      expect(
        parts.filter(([, , words]) => /\blocker rooms\b/.test(words)),
        href,
      ).not.toHaveLength(0);
      expect(
        parts.filter(([, at]) => at.startsWith("?section=getting-here")),
        href,
      ).not.toHaveLength(0);
    }
    expect(JSON.stringify(all)).not.toMatch(/\bhone\b/i);
  });

  it("never puts a developer page above a guide", () => {
    for (const query of ["a", "e", "sharpen", "guide", "discord"]) {
      const groups = ranked(guides, query).map(({ group }) => group);
      const developer = groups.indexOf("Development");
      if (developer >= 0)
        expect(groups.slice(developer)).toEqual(
          groups.slice(developer).map(() => "Development"),
        );
    }
  });
});
