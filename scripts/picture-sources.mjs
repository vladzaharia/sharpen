// What each share picture was drawn from. `node <maker>` draws; `--check` says which are old.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const record = new URL("./picture-sources.json", import.meta.url);

/**
 * `sources` holds the drawing of every picture by its path under `public/`.
 * `draw` makes the files; with `--check` they are only compared.
 */
export async function pictures(maker, sources, draw) {
  const all = JSON.parse(readFileSync(record, "utf8"));
  const now = Object.fromEntries(
    Object.entries(sources).map(([file, source]) => [
      file,
      createHash("sha256").update(source).digest("hex").slice(0, 16),
    ]),
  );
  if (process.argv.includes("--check")) {
    const made = all[maker] ?? {};
    const old = [
      ...new Set([...Object.keys(now), ...Object.keys(made)]),
    ].filter(
      (file) =>
        now[file] !== made[file] ||
        !existsSync(new URL(`../public/${file}`, import.meta.url)),
    );
    if (!old.length) return;
    console.error(`Old pictures: ${old.join(", ")}. Run: node ${maker}`);
    process.exit(1);
  }
  await draw();
  all[maker] = now;
  writeFileSync(record, `${JSON.stringify(all, null, 2)}\n`);
}
