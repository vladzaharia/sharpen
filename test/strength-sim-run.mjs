// node test/strength-sim-run.mjs [seasons]: the whole simulation; minutes long, so not part of the test run.
import { resolve } from "node:path";
import { build } from "esbuild";

// A second argument is another model file to count against.
const other = process.argv[3];
const bundle = await build({
  plugins: other
    ? [
        {
          name: "model",
          setup(b) {
            b.onResolve({ filter: /strength\/model$/ }, () => ({
              path: resolve(other),
            }));
          },
        },
      ]
    : [],
  entryPoints: [new URL("strength-sim.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  write: false,
});
const { SETTINGS, POINTS, simulate } = await import(
  `data:text/javascript,${encodeURIComponent(bundle.outputFiles[0].text)}`
);
const seasons = Number(process.argv[2] ?? 250);
const seed = Number(process.env.SEED ?? 1);
const share = ({ said, untrue, chances }) =>
  `said ${((100 * said) / (chances || 1)).toFixed(1)}% untrue ${said ? Math.round((100 * untrue) / said) : 0}`;
console.log(`speaks: seasons of 100 at ${POINTS.join("/")} games a team`);
for (const setting of SETTINGS) {
  const r = simulate(setting, seasons, seed);
  console.log(
    `${r.name.padEnd(10)} night ${r.night} div ${r.divisions}  speaks ${r.speaks.join("/")}  pairs ${share(r.pairs)}  rows ${share(r.rows)}${r.name === "rout" ? `  routed team ${r.routed.join("/")} against ${r.conceded.join("/")}` : ""}`,
  );
}
