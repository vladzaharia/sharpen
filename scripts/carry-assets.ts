// Usage: node scripts/carry-assets.ts <built assets directory> [live origin]
// Adds the live build's hashed files to the built assets and writes asset-generations.json. Never fails the build.
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  carryPrevious,
  liveGenerations,
  MANIFEST,
} from "./asset-generations.ts";

const [directory, origin = "https://sharpen.here"] = process.argv.slice(2);
if (!directory) throw new Error("Name the built assets directory.");
const hashed = path.join(directory, "assets");
const current = (
  await readdir(hashed, { recursive: true, withFileTypes: true })
)
  .filter((entry) => entry.isFile())
  .map((entry) =>
    path
      .relative(hashed, path.join(entry.parentPath, entry.name))
      .split(path.sep)
      .join("/"),
  );
const fetchUrl = (url: string) =>
  fetch(url, { signal: AbortSignal.timeout(20000) });
const live = await liveGenerations(origin, fetchUrl);
if (!live)
  console.warn("No previous build list found; shipping this build only.");
const { files, generations } = await carryPrevious(
  current,
  live,
  origin,
  fetchUrl,
);
for (const [name, body] of files) {
  const target = path.join(hashed, name);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, body);
}
await writeFile(path.join(directory, MANIFEST), JSON.stringify(generations));
console.log(
  `Carried ${files.size} files from the previous build; ${current.length} in this one.`,
);
