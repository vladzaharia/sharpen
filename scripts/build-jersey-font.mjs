// Builds public/fonts/jersey-93-latin.woff2, the face for a player's jersey
// number, from assets/fonts/Jersey93.ttf. Same latin range as the other faces.
// Needs uv: fonttools and brotli are fetched on the fly.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const file = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const unicodes =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";

execFileSync(
  "uv",
  [
    "run",
    "--quiet",
    "--with",
    "fonttools",
    "--with",
    "brotli",
    "pyftsubset",
    file("assets/fonts/Jersey93.ttf"),
    `--unicodes=${unicodes}`,
    "--flavor=woff2",
    "--layout-features=*",
    `--output-file=${file("public/fonts/jersey-93-latin.woff2")}`,
  ],
  { stdio: "inherit" },
);
