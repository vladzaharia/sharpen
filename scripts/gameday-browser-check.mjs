// Runs every scenario file in scripts/gameday-check/ against the preview, at phone, tablet and desktop widths.
// `node scripts/gameday-browser-check.mjs roll` runs only the files whose name has `roll`.
// A scenario file exports `run(harness, size)`; the harness (scripts/gameday-harness.mjs) holds the mocked server.
import { readdir } from "node:fs/promises";
import * as harness from "./gameday-harness.mjs";

const dir = new URL("./gameday-check/", import.meta.url);
const files = (await readdir(dir))
  .filter(
    (file) => file.endsWith(".mjs") && file.includes(process.argv[2] ?? ""),
  )
  .sort();
try {
  for (const file of files) {
    const { run } = await import(new URL(file, dir).href);
    for (const size of harness.sizes) await run(harness, size);
  }
} finally {
  await harness.browser.close();
}
console.log(`Game Day browser check passed (${files.length} files).`);
