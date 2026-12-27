// The first frame is on the screen before any script is in. The page's module scripts are held until
// the browser has painted; Safari paints nothing until then unless a picture stands in the frame.

import { chromium, webkit } from "./browsers.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
/** Each page and the name that its banner paints, if it has one. */
const pages = [
  ["/apps/player", "Next"],
  ["/apps/gameday", "Next"],
  ["/apps/sharpening", "Tonight’s session"],
  ["/dashboard", "This week"],
  ["/apps?from=app"],
];

for (const engine of [webkit, chromium]) {
  const browser = await engine.launch();
  await Promise.all(
    pages.flatMap(([path, name]) =>
      [390, 1440].map(async (width) => {
        const page = await browser.newPage({
          viewport: { width, height: 844 },
        });
        const painted = Promise.withResolvers();
        let held = 0;
        await page.route("**/*", async (route) => {
          if (
            route.request().resourceType() === "script" &&
            !/\/(asset-guard|text-size)\.js$/.test(route.request().url())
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
        const banner = page.locator(".first-frame .pending--page");
        const sweater = page.locator(".first-frame__sweater");
        // My apps has its sweater instead of a banner.
        if (name === undefined) {
          if (!(await sweater.isVisible()) || (await banner.isVisible()))
            throw new Error(`${path}: painted without its sweater`);
        } else {
          const said = await banner.locator(".pending__name").textContent();
          if (said !== name || (await sweater.isVisible()))
            throw new Error(`${path}: painted ${said}, expected ${name}`);
        }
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
