// Render from the same rink, skater counts and goalie variants as the lesson
// in the apps. The native widgets read packaged images, never a remote URL.
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rmdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";

const root = fileURLToPath(new URL("../../", import.meta.url));
const destination = join(root, "assets/widget-drills/drills");
const check = process.argv.includes("--check");

async function lessons() {
  const scratch = await mkdtemp(join(root, "node_modules/.drill-"));
  const outfile = join(scratch, "lesson.mjs");
  try {
    await build({
      stdin: {
        contents: `
          export { activity, drills, previewDrill } from "./src/training/practice";
          export { validSetup } from "./src/training/summary";
          export { Rink } from "./web/apps/hone/lesson/rink";
        `,
        resolveDir: root,
      },
      jsx: "automatic",
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      outfile,
    });
    return await import(pathToFileURL(outfile).href);
  } finally {
    await unlink(outfile).catch(() => {});
    await rmdir(scratch);
  }
}

const { Rink, activity, drills, previewDrill, validSetup } = await lessons();
const images = new Map();

function record(setup) {
  const { idKey, pair } = setup;
  assert.match(idKey, /^[a-z]\d{1,3}$/);
  if (images.has(idKey)) assert.equal(images.get(idKey), pair.show);
  images.set(idKey, pair.show);
  return idKey;
}

const catalog = drills.map(({ title, minutes, skill }, index) => {
  const example = previewDrill(index);
  assert(example, title);
  const setups = {};
  for (const count of [1, 2, 3]) {
    for (const goalie of [false, true]) {
      if (validSetup(index, count, goalie)) {
        setups[String(count) + (goalie ? "g" : "s")] = record(
          activity(index, count, goalie),
        );
      }
    }
  }
  return {
    title,
    minutes,
    skill,
    players: example.players,
    gear: example.gear,
    image: record(example),
    setups,
  };
});

assert.equal(new Set(catalog.map((item) => item.title)).size, catalog.length);
const manifest = join(destination, "catalog.json");
if (!check) await mkdir(destination, { recursive: true });
for (const [id, scene] of images) {
  const file = join(destination, `${id}.webp`);
  if (check) {
    const { width, height, format } = await sharp(file).metadata();
    assert(format === "webp" && width <= 660 && height <= 380, file);
    continue;
  }
  const markup = renderToStaticMarkup(
    createElement(Rink, { scene, time: 0, path: true }),
  );
  const svg = markup.replace(
    "<svg ",
    '<svg xmlns="http://www.w3.org/2000/svg" ',
  );
  const render = new Resvg(svg, {
    font: { defaultFontFamily: "Arial" },
    background: "#101e26",
    fitTo: { mode: "width", value: 760 },
  });
  await sharp(render.render().asPng())
    .resize(660, 380, { fit: "inside" })
    .webp({ quality: 88, effort: 6 })
    .toFile(file);
}
if (!check) await writeFile(manifest, `${JSON.stringify(catalog, null, 2)}\n`);
assert.deepEqual(JSON.parse(await readFile(manifest, "utf8")), catalog);
assert.deepEqual(
  (await readdir(destination)).sort(),
  ["catalog.json", ...Array.from(images.keys(), (id) => `${id}.webp`)].sort(),
);
console.log(catalog.length, "drills and", images.size, "rink diagrams");
