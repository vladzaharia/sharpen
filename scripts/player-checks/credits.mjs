import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { checkUsage } from "../credit-checks.mjs";
import {
  meFields,
  mockPlayer,
  playerUrl,
  setTextScale,
  teams,
} from "./fixture.mjs";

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
      await mockPlayer(page, origin, {
        meFields: {
          teams: meFields(0).teams.map((team) =>
            team.id === teams[0].id ? { ...team, hone: "plus" } : team,
          ),
        },
      });
      await page.goto(
        `${playerUrl(origin, "/settings")}&team=t1&tab=extra-usage`,
      );
      if (width === 320) {
        const key = page.locator(".hone-credits__key");
        await key.waitFor();
        await setTextScale(page, 200);
        await page.evaluate(() => document.fonts.ready);
        await key.scrollIntoViewIfNeeded();
        const rows = await key
          .locator("li")
          .evaluateAll((items) =>
            items.map((row) => row.getBoundingClientRect().right),
          );
        assert.equal(rows.length, 4);
        assert.ok(rows.every((right) => right <= width));
        await page.screenshot({
          path: `${output}/player-credits-large-${width}.png`,
        });
        await setTextScale(page, null);
        await page.evaluate(() => scrollTo(0, 0));
      }
      await checkUsage(page, true, `${output}/player-credits-${width}`);
    } finally {
      await page.context().close();
    }
  }
}
