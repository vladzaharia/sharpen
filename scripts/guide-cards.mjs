// The picture a pasted link to a guide shows: node scripts/guide-cards.mjs
// Run it again after a guide is added or its title or group changes.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import sharp from "sharp";
import { articlePath } from "../packages/ui/llms.mjs";
import { CANONICAL_ORIGIN } from "../src/origin.ts";
import { articles } from "../web/docs/development/catalog.ts";
import { gear, guideCard, paint } from "../web/docs/frame.mjs";
import { prune } from "../web/docs/look.mjs";
import { markSvg } from "../web/site/mark.mjs";
import { chromium } from "./browsers.mjs";
import { pictures } from "./picture-sources.mjs";

const from = (path) => new URL(path, import.meta.url);
const pages = from("../web/docs/pages/");
const guides = readdirSync(pages, { recursive: true })
  .filter((file) => file.endsWith(".html") && file !== "index.html")
  .sort()
  .map((file) => {
    const [head] = readFileSync(new URL(file, pages), "utf8").split("-->");
    const field = (name) => new RegExp(`^${name}:(.*)$`, "m").exec(head)[1];
    return {
      path: `/docs/${file.replace(/(\/index)?\.html$/, "")}`,
      title: field("title").trim(),
      group: field("group").trim(),
    };
  })
  // Unlisted guides keep a picture of their own.
  .filter(({ group }) => group !== "plus");
for (const { key, title } of articles)
  guides.push({ path: articlePath(key), title, group: "development" });

const css = `
body { margin: 0; }
.card { position: relative; width: 1200px; height: 630px; overflow: clip; background: var(--paint); color: var(--paint-ink); }
.card::after { content: ""; position: absolute; inset: 0; background: #000; clip-path: polygon(0 565px, 100% 460px, 100% 100%, 0 100%); }
.card b { position: absolute; left: 54px; bottom: 107px; font: 900 100px/0.97 var(--heading); font-stretch: 62%; letter-spacing: -0.014em; word-spacing: 0.055em; white-space: nowrap; transform: skewY(-5deg); transform-origin: 0 100%; }
.card__app { position: absolute; z-index: 1; right: 48px; bottom: 44px; display: flex; align-items: center; gap: 17px; color: #f3f7f8; font: 850 53px/1 var(--heading); font-stretch: 84%; }
.card__app svg { width: 72px; height: 72px; }
.gear38 { position: absolute; right: 54px; top: 40px; width: 330px; height: 380px; transform: skewY(-5deg); }
.gear38 svg { display: block; width: 100%; height: 100%; fill: var(--paint-ink); }`;
const home = readFileSync(from("../web/site/home/home.css"), "utf8");
const esc = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const drawings = Object.fromEntries(
  guides.map(({ path, title, group }) => {
    const body = `<div class="card"${paint(group, path)}>${gear(group)}<b>${esc(title.replaceAll("|", " "))}</b><span class="card__app">${markSvg("#c9fa3d")}Sharpen</span></div>`;
    const style = prune(`${home}${css}`, body, { keep: new Set() });
    return [
      guideCard(path).slice(1),
      `<!doctype html><meta charset="utf-8"><style>${style}</style>${body}<script>${fit}</script>`,
    ];
  }),
);

/** The breaks that let the title be largest beside the gear. */
function fit() {
  const title = document.querySelector("b");
  const words = title.textContent.split(" ");
  let best = { worth: 0 };
  for (let cuts = 0; cuts < 1 << (words.length - 1); cuts += 1) {
    title.textContent = "";
    words.forEach((word, at) => {
      if (at) title.append(cuts & (1 << (at - 1)) ? "\n" : " ");
      title.append(word);
    });
    title.style.whiteSpace = "pre";
    const size = Math.min(
      330,
      (100 * 705) / title.offsetWidth,
      (100 * 405) / title.offsetHeight,
    );
    // A third line has to earn its place, and no short word stands alone.
    const lines = title.textContent.split("\n");
    const worth =
      size *
      (lines.length > 2 ? 0.8 : 1) *
      (lines.length > 1 && lines.some((line) => /^[a-z]{1,3}$/.test(line))
        ? 0.7
        : 1);
    if (worth > best.worth) best = { size, worth, text: title.textContent };
  }
  title.textContent = best.text;
  title.style.fontSize = `${best.size}px`;
}

await pictures("scripts/guide-cards.mjs", drawings, async () => {
  const folder = from("../public/guide-cards/");
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder);
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
  });
  let html;
  await page.route("**/*", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/")
      return route.fulfill({ contentType: "text/html", body: html });
    const file = from(`../public${pathname}`);
    return pathname.startsWith("/fonts/") && existsSync(file)
      ? route.fulfill({ path: file.pathname })
      : route.abort();
  });
  for (const [file, drawing] of Object.entries(drawings)) {
    html = drawing;
    await page.goto(CANONICAL_ORIGIN);
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate("fit()");
    await sharp(await page.screenshot())
      .png({ palette: true, colours: 32, effort: 10 })
      .toFile(from(`../public/${file}`).pathname);
  }
  await browser.close();
});
