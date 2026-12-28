// Builds one service worker per app, each carrying the list of files that app needs to start offline.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

/** The way out: true ships workers that delete their caches and remove themselves. */
export const RETIRE_WORKERS = false;

const root = resolve(import.meta.dirname, "..");

/** The source an app loads on demand. Front Office only starts, so it names none. */
export const APP_SOURCES = {
  player: ["web/apps/player/"],
  gameday: ["web/apps/gameday/"],
  sharpening: ["web/apps/sharpening/"],
  admin: [],
  rinks: ["web/rinks/public"],
};
const ICON_FOLDERS = {
  player: "player",
  gameday: "gameday",
  sharpening: "sharpening",
  admin: "dashboard",
  rinks: "launcher",
  docs: "launcher",
};
/** What a saved file is given out as. A kind that is not here fails the build. */
const TYPES = {
  bin: "application/octet-stream",
  css: "text/css; charset=utf-8",
  jpg: "image/jpeg",
  js: "text/javascript; charset=utf-8",
  json: "application/json",
  png: "image/png",
  svg: "image/svg+xml",
  txt: "text/plain; charset=utf-8",
  webp: "image/webp",
  woff2: "font/woff2",
};
const typeOf = (path) => {
  const type = TYPES[path.slice(path.lastIndexOf(".") + 1)];
  if (!type) throw new Error(`No content type for ${path}.`);
  return type;
};
/** Every docs page has it, and no app page does. */
const DOCS_MARK = "data-sharpen-ui";
const BUILT = /\/assets\/[^"'\s()<>?#\\]+/g;

function reach(chunks, from, follow) {
  const found = new Set(from);
  for (const name of found)
    for (const next of follow(name, chunks.get(name)))
      if (chunks.has(next)) found.add(next);
  return found;
}

/** The built files an app needs: what the page starts with, then what the app's own source loads. */
export function appBuild(app, bundle) {
  const chunks = new Map(
    Object.values(bundle)
      .filter((output) => output.type === "chunk")
      .map((chunk) => [chunk.fileName, chunk]),
  );
  const entries = [...chunks.values()]
    .filter((chunk) => chunk.isEntry)
    .map((chunk) => chunk.fileName);
  const start = reach(chunks, entries, (_, chunk) => chunk.imports);
  const roots = APP_SOURCES[app].flatMap((source) => {
    const matches = [...chunks.values()].filter((chunk) =>
      chunk.moduleIds.some((id) =>
        id.replaceAll("\\", "/").includes(`/${source}`),
      ),
    );
    if (!matches.length) throw new Error(`No chunk is built from ${source}.`);
    return matches.map((chunk) => chunk.fileName);
  });
  // The shared start loads every app on demand, so only the app's own chunks are followed further.
  const needed = reach(chunks, [...start, ...roots], (name, chunk) =>
    start.has(name)
      ? chunk.imports
      : [...chunk.imports, ...chunk.dynamicImports],
  );
  const files = new Set();
  let code = "";
  for (const name of needed) {
    const chunk = chunks.get(name);
    code += chunk.code;
    files.add(name);
    for (const asset of chunk.viteMetadata?.importedCss ?? []) files.add(asset);
    for (const asset of chunk.viteMetadata?.importedAssets ?? [])
      files.add(asset);
  }
  for (const name of [...files])
    if (name.endsWith(".css")) code += String(bundle[name].source);
  const html = String(bundle["index.html"].source);
  for (const [path] of `${html}\n${code}`.matchAll(BUILT))
    if (bundle[path.slice(1)]) files.add(path.slice(1));
  return {
    files: [...files].map((name) => `/${name}`),
    code,
    rinks: [...needed].some((name) =>
      chunks.get(name).moduleIds.some((id) => id.includes("/web/rinks/")),
    ),
  };
}

function publicFiles(directory, folder, keep = () => true) {
  return readdirSync(join(directory, folder), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && keep(entry.name))
    .map(
      (entry) =>
        `/${posix.join(folder, join(entry.parentPath, entry.name).slice(join(directory, folder).length))}`,
    );
}

function startFile(html) {
  const found = /<script\b[^>]*\ssrc="(\/assets\/[^"]+\.js)"/.exec(html);
  if (!found) throw new Error("index.html names no start file.");
  return found[1];
}

/**
 * One app's list and the hash that names it. `bundle` is the client build's output; `pages` are the
 * hashes the server builds each guide's policy from.
 */
const themeOf = (chunk) =>
  chunk?.facadeModuleId?.match(/\/web\/themes\/([\w-]+)\/moves\.ts$/)?.[1];
/** The files of each special theme, by its id. */
function themeFiles(bundle, publicDir) {
  const themes = {};
  const add = (id, path) => {
    themes[id] = [...(themes[id] ?? []), path];
  };
  if (existsSync(join(publicDir, "assets")))
    for (const path of publicFiles(publicDir, "assets")) {
      const id = path.match(/^\/assets\/theme-([\w-]+)-[\da-f]{8}\.css$/)?.[1];
      if (id) add(id, path);
    }
  for (const [name, chunk] of Object.entries(bundle)) {
    const id = themeOf(chunk);
    if (id) add(id, `/${name}`);
  }
  return themes;
}

