import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { checkUsage } from "../credit-checks.mjs";
import {
  guildId,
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
      await checkUsage(
        page,
        true,
        `${output}/player-credits-${width}`,
        teams[0].name,
      );
      if (width === 390) await keyboardReturns(page, origin);
    } finally {
      await page.context().close();
    }
  }
}

/** The keyboard goes into the confirmation and comes back to what opened it.
 * @param {import("playwright").Page} page @param {string} origin */
async function keyboardReturns(page, origin) {
  const startsAt = Math.floor(Date.now() / 1000) + 2 * 86400;
  const session = {
    id: "a".repeat(32),
    kind: "stick-puck",
    venue: "Lakeside Arena",
    surface: "Rink 1",
    startsAt,
    endsAt: startsAt + 3000,
    going: false,
    requestable: true,
  };
  await page.route(
    (url) => url.pathname === "/api/player/hone",
    (route) =>
      route.fulfill({
        json: {
          team: "t1",
          name: teams[0].name,
          guildId,
          csrf: "csrf",
          now: startsAt,
          hone: true,
          plus: true,
          next: null,
          last: null,
          reviews: [],
          practice: {
            revision: 0,
            plan: null,
            roster: [],
            favorites: [],
            priorities: [],
            log: [],
            shared: [],
          },
        },
      }),
  );
  await page.route(
    (url) => url.pathname === "/api/player/hone/ice",
    (route) => {
      const sent = route.request().postDataJSON();
      return route.fulfill({
        json: sent
          ? {
              teamId: "t1",
              sessionId: sent.sessionId,
              id: sent.id,
              confirmation: "20000000-0000-4000-8000-000000000001",
              credits: 6,
              payer: "player",
              clips: 12,
              minutes: 50,
              duplicate: false,
            }
          : { teamId: "t1", events: [session], csrf: "csrf", guildId: "1" },
      });
    },
  );
  await page.reload();
  const ticket = page.locator(".hone-credits__ticket").first();
  await ticket.focus();
  await page.keyboard.press("Enter");
  // The side may be a sheet itself: the one that asks holds the price.
  const dialog = page
    .getByRole("dialog")
    .filter({ has: page.locator(".hone-cost-sheet") })
    .last();
  await dialog.waitFor();
  // The confirmation stands a moment before it takes the keyboard.
  await page
    .waitForFunction(() =>
      document.activeElement
        ?.closest('[role="dialog"]')
        ?.querySelector(".hone-cost-sheet"),
    )
    .catch(() => assert.fail("The keyboard goes into the confirmation"));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page
    .waitForFunction(() =>
      document.activeElement?.matches(".hone-credits__ticket"),
    )
    .catch(() => assert.fail("The keyboard comes back to the ticket"));
  await setTextScale(page, 200);
  await page.evaluate(() => document.fonts.ready);
  const broken = await page
    .locator(".hone-credits__name > b, .hone-credits__take > div > b")
    .evaluateAll((nodes) =>
      nodes.flatMap((node) => {
        const text = node.firstChild;
        if (!(text instanceof Text)) return [];
        return [...text.data.matchAll(/\S+/g)].flatMap((word) => {
          const range = document.createRange();
          range.setStart(text, word.index);
          range.setEnd(text, word.index + word[0].length);
          return range.getClientRects().length > 1 ? [word[0]] : [];
        });
      }),
    );
  assert.deepEqual(broken, [], "Large text breaks no word apart");
  await setTextScale(page, null);
}
