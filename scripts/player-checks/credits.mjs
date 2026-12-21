import { fixtureMedia } from "../browser-media.mjs";
import { checkUsage } from "../credit-checks.mjs";
import { mockPlayer, playerUrl } from "./fixture.mjs";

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
      await checkUsage(page, true, `${output}/player-credits-${width}`);
    } finally {
      await page.context().close();
    }
  }
}
