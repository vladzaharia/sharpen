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
    // A browser that scrolls by whole pixels leaves a head half a pixel over.
    return box.top > -2 && box.bottom <= innerHeight && open.contains(over);
  });

/** Nothing moves any more: no animation runs and neither the page nor the open
 * line changes its place, whatever scrolls it. */
const still = (page) =>
  page.evaluate(async () => {
    const frame = () => new Promise(requestAnimationFrame);
    for (let same = 0, at = ""; same < 20; ) {
      await frame();
      const moving = document
        .getAnimations()
        .some(
          (one) =>
            one.playState === "running" &&
            one.effect?.getComputedTiming().iterations !== Infinity,
        );
      const open = document.querySelector(
        '.ui-stack button[aria-expanded="true"]',
      );
      const now = `${scrollY} ${document.querySelector(".shell-shell__main")?.scrollTop} ${open?.getBoundingClientRect().top}`;
      same = !moving && now === at ? same + 1 : 0;
      at = now;
    }
  });

/** How far down the reader is: from 1100 px the main area scrolls, not the
 * window. */
const place = (page) =>
  page.evaluate(
    () => scrollY + document.querySelector(".shell-shell__main").scrollTop,
  );

/** A card that fits between what lies over the page is seen whole, with all its
 * buttons. A taller one shows its head first. */
const whole = async (page, where) => {
  // The list may move only once its last feed is in: look again until it has.
  for (let look = 1; ; look++) {
    await still(page);
    const seen = await measure(page);
    const all = seen.fits
      ? seen.head > -2 && seen.under < 2 && !seen.hidden.length
      : Math.abs(seen.head) < 2;
    if (all) return;
    assert(look < 30, `${where}: ${JSON.stringify(seen)}`);
  }
};

const measure = (page) =>
  page.evaluate(() => {
    const card = document
      .querySelector('.ui-stack button[aria-expanded="true"]')
      .closest(".ui-stack__block");
    const head = card.querySelector(".ui-strip");
    let up = card.parentElement;
    while (
      up !== document.body &&
      !/auto|scroll/.test(getComputedStyle(up).overflowY)
    )
      up = up.parentElement;
    const box =
      up === document.body
        ? { top: 0, bottom: innerHeight }
        : up.getBoundingClientRect();
    // Over the page: nothing at the top, the bar of places at the foot.
    const bottom =
      box.bottom - Number.parseFloat(getComputedStyle(head).scrollMarginBottom);
    const rect = card.getBoundingClientRect();
    return {
      fits: rect.height <= bottom - box.top + 1,
      head: head.getBoundingClientRect().top - box.top,
      under: rect.bottom - bottom,
      // By the middle of each: the edges of the cards are cut at a slant.
      hidden: [...card.querySelectorAll("a[href], button")]
        .filter((one) => {
          const { left, top, width, height } = one.getBoundingClientRect();
          return (
            width &&
            !one.contains(
              document.elementFromPoint(left + width / 2, top + height / 2),
            )
          );
        })
        .map((one) => one.textContent.trim()),
    };
  });

async function mock(page, origin, over) {
  await mockPlayer(page, origin, {
    empty: true,
    today: "2026-12-10",
    scheduleNow: true,
    iceSessions: sessions,
    availableIce: [last],
    sharpening: sharpeningPayload(PINNED_NOW),
    ...over,
  });
  await page.route(`${origin}/api/player/device**`, (route) =>
    route.fulfill({ json: sample(PINNED_NOW) }),
  );
}

