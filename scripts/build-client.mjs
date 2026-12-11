import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";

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

// The marketing page served at / to signed-out visitors.
await import("../web/site/build.mjs");
await import("../web/docs/build.mjs");
