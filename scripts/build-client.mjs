import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { buildUi } from "./build-ui.mjs";

const result = await build({
  entryPoints: ["web/activity.js"],
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  write: false,
});
await mkdir("web/generated", { recursive: true });
const destination = "web/generated/activity.js";
const contents = result.outputFiles[0].contents;
const previous = await readFile(destination).catch(() => null);
if (!previous?.equals(contents)) await writeFile(destination, contents);

await import("./build-startup.mjs");

// The marketing page served at / to signed-out visitors.
await import("../web/site/build.mjs");
// Guides import the same checked tarball through the memoized builder.
await buildUi();
if (process.argv.includes("--check-ui")) await import("./check-ui.mjs");
await import("../web/docs/build.mjs");
