import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import {
  articlePath,
  componentLinks,
  resources,
} from "../../../packages/ui/llms.mjs";
import { publicUrl } from "../../../src/hosts.ts";
import { CANONICAL_ORIGIN } from "../../../src/origin.ts";
import { articles, groups, hasRootBookmark, names } from "./catalog.ts";
import { topics } from "./components.ts";
import { directoryTerms, searchTerms } from "./search-terms.ts";
import { buildStarter } from "./starter.mjs";

const here = import.meta.dirname;
const root = join(here, "../../..");
const assets = join(root, "public/assets");
const read = (file) => readFileSync(file, "utf8");
const url = (path) => publicUrl(path, CANONICAL_ORIGIN);

const examples = articles.flatMap((article) => article.examples);
const paths = Object.fromEntries(
  articles.map(({ key }) => [key, articlePath(key)]),
);
const examplesDir = join(here, "examples");
const dependency = (version) =>
  `"@sharpen/ui": "file:./sharpen-ui-${version}.tgz"`;

function markdown(version, sources) {
  const sections = [
    `# SharpenUI ${version}`,
    `[Guide](${url(resources.guide)}) · [Package](${url(resources.archive)}) · [Starter ZIP](${url(resources.starter)}) · [AGENTS.md](${url(resources.instructions)})`,
    `\`${dependency(version)}\``,
    ...articles.flatMap(({ title, key, examples }) => [
      `## [${title}](${url(paths[key])})`,
      ...componentLinks(key, examples),
      ...examples.flatMap(({ title, id, file, usage, api, types }) => [
        `### ${title}`,
        usage,
        ...Object.entries({ ...api, ...types }).map(
          ([name, info]) => `- \`${name}\` — ${info}`,
        ),
        `[${file}](${url(`${paths[key]}#source-${id}`)})`,
        `\`\`\`tsx\n${sources[file]}\`\`\``,
      ]),
    ]),
  ];
  return `${sections.join("\n\n")}\n`;
}

// Resolve every copyable file as a consumer beside the unpacked archive.
// This catches missing exports that a workspace path alias could conceal.
function checkSources(directory, sources) {
  for (const [file, code] of Object.entries(sources))
    writeFileSync(join(directory, file), code);
  const types = examples.flatMap((example) => Object.keys(example.types ?? {}));
  writeFileSync(
    join(directory, "types.ts"),
    `import type { ${types.join(", ")} } from "@sharpen/ui";\n`,
  );
  execFileSync(
    join(root, "node_modules/.bin/tsc"),
    [
      "--ignoreConfig",
      "--noEmit",
      "--strict",
      "--noUncheckedSideEffectImports",
      "--module",
      "NodeNext",
      "--target",
      "ES2022",
      "--jsx",
      "react-jsx",
      "--types",
      "react,react-dom",
      "types.ts",
      ...Object.keys(sources),
    ],
    { cwd: directory, stdio: "inherit" },
  );
}

function publishAsset(directory, contents, extension) {
  const hash = createHash("sha256").update(contents).digest("hex").slice(0, 8);
  const name = `sharpen-ui-${hash}.${extension}`;
  const target = join(assets, name);
  if (existsSync(target)) assert(readFileSync(target).equals(contents));
  else {
    const staged = join(directory, name);
    writeFileSync(staged, contents);
    renameSync(staged, target);
  }

  return `/assets/${name}`;
}

function publish(directory, script) {
  return {
    src: publishAsset(directory, script, "js"),
    integrity: `sha384-${createHash("sha384").update(script).digest("base64")}`,
  };
}

// Keep the binaries out of the Worker bundle. The stable Guide URLs serve
// exactly the files that were built with this revision of the examples.
function download(directory, path, { name, bytes }) {
  return {
    path,
    name,
    src: publishAsset(directory, bytes, name.split(".").at(-1)),
    digest: createHash("sha256").update(bytes).digest("base64"),
  };
}

// Sweep once before publishing anything. Keep the current manifest's
// assets and any newer ones staged by a concurrent build.
function prepareAssets() {
  mkdirSync(assets, { recursive: true });
  const manifest = join(root, "web/generated/docs.json");
  if (existsSync(manifest)) {
    const previous = statSync(manifest).mtimeMs;
    const html = read(manifest);
    for (const file of readdirSync(assets)) {
      if (
        !/^sharpen-ui-[0-9a-f]{8}\.(js|tgz|zip)$/.test(file) ||
        html.includes(file)
      )
        continue;
      const path = join(assets, file);
      if (statSync(path, { throwIfNoEntry: false })?.mtimeMs < previous)
        rmSync(path, { force: true });
    }
  }
}

