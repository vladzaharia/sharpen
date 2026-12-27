// node model/moves.mjs <work folder>
// Works our moves out with the page's own solver and leaves them as moves-skater.json and moves-goalie.json, for assemble.py to
// put into the model files as animations. A move that travels stays over one spot: the page carries the figure, a file cannot know where to.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2];
const { outputFiles } = await build({
  stdin: {
    contents: `
      import rig from "./model/rig.json";
      import { MOVES } from "./src/moves";
      import { GOALIE, SKATER, solver } from "./src/solve";
      import { newStance, openTrack } from "./src/track";
      export function frames(kind, rate) {
        const { solve } = solver(rig, kind === "goalie" ? GOALIE : SKATER);
        const all = {};
        for (const move of Object.values(MOVES).filter((one) => one.kind === kind)) {
          const track = openTrack(move.track());
          const stance = newStance();
          const list = [];
          for (let f = 0; f <= Math.round(move.seconds * rate); f++) {
            if (!track.at(Math.min(track.to, track.from + f / rate), stance)) break;
            const { at, turn } = solve(stance);
            const { x, z } = at.root;
            list.push(Object.fromEntries(Object.keys(at).map((bone) => [bone, [at[bone].x - x, at[bone].y, at[bone].z - z, ...turn[bone].toArray()].map((v) => Math.round(v * 1e5) / 1e5)])));
          }
          all[move.name] = { rate, frames: list };
        }
        return all;
      }`,
    resolveDir: path.join(here, ".."), loader: "ts",
  },
  bundle: true, write: false, format: "esm", platform: "node", logLevel: "error",
});
const file = path.join(out, "moves.tmp.mjs");
fs.writeFileSync(file, outputFiles[0].text);
const { frames } = await import(file);
fs.rmSync(file);
for (const kind of ["skater", "goalie"]) {
  const all = frames(kind, 24);
  fs.writeFileSync(path.join(out, `moves-${kind}.json`), JSON.stringify(all));
  console.log(kind, Object.entries(all).map(([name, one]) => `${name} ${one.frames.length}`).join(", "));
}
