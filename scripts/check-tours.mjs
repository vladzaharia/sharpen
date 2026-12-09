// Fails when a tour points at an anchor the web source does not have, names an unknown module
// or rank, or has a step longer than the limits. Usage: node scripts/check-tours.mjs [web dir]
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { KNOWN_TOURS, tourProblems } from "../src/core/tours.ts";

const root = resolve(process.argv[2] ?? join(import.meta.dirname, "../web"));
const anchors = new Set();
for (const entry of await readdir(root, {
  recursive: true,
  withFileTypes: true,
})) {
  if (!entry.isFile() || !/\.tsx?$/.test(entry.name)) continue;
  const source = await readFile(join(entry.parentPath, entry.name), "utf8");
  for (const match of source.matchAll(/data-tour="([\w-]+)"/g))
    anchors.add(match[1]);
}
const problems = tourProblems(KNOWN_TOURS, anchors);
if (problems.length) {
  for (const problem of problems) console.error(`check-tours: ${problem}`);
  process.exit(1);
}
console.log(
  `check-tours: ${KNOWN_TOURS.length} tours, ${anchors.size} anchors`,
);
