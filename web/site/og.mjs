// The share pictures, drawn from the parts of the pages they stand for.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { CANONICAL_ORIGIN } from "../../src/origin.ts";
import { sharePage } from "./home/build.mjs";
import { root } from "./ice/compile.mjs";
import { plusShare } from "./plus/build.mjs";

const home = await sharePage((name) => {
  const path = [name, `sharpen_${name}`]
    .map((file) => join(root, "assets/emojis", `${file}.svg`))
    .find(existsSync);
  if (!path) throw new Error(`No emoji named ${name}`);
  return readFileSync(path, "utf8");
});
const browser = await chromium.launch();
try {
  for (const [name, html] of [
    ["sharpen-og", home],
    ["hone-plus-og", await plusShare()],
  ]) {
    const page = await browser.newPage({
      viewport: { width: 1200, height: 630 },
      reducedMotion: "reduce",
    });
    // Fonts and film come from the repository. Nothing else is fetched.
    const missing = [];
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === CANONICAL_ORIGIN && url.pathname === "/")
        return route.fulfill({ contentType: "text/html", body: html });
      const path = join(root, "public", url.pathname);
      if (
        url.origin === CANONICAL_ORIGIN &&
        /^\/(?:fonts\/[\w-]+\.woff2|hone\/[\w-]+\.webp)$/.test(url.pathname) &&
        existsSync(path)
      )
        return route.fulfill({ path });
      missing.push(url.href);
      return route.abort();
    });
    await page.goto(CANONICAL_ORIGIN);
    await page.evaluate(() => document.fonts.ready);
    if (missing.length) throw new Error(`Missing art: ${missing.join(", ")}`);
    await page.screenshot({ path: join(root, `public/brand/${name}.png`) });
    await page.close();
  }
} finally {
  await browser.close();
}
