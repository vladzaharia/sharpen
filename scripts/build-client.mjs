import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { interfaceMarkPath } from "../src/core/app-names.ts";
import { buildTokens } from "./build-tokens.mjs";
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

// The platform's self-contained print files use the same paths as the
// installed app marks. Public assets cannot be imported by the Vite client.
const marks = {};
for (const id of ["launcher", "player", "gameday"]) {
  const svg = await readFile(`public${interfaceMarkPath(id, "snow")}`, "utf8");
  const paths = Array.from(svg.matchAll(/\bd="([a-z\d., -]+)"/gi), (m) => m[1]);
  if (!svg.includes('viewBox="0 0 16 16"') || paths.length < 2)
    throw new Error(`Unexpected icon drawing for ${id}`);
  marks[id] = paths;
}
// Printed pieces must also work offline, outside the page's font loader.
const archivo = await readFile("public/fonts/archivo-latin.woff2", "base64");
const file = "web/generated/promotion-assets.json";
const data = JSON.stringify({ marks, archivo });
if ((await readFile(file, "utf8").catch(() => null)) !== data)
  await writeFile(file, data);

await buildTokens();
await import("./build-themes.mjs");
await import("./build-startup.mjs");

// The marketing page served at / to signed-out visitors.
await import("../web/site/build.mjs");
// Guides import the same checked tarball through the memoized builder.
await buildUi();
if (process.argv.includes("--check-ui")) await import("./check-ui.mjs");
await import("../web/docs/build.mjs");
