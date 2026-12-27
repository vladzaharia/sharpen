import assert from "node:assert/strict";
import {
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  sharpeningPayload,
} from "./fixture.mjs";
import { sample } from "./mobile-trip.mjs";

// Every address that opens something on the calendar, each loaded cold.
const rows = ".calendar-schedule [data-job]:not([data-job=nothing])";
const only = (word) => async (page) => {
  const ice = await page.locator(`${rows}[data-job^="ice-"]`).allTextContents();
  assert(ice.length, "no ice listed");
  assert.deepEqual(
    ice.filter((text) => !text.includes(word)),
    [],
  );
};
/** The named row is open and its head is on the screen with nothing over it. */
const opens = (key) => async (page) => {
  await page
    .locator(`[data-job="${key}"] .ui-strip__press[aria-expanded="true"]`)
    .waitFor();
  await page.waitForFunction((key) => {
    const head = document.querySelector(`[data-job="${key}"] .ui-strip__press`);
    const box = head.getBoundingClientRect();
    const over = document.elementFromPoint(
      box.left + 40,
      box.top + box.height / 2,
    );
    return box.top > -2 && box.bottom <= innerHeight && head.contains(over);
  }, key);
};

const links = [
  ["&iceTime=drop-in-2026-12-11&mode=all", opens("ice-drop-in-2026-12-11")],
  [
    "&day=2026-12-12&iceTime=stick-puck-2026-12-12",
    opens("ice-stick-puck-2026-12-12"),
  ],
  ["&day=2026-12-13&replyGame=g-2026-12-13", opens("game-g-2026-12-13")],
  ["&day=2026-12-12&replyEvent=ev-answered", opens("event-ev-answered")],
  [
    "&day=2026-12-17&mode=all",
    (page) => page.locator('[data-job="game-g-2026-12-17"]').waitFor(),
  ],
  [
    "&view=month&mode=all",
    (page) =>
      page
        .locator('.calendar-schedule button[data-day="2026-12-31"]')
        .waitFor(),
  ],
  ["&day=2026-12-11&mode=all&types=drop-in", only("Drop-in")],
  ["&day=2026-12-11&mode=all&rinks=r1", only("Kraken")],
  [
    "&kit=bag",
    (page) =>
      page.getByRole("heading", { name: "Pack my bag" }).first().waitFor(),
  ],
  [
    "&preference=ice",
    async (page) =>
      assert(await page.getByRole("radio", { name: "Find ice" }).isChecked()),
  ],
];

export default async function deepLinks({ browser, origin }) {
  const red = [];
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ])
    for (const [search, check] of links) {
      const context = await browser.newContext({
        viewport: { width, height },
      });
      const page = await context.newPage();
      await mockPlayer(page, origin, {
        today: "2026-12-10",
        scheduleNow: true,
        events: true,
        sharpening: sharpeningPayload(PINNED_NOW),
      });
      // Find ice is offered to a reader whose phone can plan the way there.
      await page.route(`${origin}/api/player/device**`, (route) =>
        route.fulfill({ json: sample(PINNED_NOW) }),
      );
      page.setDefaultTimeout(8000);
      try {
        await page.goto(playerUrl(origin, "/schedule") + search, {
          waitUntil: "domcontentloaded",
        });
        if (!search.includes("kit="))
          await page
            .locator(".calendar-schedule :is([data-job], [data-day])")
            // A week that folds for the open day keeps its rows, unseen.
            .filter({ visible: true })
            .first()
            .waitFor();
        await page.waitForLoadState("networkidle");
        await check(page);
      } catch (error) {
        red.push(`${width} ${search}: ${error.message.split("\n")[0]}`);
      }
      await context.close();
    }
  assert.deepEqual(red, []);
}
