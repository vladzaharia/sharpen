import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

// Every Player page check in scripts/player-checks, against the preview with the fixture-mocked API.
// SHARPEN_PREVIEW_URL picks the preview; screenshots land in SHARPEN_SCREENSHOTS.
const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-player";
await fs.mkdir(output, { recursive: true });

const folder = new URL("./player-checks/", import.meta.url);
const names = (await fs.readdir(fileURLToPath(folder)))
  .filter((name) => name.endsWith(".mjs") && name !== "fixture.mjs")
  .sort();

const browser = await chromium.launch();
try {
  for (const name of names) {
    const check = (await import(new URL(name, folder).href)).default;
    await check({ browser, origin, output });
    console.log(`player ${name.replace(/\.mjs$/, "")}: ok`);
  }
} finally {
  await browser.close();
}
