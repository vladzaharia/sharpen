// Runs every scenario file in scripts/gameday-check/ against the preview, at phone, tablet and desktop widths.
// `node scripts/gameday-browser-check.mjs roll` runs only the files whose name has `roll`.
// `--shard=2/5` runs the second of five hands of files; a new file lands in one without a workflow edit.
// A scenario file exports `run(harness, size)`; the harness (scripts/gameday-harness.mjs) holds the mocked server.
import { readdir } from "node:fs/promises";
import { deal, takeShard } from "./ci/deal.mjs";
import * as harness from "./gameday-harness.mjs";
import { tally } from "./tally.mjs";

const shard = takeShard();
const dir = new URL("./gameday-check/", import.meta.url);
const files = (await readdir(dir))
  .filter(
    (file) => file.endsWith(".mjs") && file.includes(process.argv[2] ?? ""),
  )
  .sort();
const mine = deal(
  files.map((file) => `gameday-check/${file}`),
  shard,
).map((name) => name.slice("gameday-check/".length));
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
