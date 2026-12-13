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
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { resources } from "../../../packages/ui/llms.mjs";
import { publicUrl } from "../../../src/hosts.ts";
import { CANONICAL_ORIGIN } from "../../../src/origin.ts";
import { examples } from "./catalog.ts";

const here = import.meta.dirname;
const root = join(here, "../../..");
const assets = join(root, "public/assets");
const read = (file) => readFileSync(file, "utf8");
const url = (path) => publicUrl(path, CANONICAL_ORIGIN);

function markdown(version, sources) {
  const sections = [
    `# SharpenUI ${version}`,
    `[Guide](${url(resources.guide)}) · [Package](${url(resources.archive)}) · [AGENTS.md](${url(resources.instructions)})`,
    ...examples.flatMap(({ title, id, file, usage, api }) => [
      `## ${title}`,
      usage,
      ...Object.entries(api).map(
        ([name, info]) =>
          `- [${name}](${url(`${resources.guide}#${name}`)}) — ${info}`,
      ),
      `[${file}](${url(`${resources.guide}#source-${id}`)})`,
      `\`\`\`tsx\n${sources[file]}\`\`\``,
    ]),
  ];
  return `${sections.join("\n\n")}\n`;
}

// Resolve every copyable file as a consumer beside the unpacked archive.
// This catches missing exports that a workspace path alias could conceal.
function checkSources(directory, sources) {
  for (const [file, code] of Object.entries(sources))
    writeFileSync(join(directory, file), code);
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
      ...Object.keys(sources),
    ],
    { cwd: directory, stdio: "inherit" },
  );
}

function publish(directory, script) {
  const contents = Buffer.from(script);
  const hash = createHash("sha256").update(contents).digest("hex").slice(0, 8);
  const name = `sharpen-ui-${hash}.js`;
  const integrity = `sha384-${createHash("sha384").update(contents).digest("base64")}`;
  mkdirSync(assets, { recursive: true });
  const target = join(assets, name);
  if (existsSync(target)) assert(readFileSync(target).equals(contents));
  else {
    const staged = join(directory, name);
    writeFileSync(staged, contents);
    renameSync(staged, target);
  }

  // Keep the script in the currently served article until its replacement
  // lands. A concurrent build may already have staged a newer script.
  const manifest = join(root, "web/generated/docs.json");
  if (existsSync(manifest)) {
    const previous = statSync(manifest).mtimeMs;
    const html = read(manifest);
    for (const file of readdirSync(assets)) {
      if (
        file === name ||
        !/^sharpen-ui-[0-9a-f]{8}\.js$/.test(file) ||
        html.includes(file)
      )
        continue;
      const path = join(assets, file);
      if (statSync(path, { throwIfNoEntry: false })?.mtimeMs < previous)
        rmSync(path, { force: true });
    }
  }
  return { src: `/assets/${name}`, integrity };
}

export async function buildDevelopment(ui) {
  const directory = mkdtempSync(join(dirname(ui.archive), ".examples-"));
  try {
    const sources = Object.fromEntries(
      examples.map(({ file }) => [file, read(join(here, "examples", file))]),
    );
    if (process.argv.includes("--check-ui")) checkSources(directory, sources);

    // Keep the public import intact on the server. Node resolves the installed
    // package beside the compiled guide, exercising its real ESM exports.
    const options = {
      absWorkingDir: here,
      bundle: true,
      target: "es2022",
      tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } },
    };
    const server = join(directory, "server.mjs");
    const [, browser] = await Promise.all([
      build({
        ...options,
        entryPoints: ["server.tsx"],
        outfile: server,
        platform: "node",
        format: "esm",
        packages: "external",
      }),
      build({
        ...options,
        entryPoints: ["client.tsx"],
        // Bundle the same installation for the browser, bypassing app aliases.
        alias: { "@sharpen/ui": ui.directory },
        write: false,
        minify: true,
        format: "iife",
        legalComments: "inline",
      }),
    ]);
    const { render, publicNames } = await import(pathToFileURL(server));
    const body = render(ui.version, resources, sources);

    assert.deepEqual(
      examples.flatMap(({ api }) => Object.keys(api)).sort(),
      publicNames.sort(),
      "Document every public export once",
    );
    const index = read(join(ui.directory, "llms.txt"));
    for (const { id } of examples)
      assert(
        index.includes(url(`${resources.guide}#${id}`)),
        `Missing ${id} in llms.txt`,
      );
    return {
      pages: [
        {
          path: resources.guide,
          title: "SharpenUI",
          description:
            "React components, typed examples and API reference for SharpenUI.",
          order: 1,
          body,
          css: read(join(here, "guide.css")),
          script: publish(directory, browser.outputFiles[0].contents),
          markdown: resources.examples,
        },
      ],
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
