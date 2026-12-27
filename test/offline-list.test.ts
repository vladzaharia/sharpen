import { cp, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { offlineList } from "../scripts/offline-worker.mjs";
import { docsHtml, docsSitemap } from "../src/docs";
import docsLayout from "../web/docs/layout.html?raw";
import { complete } from "../web/offline/files";

const chunk = (
  name: string,
  module: string,
  {
    imports = [] as string[],
    dynamicImports = [] as string[],
    isEntry = false,
    css = [] as string[],
    code = "",
  } = {},
) => ({
  [`assets/${name}.js`]: {
    type: "chunk",
    fileName: `assets/${name}.js`,
    code: code || name,
    isEntry,
    moduleIds: [`/repo/${module}`],
    imports: imports.map((other) => `assets/${other}.js`),
    dynamicImports: dynamicImports.map((other) => `assets/${other}.js`),
    viteMetadata: {
      importedCss: new Set(css.map((other) => `assets/${other}`)),
      importedAssets: new Set(),
    },
  },
});
const asset = (fileName: string, source: string) => ({
  [fileName]: { type: "asset", fileName, source },
});

const bundle = {
  ...chunk("index", "web/main.tsx", {
    isEntry: true,
    imports: ["react"],
    dynamicImports: ["home", "tools", "settings", "rink-page"],
    css: ["index.css"],
  }),
  ...chunk("react", "node_modules/react/index.js"),
  ...chunk("home", "web/apps/player/next.tsx", { dynamicImports: ["film"] }),
  ...chunk("film", "web/apps/hone/index.tsx"),
  ...chunk("gameday", "web/apps/gameday/gameday.tsx"),
  ...chunk("tools", "web/apps/sharpening/tools.tsx", {
    code: 'fetch("/ring-icons/radius-1.webp")',
  }),
  ...chunk("settings", "web/apps/office/settings.tsx"),
  ...chunk("rinks", "web/apps/player/rinks.tsx", { imports: ["rink-guide"] }),
  ...chunk("rink-guide", "web/rinks/guide.tsx"),
  ...chunk("rink-page", "web/rinks/public.tsx"),
  ...asset("assets/index.css", "body{}"),
  ...asset("index.html", '<script src="/assets/index.js"></script>'),
};

let publicDir: string;
beforeAll(async () => {
  publicDir = await mkdtemp(path.join(tmpdir(), "offline-"));
  for (const file of [
    "asset-guard.js",
    "scenes.css",
    "scenes.js",
    "asset-scenes.js",
    "text-size.js",
    "assets/shared-1.css",
    "fonts/inter.woff2",
    "app-icons/player/mark.svg",
    "app-icons/player/512.png",
    "app-icons/dashboard/mark.svg",
    "app-icons/gameday/mark.svg",
    "app-icons/sharpening/mark.svg",
    "app-icons/launcher/mark.svg",
    "ring-icons/radius-1.webp",
    "entry/sweater.svg",
    "rink-media/everett.jpg",
  ]) {
    await mkdir(path.dirname(path.join(publicDir, file)), { recursive: true });
    await writeFile(path.join(publicDir, file), file);
  }
});

const built = (files: string[]) =>
  files.filter((file) => file.startsWith("/assets/"));
const named = (...names: string[]) =>
  names.map((name) => `/assets/${name}`).sort();

describe("the offline list", () => {
  it("takes the start and what the app's own source loads", () => {
    const list = offlineList("player", bundle, publicDir);
    expect(built(list.files)).toEqual(
      named(
        "index.js",
        "index.css",
        "react.js",
        "home.js",
        "film.js",
        "rinks.js",
        "rink-guide.js",
      ),
    );
    expect(list.files).toContain("/asset-guard.js");
    expect(list.files).toContain("/text-size.js");
    expect(list.files).toContain("/fonts/inter.woff2");
    expect(list.files).toContain("/app-icons/player/mark.svg");
    expect(list.files).not.toContain("/app-icons/player/512.png");
    expect(list.files).not.toContain("/ring-icons/radius-1.webp");
    expect(list.media).toEqual(["/rink-media/everett.jpg"]);
  });

  it("lets the rinks' worker keep the sheet a rink page wears on a holiday", async () => {
    const sheet = "/assets/theme-pride-01234567.css";
    const themed = await mkdtemp(path.join(tmpdir(), "offline-themed-"));
    await cp(publicDir, themed, { recursive: true });
    await mkdir(path.join(themed, "assets"), { recursive: true });
    await writeFile(path.join(themed, sheet), "pride");
    const list = offlineList("rinks", bundle, themed);
    expect(list.themes?.pride).toEqual([sheet]);
    expect(list.hashes).toHaveProperty([sheet]);
    // The page that links the sheet is still one the worker saves.
    const page = `<script src="${list.mark}"></script><link rel="stylesheet" href="${sheet}" data-theme-sheet="">`;
    expect(complete(page, list)).toBe(true);
    expect(complete(page, { ...list, themes: {} })).toBe(false);
  });

  it("gives Front Office its start only", () => {
    const list = offlineList("admin", bundle, publicDir);
    expect(built(list.files)).toEqual(
      named("index.js", "index.css", "react.js"),
    );
    expect(list.files).toContain("/app-icons/dashboard/mark.svg");
    expect(list.media).toEqual([]);
  });

  it("adds the pictures an app's code names", () => {
    expect(offlineList("sharpening", bundle, publicDir).files).toContain(
      "/ring-icons/radius-1.webp",
    );
  });

  it("gives the docs no built files", () => {
    expect(built(offlineList("docs", bundle, publicDir).files)).toEqual([]);
    const pages = { "/docs": { script: "a", style: "b" } };
    expect(offlineList("docs", bundle, publicDir, pages).pages).toEqual(pages);
  });

  it("gives the docs each style sheet that guides share once", () => {
    const hashes = { script: "a", style: "b", sheet: "/assets/shared-1.css" };
    const { files } = offlineList("docs", bundle, publicDir, {
      "/docs/a": hashes,
      "/docs/b": hashes,
    });
    expect(files.filter((file) => file.endsWith(".css"))).toEqual([
      "/assets/shared-1.css",
    ]);
  });

  it("names a list by its content", async () => {
    const before = offlineList("admin", bundle, publicDir);
    expect(offlineList("admin", bundle, publicDir).version).toBe(
      before.version,
    );
    await writeFile(path.join(publicDir, "fonts/inter.woff2"), "changed");
    const after = offlineList("admin", bundle, publicDir);
    expect(after.files).toEqual(before.files);
    expect(after.version).not.toBe(before.version);
  });

  it("gives each file and picture the hash of its content", async () => {
    const list = offlineList("player", bundle, publicDir);
    expect(Object.keys(list.hashes).sort()).toEqual(
      [...list.files, ...list.media].sort(),
    );
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode("asset-guard.js"),
    );
    expect(list.hashes["/asset-guard.js"]).toBe(
      Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join(""),
    );
  });

  it("marks an app's page by its start file and a docs page by the docs' own", () => {
    expect(offlineList("player", bundle, publicDir).mark).toBe(
      "/assets/index.js",
    );
    expect(docsLayout).toContain(offlineList("docs", bundle, publicDir).mark);
  });

  it("fails when an app's source is built into nothing", () => {
    const { "assets/gameday.js": _, ...without } = bundle;
    expect(() => offlineList("gameday", without, publicDir)).toThrow(
      "web/apps/gameday/",
    );
  });
});

describe("the guides", () => {
  it("can save every page of the sitemap", async () => {
    const origin = "https://guides.sharpen.here";
    const paths = [
      ...(await docsSitemap().text()).matchAll(/<loc>([^<]*)</g),
    ].map(([, address]) => new URL(String(address)).pathname);
    expect(paths.length).toBeGreaterThan(40);
    const worker = { app: "docs" as const, files: [], mark: "data-sharpen-ui" };
    expect(
      paths.filter(
        (path) =>
          !complete(
            docsHtml(`/docs${path.replace(/\/$/, "")}`, origin, "") ?? "",
            worker,
          ),
      ),
    ).toEqual([]);
  });
});
