import assert from "node:assert/strict";
import { fixtureMedia } from "./browser-media.mjs";
import { chromium } from "./browsers.mjs";
import { mockPlayer, playerUrl } from "./player-checks/fixture.mjs";
import { tally } from "./tally.mjs";

// The one check that wears a holiday on purpose, on days it names itself. Every
// other check finds every holiday turned off (`browsers.mjs`).
const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const first = Date.parse("2027-06-01T19:00:00Z");
const middle = Date.parse("2027-06-15T19:00:00Z");

const browser = await chromium.launch();
const parts = tally();

/** Stride's Next on a day, in a browser that has said nothing about a holiday. */
async function open(time, { told = false, width = 390, ...settings } = {}) {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
    timezoneId: "America/Los_Angeles",
    ...settings,
  });
  if (!told) await context.clearCookies({ name: "sharpen_holiday" });
  await context.clock.install({ time });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await fixtureMedia(page);
  await mockPlayer(page, origin, { scenario: "day", now: time / 1000 });
  await page.goto(playerUrl(origin), { waitUntil: "domcontentloaded" });
  await page.getByRole("main").getByRole("heading").first().waitFor();
  return { context, page, errors };
}
const dress = (page) =>
  page.evaluate(() => {
    const { worn, thDay } = document.documentElement.dataset;
    return { worn, day: thDay };
  });

try {
  await parts.run("a holiday turned off stays off", async () => {
    const { context, page } = await open(first, { told: true });
    assert.deepEqual(await dress(page), { worn: undefined, day: undefined });
    assert.equal(await page.getByText("Pride, all June").count(), 0);
    await context.close();
  });

  await parts.run("a holiday comes on, says so once and goes", async () => {
    const { context, page, errors } = await open(first);
    assert.deepEqual(await dress(page), { worn: "pride", day: "first" });
    await page.getByText("Pride, all June").waitFor();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("main").getByRole("heading").first().waitFor();
    assert.deepEqual(await dress(page), { worn: "pride", day: "first" });
    assert.equal(await page.getByText("Pride, all June").count(), 0);
    await context.clearCookies({ name: "sharpen_holiday" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Undo" }).click();
    await page.waitForFunction(() => !document.documentElement.dataset.worn);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("main").getByRole("heading").first().waitFor();
    assert.deepEqual(await dress(page), { worn: undefined, day: undefined });
    assert.deepEqual(errors, []);
    await context.close();
  });

  await parts.run("only its edges are days of their own", async () => {
    const { context, page } = await open(middle);
    assert.deepEqual(await dress(page), { worn: "pride", day: undefined });
    await context.close();
  });
} finally {
  await browser.close();
}
parts.end();
