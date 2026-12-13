import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { build } from "esbuild";
import { buildUi } from "./build-ui.mjs";

const { directory, archive } = await buildUi();
const manifest = JSON.parse(
  readFileSync(join(directory, "package.json"), "utf8"),
);
const dependencies = ["@base-ui/react", "lucide-react"];
const peers = ["react", "react-dom"];
assert.deepEqual(Object.keys(manifest.dependencies).sort(), dependencies);
assert.deepEqual(Object.keys(manifest.peerDependencies).sort(), peers);

// Inspect the reachable graph without bundling any runtime dependencies.
// The only other files in the archive are declarations, fonts and guidance.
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
const files = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" })
  .trim()
  .split("\n");
assert.deepEqual(files.sort(), allowed.map((file) => `package/${file}`).sort());

// Resolve only the installed public entry points, outside project aliases.
const consumer = mkdtempSync(join(dirname(archive), ".consumer-"));
try {
  writeFileSync(
    join(consumer, "index.mts"),
    `import type { ComponentProps } from "react";
import { FramePage, palette } from "@sharpen/ui";
import type {} from "@sharpen/ui/styles.css";
export { FramePage };
export const style: ComponentProps<typeof FramePage>["style"] = palette("#123664");
`,
  );
  execFileSync(
    join(import.meta.dirname, "../node_modules/.bin/tsc"),
    [
      "--ignoreConfig",
      "--strict",
      "--module",
      "NodeNext",
      "--target",
      "ES2022",
      "--types",
      "react,react-dom",
      "index.mts",
    ],
    { cwd: consumer, stdio: "inherit" },
  );
  execFileSync(process.execPath, ["index.mjs"], {
    cwd: consumer,
    stdio: "inherit",
  });
} finally {
  rmSync(consumer, { recursive: true, force: true });
}
