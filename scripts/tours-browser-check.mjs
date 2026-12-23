import { mkdir, readdir } from "node:fs/promises";
import { chromium, firefox, webkit } from "./browsers.mjs";

const files = await readdir(new URL("./tours/", import.meta.url));
const products = files
  .filter((name) => /^(stride|grind|office|rally)\.mjs$/.test(name))
  .sort();

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-tours";
await mkdir(output, { recursive: true });
// Run just the game filters on the real app routes, e.g. SHARPEN_BROWSER=firefox.
const filtersOnly = process.argv[2] === "filters";
// One product alone: rally, grind, office or stride.
const only = products.find((name) => name === `${process.argv[2]}.mjs`);
const engine = { chromium, firefox, webkit }[
  process.env.SHARPEN_BROWSER || "chromium"
];
const browser = await engine.launch();
try {
  for (const file of only ? [only] : products) {
    const product = file.slice(0, -4);
    if (filtersOnly && product !== "office" && product !== "rally") continue;
    const check = (await import(`./tours/${file}`))[product];
    for (const [width, height, scale = 100] of [
      [390, 844],
      [820, 1180],
      [1440, 900],
      [320, 568, 200],
    ]) {
      await check({
        browser,
        origin,
        output,
        width,
        height,
        scale,
        filtersOnly,
      });
      console.log(
        `${product} ${filtersOnly ? "filters" : "tours"} passed at ${width}`,
      );
    }
  }
} finally {
  await browser.close();
}
