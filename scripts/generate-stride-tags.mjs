import { readFile, writeFile } from "node:fs/promises";
import { encode } from "uqr";
import { kitLabels, kitLink } from "../src/core/kit-tags.ts";
import { CANONICAL_ORIGIN } from "../src/origin.ts";
import { markSvg } from "../web/site/mark.mjs";
import { chromium } from "./browsers.mjs";

const asset = (path) => new URL(`../public/${path}`, import.meta.url);
const type = (await readFile(asset("fonts/archivo-latin.woff2"))).toString(
  "base64",
);
const words = { bag: "BAG", rink: "RINK" };
function tag(kind) {
  const url = kitLink(kind, CANONICAL_ORIGIN);
  const { size, data } = encode(url, { border: 4, ecc: "H" });
  const path = data
    .flatMap((line, y) =>
      line.map((dot, x) => (dot ? `M${x} ${y}h1v1h-1Z` : "")),
    )
    .join("");
  const code = `<svg class="qr" role="img" aria-label="${kitLabels[kind]}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path d="${path}"/></svg>`;
  return `<a class="${kind}" href="${url}"><svg class="cut" viewBox="0 0 250 500" aria-hidden="true"><path d="M0 40 40 0M210 0 250 40"/><circle cx="125" cy="30" r="12.5"/></svg><b>${words[kind]}</b><i></i><p><span>Name</span><span>Number</span></p>${code}<strong>${markSvg("#000")}Sharpen</strong></a>`;
}
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route("**/*", (r) => r.abort());
  // Three tags for a bag over three for the rink, 2.5 by 5 inches, in black only.
  await page.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Bag and rink tags</title>
 <style>
 @page{size:letter;margin:0}
 @font-face{font-family:Archivo;src:url("data:font/woff2;base64,${type}") format("woff2");font-weight:100 900;font-stretch:62% 125%}
 *{box-sizing:border-box;margin:0}
 body{color:#000;font-family:Archivo,sans-serif}
 main{display:grid;grid-template:repeat(2,5in)/repeat(3,2.5in);width:7.5in;margin:.5in auto 0;outline:.75pt dashed #000}
 a{position:relative;padding:0 .16in;color:inherit;text-decoration:none}
 a:not(:nth-child(3n)){border-right:.75pt dashed #000}
 a:nth-child(n+4){border-top:.75pt dashed #000}
 .cut{position:absolute;inset:0;width:2.5in;height:5in;fill:none;stroke:#000;stroke-width:1;stroke-dasharray:4 3}
 .cut circle{stroke-dasharray:none}
 b{position:absolute;left:.13in;top:.55in;font-weight:900;font-size:85pt;line-height:.8;white-space:nowrap}
 .bag b{font-stretch:77%}
 .rink b{font-stretch:65%}
 i{position:absolute;left:.16in;right:.16in;top:1.5in;height:.16in;background:#000}
 p{position:absolute;left:.16in;right:.16in;top:1.74in;display:grid;grid-template-columns:1fr .62in;gap:.12in}
 span{height:.44in;border-bottom:.75pt solid #000;font-size:8pt;font-weight:650;line-height:1}
 .qr{position:absolute;left:.15in;top:2.24in;width:2.2in;height:2.2in;background:#fff;fill:#000}
 strong{position:absolute;left:.16in;bottom:.18in;display:flex;align-items:center;gap:5pt;font-weight:850;font-stretch:84%;font-size:17pt;line-height:1}
 strong svg{width:19pt;height:19pt;color:#000}
 </style><body><main>${["bag", "rink"].map((kind) => tag(kind).repeat(3)).join("")}</main></body></html>`);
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
