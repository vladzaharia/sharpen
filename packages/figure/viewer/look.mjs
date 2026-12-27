// node viewer/look.mjs <out folder> '<json: [{name, wide, high, hash, run, wait}]>': pictures of the finished page.
// WEBKIT=1: in Safari's engine. `run`: a piece of script in the page (FIGURE_PAGE is there). Real film stays on this Mac: out under run/figure-3d/look.
import fs from "node:fs";
import os from "node:os";
import { chromium, webkit } from "playwright";

const [out, json] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await (process.env.WEBKIT ? webkit.launch() : chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] }));
const kill = setTimeout(() => browser.close(), 55000);
try {
  for (const { name, wide, high, hash = "", run, wait = 1500, ratio = 1, at = "claude/index.html" } of JSON.parse(json)) {
    const page = await browser.newPage({ viewport: { width: wide, height: high }, deviceScaleFactor: ratio });
    page.on("console", (m) => /error|warn/i.test(m.type()) && console.log(name, m.text().slice(0, 500)));
    page.on("pageerror", (e) => console.log(name, "ERROR", e.stack.slice(0, 700)));
    await page.goto(`file://${os.homedir()}/hone-measure/world/${at}${hash}`);
    await page.waitForTimeout(wait);
    if (run) {
      const said = await page.evaluate(`(async()=>{const rest=(s)=>new Promise(r=>setTimeout(r,s*1000));${run}})()`);
      if (said !== undefined) console.log(name, JSON.stringify(said));
    }
    await page.screenshot({ path: `${out}/${name}.png` });
    await page.close();
  }
} finally {
  clearTimeout(kill);
  await browser.close();
}
