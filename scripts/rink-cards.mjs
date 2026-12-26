// The picture a pasted rink link shows, one for each guide: node scripts/rink-cards.mjs
// Run it again after a rink's name or front picture changes.
import { mkdir, readFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "./browsers.mjs";
import { pictures } from "./picture-sources.mjs";

const root = new URL("../public/", import.meta.url);
const { outputFiles } = await build({
  stdin: {
    contents:
      'export { APP_ACCENT } from "./app-names"; export { RINK_GUIDES } from "./rink-guides";',
    resolveDir: new URL("../src/core", import.meta.url).pathname,
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const { APP_ACCENT, RINK_GUIDES } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`
);
const inline = async (path, type) =>
  `data:${type};base64,${(await readFile(new URL(path, root))).toString("base64")}`;
const font = await inline("fonts/archivo-latin.woff2", "font/woff2");
const mark = await inline("app-icons/launcher/favicon.svg", "image/svg+xml");
const css = `
  @font-face { font-family: Archivo; src: url(${font}); font-weight: 100 900; font-stretch: 62% 125%; }
  body { position: relative; width: 1200px; height: 630px; margin: 0; overflow: clip; background: ${APP_ACCENT}; color: #000; font-family: Archivo; }
  .front { position: absolute; inset: 0 0 auto; width: 100%; height: 57%; object-fit: cover; clip-path: polygon(0 0, 100% 0, 100% calc(100% - 105px), 0 100%); }
  b { position: absolute; left: 54px; bottom: 32px; font: 900 122px/0.9 Archivo; font-stretch: 62%; letter-spacing: -0.012em; transform: skewY(-5deg); transform-origin: 0 100%; }
  .app { position: absolute; right: 48px; bottom: 48px; display: flex; align-items: center; gap: 19px; font: 850 60px/1 Archivo; font-stretch: 84%; }
  .app img { width: 84px; height: 84px; }
  small { position: absolute; right: 48px; bottom: 16px; font: 600 18px/1 Archivo; }`;

const drawings = {};
for (const { id, name } of RINK_GUIDES) {
  const photo = id === "iceplex";
  const front = photo
    ? await inline("rink-media/iceplex.webp", "image/webp")
    : await inline(`rink-media/${id}.svg`, "image/svg+xml");
  const words = name.split(" ");
  const last = words.pop();
  drawings[`rink-cards/${id}.jpg`] =
    `<style>${css}</style><img class="front" src="${front}" alt=""><b>${words.join(" ")}<br>${last}</b><span class="app"><img src="${mark}" alt="">Sharpen</span>${photo ? "<small>Photo: SounderBruce, CC BY-SA 4.0</small>" : ""}`;
}

await pictures("scripts/rink-cards.mjs", drawings, async () => {
  await mkdir(new URL("rink-cards/", root), { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
  });
  for (const [file, html] of Object.entries(drawings)) {
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: new URL(file, root).pathname,
      type: "jpeg",
      quality: 82,
    });
  }
  await browser.close();
});
