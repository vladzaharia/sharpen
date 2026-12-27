// node check/match.mjs <folder of models> <folder of film.py> <one-skater.json or everybody.json> <out.jpg> [color] [number] [seconds to try,...] [sizes to try,...]
// STRIP=1: consecutive moments side by side, the film above, ours under it, then both.
// How well our figure covers the real player, seen from the film's own camera.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const [models, film, record, out, color = "#4aa3df", number = "72", shifts = "-0.067,-0.05,-0.033,-0.02,0,0.02", sizes = "0.94,0.97,1,1.03"] = process.argv.slice(2);
const { outputFiles } = await build({ entryPoints: [`${here}/match.ts`], bundle: true, write: false, format: "iife", loader: { ".json": "json" }, logLevel: "error" });
const server = http.createServer((ask, answer) => {
  const name = decodeURIComponent(new URL(ask.url, "http://x").pathname);
  if (name === "/") return answer.setHeader("content-type", "text/html").end("<body><script src='/app.js'></script>");
  if (name === "/app.js") return answer.setHeader("content-type", "text/javascript").end(outputFiles[0].text);
  const file = path.join(name.startsWith("/film/") ? film : models, path.basename(name));
  if (!fs.existsSync(file)) return answer.writeHead(404).end();
  fs.createReadStream(file).pipe(answer);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const one = JSON.parse(fs.readFileSync(record));
const flat = (m, names) => m && names.flatMap((n) => m[n]);
const digits = (s) => s && [...s].map((c) => (Number(c) + 0.5) / 10);
const raw = (who) => ({
  rate: one.rate, from: Math.round(who.moments[0].t * one.rate), xyz: who.moments.map((m) => flat(m.body, one.points)),
  how: who.moments.map((m) => m.how ?? null), sure: who.moments.map((m) => digits(m.sure)),
  stick: { xyz: who.moments.map((m) => flat(m.stick, one.stick) ?? null), how: who.moments.map((m) => m.stick_how ?? null), sure: who.moments.map((m) => digits(m.stick_sure) ?? null) },
});
const { at, views } = JSON.parse(fs.readFileSync(`${film}/views.json`));
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("ERROR", e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
const everybody = one.people ?? [one];
const who = Object.fromEntries([...new Set(views.map((v) => v.person ?? 0))].map((n) => [n, { raw: raw(everybody[n]), color: one.teams?.[everybody[n].team]?.color ?? color }]));
const options = { strip: !!process.env.STRIP, number: Number(number), style: process.env.STYLE ?? "real", shifts: shifts.split(",").map(Number), sizes: sizes.split(",").map(Number) };
const { results, sheet } = await page.evaluate(([r, a, v, o]) => window.match(r, a, v, o), [who, at, views, options]);
fs.writeFileSync(out, Buffer.from(sheet.split(",")[1], "base64"), { mode: 0o600 });
for (const r of results) console.log(JSON.stringify(r));
const mean = (f) => (results.reduce((s, r) => s + f(r), 0) / results.length).toFixed(3);
console.log("overlap as given", mean((r) => r.asGiven), "best", mean((r) => r.best.iou), "shift", mean((r) => r.best.shift), "size", mean((r) => r.best.size));
await browser.close();
server.close();
