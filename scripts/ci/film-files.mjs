// Deals the film test files to the runners: `--shard=2/3` prints those of the second of three, the
// slowest first, which is the order in which video/tests/run_files.py starts them.
import { readdirSync, readFileSync } from "node:fs";
import { deal, takeShard } from "./deal.mjs";

// Seconds of the slow files on a CI runner, rounded. A wrong or old number only makes the shares
// less even.
const seconds = JSON.parse(
  readFileSync(new URL("./film-seconds.json", import.meta.url), "utf8"),
);
/** Any other file. */
const cost = (name) => seconds[name] ?? 2;

/** The files of one share. */
export function share(names, shard) {
  return deal(names, shard, cost).sort((a, b) => cost(b) - cost(a));
}

if (process.argv[1]?.endsWith("/film-files.mjs")) {
  const shard = takeShard();
  const names = readdirSync(new URL("../../video/tests/", import.meta.url))
    .filter((name) => /^test_.*\.py$/.test(name))
    .sort();
  console.log(share(names, shard).join("\n"));
}
