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
import postcss from "postcss";
import { groups } from "../web/docs/development/catalog.ts";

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
];

/** The apps own the document. Consumers explicitly opt their page into the
 * same cascade, including overlays portalled to body. Keep specificity intact. */
function distributionStyles() {
  const css = ["styles.css", ...groupStyles]
    .map((name) => readFileSync(join(source, "src", name), "utf8"))
    .join("\n");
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
  // Keep the app's layer order private to the library.
  return `@layer sharpen-ui {\n${sheet.toString()}}\n`;
}

async function compile(input) {
  mkdirSync(join(input, "fonts"), { recursive: true });
  execFileSync(
    join(root, "node_modules/.bin/tsc"),
    ["-p", source, "--outDir", join(input, "dist")],
    { stdio: "inherit" },
  );
  copyFileSync(join(source, "package.json"), join(input, "package.json"));
  for (const file of fonts)
    copyFileSync(join(root, "public/fonts", file), join(input, "fonts", file));
  writeFileSync(join(input, "styles.css"), distributionStyles());
  writeFileSync(join(input, "styles.css.d.ts"), "export {};\n");
  copyFileSync(join(source, "AGENTS.md"), join(input, "AGENTS.md"));
  const { llms } = await import("../packages/ui/llms.mjs");
  writeFileSync(join(input, "llms.txt"), llms());
}

async function pack() {
  mkdirSync(generated, { recursive: true });
  const stage = mkdtempSync(join(generated, ".ui-"));
  try {
    // The app and the browser kit load the same unscoped rules. Auth keeps
    // its standalone raw stylesheet, with no imports or runtime file access.
    const sheet = join(generated, "ui-groups.css");
    const imports = groupStyles
      .map((name) => `@import "/packages/ui/src/${name}";\n`)
      .join("");
    if (!existsSync(sheet) || readFileSync(sheet, "utf8") !== imports) {
      const temporary = join(stage, "ui-groups.css");
      writeFileSync(temporary, imports);
      renameSync(temporary, sheet);
    }
    const input = join(stage, "input");
    await compile(input);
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
    const digest = createHash("sha256")
      .update(readFileSync(archive))
      .digest("hex");
    const folder = join(generated, `ui-${digest.slice(0, 16)}`);
    const installation = "node_modules/@sharpen/ui";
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
    const directory = join(folder, installation);
    return {
      directory,
      archive: join(folder, filename),
      version,
      css: readFileSync(join(directory, "styles.css"), "utf8"),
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
