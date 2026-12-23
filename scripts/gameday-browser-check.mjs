// Runs every scenario file in scripts/gameday-check/ against the preview, at phone, tablet and desktop widths.
// `node scripts/gameday-browser-check.mjs roll` runs only the files whose name has `roll`.
// `GAMEDAY_SHARD=2/3` runs the 2nd of 3 groups of files. Files are dealt out largest first to the lightest group, so a new file lands in a group without a workflow edit.
// A scenario file exports `run(harness, size)`; the harness (scripts/gameday-harness.mjs) holds the mocked server.
import { readdir, stat } from "node:fs/promises";
import * as harness from "./gameday-harness.mjs";
import { tally } from "./tally.mjs";

const dir = new URL("./gameday-check/", import.meta.url);
const files = (await readdir(dir))
  .filter(
    (file) => file.endsWith(".mjs") && file.includes(process.argv[2] ?? ""),
  )
  .sort();
const [shard, shards] = (process.env.GAMEDAY_SHARD || "1/1")
  .split("/")
  .map(Number);
if (
  !(
    Number.isInteger(shards) &&
    shards > 0 &&
    Number.isInteger(shard) &&
    shard >= 1 &&
    shard <= shards
  )
)
  throw new Error(
    `GAMEDAY_SHARD must look like 1/2, got "${process.env.GAMEDAY_SHARD}"`,
  );
const sizes = new Map(
  await Promise.all(
    files.map(async (file) => [file, (await stat(new URL(file, dir))).size]),
  ),
);
const loads = Array.from({ length: shards }, () => 0);
const mine = [];
for (const file of [...files].sort((a, b) => sizes.get(b) - sizes.get(a))) {
  const target = loads.indexOf(Math.min(...loads));
  loads[target] += sizes.get(file);
  if (target === shard - 1) mine.push(file);
}
mine.sort();
const parts = tally();
try {
  for (const file of mine) {
    const started = Date.now();
    const { run } = await import(new URL(file, dir).href);
    for (const size of harness.sizes)
      await parts.run(`${file} ${size[0]}`, () => run(harness, size));
    console.log(`${file}: ${Math.round((Date.now() - started) / 1000)}s`);
  }
} finally {
  await harness.browser.close();
}
if (!mine.length && !process.argv[2])
  throw new Error("No Game Day check files ran.");
parts.end();
console.log(`Game Day browser check passed (${mine.length} files).`);
