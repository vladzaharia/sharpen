import assert from "node:assert/strict";
import {
  iceSession,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  sharpeningPayload,
} from "./fixture.mjs";
import { sample } from "./mobile-trip.mjs";

// What was chosen is in view: by position, after the move has ended.

const LAST = 12;
/** Twelve like sessions of tomorrow, a quarter of an hour apart. */
const sessions = Array.from({ length: LAST }, (_, at) =>
  iceSession(PINNED_NOW, {
    key: `late-${at + 1}`,
    kind: "stick-puck",
    kindName: "Stick and Puck",
    title: "Stick and Puck · Iceplex",
    startsAt: PINNED_NOW + 86400 - 10800 + at * 900,
    endsAt: PINNED_NOW + 86400 - 7200 + at * 900,
  }),
);
const last = sessions.at(-1);
const address =
  "&day=2026-12-11&view=agenda&mode=all&types=stick-puck&rinks=r1";

/** The open line stands under what lies over the page, and on the screen. */
const stands = (page) =>
  page.waitForFunction(() => {
    const open = document.querySelector(
      '.ui-stack button[aria-expanded="true"]',
    );
    if (!open) return false;
    const box = open.getBoundingClientRect();
    const over = document.elementFromPoint(
      box.left + 40,
      box.top + box.height / 2,
    );
    return box.top >= 0 && box.bottom <= innerHeight && open.contains(over);
  });

/** Nothing moves any more: no animation runs and the page stands still. */
const still = (page) =>
  page.evaluate(async () => {
    const frame = () => new Promise(requestAnimationFrame);
    for (let same = 0, at = -1; same < 10; ) {
      await frame();
      const moving = document
        .getAnimations()
        .some(
          (one) =>
            one.playState === "running" &&
            one.effect?.getComputedTiming().iterations !== Infinity,
        );
      const now = scrollY;
      same = !moving && now === at ? same + 1 : 0;
      at = now;
    }
  });

const top = (locator) =>
  locator.evaluate((one) => one.getBoundingClientRect().top);

export default async function inView({ browser, origin, output }) {
  for (const [width, height, reducedMotion] of [
    [390, 844, "no-preference"],
    [1440, 900, "no-preference"],
    [390, 844, "reduce"],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      reducedMotion,
    });
    const page = await context.newPage();
    await mockPlayer(page, origin, {
      empty: true,
      today: "2026-12-10",
      scheduleNow: true,
      iceSessions: sessions,
      availableIce: [last],
      sharpening: sharpeningPayload(PINNED_NOW),
    });
    await page.route(`${origin}/api/player/device**`, (route) =>
      route.fulfill({ json: sample(PINNED_NOW) }),
    );
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));

    // From Next to the last of the twelve.
    await page.goto(playerUrl(origin), { waitUntil: "domcontentloaded" });
    const link = page.getByRole("link", { name: /Stick and Puck/ });
    const details = page.getByRole("button", { name: /Coming up|Details/ });
    await link.or(details).first().waitFor();
    if (!(await link.isVisible())) await details.first().click();
    await link.click();
    await stands(page);
    await still(page);
    await stands(page);
    assert.match(page.url(), /iceTime=late-12/);
    if (reducedMotion !== "reduce")
      await page.screenshot({ path: `${output}/in-view-next-${width}.png` });

    // A press on a row under the open one keeps it under the finger.
    const rows = page.locator(".ui-stack button[aria-expanded]");
    await page.goto(
      `${playerUrl(origin, "/schedule")}${address}&iceTime=late-3`,
      { waitUntil: "domcontentloaded" },
    );
    await stands(page);
    await still(page);
    const under = rows.filter({ hasText: /./ }).nth(3);
    await under.evaluate((one) => one.scrollIntoView({ block: "center" }));
    await still(page);
    const before = await top(under);
    const scrolled = await page.evaluate(() => scrollY);
    const id = await under.getAttribute("id");
    await under.click();
    const pressed = page.locator(`[id="${id}"][aria-expanded="true"]`);
    await pressed.waitFor();
    await still(page);
    const after = await top(pressed);
    const room = await page.evaluate(() => scrollY);
    // As far as the page reaches: it cannot scroll above its head.
    assert(
      Math.abs(after - before) < 2 || room === 0,
      `moved ${after - before} at ${width}, scrolled ${scrolled} to ${room}`,
    );

    // A session that is gone: the day, and one line.
    await page.goto(
      `${playerUrl(origin, "/schedule")}${address}&iceTime=late-99`,
      { waitUntil: "domcontentloaded" },
    );
    await page.getByText("That session is no longer listed").waitFor();

    // On the board, to the latest one; then a press on a row under it.
    await page.goto(
      `${playerUrl(origin, "/schedule")}&mode=all&preference=ice`,
      { waitUntil: "domcontentloaded" },
    );
    const late = page
      .getByRole("group", { name: "Ice by day" })
      .or(page.getByRole("region", { name: "Ice by day" }))
      .getByRole("button", { name: /Stick and Puck.*11:45/ });
    await late.first().waitFor();
    await late.first().click();
    await stands(page);
    await still(page);
    await stands(page);
    if (width === 390 && reducedMotion !== "reduce")
      await page.screenshot({ path: `${output}/in-view-board-${width}.png` });

    assert.deepEqual(errors, []);
    await context.close();
  }
}
