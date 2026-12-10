// Builds the Activity art stills: SVG sources and 1024 x 576 PNG exports into assets/activity/.
// node scripts/activity-reel/build-art.mjs          -> every still
// node scripts/activity-reel/build-art.mjs cover    -> one still
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "../..");
const OUT = path.join(ROOT, "assets/activity");
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const Art = require("./lib.cjs");
const { C } = Art;

// The mark: path data copied from four-reverse.svg (Ice path holds bars 1 to 3; second path is the Clock bar).
const reverse = fs.readFileSync(
  path.join(ROOT, "assets/brand/four-reverse.svg"),
  "utf8",
);
const ds = [...reverse.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
const bars = [
  ...ds[0]
    .split("Z")
    .filter(Boolean)
    .map((d) => `${d}Z`),
  ds[1],
];
if (bars.length !== 4) throw new Error("expected four bars");
Art.init(bars);

const font = (f) =>
  fs.readFileSync(path.join(ROOT, "public/fonts", f)).toString("base64");
const FONTS = {
  big: `@font-face{font-family:"Big Shoulders";font-weight:100 900;font-display:block;src:url(data:font/woff2;base64,${font("big-shoulders-latin.woff2")}) format("woff2")}`,
  pub: `@font-face{font-family:"Public Sans";font-weight:100 900;font-display:block;src:url(data:font/woff2;base64,${font("public-sans-latin.woff2")}) format("woff2")}`,
};
const svg = (body, { fonts = false, defs = "" } = {}) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 576" width="1024" height="576">` +
  (fonts ? `<style>${FONTS.big}</style>` : "") +
  `<defs>${Art.defs()}${defs}</defs>${body}</svg>`;

const { place, skater, goalie, net, puck } = Art;
const fig = (L, x, y, base, f, inner) =>
  place(x, y, Art.depth(L, y, base), f, inner);

// ---------- Cover A: lights on, the arena from the bench, the lockup hung over the sheet ----------
const LA = {
  W: 1024,
  cx: 512,
  truss: 14,
  banks: [112, 312, 512, 712, 912],
  bankW: 150,
  bankY: 44,
  seats0: 262,
  seats1: 340,
  y0: 386,
  y1: 514,
  blueU: 250,
  circleU: 66,
  dotU: 164,
};
const play = (L, b) =>
  // the far end nets and goalies
  fig(L, 88, 446, b, -1, net) +
  fig(L, 108, 448, b, 1, goalie("w")) +
  fig(L, 936, 446, b, 1, net) +
  fig(L, 914, 448, b, -1, goalie("d")) +
  // the rush, left to right: trailer, winger, backchecker, carrier with the puck, defender skating backwards
  fig(L, 352, 436, b, 1, skater("w", [16, -26])) +
  fig(L, 548, 424, b, 1, skater("w", [-20, 24])) +
  fig(L, 470, 492, b, 1, skater("d", [24, -22])) +
  fig(L, 642, 470, b, 1, skater("w", [22, -24])) +
  place(642 + 31 * Art.depth(L, 470, b), 469, Art.depth(L, 470, b), 1, puck()) +
  fig(L, 772, 458, b, -1, skater("d", [-14, 18]));
const coverA = () =>
  svg(
    Art.arena(LA) + Art.lockup(512, 172, 112) + play(LA, 1.95) + Art.near(LA),
    { fonts: true },
  );

// ---------- The lineup: six players in place on a half rink ----------
const lineup = (x, y, w, h, R) => {
  const at = (fx, fy) => [x + w * fx, y + h * fy];
  const t = (p, inner) =>
    `<g transform="translate(${Art.r(p[0])} ${Art.r(p[1])})">${inner}</g>`;
  const j = Art.jersey(R);
  return (
    t(at(0.2, 0.5), Art.jersey(R * 1.12)) +
    t(at(0.41, 0.29), j) +
    t(at(0.41, 0.71), j) +
    t(at(0.62, 0.22), j) +
    t(at(0.66, 0.5), j) +
    t(at(0.62, 0.78), j)
  );
};

// ---------- Activity backgrounds: quiet, no text, nothing that matters at the centre or edges ----------
const LB = { ...LA, banks: [112, 312, 512, 712, 912] };
const backgroundA = () =>
  svg(Art.arena(LB, { k: 0, on: [0, 0, 0, 0, 0] }) + Art.near(LB));

// ---------- Rich presence: one drawing per state ----------
const LG = {
  W: 1024,
  cx: 512,
  truss: 10,
  banks: [92, 302, 512, 722, 932],
  bankW: 160,
  bankY: 38,
  seats0: 92,
  seats1: 214,
  y0: 262,
  y1: 470,
  blueU: 300,
  circleU: 80,
  dotU: 190,
};
const goal = (L, b) =>
  fig(L, 760, 382, b, 1, net) +
  place(760 + 26, 380, Art.depth(L, 382, b), 1, puck()) +
  fig(L, 742, 390, b, -1, goalie("d")) +
  fig(L, 560, 420, b, 1, skater("w", [18, -20], "up")) +
  fig(L, 652, 362, b, -1, skater("d", [-8, 12])) +
  fig(L, 420, 360, b, 1, skater("w", [-18, 22], "up"));
const presenceGameday = () => svg(Art.arena(LG) + goal(LG, 2.9) + Art.near(LG));
const presenceLineup = () =>
  svg(
    `<rect width="1024" height="576" fill="${C.rafters}"/>` +
      Art.halfRink(262, 62, 500, 420) +
      lineup(262, 62, 500, 420, 24),
  );
const wheel = (cx, cy, rr) =>
  `<circle cx="${cx}" cy="${cy}" r="${rr}" fill="${C.glass}" stroke="${C.steel}" stroke-width="6"/><circle cx="${cx}" cy="${cy}" r="${rr * 0.34}" fill="${C.bench}"/><circle cx="${cx}" cy="${cy}" r="${rr * 0.12}" fill="${C.steel}"/>`;
const presenceSharpening = () =>
  svg(
    `<rect width="1024" height="576" fill="${C.rafters}"/><g transform="translate(232 40) scale(1.12)">${wheel(414, 262 + 60, 60)}${Art.skate(true, 1.7)}</g>`,
  );
const presenceGeneral = () =>
  svg(
    `<rect width="1024" height="576" fill="${C.rafters}"/>` +
      Art.rinkTop(68, 98, 1.85, { medal: 40 }),
  );

const STILLS = {
  cover: coverA,
  background: backgroundA,
  "presence-gameday": presenceGameday,
  "presence-lineup": presenceLineup,
  "presence-sharpening": presenceSharpening,
  "presence-general": presenceGeneral,
};

const only = process.argv.slice(2);
const names = only.length ? only : Object.keys(STILLS);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1024, height: 576 },
    deviceScaleFactor: 1,
  });
  for (const name of names) {
    const doc = STILLS[name]();
    fs.writeFileSync(path.join(OUT, `${name}.svg`), doc);
    await page.setContent(
      `<!doctype html><html><body style="margin:0;background:${C.rafters}">${doc}</body></html>`,
    );
    await page.evaluate(async () => {
      await document.fonts.load('800 100px "Big Shoulders"');
      await document.fonts.ready;
    });
    await page.screenshot({
      path: path.join(OUT, `${name}.png`),
      clip: { x: 0, y: 0, width: 1024, height: 576 },
    });
    console.log("wrote", name);
  }
} finally {
  await browser.close();
}
