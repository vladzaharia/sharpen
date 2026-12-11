// Draws the 1200x630 share image into public/brand. Run: node web/site/og.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../../", import.meta.url));
const font = (name) =>
  `data:font/woff2;base64,${readFileSync(`${root}public/fonts/${name}-latin.woff2`).toString("base64")}`;
const mark = readFileSync(`${root}public/brand/four-reverse.svg`, "utf8");
const html = `<!doctype html><style>
@font-face{font-family:"Big Shoulders";font-weight:100 900;src:url(${font("big-shoulders")}) format("woff2")}
@font-face{font-family:"Public Sans";font-weight:100 900;src:url(${font("public-sans")}) format("woff2")}
html,body{margin:0}
body{width:1200px;height:630px;background:#0f161c;color:#f2f5f4;display:flex;flex-direction:column;justify-content:space-between;padding:72px 80px;box-sizing:border-box;border-bottom:12px solid #169b88;font-family:"Public Sans",sans-serif}
.brand{display:flex;align-items:center;gap:20px;font:800 56px/1 "Big Shoulders",sans-serif}
.brand svg{width:64px;height:64px}
h1{margin:0;font:800 132px/0.95 "Big Shoulders",sans-serif;max-width:980px}
p{margin:0;font-size:30px;color:#c3ccd3}
</style><div class="brand">${mark}<span>Sharpen</span></div><h1>Who’s skating this week?</h1><p>Ice times, team duties and lineups for game night.</p>`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: `${root}public/brand/sharpen-og.png` });
await browser.close();
