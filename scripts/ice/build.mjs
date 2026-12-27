import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { deflateRawSync } from "node:zlib";
import { build } from "esbuild";
import { assets, bake, destination, output } from "./bake.mjs";

const root = resolve(import.meta.dirname, "../..");
const source = join(root, "web/ice");
const bundle = join(destination, "packed");
const drawn = join(
  homedir(),
  "kb/projects/sharpen/work/hone-learning/build/new-vision",
);
await mkdir(bundle, { recursive: true });

async function save(name, bytes) {
  const b64 = deflateRawSync(bytes, { level: 7 }).toString("base64");
  await writeFile(
    join(bundle, `${name}.js`),
    `(window.honeRigFiles??={})[${JSON.stringify(name)}]="${b64}";`,
  );
}

// Only the hand-authored pair is eligible. Never bundle a recording, camera
// or a local viewer export. Without these optional fixtures, use the drills.
async function sample() {
  // Identity, not the filename or labels, admits an example to the package.
  const input = async (name, digest) => {
    const data = await readFile(join(drawn, `${name}.json`));
    return createHash("sha256").update(data).digest("hex") === digest
      ? JSON.parse(data.toString("utf8"))
      : null;
  };
  let body, film;
  try {
    body = await input(
      "made-up-body-3d",
      "d0e3473b859683f949db38b484a1a9014c2951c0b35ec1d0cbaba2f32367350c",
    );
    film = await input(
      "made-up-minute",
      "7c7c3e512153c554d7927786d371aa4e5faaf136e714ebda36c4a4af6adf226f",
    );
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (!body || !film) {
    await save("example", Buffer.from("null"));
    return;
  }
  if (
    body.made?.by !== "drawn by rule, nobody real" ||
    film.made?.by !== "view/sample.mjs" ||
    body.rate !== 10 ||
    film.seconds !== 60 ||
    body.camera
  )
    throw Error("Expected only the drawn example");
  const tracks = {};
  const part = ({ xyz, how, sure }) => ({ xyz, how, sure });
  const people = [];
  let puck;
  for (const { id, number, kind, team, from, x, y } of film.things) {
    if (kind === "puck") {
      puck = { from, x, y };
      continue;
    }
    const row = body.things[id];
    if (!row) continue;
    people.push({ id, kind, number, team });
    tracks[id] = {
      from: row.from,
      ...part(row),
      stick: row.stick && part(row.stick),
    };
  }
  const example = {
    tracks,
    people,
    puck,
    rate: body.rate,
    seconds: film.seconds,
  };
  await save("example", Buffer.from(JSON.stringify(example)));
}

if (!process.argv.includes("--code")) {
  if (!process.argv.includes("--packed")) await bake();
  for (const name of assets) {
    if (/^(skater|goalie)/.test(name))
      await save(name, await readFile(join(output, `${name}.glb`)));
  }
  await sample();
}
const options = {
  absWorkingDir: root,
  bundle: true,
  format: "iife",
  jsx: "automatic",
  minify: true,
  platform: "browser",
  target: ["chrome120", "safari17", "firefox125"],
  legalComments: "eof",
  define: { "process.env.NODE_ENV": '"production"' },
  outdir: destination,
  loader: { ".woff2": "dataurl" },
  plugins: [
    {
      name: "local-fonts",
      setup(build) {
        build.onResolve({ filter: /^\/fonts\// }, (arg) => ({
          path: join(root, "public", arg.path),
        }));
      },
    },
  ],
};
const modes = process.argv.includes("--studio")
  ? ["studio"]
  : process.argv.includes("--replay")
    ? ["replay"]
    : ["studio", "replay"];
await build({
  ...options,
  entryPoints: Object.fromEntries(
    modes.map((name) => [
      name,
      join(source, name + (name === "studio" ? ".tsx" : ".ts")),
    ]),
  ),
});
if (modes.includes("studio"))
  await copyFile(join(source, "index.html"), join(destination, "index.html"));
if (modes.includes("replay"))
  await copyFile(join(source, "replay.css"), join(destination, "replay.css"));
console.log("Viewer built", modes.join(", "));
