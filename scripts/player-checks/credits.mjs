import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { checkUsage } from "../credit-checks.mjs";
import { mockPlayer, playerUrl, setTextScale } from "./fixture.mjs";

export default async function ({ browser, origin, output }) {
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [820, 1180],
    [1440, 900],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      reducedMotion: "reduce",
    });
    try {
      await fixtureMedia(page);
      await mockPlayer(page, origin);
      await page.goto(
        `${playerUrl(origin, "/settings")}&team=t1&tab=extra-usage`,
      );
      if (width === 320) {
        const counts = page.locator(".extra-usage .credit-counts");
        await counts.waitFor();
        await setTextScale(page, 200);
        await page.evaluate(() => document.fonts.ready);
        await counts.scrollIntoViewIfNeeded();
        const rows = await counts.locator("div").evaluateAll((items) =>
          items.map((row) => ({
            left: row.getBoundingClientRect().left,
            fits: row.scrollWidth <= row.clientWidth,
          })),
        );
        assert.equal(rows.length, 5);
        assert.ok(rows.every((row) => row.fits && row.left === rows[0].left));
        await page.screenshot({
          path: `${output}/player-credits-large-${width}.png`,
        });
        await setTextScale(page, null);
        await page.locator(".extra-usage").scrollIntoViewIfNeeded();
      }
      await checkUsage(page, true, `${output}/player-credits-${width}`);
    } finally {
      await page.context().close();
    }
  }
}
