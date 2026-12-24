import assert from "node:assert/strict";
import { mockPlayer, playerUrl } from "./fixture.mjs";

// The week board is one Tab stop with arrow keys, and a focus whose row leaves the list goes back
// to a day of it.

/** What holds the focus: its day, or its plate's name. */
const focused = (page) =>
  page.evaluate(() => {
    const on = document.activeElement;
    return {
      day: on?.getAttribute("data-day") ?? null,
      board: !!on?.closest(".calendar-week-board"),
      name: on?.getAttribute("aria-label") ?? on?.textContent,
    };
  });

export default async function check({ browser, origin }) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  try {
    await mockPlayer(page, origin, { today: "2026-12-10", scheduleNow: true });
    await page.goto(`${playerUrl(origin, "/schedule")}&mode=all`);
    const board = page.locator(".calendar-week-board__full");
    await board.locator(".calendar-week-board__mark, i").first().waitFor();
    assert.equal(
      await board.locator('button:not([role])[tabindex="0"]').count(),
      1,
      "the board is one Tab stop",
    );
    await board.locator('button[tabindex="0"]').focus();
    const first = await focused(page);
    await page.keyboard.press("ArrowDown");
    const below = await focused(page);
    assert.ok(below.board && below.day !== first.day, "down goes a day on");
    await page.keyboard.press("ArrowUp");
    assert.equal((await focused(page)).day, first.day, "up comes back");
    const row = board.locator(".calendar-week-board__day", {
      has: page.locator(".calendar-week-board__mark"),
    });
    const date = row.first().locator(".calendar-week-board__date");
    const own = await date.getAttribute("data-day");
    await date.focus();
    await page.keyboard.press("ArrowRight");
    assert.equal((await focused(page)).day, null, "right goes to a plate");
    // A row that held the focus and leaves the list hands it to a day.
    await page.keyboard.press("Enter");
    const line = page.locator('.ui-stack button[aria-expanded="true"]');
    await line.waitFor();
    await line.focus();
    const opened = (await focused(page)).name;
    // Another day is chosen under the focus, so its row goes.
    const other = await page.evaluate((day) => {
      const date = [
        ...document.querySelectorAll(".calendar-week-board__date"),
      ].find((d) => d.getAttribute("data-day") !== day);
      date.click();
      return date.getAttribute("data-day");
    }, own);
    await page.waitForFunction(
      (day) => document.activeElement?.getAttribute("data-day") === day,
      other,
      { timeout: 10_000 },
    );
    assert.notEqual((await focused(page)).name, opened);
  } finally {
    await page.context().close();
  }
}
