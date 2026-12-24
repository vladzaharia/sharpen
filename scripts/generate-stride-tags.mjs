import { readFile, writeFile } from "node:fs/promises";
import { encode } from "uqr";
import { APP_NAMES } from "../src/core/app-names.ts";
import { kitLabels, kitLink } from "../src/core/kit-tags.ts";
import { CANONICAL_ORIGIN } from "../src/origin.ts";
import { chromium } from "./browsers.mjs";

const asset = (path) => new URL(`../public/${path}`, import.meta.url);
// Stride's own mark, all black: the sheet is printed in black ink only.
const mark = (
  await readFile(asset("app-icons/player/ink.svg"), "utf8")
).replace(/fill="#[0-9a-f]{6}"/g, 'fill="#000"');
const type = (await readFile(asset("fonts/archivo-latin.woff2"))).toString(
  "base64",
);
// Two lines on the band, so that the kind stays large enough to read across a room.
const lines = (label) => {
  const cut = label.lastIndexOf(" ");
  return [label.slice(0, cut), label.slice(cut + 1)]
    .map((line) => `<b>${line} </b>`)
    .join("");
};
function tag(kind) {
  const url = kitLink(kind, CANONICAL_ORIGIN);
  const { size, data } = encode(url, { border: 4, ecc: "H" });
  const path = data
    .flatMap((line, y) =>
      line.map((dot, x) => (dot ? `M${x} ${y}h1v1h-1Z` : "")),
    )
    .join("");
  const svg = `<svg class="qr" role="img" aria-label="${kitLabels[kind]}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path d="${path}"/></svg>`;
  return `<a href="${url}"><div class="side"><span>${lines(kitLabels[kind])}</span><strong>${mark}${APP_NAMES.player}</strong></div>${svg}</a>`;
}
const row = Object.keys(kitLabels).map(tag).join("");
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route("**/*", (r) => r.abort());
  await page.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Stride bag and rink tags</title>
 <style>
 @page{size:letter;margin:0}
 @font-face{font-family:Archivo;src:url("data:font/woff2;base64,${type}") format("woff2");font-weight:100 900;font-stretch:62% 125%}
 *{box-sizing:border-box}
 /* 7in wide and centred, so a Letter page printed on A4 at actual size loses nothing. */
 body{margin:0 auto;padding-top:.42in;width:calc(7in + 2px);font:11pt Archivo,sans-serif;color:#000}
 h1,span,strong{font-weight:900;font-stretch:62%}
 /* The climb: level verticals, edges rising five degrees. */
 h1{margin:.33in 0 0;padding:.07in .2in .1in;background:#000;color:#fff;font-size:62pt;line-height:1;transform:skewY(-5deg)}
 p{margin:.4in 0 .14in;font-weight:700;text-align:right}
 main{display:grid;grid-template-columns:repeat(2,3.5in);border:1px dashed #000}
 a{position:relative;height:2in;overflow:hidden;text-decoration:none;color:inherit}
 a:nth-child(odd){border-right:1px dashed #000}
 a:nth-child(n+3){border-top:1px dashed #000}
 .side{position:absolute;inset:0 auto 0 0;width:1.6in}
 span{position:absolute;left:.08in;top:.17in;width:1.52in;height:1.34in;display:flex;flex-direction:column;justify-content:center;padding-left:.07in;background:#000;color:#fff;font-size:34pt;line-height:.94;letter-spacing:-.005em;transform:skewY(-5deg)}
 b{font-weight:inherit;white-space:nowrap}
 strong{position:absolute;left:.11in;bottom:.09in;display:flex;align-items:center;gap:3pt;font-size:17pt;line-height:1}
 strong svg{width:17pt;height:17pt}
 svg.qr{position:absolute;right:.02in;top:50%;margin-top:-.94in;width:1.88in;height:1.88in;background:#fff;fill:#000}
 </style><body><h1>Bag and rink tags</h1><p>Cut along the lines. Scan a tag to open your next game in Stride.</p>
 <main>${row.repeat(4)}</main></body></html>`);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const pdf = await page.pdf({
    preferCSSPageSize: true,
    printBackground: true,
    tagged: true,
  });
  await writeFile(asset("assets/stride-tags.pdf"), pdf);
} finally {
  await browser.close();
}