// Keep the peers in one immutable script. Tiny CommonJS aliases let every
// article use that same instance, including imports inside the unpacked kit.
const peerName = "sharpenGuideReact";
function peers(directory) {
  const alias = {};
  const fields = [];
  for (const id of [
    "react",
    "react/jsx-runtime",
    "react-dom",
    "react-dom/client",
  ]) {
    const file = join(directory, `${id.replace("/", "-")}.cjs`);
    writeFileSync(file, `module.exports = ${peerName}["${id}"];`);
    alias[id] = file;
    fields.push(`"${id}": require("${id}")`);
  }
  return {
    alias,
    stdin: {
      resolveDir: here,
      contents: `module.exports = {${fields.join(",")}};`,
    },
  };
}

// Bundle the same installation as the server. Each entry imports only its
// own examples. The TypeScript source remains in the server-rendered article.
async function client(options, ui, key) {
  const article = key === "setup" ? "./setup" : `./groups/${key}`;
  const previews = `${article}-previews`;
  // Aliases have no purpose in the static directory. Only the interactive
  // setup page needs them, alongside its filter.
  const terms =
    key === "setup"
      ? JSON.stringify(Object.fromEntries(directoryTerms))
      : "undefined";
  const browser = await build({
    ...options,
    stdin: {
      resolveDir: here,
      contents: `import {hydrate} from "./client";
        import {examples} from "${article}";
        import {previews} from "${previews}";
        hydrate({examples, previews}, ${terms});`,
    },
    alias: { ...options.alias, "@sharpen/ui": ui.directory },
    metafile: true,
  });
  // Follow the packed barrels into the actual browser bundle. A group can
  // appear on another page, for example a table in a hockey example.
  const { inputs, outputs } = browser.metafile;
  const [{ inputs: included }] = Object.values(outputs);
  // Buttons, forms, layout, dialogs and receipts also power the Guide itself.
  // Their rules live in styles.css. Following them into their whole public
  // groups would pull unrelated sliders, tours and lists onto every page.
  const foundation =
    /\/@sharpen\/ui\/dist\/(buttons|forms|layers|feedback|flow|layout|motion|palette)\.js$/;
  const usesGroupStyles = (file) =>
    included[file]?.bytesInOutput && !foundation.test(file);
  const used = new Set([key]);
  for (const [file, entry] of Object.entries(inputs)) {
    const match = /\/@sharpen\/ui\/dist\/([a-z-]+)\.js$/.exec(file);
    if (!match || !groups.some((group) => group.key === match[1])) continue;
    if (
      usesGroupStyles(file) ||
      entry.imports.some(({ path }) => usesGroupStyles(path))
    )
      used.add(match[1]);
  }
  return { code: browser.outputFiles[0].contents, styles: ui.stylesFor(used) };
}

// A simple table is introduced in a hockey example but listed with other tables.
// Group the runtime components by their packed module. Props, types, hooks
// and utility functions stay in the full reference and in old bookmarks.
async function directoryLinks(ui) {
  const documented = new Map(
    articles.flatMap(({ key, examples }) =>
      examples.flatMap(({ api }) =>
        Object.keys(api).map((name) => [name, paths[key]]),
      ),
    ),
  );
  const links = {};
  for (const { key } of groups) {
    const module = await import(
      pathToFileURL(join(ui.directory, "dist", `${key}.js`))
    );
    const entries = Object.keys(module).sort((a, b) =>
      a.localeCompare(b, "en"),
    );
    links[key] = entries.flatMap((name) => {
      const path = documented.get(name);
      assert(path, `Missing or repeated API entry: ${name}`);
      documented.delete(name);
      return /^[A-Z]/.test(name) ? [{ name, path }] : [];
    });
  }
  assert.equal(documented.size, 0, "Every public value belongs to a module");
  return links;
}

// Resolve old single-page bookmarks before the directory starts laying out
// or downloading its component bundle. The same map handles later fragments,
// including references that are no longer listed in the directory.
function movedBookmarks() {
  const prefix = url(paths.setup);
  const destinations = groups.map(({ key, examples }) => {
    const href = url(paths[key]);
    assert(href.startsWith(`${prefix}/`));
    return [
      href.slice(prefix.length),
      examples.filter(hasRootBookmark).map(({ id }) => id),
      examples.flatMap(names),
    ];
  });
  return `(() => {
    const routes = ${JSON.stringify(destinations)};
    const follow = () => {
      const anchor = location.hash.slice(1);
      if (!anchor) return false;
      const id = anchor.replace(/^(?:source|code)-/, "");
      const route = routes.find(([, ids, names]) => ids.includes(id) || names.includes(anchor));
      if (!route) return false;
      const next = new URL(location.href);
      next.pathname = next.pathname.replace(/\\/$/, "") + route[0];
      location.replace(next.href);
      return true;
    };
    addEventListener("hashchange", follow);
    return follow();
  })()`;
}

