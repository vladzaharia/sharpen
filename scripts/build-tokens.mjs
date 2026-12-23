import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { themeStyles, tokenStyles } from "./token-styles.ts";

const root = resolve(import.meta.dirname, "..");
const tokens = join(root, "packages/ui/src/tokens.css");
const generated = join(root, "web/generated");

/** Only the package's file is committed; the themes are built with the client. */
export async function buildTokens() {
  await writeFile(tokens, tokenStyles());
  await mkdir(generated, { recursive: true });
  await writeFile(join(generated, "themes.css"), themeStyles());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--check"))
    assert.equal(
      await readFile(tokens, "utf8"),
      tokenStyles(),
      "Run node scripts/build-tokens.mjs and commit packages/ui/src/tokens.css.",
    );
  else await buildTokens();
}
