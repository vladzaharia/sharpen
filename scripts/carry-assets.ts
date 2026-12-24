// Usage: node scripts/carry-assets.ts <built assets directory> [live origin]
// Adds the live build's hashed files to the built assets and writes asset-generations.json.
// Never blocks a deploy: on any failure it writes an empty previous list and exits 0.
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  carryPrevious,
  type Fetch,
  type Generations,
  liveGenerations,
  MANIFEST,
  MAX_BYTES,
  MAX_FILES,
} from "./asset-generations.ts";

const DEADLINE_MS = 75000;
const REQUEST_MS = 5000;

async function builtNames(hashed: string): Promise<string[]> {
  const entries = await readdir(hashed, {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(hashed, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join("/"),
    );
}

/** Writes the carried files beside the built ones, never over them, and returns the names that were written. */
export async function carryInto(
  directory: string,
  origin: string,
  fetchUrl: Fetch,
  signal: AbortSignal,
): Promise<Generations> {
  const hashed = path.join(directory, "assets");
  const current = await builtNames(hashed);
  const live = await liveGenerations(origin, fetchUrl, signal);
  const files = await carryPrevious(current, live, origin, fetchUrl, {
    files: MAX_FILES,
    bytes: MAX_BYTES,
    signal,
  });
  const have = new Set(current);
  const missed = (live?.current ?? []).filter(
    (name) => !have.has(name) && !files.has(name),
  );
  if (missed.length)
    console.log(
      `::warning::${missed.length} files of the live build were not carried: ${missed.slice(0, 5).join(", ")}`,
    );
  const previous: string[] = [];
  for (const [name, body] of files) {
    const target = path.join(hashed, name);
    try {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, body, { flag: "wx" });
      previous.push(name);
    } catch {}
  }
  return { current, previous };
}

if (import.meta.main) {
  const [directory, origin = "https://sharpen.here"] = process.argv.slice(2);
  if (!directory) throw new Error("Name the built assets directory.");
  const deadline = AbortSignal.timeout(DEADLINE_MS);
  const fetchUrl: Fetch = (url, init) =>
    fetch(url, {
      ...init,
      signal: AbortSignal.any([init.signal, AbortSignal.timeout(REQUEST_MS)]),
    });
  let generations: Generations = { current: [], previous: [] };
  try {
    generations = await carryInto(directory, origin, fetchUrl, deadline);
    console.log(
      `Carried ${generations.previous.length} files from the previous build.`,
    );
  } catch (error) {
    console.warn(
      `Shipping this build only: ${error instanceof Error ? error.message : error}`,
    );
    generations.current = await builtNames(
      path.join(directory, "assets"),
    ).catch(() => []);
  }
  await writeFile(
    path.join(directory, MANIFEST),
    JSON.stringify(generations),
  ).catch((error) => console.warn(`Could not write ${MANIFEST}: ${error}`));
  process.exit(0);
}
