// The homepage and the Hone+ page.
// The Worker fills install and account links on each request.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { productHead } from "../../src/core/app-head.ts";
import { publicUrl } from "../../src/hosts.ts";
import { CANONICAL_ORIGIN } from "../../src/origin.ts";
import { buildHome } from "./home/build.mjs";
import { buildPlus } from "./plus/build.mjs";

const DIR = dirname(fileURLToPath(import.meta.url));
const EMOJI = join(DIR, "../../assets/emojis");
const metadata =
  readFileSync(join(DIR, "metadata.html"), "utf8")
    .trim()
    .replaceAll("{{home}}", publicUrl("/", CANONICAL_ORIGIN))
    .replaceAll(
      "{{share}}",
      publicUrl("/brand/sharpen-og.png", CANONICAL_ORIGIN),
    )
    .replaceAll(
      "{{share-alt}}",
      "Sharpen asks “Who’s skating Thursday?” under a row of hockey sweaters. One is still an empty outline.",
    ) + productHead("launcher");
function source(name) {
  for (const file of [name, `sharpen_${name}`]) {
    const path = join(EMOJI, `${file}.svg`);
    if (existsSync(path)) return readFileSync(path, "utf8");
  }
  throw new Error(`No emoji named ${name}`);
}

mkdirSync(join(DIR, "../generated"), { recursive: true });
// The Worker's policy admits exactly these inline blocks, by hash.
// Per-request links only change markup outside script and style blocks.
const hashes = (page, tag, asset) => {
  if (asset && tag === "script") {
    if (!page.includes(asset.tag))
      throw new Error("Missing signed homepage script");
    page = page.replace(asset.tag, "");
  }
  const bodies = [
    ...page.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g")),
  ].map((m) => m[1]);
  if (
    bodies.length !==
    (page.match(new RegExp(`<${tag}[\\s>]`, "g")) ?? []).length
  )
    throw new Error(
      `A <${tag}> tag has attributes or no closing tag and would not be hashed`,
    );
  return [
    ...new Set(
      bodies.map((body) => {
        if (body.includes("{{install}}"))
          throw new Error(`{{install}} inside a ${tag} block`);
        return `'sha256-${createHash("sha256").update(body).digest("base64")}'`;
      }),
    ),
  ].join(" ");
};
// Rebuilding identical inline documents must not invalidate the running Worker preview.
function writeGenerated(name, contents) {
  const path = join(DIR, "../generated", name);
  if (!existsSync(path) || readFileSync(path, "utf8") !== contents)
    writeFileSync(path, contents);
}
const { page: current, asset } = await buildHome(source, metadata);
const plus = await buildPlus();
for (const [name, page, own] of [
  ["site", current, asset],
  ["plus", plus.page, plus.asset],
]) {
  const script = own?.bytes ?? 0;
  const kb = (Buffer.byteLength(page) + script) / 1024;
  if (kb > 300) throw new Error(`${name} over 300 KB: ${kb.toFixed(1)}`);
  writeGenerated(`${name}.html`, page);
  writeGenerated(
    `${name}-csp.json`,
    JSON.stringify({
      script: own
        ? `${hashes(page, "script", own)} '${own.integrity}'`
        : hashes(page, "script"),
      style: hashes(page, "style"),
    }),
  );
}
