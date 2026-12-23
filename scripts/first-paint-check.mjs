// The first frame is on the screen before any script is in. The page's module scripts are held until
// the browser has painted; Safari paints nothing until then unless a picture stands in the frame.

import { chromium, webkit } from "./browsers.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const pages = [
  "/apps/player",
  "/apps/gameday",
  "/apps/sharpening",
  "/dashboard",
  "/apps?from=app",
];

for (const engine of [webkit, chromium]) {
  const browser = await engine.launch();
  await Promise.all(
    pages.flatMap((path) =>
      [390, 1440].map(async (width) => {
        const page = await browser.newPage({
          viewport: { width, height: 844 },
        });
        const painted = Promise.withResolvers();
        let held = 0;
        await page.route("**/*", async (route) => {
          if (
            route.request().resourceType() === "script" &&
            !route.request().url().endsWith("/asset-guard.js")
          ) {
            held += 1;
            await painted.promise;
          }
          await route.continue().catch(() => {});
        });
        await page.goto(origin + path, { waitUntil: "commit" });
        await page.waitForFunction(
          () =>
            document.querySelector(".first-frame")?.checkVisibility() &&
            performance.getEntriesByName("first-contentful-paint").length,
          null,
          { polling: 50 },
        );
        if (!held) throw new Error(`${path}: no script was held`);
        painted.resolve();
        await page.close();
      }),
    ),
  );
  await browser.close();
  console.log(
    `${engine.name()}: ${pages.length} apps paint before their scripts`,
  );
}
