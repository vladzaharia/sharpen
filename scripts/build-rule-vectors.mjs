// The vectors of the stock rulebooks' words, one small file beside the books.
// `node scripts/build-rule-vectors.mjs` asks Workers AI (the signed-in cf tool) for those it lacks.
// `--check` fails, without any network, when the file is not the books'.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  packVectors,
  ruleHash,
  ruleTexts,
  VECTOR_MODEL,
  VECTOR_SIZE,
} from "../src/team/rules/meaning-text.ts";

const books = new URL("../src/team/rules/books/", import.meta.url);
const out = new URL("vectors.json", books);

/** Each book's newest revision: what a server reads until it edits a rule. */
const entries = new Map();
for (const book of readdirSync(books, { withFileTypes: true })) {
  if (!book.isDirectory()) continue;
  const newest = readdirSync(new URL(`${book.name}/`, books))
    .filter((name) => name.endsWith(".json"))
    .sort()
    .at(-1);
  if (!newest) continue;
  const revision = JSON.parse(
    readFileSync(new URL(`${book.name}/${newest}`, books), "utf8"),
  );
  for (const row of revision.entries) {
    const entry = { title: row.title, body: row.summary };
    entries.set(await ruleHash(entry), ruleTexts(entry));
  }
}

let kept = {};
try {
  kept = JSON.parse(readFileSync(out, "utf8"));
} catch {}
const bytes = (hash) => Buffer.from(kept[hash] ?? "", "base64").length;
const missing = [...entries].filter(
  ([hash, texts]) =>
    bytes(hash) !== texts.length * VECTOR_SIZE * Int16Array.BYTES_PER_ELEMENT,
);
const gone = Object.keys(kept).filter((hash) => !entries.has(hash));

if (process.argv.includes("--check")) {
  if (missing.length || gone.length) {
    console.error(
      `rule vectors are stale (${missing.length} missing, ${gone.length} left over): node scripts/build-rule-vectors.mjs`,
    );
    process.exit(1);
  }
} else {
  const texts = missing.flatMap(([, list]) => list);
  const vectors = [];
  for (let at = 0; at < texts.length; at += 50) {
    const said = execFileSync(
      "node_modules/.bin/cf",
      [
        "ai",
        "run",
        VECTOR_MODEL,
        "--body",
        JSON.stringify({ text: texts.slice(at, at + 50) }),
      ],
      { encoding: "utf8", maxBuffer: 5e7, timeout: 60_000 },
    );
    const reply = JSON.parse(said.slice(said.indexOf("{")));
    vectors.push(...(reply.result?.data ?? reply.data));
  }
  let at = 0;
  for (const [hash, list] of missing) {
    const packed = packVectors(vectors.slice(at, at + list.length));
    kept[hash] = Buffer.from(packed.buffer).toString("base64");
    at += list.length;
  }
  const sorted = Object.fromEntries(
    [...entries.keys()].sort().map((hash) => [hash, kept[hash]]),
  );
  writeFileSync(out, `${JSON.stringify(sorted, null, 0)}\n`);
  console.log(
    `${missing.length} of ${entries.size} rules, ${texts.length} texts`,
  );
}
