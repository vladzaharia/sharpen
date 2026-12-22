import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { parts } from "../packages/ui/llms.mjs";
import { buildUi } from "./build-ui.mjs";

const { directory, archive } = await buildUi();
const manifest = JSON.parse(
  readFileSync(join(directory, "package.json"), "utf8"),
);
assert.equal(manifest.name, "@sharpen/ui");
assert.deepEqual(manifest.exports["."], {
  types: "./dist/index.d.ts",
  import: "./dist/index.js",
});
assert.deepEqual(manifest.exports["./styles.css"], {
  types: "./styles.css.d.ts",
  default: "./styles.css",
});

const dependencies = [
  "@base-ui/react",
  "@js-temporal/polyfill",
  "lucide-react",
];
const peers = ["react", "react-dom"];
assert.deepEqual(Object.keys(manifest.dependencies).sort(), dependencies);
assert.deepEqual(Object.keys(manifest.peerDependencies).sort(), peers);

// Inspect the reachable graph without bundling any runtime dependencies.
// Sample files must stay outside the normal browser bundle.
const { metafile } = await build({
  absWorkingDir: directory,
  entryPoints: ["@sharpen/ui", "@sharpen/ui/styles.css"],
  tsconfigRaw: {},
  bundle: true,
  format: "esm",
  loader: { ".woff2": "file" },
  external: [...dependencies, ...peers],
  outdir: "out",
  write: false,
  metafile: true,
});
// Every part has its line in llms.txt, and every line its part.
const exported = Object.values(metafile.outputs)
  .flatMap((output) => output.exports)
  .filter((name) => /^[A-Z].*[a-z]/.test(name));
const described = Object.keys(parts);
assert.deepEqual(
  {
    withoutLine: exported.filter((name) => !described.includes(name)),
    withoutPart: described.filter((name) => !exported.includes(name)),
  },
  { withoutLine: [], withoutPart: [] },
);
const allowed = [
  "package.json",
  "styles.css",
  "styles.css.d.ts",
  "fonts/archivo-latin.woff2",
  "fonts/Archivo-LICENSE.txt",
  "fonts/inter-latin.woff2",
  "fonts/Inter-LICENSE.txt",
  "fonts/sharpen-clock-blade.woff2",
  "fonts/sharpen-clock.woff2",
];
for (const path of ["AGENTS.md", "llms.txt"]) {
  assert.equal(manifest.exports[`./${path}`], `./${path}`);
  assert(readFileSync(join(directory, path), "utf8").trim(), `Empty ${path}`);
  allowed.push(path);
}
for (const path of Object.keys(metafile.inputs)) {
  if (allowed.includes(path)) continue;
  assert.match(path, /^dist\/(groups\/)?[a-z-]+\.js$/);
  allowed.push(path, path.replace(/\.js$/, ".d.ts"));
}
const files = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" })
  .trim()
  .split("\n");
assert.deepEqual(files.sort(), allowed.map((file) => `package/${file}`).sort());

// The package is public and belongs to no product.
const products = /\b(hone|livebarn|stride|rally|grind|films?)\b/i;
// A code needs black on white, a swatch its checkerboard and ice its lines.
const palettes = /^dist\/(tokens|paint|palette|ice|color-swatch|media-image)\./;
for (const file of allowed) {
  if (file.startsWith("fonts/")) continue;
  const text = readFileSync(join(directory, file), "utf8");
  assert.doesNotMatch(text, products, `A product is named in ${file}`);
  if (file.startsWith("dist/") && !palettes.test(file))
    assert.doesNotMatch(
      text,
      /["'`]#[\da-f]{3,8}["'`]/i,
      `A color of its own in ${file}`,
    );
}
// The guide is published with the package.
const guide = join(import.meta.dirname, "../web/docs/development");
for (const entry of readdirSync(guide, {
  recursive: true,
  withFileTypes: true,
})) {
  if (!entry.isFile() || !/\.(css|html|md|mjs|tsx?)$/.test(entry.name))
    continue;
  const path = join(entry.parentPath, entry.name);
  const text = readFileSync(path, "utf8");
  assert.doesNotMatch(text, products, `A product is named in ${path}`);
}