export function offlineList(app, bundle, publicDir, pages) {
  const built =
    app === "docs"
      ? { files: [], code: "", rinks: false }
      : appBuild(app, bundle);
  // A game should not require installing both appearances, or a close-up
  // before the first zoom. Keep just the verified public models in use.
  const models = built.files.filter((path) => path.endsWith(".bin"));
  const files = [
    ...built.files.filter(
      (path) => !themeOf(bundle[path.slice(1)]) && !models.includes(path),
    ),
    ...publicFiles(publicDir, "fonts"),
    ...publicFiles(publicDir, `app-icons/${ICON_FOLDERS[app]}`, (name) =>
      name.endsWith(".svg"),
    ),
    ...(app === "docs"
      ? // The style sheets that guides share.
        new Set(Object.values(pages ?? {}).flatMap(({ sheet }) => sheet ?? []))
      : [
          "/asset-guard.js",
          "/text-size.js",
          "/scenes.css",
          "/scenes.js",
          "/asset-scenes.js",
        ]),
    ...["ring-icons", "entry"]
      .filter((folder) => built.code.includes(`/${folder}/`))
      .flatMap((folder) => publicFiles(publicDir, folder)),
  ].sort();
  // A theme is fetched when it is worn, not with the app.
  const themes = app === "docs" ? {} : themeFiles(bundle, publicDir);
  const worn = Object.values(themes).flat();
  const media = built.rinks ? publicFiles(publicDir, "rink-media").sort() : [];
  const content = (path) =>
    bundle[path.slice(1)]
      ? (bundle[path.slice(1)].code ?? bundle[path.slice(1)].source)
      : readFileSync(join(publicDir, path));
  const hash = (paths, extra = "") => {
    const sum = createHash("sha256").update(extra);
    for (const path of paths) sum.update(path).update(content(path));
    return sum.digest("hex").slice(0, 16);
  };
  return {
    app,
    version: hash(
      files,
      app === "docs" ? "" : String(bundle["index.html"].source),
    ),
    files,
    media,
    themes,
    mediaVersion: hash(media),
    hashes: Object.fromEntries(
      [...files, ...media, ...worn, ...models].map((path) => [
        path,
        createHash("sha256").update(content(path)).digest("hex"),
      ]),
    ),
    ...(app === "docs" && pages && { pages }),
    types: Object.fromEntries(
      [...files, ...media, ...worn, ...models].map((path) => [
        path,
        typeOf(path),
      ]),
    ),
    mark:
      app === "docs"
        ? DOCS_MARK
        : startFile(String(bundle["index.html"].source)),
    bytes: files.reduce((sum, path) => sum + gzipSync(content(path)).length, 0),
    mediaBytes: media.reduce((sum, path) => sum + content(path).length, 0),
  };
}

async function compile(config, retire) {
  const { outputFiles } = await build({
    entryPoints: [
      join(root, "web/offline", retire ? "retire.ts" : "worker.ts"),
    ],
    bundle: true,
    write: false,
    minify: true,
    format: "iife",
    define: { __OFFLINE__: JSON.stringify(config) },
  });
  return outputFiles[0].text;
}

/** The version also covers the worker's code and the whole list, so a change to any is a new version. */
export async function bundleWorker(config, { retire = RETIRE_WORKERS } = {}) {
  const code = await compile(config, retire);
  const version = createHash("sha256").update(code).digest("hex").slice(0, 16);
  // Stamped into the code that was hashed: compiling again can name things differently.
  return code.replace(JSON.stringify(config.version), JSON.stringify(version));
}

const size = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MB`;

export function offlineWorkers() {
  let publicDir;
  return {
    name: "offline-workers",
    enforce: "post",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    configResolved(config) {
      publicDir = config.publicDir;
    },
    generateBundle: {
      order: "post",
      async handler(_, bundle) {
        const guides = JSON.parse(
          readFileSync(join(root, "web/generated/docs.json"), "utf8"),
        ).offline;
        for (const app of [...Object.keys(APP_SOURCES), "docs"]) {
          const { bytes, mediaBytes, ...config } = offlineList(
            app,
            bundle,
            publicDir,
            guides,
          );
          this.info(
            `offline ${app}: ${config.files.length} files, ${size(bytes)} compressed; ${size(mediaBytes)} of rink pictures after`,
          );
          this.emitFile({
            type: "asset",
            fileName: `sw-${app}.js`,
            source: await bundleWorker(config),
          });
        }
        this.emitFile({
          type: "asset",
          fileName: "sw-retire.js",
          source: await compile({}, true),
        });
      },
    },
  };
}

/** The development server saves nothing: a page finds a worker there that does nothing. */
export function idleWorkers() {
  return {
    name: "idle-workers",
    apply: "serve",
    configureServer({ middlewares }) {
      middlewares.use((request, response, next) => {
        if (!/^\/sw-[a-z]+\.js(\?|$)/.test(request.url ?? "")) return next();
        response.setHeader("Content-Type", "text/javascript");
        response.setHeader("Cache-Control", "no-store");
        response.end();
      });
    },
  };
}
