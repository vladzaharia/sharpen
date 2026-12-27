// node check/motion.mjs [everybody.json|moves] [people] : how real each one's movement is, in numbers.
// slip: meters a second sideways over the steel while on the ice; air: % of the time with no foot on the ice; turn: degrees a second.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const [what = "moves", many = "12"] = process.argv.slice(2);
const out = path.join(process.env.TMPDIR ?? "/tmp", `motion-${process.pid}.mjs`);
await build({ entryPoints: [`${here}/motion.ts`], bundle: true, outfile: out, platform: "node", format: "esm", loader: { ".json": "json" }, logLevel: "error" });
const { judge, moves } = await import(pathToFileURL(out));
fs.unlinkSync(out);
let list;
if (what === "moves") list = moves();
else {
  const all = JSON.parse(fs.readFileSync(what));
  const flat = (m, names) => m && names.flatMap((n) => m[n]);
  const digits = (s) => s && [...s].map((c) => (Number(c) + 0.5) / 10);
  list = (all.people ?? [all]).filter((p) => p.kind !== "unknown").sort((a, b) => b.moments.length - a.moments.length).slice(0, Number(many)).map((p) => {
    const first = Math.round(p.moments[0].t * all.rate);
    const n = Math.round(p.moments.at(-1).t * all.rate) - first + 1;
    const rows = Array(n).fill(null);
    for (const m of p.moments) rows[Math.round(m.t * all.rate) - first] = m;
    return { name: p.id, goalie: false, raw: {
      rate: all.rate, from: first, xyz: rows.map((m) => (m ? flat(m.body, all.points) : null)), how: rows.map((m) => m?.how ?? null), sure: rows.map((m) => (m ? digits(m.sure) : null)),
      stick: { xyz: rows.map((m) => flat(m?.stick, all.stick) ?? null), how: rows.map((m) => m?.stick_how ?? null), sure: rows.map((m) => digits(m?.stick_sure) ?? null) },
    } };
  });
}
const got = list.map((one) => ({ name: one.name, ...judge(one.raw, one.goalie, one.seconds, Number(process.env.FLIPS ?? 0)) })).filter((one) => one.speed !== undefined);
const keys = Object.keys(got[0]).filter((k) => k !== "name");
console.log(["name".padEnd(15), ...keys.map((k) => k.padStart(9))].join(""));
for (const one of got) console.log([one.name.padEnd(15), ...keys.map((k) => one[k].toFixed(one[k] < 10 ? 2 : 0).padStart(9))].join(""));
console.log(["middle".padEnd(15), ...keys.map((k) => { const l = got.map((g) => g[k]).sort((a, b) => a - b); const v = l[l.length >> 1]; return v.toFixed(v < 10 ? 2 : 0).padStart(9); })].join(""));
