// The share image uses the same rack, stitched numbers and mark as the opener.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import {
  APP_ACCENT,
  APP_SNOW,
  APP_THEME,
  interfaceMarkPath,
} from "../../src/core/app-names.ts";
import { SWEATER } from "../../src/core/sweater.ts";
import { CANONICAL_ORIGIN } from "../../src/origin.ts";
import { renderModule, root } from "./ice/compile.mjs";

const { rack } = await renderModule("locker.tsx");
const read = (name) => readFileSync(join(root, "web/site/ice", name), "utf8");
const logo = interfaceMarkPath("launcher", "snow");
const font = "/fonts/archivo-latin.woff2";
const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:Archivo;font-weight:100 900;font-stretch:62.5% 125%;src:url(${font}) format("woff2")}
${read("drawings.css")}
${read("bench.css")}
*{box-sizing:border-box}
body{margin:0;display:grid;grid-template-columns:1fr 600px;align-items:center;width:1200px;height:630px;background:${APP_THEME};color:${APP_SNOW};font-family:Archivo,sans-serif}
main{padding-left:62px}
header{display:flex;align-items:center;gap:16px;font-size:57px;font-weight:820;letter-spacing:-.04em}
h1{margin:68px 0 0;font-size:108px;font-weight:855;font-stretch:80%;letter-spacing:-.036em;line-height:.975}
span{display:block;margin-top:8px;color:${APP_ACCENT}}
.ice-art[data-scene="bench"]{height:506px;aspect-ratio:auto;border-radius:28px 0 0 28px}
.ice-art[data-scene="bench"] .locker{visibility:visible}
.ice-art[data-scene="bench"] .rail{inset:0 -9% 0 -19%}
.ice-art[data-scene="bench"] :is(.slot0,.slot2){display:none}
.ice-art[data-scene="bench"] .bench-grip{height:400px;top:53px;transform:translate(2%,12%) rotate(4deg) scale(1.07)}
</style>
<main><header><img src="${logo}" width="66" height="66" alt="">Sharpen</header><h1>Who’s<br>skating<span>Thursday?</span></h1></main>
<figure class="ice-art" data-scene="bench">${rack}</figure>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
    reducedMotion: "reduce",
  });
  // SVG use references need the document's origin. Serve every asset locally.
  const required = new Set([logo, font, SWEATER]);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== CANONICAL_ORIGIN) return route.abort();
    if (url.pathname === "/")
      return route.fulfill({ contentType: "text/html", body: html });
    if (![logo, font, SWEATER].includes(url.pathname)) return route.abort();
    required.delete(url.pathname);
    return route.fulfill({ path: join(root, "public", url.pathname) });
  });
  await page.goto(CANONICAL_ORIGIN);
  await page.evaluate(() => document.fonts.ready);
  if (required.size)
    throw new Error(`Missing art: ${[...required].join(", ")}`);
  await page.screenshot({ path: join(root, "public/brand/sharpen-og.png") });
} finally {
  await browser.close();
}
