import { SELF } from "cloudflare:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import start from "../index.html?raw";
import headers from "../public/_headers?raw";
import robots from "../public/robots.txt?raw";
import sitemap from "../public/sitemap.xml?raw";
import { offlineList } from "../scripts/offline-worker.mjs";
import { publicUrl } from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";
import { exercises } from "../src/training/away/catalog";
import { workouts } from "../src/training/away/presets";
import catalog from "../src/training/catalog.json";
import docs from "../web/generated/docs.json";
import page from "../web/generated/plus.html?raw";

const origin = "https://sharpen.example";
const open = (address: string) => SELF.fetch(address, { redirect: "manual" });
const pages: Record<string, string> = docs.pages;

describe("the Hone+ page", () => {
  it("opens for anyone with the link and asks not to be indexed", async () => {
    const response = await open(`${origin}/hone+`);
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
    const html = await response.text();
    expect(html).toMatch(/<meta name="robots" content="noindex"/);
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).not.toContain("{{");
    const share = publicUrl("/brand/hone-plus-og.png", CANONICAL_ORIGIN);
    for (const key of ["og", "twitter"])
      expect(html).toContain(`"${key}:image" content="${share}"`);
  });

  it("runs only its own hashed styles and scripts", async () => {
    const policy = async (at: string) =>
      (await open(`${origin}${at}`)).headers.get("Content-Security-Policy") ??
      "";
    const own = await policy("/hone+");
    expect(own).toMatch(/script-src 'sha256-/);
    expect(own).toMatch(/style-src-elem 'sha256-/);
    // The same rules as the home page; only the hashes differ.
    const rules = (text: string) =>
      text.replace(/ 'sha(?:256|384)-[^']+'/g, "");
    expect(rules(own)).toBe(rules(await policy("/")));
  });

  it.each(["/hone%2B", "/hone%2b/", "/hone+/"])(
    "leads %s to its one address",
    async (address) => {
      const response = await open(`${origin}${address}?from=rink`);
      expect(response.status).toBe(301);
      expect(response.headers.get("Location")).toBe(
        `${origin}/hone+?from=rink`,
      );
    },
  );

  it("leads to the team and the guide on the product's own hosts", async () => {
    const html = await (await open(`${CANONICAL_ORIGIN}/hone+`)).text();
    for (const address of ["/go", "/docs/hone+"])
      expect(html).toContain(`href="${publicUrl(address, CANONICAL_ORIGIN)}"`);
    expect(html).not.toContain("docs.sharpen.here");
  });

  it("opens the guide from each of its guide links", async () => {
    const links = [...page.matchAll(/href="([^"]*\/docs\/hone\+[^"]*)"/g)];
    expect(links).toHaveLength(3);
    for (const [, link] of links)
      expect(
        (await SELF.fetch(publicUrl(link ?? "", CANONICAL_ORIGIN))).status,
        link,
      ).toBe(200);
  });

  it("serves the guide on the guides' host and asks not to be indexed", async () => {
    const guides = publicUrl("/docs/hone+", CANONICAL_ORIGIN);
    expect(guides).toBe("https://guides.sharpen.here/hone+");
    const response = await open(guides);
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
  });

  it.each([
    "https://guides.sharpen.here/hone%2B",
    "https://guides.sharpen.here/hone%2b/",
    "https://guides.sharpen.here/hone+/",
    "https://docs.sharpen.here/hone+",
  ])("leads %s to the guide", async (address) => {
    const response = await open(`${address}?from=rink`);
    expect(response.status).toBe(301);
    expect(response.headers.get("Location")).toBe(
      "https://guides.sharpen.here/hone+?from=rink",
    );
  });

  it("names the controls a team with Hone+ finds", () => {
    expect(page).toContain("Players open Hone+, then Reviews, in Stride.");
    expect(page).toContain(
      "LiveBarn Pano is on for your games at rinks with LiveBarn.",
    );
    expect(page).toContain("presses Manage film in Rally.");
    expect(page).toContain(">Open Sharpen</a>");
    expect(page).toContain("<h3>Bench cues</h3>");
  });

  it("is called Hone+ and nothing more in a tab and in a pasted link", () => {
    expect(page).toContain("<title>Hone+ · Sharpen</title>");
    for (const key of ['property="og:title"', 'name="twitter:title"'])
      expect(page).toContain(`<meta ${key} content="Hone+">`);
  });

  it("gives each clip its own short film under the name of its moment", () => {
    const [reel = ""] =
      page.match(/<fieldset class="p-clips">.*?<\/fieldset>/s) ?? [];
    const clips = reel.match(/<label>.*?<\/label>/g) ?? [];
    expect(clips.map((clip) => clip.match(/<span>(.*?)<\/span>/)?.[1])).toEqual(
      ["Completed pass", "Shot", "Goal on video"],
    );
    for (const [i, clip] of clips.entries())
      expect(clip).toContain(`data-src="/hone/clip-${i}.mp4"`);
    // The play starts with the pass, so that is the clip that stands open.
    expect(clips.map((clip) => clip.includes(" checked"))).toEqual([
      true,
      false,
      false,
    ]);
    expect(reel.match(/ data-watched/g)).toHaveLength(1);
  });

  it("says that the toy is a timing game played by eye", () => {
    expect(page).toMatch(
      /data-toy><legend class="vh">Timing game, played by eye<\/legend>/,
    );
  });

  it("takes the drill and the workout from the training catalog", () => {
    const summary = catalog[0]?.summary;
    const [workout] = workouts;
    if (!summary || !workout) throw new Error("The catalog is empty");
    const names = workout.exercises.map((id) =>
      exercises.find((e) => e.id === id)?.title.toLowerCase(),
    );
    const list = `${names.slice(0, -1).join(", ")} and ${names.at(-1)}.`;
    for (const words of [
      summary.title,
      `${summary.minutes} minutes, ${summary.min} to ${summary.max} skaters, ${summary.gear}`,
      summary.target.slice(0, summary.target.indexOf(". ") + 1),
      workout.title,
      `${workout.minutes} minutes at home`,
      list.charAt(0).toUpperCase() + list.slice(1),
    ])
      expect(page).toContain(words);
  });

  it.each(["/hone/*", "/brand/hone-plus-og.png"])(
    "keeps the files at %s out of search",
    (at) => {
      const rule = headers
        .split(/\n\s*\n/)
        .find((b) => b.startsWith(`${at}\n`));
      expect(rule).toContain("X-Robots-Tag: noindex");
    },
  );

  it("leaves film until it is about to be seen", () => {
    const films = page.match(/<video\b[^>]*>/g) ?? [];
    expect(films.length).toBeGreaterThan(0);
    for (const film of films) {
      expect(film).toContain('preload="none"');
      expect(film).not.toMatch(/\ssrc=/);
    }
  });
});

describe("every place that lists pages", () => {
  const address = /\/hone(?:\+|%2b|&#43;|&plus;)/i;
  const name = /hone(?:\+|%2b|&#43;|&plus;)|hone-plus/i;

  it("leaves Hone+ out of the sitemaps and robots files", async () => {
    const guides = publicUrl("/docs", CANONICAL_ORIGIN);
    const listed = [
      sitemap,
      robots,
      await (await open(new URL("/sitemap.xml", guides).href)).text(),
      await (await open(new URL("/robots.txt", guides).href)).text(),
    ];
    for (const text of listed) {
      expect(text).toContain(new URL(CANONICAL_ORIGIN).hostname);
      expect(text).not.toMatch(name);
    }
  });

  it("leaves Hone+ out of what the guides keep offline", () => {
    const kept = Object.keys(docs.offline);
    expect(kept.length).toBeGreaterThan(10);
    expect(kept.filter((at) => name.test(at))).toEqual([]);
  });

  it("leaves Hone+ out of llms.txt and every guide's menu, search and links", () => {
    expect(docs.files["/docs/llms.txt"]).not.toMatch(name);
    expect(docs.index.filter((listed) => name.test(listed))).toEqual([]);
    const others = Object.entries(pages).filter(([at]) => !name.test(at));
    expect(others.length).toBeGreaterThan(10);
    for (const [at, html] of others) expect(html, at).not.toMatch(address);
  });

  it("leaves Hone+ out of the home page, its footer and the pages beside it", async () => {
    for (const at of ["/", "/terms", "/privacy"]) {
      const response = await open(`${origin}${at}`);
      expect(response.status, at).toBe(200);
      const html = await response.text();
      expect(html, at).toContain("<footer");
      expect(html, at).not.toMatch(name);
    }
  });

  it("leaves Hone+ out of the page every app starts from", () => {
    expect(start.replace(/<link [^>]*>/g, "")).not.toMatch(/hone/i);
  });

  it("leaves the page's film and pictures out of what each app keeps offline", async () => {
    // The names of the real public files, so a new folder rule is caught here.
    const real = Object.keys(
      import.meta.glob(
        "../public/{hone,brand,fonts,app-icons,ring-icons,entry,rink-media}/**/*",
        { eager: true, query: "?url", import: "default" },
      ),
    ).map((file) => file.replace("../public/", ""));
    expect(real).toContain("hone/early.mp4");
    const folder = await mkdtemp(path.join(tmpdir(), "plus-offline-"));
    const loose = [
      "asset-guard.js",
      "asset-scenes.js",
      "scenes.css",
      "scenes.js",
      "text-size.js",
    ];
    for (const file of [...real, ...loose]) {
      await mkdir(path.dirname(path.join(folder, file)), { recursive: true });
      await writeFile(path.join(folder, file), file);
    }
    const sources = [
      "web/apps/player/next.tsx",
      "web/apps/hone/index.tsx",
      "web/apps/gameday/gameday.tsx",
      "web/apps/sharpening/tools.tsx",
      "web/rinks/guide.tsx",
      "web/rinks/public.tsx",
    ];
    const bundle = {
      "index.html": {
        type: "asset",
        fileName: "index.html",
        source: '<script src="/assets/index.js"></script>',
      },
      "assets/index.js": {
        type: "chunk",
        fileName: "assets/index.js",
        code: "/ring-icons/ /entry/",
        isEntry: true,
        moduleIds: sources.map((source) => `/repo/${source}`),
        imports: [],
        dynamicImports: [],
      },
    };
    for (const app of [
      "player",
      "gameday",
      "sharpening",
      "admin",
      "docs",
    ] as const) {
      const list = offlineList(app, bundle, folder);
      expect(list.files.length, app).toBeGreaterThan(0);
      expect(
        [...list.files, ...list.media].filter((file) =>
          /^\/hone\/|hone-plus|hone\+/.test(file),
        ),
        app,
      ).toEqual([]);
    }
  });
});