export async function buildDevelopment(ui, buildArticle) {
  const directory = mkdtempSync(join(dirname(ui.archive), ".examples-"));
  try {
    assert.deepEqual(
      examples.map(({ file }) => file).sort(),
      readdirSync(examplesDir)
        .filter((file) => file.endsWith(".tsx"))
        .sort(),
      "Register each typed example once",
    );
    const identifiers = [
      ...groups.map(({ key }) => key),
      ...examples.flatMap((example) => [
        example.id,
        `source-${example.id}`,
        `code-${example.id}`,
        ...names(example),
      ]),
    ];
    assert.equal(
      new Set(identifiers).size,
      identifiers.length,
      "Duplicate Guide anchor",
    );
    const sources = Object.fromEntries(
      examples.map(({ file }) => [file, read(join(examplesDir, file))]),
    );
    if (process.argv.includes("--check-ui")) checkSources(directory, sources);
    sources["package.json"] = dependency(ui.version);

    const options = {
      absWorkingDir: here,
      // Use the public files with normal caching and range requests here.
      alias: { "@sharpen/ui/example-media": join(here, "example-media.ts") },
      bundle: true,
      target: "es2022",
      tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } },
    };
    const browser = {
      ...options,
      write: false,
      minify: true,
      format: "iife",
      legalComments: "inline",
    };
    const { alias, stdin } = peers(directory);
    const articleOptions = {
      ...browser,
      alias: { ...options.alias, ...alias },
      // A blocked or missing runtime leaves the static article intact.
      banner: { js: `if(globalThis.${peerName}){` },
      footer: { js: "}" },
    };
    const server = join(directory, "server.mjs");
    const [, react, scripts, article] = await Promise.all([
      // The public import resolves from beside the unpacked archive.
      build({
        ...options,
        entryPoints: ["server.tsx"],
        outfile: server,
        platform: "node",
        format: "esm",
        packages: "external",
      }),
      build({ ...browser, stdin, globalName: peerName }),
      Promise.all(articles.map(({ key }) => client(articleOptions, ui, key))),
      buildArticle(articleOptions, ui),
    ]);
    prepareAssets();
    const runtime = publish(directory, react.outputFiles[0].contents);
    const { render, publicNames } = await import(pathToFileURL(server));
    assert.deepEqual(
      examples.flatMap(({ api }) => Object.keys(api)).sort(),
      publicNames.sort(),
      "Document every public export once",
    );
    const index = read(join(ui.directory, "llms.txt"));
    const links = await directoryLinks(ui);
    const css = read(join(here, "guide.css"));
    return {
      article: {
        styles: article.styles,
        css: article.css,
        scripts: [runtime, publish(directory, article.code)],
      },
      archive: download(directory, resources.archive, {
        name: basename(ui.archive),
        bytes: readFileSync(ui.archive),
      }),
      starter: download(
        directory,
        resources.starter,
        buildStarter(ui, sources),
      ),
      pages: articles.map((article, i) => {
        const { key, title, examples } = article;
        const path = paths[key];
        const entries = topics(examples);
        const shared = [];
        for (const [name, demos] of entries) {
          assert(
            index.includes(url(`${path}#${name}`)),
            `Missing ${name} in llms.txt`,
          );
          // Keep secondary examples visible for this component. Native
          // fragment navigation also applies these rules without scripts.
          for (const { id } of demos.slice(1))
            shared.push(
              `#ui-examples:has(#${name}:target) .kit-example:has(> #${id}){display:grid}`,
            );
        }
        return {
          path,
          title,
          aliases: key === "setup" ? "installation, @sharpen/ui" : undefined,
          members: [...entries.keys()]
            .map((name) => {
              const terms = searchTerms
                .get(name)
                ?.replace(/[\s_\p{Dash_Punctuation}]/gu, "");
              return terms ? `${name}:${terms}` : name;
            })
            .join(" "),
          description:
            key === "setup"
              ? "Install SharpenUI and browse the React examples and API reference."
              : [...entries.keys()].join(", "),
          order: i + 1,
          bookmarks: key === "setup" ? movedBookmarks() : "",
          // JSX object literals inside code examples share the Guide's opening
          // token. Only encode those braces, after React escapes the source,
          // so the browser and clipboard still read the original TSX.
          body: render(
            article,
            ui.version,
            resources,
            paths,
            sources,
            links,
          ).replace(/<code data-source="[^"]+"[^>]*>[^<]*/g, (code) =>
            code.replace(/\{{2,}/g, (run) => "&#123;".repeat(run.length)),
          ),
          css: css + shared.join(""),
          styles: scripts[i].styles,
          scripts: [runtime, publish(directory, scripts[i].code)],
          markdown: resources.examples,
        };
      }),
      files: {
        [resources.index]: index,
        [resources.instructions]: read(join(ui.directory, "AGENTS.md")),
        [resources.examples]: markdown(ui.version, sources),
      },
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
