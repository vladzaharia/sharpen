import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { mockPlayer, playerUrl, sharpeningPayload } from "./fixture.mjs";

// What a press opens in the calendar begins under the week that stays: the name
// and the time of the opened row are seen, and nothing lies over them.
const SIZES = [
  [1440, 900],
  [1280, 720],
  [820, 1180],
  [390, 844],
];
const ROWS = '.calendar-schedule__days [data-form="stripe"] .ui-strip';

/** What of the opened row is not on the screen, or has something over it. */
const hidden = () => {
  const row = document.querySelector(
    '.calendar-schedule__days [data-form="open"]',
  );
  const parts = {
    name: row.querySelector("h2"),
    time: row.querySelector(".ui-poster__line, time, .ui-clock"),
  };
  return Object.entries(parts).flatMap(([part, element]) => {
    if (!element) return [`${part} is missing`];
    const { left, top, width, height } = element.getBoundingClientRect();
    const at = document.elementFromPoint(left + width / 2, top + height / 2);
    // Words that take no pointer give their place to what holds them.
    return at && row.contains(at)
      ? []
      : [`${part} is covered at ${Math.round(top)}`];
  });
};

const still = (page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    let last = "";
    for (let same = 0, spent = 0; same < 10 && spent < 300; spent++) {
      await frame();
      const now = [...document.querySelectorAll(".ui-strip")]
        .map((strip) => Math.round(strip.getBoundingClientRect().top))
        .join();
      same = now === last ? same + 1 : 0;
      last = now;
    }
  });

export default async function check({ browser, origin }) {
  for (const [width, height] of SIZES) {
    const page = await browser.newPage({
      viewport: { width, height },
      reducedMotion: "reduce",
    });
    try {
      await fixtureMedia(page);
      const state = await mockPlayer(page, origin, {
        today: "2026-12-10",
        scheduleNow: true,
      });
      // What stands beside an ice time reads the skates.
      state.sharpening = sharpeningPayload(state.now);
      await page.goto(`${playerUrl(origin, "/schedule")}&mode=all`);
      await page.locator(ROWS).first().waitFor();
      const count = await page.locator(ROWS).count();
      for (let at = 0; at < count; at++) {
        await page.locator(ROWS).nth(at).getByRole("button").first().click();
        await page
          .locator('.calendar-schedule__days [data-form="open"]')
          .first()
          .waitFor({ timeout: 8000 })
          .catch(() => {
            throw new Error(`${width}x${height}, row ${at + 1} opened nothing`);
          });
        await still(page);
        assert.deepEqual(
          await page.evaluate(hidden),
          [],
          `${width}x${height}, row ${at + 1}`,
        );
        await page.goto(`${playerUrl(origin, "/schedule")}&mode=all`);
        await page.locator(ROWS).first().waitFor();
      }
    } finally {
      await page.context().close();
    }
  }
}
