import { readFile, writeFile } from "node:fs/promises";
import { encode } from "uqr";
import { APP_MARK_ACCENTS, APP_NAMES } from "../src/core/app-names.ts";
import { kitLabels, kitLink } from "../src/core/kit-tags.ts";
import { CANONICAL_ORIGIN } from "../src/origin.ts";
import { chromium } from "./browsers.mjs";

const asset = (path) => new URL(`../public/${path}`, import.meta.url);
const mark = await readFile(asset("app-icons/player/ink.svg"), "utf8");
const type = (await readFile(asset("fonts/archivo-latin.woff2"))).toString(
  "base64",
);
function tag(kind) {
  const url = kitLink(kind, CANONICAL_ORIGIN);
  const { size, data } = encode(url, { border: 4, ecc: "H" });
  const path = data
    .flatMap((line, y) =>
      line.map((dot, x) => (dot ? `M${x} ${y}h1v1h-1Z` : "")),
    )
    .join("");
  const svg = `<svg class="qr" role="img" aria-label="${kitLabels[kind]}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path d="${path}"/></svg>`;
  return `<a href="${url}"><div><strong>${mark}${APP_NAMES.player}</strong><span>${kitLabels[kind]}</span></div>${svg}</a>`;
}
const row = Object.keys(kitLabels).map(tag).join("");
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route("**/*", (r) => r.abort());
  await page.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Stride bag and rink tags</title>
 <style>
 @page{size:letter;margin:0}
 @font-face{font-family:Archivo;src:url("data:font/woff2;base64,${type}") format("woff2");font-weight:100 900}
 *{box-sizing:border-box}
 body{margin:.65in .75in;font:12pt Archivo,sans-serif;color:#101214}
 h1{margin:0;font-size:24pt;letter-spacing:-.03em}
 p{margin:6pt 0 24pt}
 main{display:grid;grid-template-columns:repeat(2,3.5in);border:0.5pt dashed #85919a}
 a{height:2in;text-decoration:none;color:inherit;display:flex;align-items:center;padding:0 .08in 0 .23in;justify-content:space-between}
 a:nth-child(odd){border-right:0.5pt dashed #85919a}
 a:nth-child(n+3){border-top:0.5pt dashed #85919a}
 strong{display:flex;align-items:center;gap:5pt;font-size:13pt;letter-spacing:-.01em}
 strong svg{width:16pt;height:16pt}
 span{display:block;max-width:1.3in;margin-top:8pt;font-weight:800;letter-spacing:-.035em;font-size:21pt;line-height:1.04;color:${APP_MARK_ACCENTS.player.ink}}
 svg.qr{flex:none;width:1.6in;height:1.6in}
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
