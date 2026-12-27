// A side area that comes in with motion is seen at the end of it. The other checks ask for less
// motion, so none of them meets its entrance.
import assert from "node:assert/strict";
import { chromium, webkit } from "./browsers.mjs";
import * as harness from "./gameday-harness.mjs";
import { pages } from "./no-flash-pages.mjs";
import { tally } from "./tally.mjs";

const NAMES = ["office schedule", "office channels", "stride calendar"];
const parts = tally();
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch();
  // The harness opens Rally in its own browser: here every page comes from this one.
  harness.browser.newContext = (options) => browser.newContext(options);
  for (const name of NAMES)
    await parts.run(`${engine.name()}, ${name}`, async () => {
      const entry = pages.find((page) => page.name === name);
      const page = await entry.open({ ...harness, browser });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.goto(entry.url);
      // The sample pages hold their clock still.
      await page.clock.resume().catch(() => {});
      const side = page.locator(".shell-shell__side");
      await side.locator(":scope > *").first().waitFor({ state: "attached" });
      const seen = await side.evaluate(async (element) => {
        const frame = () => new Promise(requestAnimationFrame);
        // The entrance begins with the commit that gives the side its place.
        for (let still = 0; still < 5; still++) {
          await frame();
          const running = element
            .getAnimations()
            .filter(({ playState }) => playState === "running");
          if (!running.length) continue;
          still = -1;
          await Promise.allSettled(running.map(({ finished }) => finished));
        }
        const { left, right } = element.getBoundingClientRect();
        return {
          opacity: getComputedStyle(element).opacity,
          inside: left < innerWidth && Math.round(right) <= innerWidth,
        };
      });
      assert.deepEqual(seen, { opacity: "1", inside: true });
      await page.context().close();
    });
  await browser.close();
}
await harness.browser.close();
parts.end();
console.log("Side areas are seen after their entrance.");
