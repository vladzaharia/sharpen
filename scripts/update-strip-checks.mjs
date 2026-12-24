// "Update by" in an app that will soon be too old: a strip of its own that covers nothing, on the tabs
// on a phone and at the foot of the menu from 48em, with a toast above it and never over it.
import assert from "node:assert/strict";
import { fixtureMedia } from "./browser-media.mjs";
import {
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  sharpeningPayload,
} from "./player-checks/fixture.mjs";

const APP =
  "Mozilla/5.0 SharpenBuild/1040 SharpenAuth/2 SharpenNative/1 iOS Stride";
/** Christmas Eve, when a holiday puts itself on and says "Holidays / Undo". */
const HOLIDAY = Date.UTC(2026, 11, 24, 20);

const box = async (locator) => {
  const found = await locator.boundingBox();
  assert.ok(found, `${locator} is drawn`);
  return { ...found, bottom: found.y + found.height };
};
const near = (a, b, what) =>
  assert.ok(Math.abs(a - b) <= 1, `${what}: ${a} is not ${b}`);
const above = (a, b, what) =>
  assert.ok(a <= b + 1, `${what}: ${a} is under ${b}`);

export async function checkUpdateStrip({ browser, origin, output, engine }) {
  for (const [name, width, height, holiday, large] of [
    ["phone", 390, 844, false],
    ["phone-holidays", 390, 844, true],
    ["phone-large", 390, 844, true, true],
    ["folded", 700, 800, false],
    ["tablet", 820, 1180, false],
    ["tablet-holidays", 820, 1180, true],
    ["desktop", 1440, 900, false],
    ["desktop-holidays", 1440, 900, true],
    ["desktop-large", 1440, 900, true, true],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      userAgent: APP,
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    // The checks' browsers have every holiday turned off; this case wears one.
    if (holiday) await context.clearCookies({ name: "sharpen_holiday" });
    const clock = holiday ? HOLIDAY : PINNED_NOW * 1000;
    await context.clock.setFixedTime(clock);
    const page = await context.newPage();
    await fixtureMedia(page);
    const state = await mockPlayer(page, origin, { now: clock / 1000 });
    state.sharpening ??= sharpeningPayload(state.now);
    await page.route(`${origin}/api/app-update`, (route) =>
      route.fulfill({
        json: { by: "2027-01-12", href: "https://example.com" },
      }),
    );
    await page.goto(playerUrl(origin, ""));
    // Set on the element: the page refuses a style sheet added from outside.
    if (large)
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
    const strip = page.locator(".shell-shell__update");
    await strip.getByText("Update by Jan 12").waitFor();
    await page.locator(".shell-shell__main h1").first().waitFor();
    const toast = page.locator(".toast-viewport .toast");
    if (holiday) await toast.first().waitFor();
    // As far down as the page and the menu go.
    await page.evaluate(() => {
      for (const element of [
        document.scrollingElement,
        ...document.querySelectorAll(
          ".shell-shell__main, .shell-everything__list",
        ),
      ])
        element.scrollTop = element.scrollHeight;
    });
    const at = await box(strip);
    near(at.width, await strip.evaluate((e) => e.offsetWidth), `${name} strip`);
    const buttons = await page
      .locator(".shell-shell__main :is(a, button):visible")
      .evaluateAll((found) =>
        found.map((e) => {
          const r = e.getBoundingClientRect();
          return { x: r.x, bottom: r.bottom };
        }),
      );
    if (width < 768) {
      if (width < 600) {
        const bar = await box(page.locator(".shell-bar"));
        near(at.bottom, bar.y, `${name}: the strip stands on the tabs`);
      } else near(at.bottom, height, `${name}: the strip is at the foot`);
      for (const button of buttons)
        above(button.bottom, at.y, `${name}: the page ends above the strip`);
    } else {
      near(at.x, 0, `${name}: the strip starts the menu column`);
      near(at.bottom, height, `${name}: the strip is at the foot`);
      const main = await box(page.locator(".shell-shell__main"));
      above(at.width, main.x, `${name}: the strip stays in the menu column`);
      const list = await box(page.locator(".shell-everything__list"));
      above(list.bottom, at.y, `${name}: the menu ends above the strip`);
    }
    if (holiday)
      above(
        (await box(toast.first())).bottom,
        at.y,
        `${name}: the toast stands above the strip`,
      );
    assert.equal(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
      true,
      `${name}: nothing is wider than the screen`,
    );
    await page.screenshot({
      path: `${output}/update-by-${engine}-${name}.png`,
    });
    await strip.getByRole("button", { name: "Dismiss" }).click();
    await strip.waitFor({ state: "detached" });
    assert.equal(
      await page.evaluate(() =>
        document.documentElement.style.getPropertyValue("--update-strip"),
      ),
      "",
      `${name}: the room goes with the strip`,
    );
    await context.close();
  }
}
