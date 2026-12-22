import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import postcss from "postcss";
import {
  componentStyles,
  foundation,
  layerOrder,
  readStyles,
  writeAppStyles,
} from "./ui-styles.ts";

const root = resolve(import.meta.dirname, "..");
const source = join(root, "packages/ui");
const generated = join(root, "web/generated");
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
  const css = readStyles(name).replaceAll('url("/fonts/', 'url("./fonts/');
  const sheet = postcss.parse(css);
  const scope = ":where([data-sharpen-ui])";
  sheet.walkRules((rule) => {
    if (rule.parent.name === "keyframes") return;
    rule.selectors = rule.selectors.map((selector) =>
      /^(html|:root)\b/.test(selector)
        ? selector.replace(/^(html|:root)\b/, `$1${scope}`)
        : name === "tokens"
          ? // A volume or paint can also stand on the document itself.
            selector.replace(
              /^(\[[^\]]+\])+/,
              "$&:where([data-sharpen-ui], [data-sharpen-ui] *)",
            )
          : `${scope} ${selector}`,
    );
  });
  return sheet.toString();
}

// One stylesheet for consumers. A page of the Guide leaves out components it
// does not draw, with the exact rule order and scope of the installed file.
function distributionStyles() {
  const all = [...foundation, ...componentStyles()];
  const parts = all.map((name) => ({ name, css: scopedStyles(name) }));
  return (names = all) => {
    const rules = parts.filter(({ name }) => names.includes(name));
    return `@layer sharpen-ui {\n${layerOrder}${rules.map(({ css }) => css).join("")}}\n`;
  };
}

async function compile(input, css) {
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
    await writeAppStyles();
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