const top = (element) =>
  element.evaluate((one) => one.getBoundingClientRect().top);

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
    await mock(page, origin);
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
    await whole(page, `from Next at ${width}x${height}`);
    if (reducedMotion !== "reduce")
      await page.screenshot({ path: `${output}/in-view-next-${width}.png` });

    // A press on a row under the open one: what stands above keeps its place,
    // unless the new one needs the room to be seen whole.
    const rows = page.locator(".ui-stack button[aria-expanded]");
    await page.goto(
      `${playerUrl(origin, "/schedule")}${address}&iceTime=late-3`,
      { waitUntil: "domcontentloaded" },
    );
    await stands(page);
    await still(page);
    const above = await rows.nth(1).elementHandle();
    const id = await rows.nth(3).getAttribute("id");
    // Read at the press itself: an engine first scrolls what it is about to
    // press to where it likes, which is not the page's own move.
    await above.evaluate((one) =>
      addEventListener(
        "pointerdown",
        () => (window.stoodAt = one.getBoundingClientRect().top),
        { capture: true, once: true },
      ),
    );
    await rows.nth(3).click();
    await page.locator(`[id="${id}"][aria-expanded="true"]`).waitFor();
    await still(page);
    const moved =
      (await top(above)) - (await page.evaluate(() => window.stoodAt));
    const { fits, under } = await measure(page);
    assert(
      Math.abs(moved) < 2 || (moved < 0 && (!fits || Math.abs(under) < 2)),
      `above moved ${moved} at ${width}, ends ${under}`,
    );
    await whole(page, `pressed at ${width}x${height}`);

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
      .getByRole("region", { name: "Week" })
      .getByRole("button", { name: /Stick and Puck.*11:45/ });
    await late.first().waitFor();
    // Nobody has chosen: the heading and the board stay where they are.
    await page.waitForLoadState("networkidle");
    await still(page);
    assert.equal(await place(page), 0, `arrived at ${width}`);
    await late.first().click();
    await stands(page);
    await still(page);
    await stands(page);
    if (width === 390 && reducedMotion !== "reduce")
      await page.screenshot({ path: `${output}/in-view-board-${width}.png` });

    assert.deepEqual(errors, []);
    await context.close();
  }

  // A reader who moves while the rows load stays there, and an animation that
  // is paused does not hold the list up.
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    const context = await browser.newContext({ viewport: { width, height } });
    const link = `${playerUrl(origin, "/schedule")}${address}&iceTime=late-12`;

    const moved = await context.newPage();
    await mock(moved, origin);
    const asked = Promise.withResolvers();
    const answer = Promise.withResolvers();
    await moved.route(`${origin}/api/player/ice**`, async (route) => {
      asked.resolve();
      await answer.promise;
      await route.fallback();
    });
    await moved.goto(link, { waitUntil: "domcontentloaded" });
    await asked.promise;
    await moved.mouse.move(width / 2, height / 2);
    await moved.mouse.wheel(0, 120);
    await still(moved);
    const stood = await place(moved);
    answer.resolve();
    await moved
      .locator('.ui-stack button[aria-expanded="true"]')
      .waitFor({ state: "attached" });
    await moved.waitForLoadState("networkidle");
    await still(moved);
    assert.equal(await place(moved), stood, `pulled back at ${width}`);

    const held = await context.newPage();
    await mock(held, origin);
    await held.addInitScript(() => {
      new MutationObserver((_, seen) => {
        const stack = document.querySelector(".ui-stack");
        if (!stack) return;
        seen.disconnect();
        stack.animate({ opacity: [1, 0.99] }, 1000).pause();
      }).observe(document, { childList: true, subtree: true });
    });
    await held.goto(link, { waitUntil: "domcontentloaded" });
    await stands(held);
    await whole(held, `behind a paused one at ${width}`);
    await context.close();
  }

  // A press above the open one, then on the first; and on a screen that the
  // open card does not fit on, where its head stands at the top.
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
    [390, 420],
  ]) {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    await mock(page, origin);
    await page.goto(
      `${playerUrl(origin, "/schedule")}${address}&iceTime=late-6`,
      { waitUntil: "domcontentloaded" },
    );
    await stands(page);
    await still(page);
    const rows = page.locator(".ui-stack button[aria-expanded]");
    for (const [at, name] of [
      [2, "above the open one"],
      [0, "the first"],
      [8, "below the open one"],
    ]) {
      const id = await rows.nth(at).getAttribute("id");
      // Seen first, as a reader has it: a row far down is measured by guess
      // until it is near, and moves from under a press aimed before that.
      await rows
        .nth(at)
        .evaluate((one) => one.scrollIntoView({ block: "nearest" }));
      await still(page);
      await rows.nth(at).click();
      await page.locator(`[id="${id}"][aria-expanded="true"]`).waitFor();
      await still(page);
      await stands(page);
      await whole(page, `${name} at ${width}x${height}`);
    }
    if (height < 500)
      assert.equal((await measure(page)).fits, false, "the card is too short");
    await context.close();
  }

  // One press is one scroll at most: what grows while the move runs does not
  // scroll the page a second time. With scroll anchoring none may be needed.
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    await mock(page, origin);
    await page.goto(
      `${playerUrl(origin, "/schedule")}${address}&iceTime=late-6`,
      { waitUntil: "domcontentloaded" },
    );
    await stands(page);
    await still(page);
    const rows = page.locator(".ui-stack button[aria-expanded]");
    // From the foot of the screen, so that the press has to scroll.
    await rows.nth(8).evaluate((row) => row.scrollIntoView({ block: "end" }));
    await still(page);
    const places = await rows.nth(8).evaluate(async (row) => {
      const main = document.querySelector(".shell-shell__main");
      const seen = [];
      const note = () => seen.push(scrollY + main.scrollTop);
      document.addEventListener("scroll", note, true);
      const frame = () => new Promise(requestAnimationFrame);
      row.click();
      await frame();
      await frame();
      const card = row.closest(".ui-stack__block");
      const running = document
        .getAnimations()
        .some((one) => one.playState === "running");
      // As tall as the screen, while the move still runs: its end is then past
      // the foot, wherever the card stands.
      card.style.paddingBottom = `${innerHeight - card.offsetHeight}px`;
      for (let at = 0; at < 120; at++) await frame();
      card.style.removeProperty("padding-bottom");
      document.removeEventListener("scroll", note, true);
      return { running, seen };
    });
    assert(places.running, `no move to grow in at ${width}`);
    assert(places.seen.length <= 1, `scrolls at ${width}: ${places.seen}`);
    await whole(page, `after one press at ${width}`);
    await context.close();
  }

  // A link without a mode shows its session among one's own plans, and a
  // session that a filter leaves out is still listed.
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await mock(page, origin, {
    iceSessions: [
      { ...sessions[0], mine: true },
      ...sessions.slice(1),
      iceSession(PINNED_NOW, {
        key: "other",
        title: "Drop-in · Iceplex",
        startsAt: last.startsAt,
        endsAt: last.endsAt,
      }),
    ],
  });
  const plans = `${playerUrl(origin, "/schedule")}&day=2026-12-11&view=agenda`;
  const gone = page.getByText("That session is no longer listed");
  // With no types or rinks asked for, the list is what is mine.
  await page.goto(`${plans}&iceTime=late-3`, {
    waitUntil: "domcontentloaded",
  });
  await stands(page);
  await still(page);
  assert.equal(await gone.count(), 0);
  await page.goto(`${plans}&rinks=r1&mode=all&types=drop-in&iceTime=late-3`, {
    waitUntil: "domcontentloaded",
  });
  await page.locator(".ui-stack button[aria-expanded]").first().waitFor();
  await still(page);
  assert.equal(await gone.count(), 0);
  await context.close();
  // The first, a middle and the last of the list, on every size of screen.
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [820, 1180],
    [390, 844],
    [390, 667],
    // So short that the card fits only without the room above it.
    [390, 600],
  ]) {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    await mock(page, origin);
    // One tab after another: the place left at one session is not the next one's.
    for (const at of [1, 6, LAST]) {
      await page.goto(
        `${playerUrl(origin, "/schedule")}${address}&iceTime=late-${at}`,
        { waitUntil: "domcontentloaded" },
      );
      await stands(page);
      await still(page);
      await whole(page, `session ${at} at ${width}x${height}`);
    }
    await context.close();
  }
}
