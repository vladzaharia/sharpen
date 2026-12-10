// Game-day duty icons: duty_beer, duty_pucks, duty_water, duty_snacks, duty_laundry, duty_scorekeeper.
//   node scripts/generate-duty-emojis.mjs
// Same house style as generate-team-emojis.mjs: 64-unit viewBox, white body, brand green accent, navy keyline
// (a 2.5-unit dilation of the whole glyph), the artwork scaled into the safe area. Writes 128 x 128 PNGs beside the SVGs.
import fs from "node:fs/promises";
import { Resvg } from "@resvg/resvg-js";

const out = new URL("../assets/emojis/", import.meta.url);
const W = "#fff";
const G = "#169B88";
const N = "#0F161C";
const A = "#f3b642";
const KEY = 2.5;
const filter = `<filter id="k" filterUnits="userSpaceOnUse" x="-6" y="-6" width="76" height="76"><feMorphology in="SourceAlpha" operator="dilate" radius="${KEY}" result="d"/><feFlood flood-color="${N}"/><feComposite in2="d" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;
const round = 'stroke-linecap="round" stroke-linejoin="round"';
const line = (d, color = W, width = 6) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" ${round}/>`;
// Artwork is drawn on the full 64 grid and scaled so the keyline stays inside the canvas.
const SCALE = 0.9;
const shift = (64 - 64 * SCALE) / 2;
const svg = (title, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><title>${title}</title><defs>${filter}</defs><g filter="url(#k)"><g transform="translate(${shift} ${shift}) scale(${SCALE})">${body}</g></g></svg>`;

const duties = {
  // A pint glass with a foam head.
  beer: svg(
    "Beer",
    `<path d="M14 16h30l-3 42H17z" fill="${A}"/><path d="M12 12a8 8 0 0 1 14-3 8 8 0 0 1 14-1 7 7 0 0 1 6 5v5H12z" fill="${W}"/>${line("M44 24h6a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5h-7", W, 5)}`,
  ),
  // Three pucks stacked.
  pucks: svg(
    "Pucks",
    `<path d="M10 40v10c0 5 10 9 22 9s22-4 22-9V40z" fill="${W}"/><ellipse cx="32" cy="40" rx="22" ry="9" fill="${G}"/><path d="M14 24v8c0 4 8 7 18 7s18-3 18-7v-8z" fill="${W}"/><ellipse cx="32" cy="24" rx="18" ry="7" fill="${G}"/><path d="M18 10v6c0 3 6 5 14 5s14-2 14-5v-6z" fill="${W}"/><ellipse cx="32" cy="10" rx="14" ry="5" fill="${G}"/>`,
  ),
  // A water bottle with a green sport cap.
  water: svg(
    "Water",
    `<path d="M26 4h12v8H26z" fill="${G}"/><path d="M22 14h20l4 10v30a6 6 0 0 1-6 6H24a6 6 0 0 1-6-6V24z" fill="${W}"/><path d="M18 36h28v18a6 6 0 0 1-6 6H24a6 6 0 0 1-6-6z" fill="${G}"/>${line("M26 42c3 3 9 3 12 0", W, 3)}`,
  ),
  // A paper bag of snacks.
  snacks: svg(
    "Snacks",
    `<path d="M10 22h44l-4 38H14z" fill="${W}"/><path d="m10 22 6-14h32l6 14z" fill="${G}"/>${line("M22 34v14m10-14v14m10-14v14", G, 4)}`,
  ),
  // A folded shirt on a hanger-free stack: jersey and a fold line.
  laundry: svg(
    "Laundry",
    `<path d="M20 6 6 16l6 12 8-4v34h24V24l8 4 6-12L44 6c-2 6-6 9-12 9S22 12 20 6z" fill="${W}"/>${line("M26 40h12M26 48h12", G, 4)}`,
  ),
  // A clipboard with a check.
  scorekeeper: svg(
    "Scorekeeper",
    `<path d="M10 10h44v50H10z" fill="${W}"/><path d="M22 4h20v12H22z" fill="${G}"/>${line("m20 38 8 8 16-18", G, 7)}`,
  ),
};

for (const [name, body] of Object.entries(duties)) {
  await fs.writeFile(new URL(`duty_${name}.svg`, out), body);
  await fs.writeFile(
    new URL(`duty_${name}.png`, out),
    new Resvg(body, { fitTo: { mode: "width", value: 128 } }).render().asPng(),
  );
}
console.log(`Generated ${Object.keys(duties).length} duty emojis.`);
