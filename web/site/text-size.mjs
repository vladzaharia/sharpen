// The phone's own text size, for the pages whose policy admits one inline script by its hash.
// The other pages load the same file from its address.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { transformSync } from "esbuild";

export const textSize = transformSync(
  readFileSync(join(import.meta.dirname, "../../public/text-size.js"), "utf8"),
  { minify: true, target: "es2022" },
).code.trim();
