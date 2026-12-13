// Assemble only the files intended for upload. Keep the editable originals
// and HD master separate from the compressed Discord preview.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  constants,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { STILLS, svg } from "./activity-reel/build-art.mjs";
import { checkVideo } from "./activity-reel/check-video.mjs";

const {
  values: { output },
} = parseArgs({ options: { output: { type: "string" } } });
if (output !== undefined && !output.endsWith(".zip"))
  throw new Error("Use --output with a ZIP file name");

const assets = new URL("../assets/", import.meta.url);
const files = new Map();
const readme = await readFile(new URL("activity/README.md", assets), "utf8");
async function include(name) {
  const data = await readFile(new URL(name, assets));
  const link = name.startsWith("activity/") ? name.slice(9) : `../${name}`;
  assert(
    readme.includes(`(${link})`),
    `Missing Discord asset link for ${name}`,
  );
  files.set(name, data);
  return data;
}
async function png(name, width, height) {
  const image = sharp(await include(name));
  const meta = await image.metadata();
  assert.equal(meta.format, "png", name);
  assert.equal(meta.width, width, name);
  assert.equal(meta.height, height, name);
  assert(!meta.hasAlpha, `${name} should have an opaque background`);
}
for (const size of [128, 512, 1024]) await png(`icon-${size}.png`, size, size);
for (const [key, still] of Object.entries(STILLS)) {
  const path = `activity/${key}`;
  const source = await readFile(new URL(`${path}.svg`, assets), "utf8");
  assert(source === svg(still), `Rebuild ${key}.svg`);
  await png(`${path}.png`, still.width, still.height);
}
const preview = "activity/preview.mp4";
await checkVideo(new URL(preview, assets), 640, 360);
await include(preview);
files.set("activity/README.md", Buffer.from(readme));
const checksums = [...files]
  .map(
    ([name, data]) =>
      `${createHash("sha256").update(data).digest("hex")}  ${name}\n`,
  )
  .join("");
files.set("SHA256SUMS", Buffer.from(checksums));
if (output) {
  const stage = await mkdtemp(join(tmpdir(), "sharpen-discord-"));
  try {
    await mkdir(join(stage, "activity"));
    // A fixed time, zone and mode keep the same artwork reproducible.
    const stamp = new Date("2000-01-01T00:00:00Z");
    for (const [name, data] of files) {
      const path = join(stage, name);
      await writeFile(path, data, { mode: 0o644 });
      await utimes(path, stamp, stamp);
    }
    const bundle = join(stage, "upload.zip");
    execFileSync("zip", ["-Xq", bundle, ...files.keys()], {
      cwd: stage,
      env: { ...process.env, TZ: "UTC" },
    });
    await copyFile(bundle, output, constants.COPYFILE_EXCL);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
console.log(
  `Discord · ${files.size - 3} images · 1 preview${output ? ` · ${output}` : ""}`,
);
