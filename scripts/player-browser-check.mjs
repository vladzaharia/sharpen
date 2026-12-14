import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { PINNED_NOW } from "./player-checks/fixture.mjs";

// Every Player page check in scripts/player-checks, against the preview with the fixture-mocked API.
// SHARPEN_PREVIEW_URL picks the preview; screenshots land in SHARPEN_SCREENSHOTS.
const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-player";
await fs.mkdir(output, { recursive: true });

const folder = new URL("./player-checks/", import.meta.url);
const names = (await fs.readdir(fileURLToPath(folder)))
  .filter(
    (name) =>
      name.endsWith(".mjs") &&
      name !== "fixture.mjs" &&
      name.includes(process.argv[2] ?? ""),
  )
  .sort();
if (!names.length) throw new Error("No Player check files matched.");

const launched = await chromium.launch();
// Every context a check opens starts at the one pinned instant, so each check sees the same "now".
const browser = new Proxy(launched, {
  get(target, key) {
    if (key === "newContext")
      return async (...args) => {
        const context = await target.newContext(...args);
        await context.clock.install({ time: PINNED_NOW * 1000 });
        return context;
      };
    if (key === "newPage")
      return async (...args) => {
        const context = await browser.newContext(...args);
        return context.newPage();
      };
    const value = Reflect.get(target, key, target);
    return typeof value === "function" ? value.bind(target) : value;
  },
});
try {
  for (const name of names) {
    const check = (await import(new URL(name, folder).href)).default;
    await check({ browser, origin, output });
    console.log(`player ${name.replace(/\.mjs$/, "")}: ok`);
  }
} finally {
  await launched.close();
}
