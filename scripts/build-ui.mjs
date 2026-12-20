import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import postcss from "postcss";
import { groups } from "../web/docs/development/catalog.ts";
import * as exampleMedia from "../web/docs/development/example-media.ts";

const root = resolve(import.meta.dirname, "..");
const source = join(root, "packages/ui");
const generated = join(root, "web/generated");
const groupStyles = groups
  .map(({ key }) => `${key}.css`)
  .filter((name) => existsSync(join(source, "src", name)));
const fonts = [
  "archivo-latin.woff2",
  "Archivo-LICENSE.txt",
  "inter-latin.woff2",
  "Inter-LICENSE.txt",
  "sharpen-clock-blade.woff2",
  "sharpen-clock.woff2",
];

/** The apps own the document. Consumers explicitly opt their page into the
 * same cascade, including overlays portalled to body. Keep specificity intact. */
function scopedStyles(name) {
  const css = readFileSync(join(source, "src", name), "utf8");
  const sheet = postcss.parse(css.replaceAll('url("/fonts/', 'url("./fonts/'));
  const scope = ":where([data-sharpen-ui])";
  sheet.walkRules((rule) => {
    if (rule.parent.name === "keyframes") return;
    rule.selectors = rule.selectors.map((selector) =>
      /^(html|:root)\b/.test(selector)
        ? selector.replace(/^(html|:root)\b/, `$1${scope}`)
        : `${scope} ${selector}`,
    );
  });
  return sheet.toString();
}

// One stylesheet for consumers. In the Guide a page can omit whole groups
// while preserving the exact rule order and scope of the installed file.
function distributionStyles() {
  const foundation = scopedStyles("styles.css");
  const parts = groupStyles.map((name) => ({
    key: name.slice(0, -4),
    css: scopedStyles(name),
  }));
  return (used) => {
    const rules = [foundation];
    for (const { key, css } of parts) {
      if (!used || used.has(key)) rules.push(css);
    }
    return `@layer sharpen-ui {\n${rules.join("\n")}}\n`;
  };
}

// Keep sample assets out of the component graph. Standalone examples can
// import them without a server, an asset loader or a specific public path.
function packExampleMedia(input) {
  const types = {
    webp: "image/webp",
    mp4: "video/mp4",
    webm: "video/webm",
    mp3: "audio/mpeg",
    vtt: "text/vtt",
  };
  const code = [],
    declarations = [];
  for (const [name, path] of Object.entries(exampleMedia)) {
    const type = types[path.split(".").pop()];
    assert(type, `Unsupported example media: ${path}`);
    const file = readFileSync(join(root, "public", path));
    code.push(
      `export const ${name} = "data:${type};base64,${file.toString("base64")}";\n`,
    );
    declarations.push(`export declare const ${name}: string;\n`);
  }
  const dir = join(input, "examples");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "media.js"), code.join(""));
  writeFileSync(join(dir, "media.d.ts"), declarations.join(""));
}

async function compile(input, css) {
  packExampleMedia(input);
  mkdirSync(join(input, "fonts"), { recursive: true });
  execFileSync(
    join(root, "node_modules/.bin/tsc"),
    ["-p", source, "--outDir", join(input, "dist")],
    { stdio: "inherit" },
  );
  copyFileSync(join(source, "package.json"), join(input, "package.json"));
  for (const file of fonts)
    copyFileSync(join(root, "public/fonts", file), join(input, "fonts", file));
  writeFileSync(join(input, "styles.css"), css);
  writeFileSync(join(input, "styles.css.d.ts"), "export {};\n");
  copyFileSync(join(source, "AGENTS.md"), join(input, "AGENTS.md"));
  const { llms } = await import("../packages/ui/llms.mjs");
  writeFileSync(join(input, "llms.txt"), llms());
}

// The component reference includes far more controls than the product apps.
// Trace the eager and lazy client imports, with third-party code left external.
// TypeScript group files are re-export lists. The bundler can keep their
// interop wrappers even if none of the underlying components survive.
async function appStyles() {
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: ["web/main.tsx"],
    outdir: generated,
    format: "esm",
    packages: "external",
    bundle: true,
    write: false,
    treeShaking: true,
    metafile: true,
    // Style discovery also runs on clean checkouts without generated assets.
    external: ["*/generated/promotion-assets.json"],
    loader: {
      ".css": "text",
      ".svg": "text",
      ".woff2": "file",
      ".jpg": "file",
      ".mp4": "file",
      ".webp": "file",
    },
  });
  const used = new Set();
  for (const output of Object.values(metafile.outputs)) {
    for (const [path, input] of Object.entries(output.inputs)) {
      if (input.bytesInOutput) used.add(path);
    }
  }
  return groupStyles.filter((name) => {
    const base = `packages/ui/src/${name.slice(0, -4)}`;
    // A group can instead be defined directly as a component module.
    if (used.has(`${base}.tsx`)) return true;
    const entry = metafile.inputs[`${base}.ts`];
    return entry?.imports.some(({ path }) => used.has(path));
  });
}

const installation = "node_modules/@sharpen/ui";

export function uiOutput(archive) {
  const digest = createHash("sha256").update(archive).digest("hex");
  const folder = join(generated, `ui-${digest.slice(0, 16)}`);
  return { folder, directory: join(folder, installation) };
}

async function pack() {
  mkdirSync(generated, { recursive: true });
  const stage = mkdtempSync(join(generated, ".ui-"));
  try {
    // The app and the browser kit load the same unscoped rules. Auth keeps
    // its standalone raw stylesheet, with no imports or runtime file access.
    const sheet = join(generated, "ui-groups.css");
    const imports = (await appStyles())
      .map((name) => `@import "/packages/ui/src/${name}";\n`)
      .join("");
    if (!existsSync(sheet) || readFileSync(sheet, "utf8") !== imports) {
      const temporary = join(stage, "ui-groups.css");
      writeFileSync(temporary, imports);
      renameSync(temporary, sheet);
    }
    const input = join(stage, "input");
    const stylesFor = distributionStyles();
    await compile(input, stylesFor());
    const [packed] = JSON.parse(
      execFileSync(
        "npm",
        [
          "pack",
          "--offline",
          "--ignore-scripts",
          "--json",
          "--pack-destination",
          stage,
        ],
        { cwd: input, encoding: "utf8" },
      ),
    );
    const { filename, version } = packed;
    const archive = join(stage, filename);
    const { folder, directory } = uiOutput(readFileSync(archive));
    const target = join(stage, installation);
    mkdirSync(target, { recursive: true });
    execFileSync("tar", [
      "-xzf",
      archive,
      "--strip-components=1",
      "-C",
      target,
    ]);
    rmSync(input, { recursive: true });
    // Every build renders the bytes it packed, even if another preview is
    // building concurrently. Only publish a complete immutable directory.
    try {
      renameSync(stage, folder);
    } catch (error) {
      if (error.code !== "ENOTEMPTY" && error.code !== "EEXIST") throw error;
      assert(
        readFileSync(join(folder, filename)).equals(readFileSync(archive)),
      );
    }
    const css = readFileSync(join(directory, "styles.css"), "utf8");
    assert.equal(
      stylesFor(),
      css,
      "Guide styles must match the installed package",
    );
    return {
      directory,
      archive: join(folder, filename),
      version,
      css,
      stylesFor,
    };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

let built;
export function buildUi() {
  built ??= pack();
  return built;
}

if (import.meta.main) console.log((await buildUi()).archive);
