import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import * as exampleMedia from "../web/docs/development/example-media.ts";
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
  assert.match(path, /^dist\/[a-z-]+\.js$/);
  allowed.push(path, path.replace(/\.js$/, ".d.ts"));
}
const media = manifest.exports["./example-media"];
assert.deepEqual(media, {
  types: "./examples/media.d.ts",
  import: "./examples/media.js",
});
const samples = await import(pathToFileURL(join(directory, media.import)));
assert.deepEqual(Object.keys(samples), Object.keys(exampleMedia));
for (const [name, file] of Object.entries(exampleMedia)) {
  const [mime, body] = samples[name].split(",");
  assert.match(
    mime,
    /^data:(image\/webp|video\/mp4|video\/webm|audio\/mpeg|text\/vtt);base64$/,
  );
  assert.deepEqual(
    Buffer.from(body, "base64"),
    readFileSync(join(import.meta.dirname, "../public", file)),
    file,
  );
}
allowed.push("examples/media.js", "examples/media.d.ts");
const files = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" })
  .trim()
  .split("\n");
assert.deepEqual(files.sort(), allowed.map((file) => `package/${file}`).sort());
