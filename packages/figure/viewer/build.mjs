// node viewer/build.mjs [folder of models] [folder to write to]
// The page on which one looks at the figures, and the Recreation view of the
// Replay page. Both open by double click, so nothing is fetched: models are
// wrapped as scripts and loaded when needed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const home = (at) => path.join(os.homedir(), at);
const WORK = process.env.FIGURE_WORK ?? home("hone-measure/run/figure-3d");
const [models = `${WORK}/out/packed`, out = home("hone-measure/world/claude")] = process.argv.slice(2);
const DRAWN = home("kb/projects/sharpen/work/hone-learning/build/new-vision");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

// 1. Files: models, the rink, the drawn minute; and apart from them what comes from the film.
const files = [];
/** `film/…` is real: only for this user, and gone with the folder above. */
function put(name, data) {
  const real = name.startsWith("film/");
  const to = path.join(out, real ? "" : "models", `${name}.js`);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, data, real ? { mode: 0o600 } : {});
}
const wrap = (name, from) => {
  files.push(name);
  put(name, `(window.FIGURE_FILES??={})[${JSON.stringify(name)}]="${fs.readFileSync(from).toString("base64")}"`);
};
fs.rmSync(path.join(out, "models"), { recursive: true, force: true });
for (const one of fs.readdirSync(models)) if (/\.(glb|json)$/.test(one)) wrap(one, path.join(models, one));
if (!files.includes("rink.glb")) wrap("rink.glb", path.join(here, "../assets/rink.glb"));
const drawn = read(`${DRAWN}/made-up-body-3d.json`);
for (const one of Object.values(drawn.things)) for (const part of [one, one.stick ?? {}]) for (const key of ["xy", "facing", "facing_sure", "facing_how"]) delete part[key];
put("drawn", `window.HL_DATA=${JSON.stringify({ body: { rate: drawn.rate, things: drawn.things }, minute: read(`${DRAWN}/made-up-minute.json`) })}`);

fs.mkdirSync(path.join(out, "film"), { recursive: true, mode: 0o700 });
const SKIN = `${WORK}/film/rink-skin`;
for (const one of ["ice", "boards", "arena"]) if (fs.existsSync(`${SKIN}/${one}.webp`)) wrap(`film/${one}.webp`, `${SKIN}/${one}.webp`);
// Bodies in space: laid on the film once more by fit/refit.py, or as the record has them.
const FIT = `${WORK}/film`;
const scene = fs.existsSync(`${FIT}/scene.json`) ? read(`${FIT}/scene.json`) : null;
for (const name of ["minute", "five", "scrimmage"]) {
  const from = [`${FIT}/${name}-body.json`, path.join(out, `../${name}-body.json`)].find((one) => fs.existsSync(one));
  if (!from) continue;
  const { things, rate = 10 } = read(from);
  for (const one of Object.values(things)) for (const part of [one, one.stick ?? {}]) for (const key of ["xy", "facing_sure", "facing_how"]) delete part[key];
  files.push(`film/${name}-body`);
  put(`film/${name}-body`, `window.HL_DATA=${JSON.stringify({ rate, things })}`);
}

// 2. The programs.
/** An icon of lucide as plain data, and one usual stance of the drawn minute. */
const parts = {
  name: "parts",
  setup(on) {
    on.onResolve({ filter: /^icon:/ }, ({ path: name }) => ({ path: name.slice(5), namespace: "icon" }));
    on.onLoad({ filter: /.*/, namespace: "icon" }, async ({ path: name }) => {
      const { __iconData } = await import(pathToFileURL(path.join(root, `node_modules/lucide-react/dist/esm/icons/${name}.mjs`)).href);
      return { contents: JSON.stringify(__iconData.node.map(([tag, { key: _, ...rest }]) => [tag, rest])), loader: "json" };
    });
    on.onResolve({ filter: /^drawn:usual$/ }, ({ path: name }) => ({ path: name, namespace: "drawn" }));
    on.onLoad({ filter: /.*/, namespace: "drawn" }, () => {
      const { xyz, stick } = drawn.things.t1;
      return { contents: JSON.stringify({ body: xyz[0], stick: stick.xyz[0] }), loader: "json" };
    });
  },
};
// Its own stamp, so that a browser never shows yesterday's page.
const stamp = Date.now().toString(36);
await build({
  entryPoints: { app: path.join(here, "page/main.ts"), recreation: path.join(here, "page/recreation.ts"), style: path.join(here, "page/app.css") },
  bundle: true,
  minify: true,
  format: "iife",
  target: ["chrome120", "safari17"],
  outdir: out,
  entryNames: "[name]",
  define: { __FILES__: JSON.stringify(files), __STAMP__: JSON.stringify(stamp), __SCENE__: JSON.stringify(scene) },
  loader: { ".json": "json", ".woff2": "dataurl", ".webp": "dataurl" },
  alias: { "@fonts": path.join(root, "public/fonts") },
  plugins: [parts],
  logLevel: "error",
});
fs.renameSync(path.join(out, "style.css"), path.join(out, "app.css"));
for (const one of ["index.html", "replay.js"]) fs.writeFileSync(path.join(out, one), fs.readFileSync(path.join(here, "page", one), "utf8").replaceAll("__STAMP__", stamp));
console.log("built", out, files.join(" "));
