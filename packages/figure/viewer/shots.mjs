// node viewer/shots.mjs <folder of models> <out.png> '<json: {tiles, wide, high, columns}>' [track.json]
// A tile: {look: {style, kind, color, number, name, face}, t, view, near, high, track: "t1"},
// with rink: "plain" | "skin" (pictures from the folder in RINK_SKIN), from, to, wide for a view of the whole rink. Tracks are the drawn minute's
// people by default (t1.. skaters, t11 and t12 goalies): nobody real.
import fs from "node:fs";
import os from "node:os";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const [models, out, json, tracks] = process.argv.slice(2);
const wanted = JSON.parse(json);
const { outputFiles } = await build({ entryPoints: [`${here}/sheet.ts`], bundle: true, write: false, format: "iife", loader: { ".json": "json" }, logLevel: "error" });
const server = http.createServer((ask, answer) => {
  const name = decodeURIComponent(new URL(ask.url, "http://x").pathname);
  if (name === "/") return answer.setHeader("content-type", "text/html").end("<body style='margin:0'><script src='/app.js'></script>");
  if (name === "/app.js") return answer.setHeader("content-type", "text/javascript").end(outputFiles[0].text);
  const file = [models, `${here}/../assets`, process.env.RINK_SKIN ?? models].map((one) => path.join(one, path.basename(name))).find((one) => fs.existsSync(one));
  if (!file) return answer.writeHead(404).end();
  fs.createReadStream(file).pipe(answer);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const made = JSON.parse(fs.readFileSync(tracks ?? `${os.homedir()}/kb/projects/sharpen/work/hone-learning/build/new-vision/made-up-body-3d.json`));
const track = (id) => {
  const one = made.things[id];
  return { rate: made.rate, from: one.from, xyz: one.xyz, how: one.how, sure: one.sure, stick: one.stick, skates: one.skates, head: one.head, clean: one.clean };
};
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
page.on("console", (m) => /error|warn/i.test(m.type()) && console.log(m.text().slice(0, 600)));
page.on("pageerror", (e) => console.log("ERROR", e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
const tiles = wanted.tiles.map((one) => ({ ...one, track: one.move ? null : track(one.track ?? (one.look?.kind === "goalie" ? "t11" : "t1")) }));
await page.evaluate(([t, w, h, c]) => window.sheet(t, w, h, c), [tiles, wanted.wide ?? 640, wanted.high ?? 760, wanted.columns ?? 3]);
const url = await page.evaluate(() => document.querySelector("canvas").toDataURL("image/png"));
fs.writeFileSync(out, Buffer.from(url.split(",")[1], "base64"));
await browser.close();
server.close();
console.log("LOOK", out);
