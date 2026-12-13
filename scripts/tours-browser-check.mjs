import { mkdir, readdir } from "node:fs/promises";
import { chromium } from "playwright";

const files = await readdir(new URL("./tours/", import.meta.url));
const products = files
  .filter((name) => /^(stride|grind|office|rally)\.mjs$/.test(name))
  .sort();

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-tours";
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
try {
  for (const file of products) {
    const product = file.slice(0, -4);
    const check = (await import(`./tours/${file}`))[product];
    for (const [width, height, scale = 100] of [
      [390, 844],
      [820, 1180],
      [1440, 900],
      [320, 568, 200],
    ]) {
      await check({ browser, origin, output, width, height, scale });
      console.log(`${product} tours passed at ${width}`);
    }
  }
} finally {
  await browser.close();
}
