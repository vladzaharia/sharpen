import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { guildId, mockPlayer, playerUrl } from "./fixture.mjs";

// What opens beside a page leaves the page as it is: the same element, at the same place, and
// nothing of it read again.
const SIDES = ["profile", "settings/duties", "credits", "blocked", "messages"];
const PLACES = ["/schedule", "/games", "/games/g1", "/hone"];
// The sides' own reads. Notices are made of the player's own summary, `/api/player`.
const OWN =
  /\/api\/(player$|player\/(me|credits|action|home)|account|people\/blocks|profile)/;

const state = (page) =>
  page.evaluate(() => ({
    path: location.pathname,
    side: new URLSearchParams(location.search).get("side"),
    same: !!window.__page?.isConnected,
    y: scrollY,
    title: document.querySelector(".shell-side--task h2, [role=dialog] h2")
      ?.textContent,
  }));

/** The menu's own link, or the header's button for notices. Dispatched: a link may stand in a
 * folded group, and Playwright would scroll the page to reach it. */
async function go(page, side) {
  if (side === "messages")
    return page.getByRole("button", { name: "Notices" }).dispatchEvent("click");
  const link = page
    .locator(`a[href*="side=${encodeURIComponent(side)}"]`)
    .first();
  if (!(await link.count()))
    await page.getByRole("button", { name: "Everything" }).click();
  await link.dispatchEvent("click", {}, { timeout: 8000 });
}

/** A phone app knows the account at Settings' old address, with `guild` and `sig` and nothing
 * else. While a sign-in is linked the person stands exactly there, and the account stays. */
async function links(browser, origin, shots) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
    userAgent: "Mozilla/5.0 SharpenAuth/2 SharpenNative/1 iOS Stride",
  });
  try {
    await fixtureMedia(page);
    await mockPlayer(page, origin, {});
    await page.route("**/api/account/methods", (route) =>
      route.fulfill({
        json: {
          csrf: "c",
          canChange: true,
          methods: [
            { id: "apple", label: "Apple", removable: true, action: "add" },
          ],
        },
      }),
    );
    await page.route("**/api/account/link-ticket", (route) =>
      route.fulfill({ json: { ticket: "t".repeat(43) } }),
    );
    await page.goto(`${playerUrl(origin, "/schedule")}&side=account`);
    await page
      .getByRole("button", { name: "Link Apple" })
      .click({ timeout: 8000 })
      .catch(async (error) => {
        await page.screenshot({ path: `${shots}/link.png` });
        throw new Error(`${page.url()} ${error.message}`);
      });
    const ready = page.locator('a[href*="/auth/link/apple/"]');
    await ready.waitFor();
    const here = new URL(page.url());
    assert.deepEqual(
      [here.pathname, [...here.searchParams.keys()]],
      ["/apps/player/settings", ["guild"]],
      `linking stands at ${here.href}`,
    );
    const next = new URL(
      await ready.getAttribute("href"),
      origin,
    ).searchParams.get("next");
    assert.equal(next, `${here.pathname}${here.search}`);
  } finally {
    await page.close();
  }
}

export default async function ({ browser, origin, output }) {
  await links(browser, origin, output);
  for (const width of [390, 820, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: width < 500 ? 844 : 900 },
      reducedMotion: "reduce",
    });
    try {
      await fixtureMedia(page);
      // They hold Stride, which `/profile` asks before it leads there.
      await mockPlayer(page, origin, { player: true });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const reads = [];
      page.on("request", (request) => {
        const { pathname } = new URL(request.url());
        if (pathname.startsWith("/api/")) reads.push(pathname);
      });
      page.on("console", (message) => {
        if (message.type() === "error")
          errors.push(message.text().slice(0, 200));
      });
      for (const place of PLACES) {
        await page.goto(playerUrl(origin, place));
        await page.locator("main h1, main h2").first().waitFor();
        await page.waitForLoadState("networkidle");
        const y = await page.evaluate(() => {
          window.__page = document.querySelector("main h1, main h2");
          scrollTo(0, 120);
          return scrollY;
        });
        const path = new URL(page.url()).pathname;
        for (const side of SIDES) {
          const before = reads.length;
          await go(page, side);
          const close = page.getByRole("button", { name: "Close" }).last();
          await close.waitFor({ timeout: 8000 }).catch(() => {
            throw new Error(
              `${width} ${place} ${side} did not open: ${page.url()} ${errors.join()}`,
            );
          });
          await page.waitForLoadState("networkidle");
          const open = await state(page);
          const at = `${width} ${place} ${side}`;
          assert.deepEqual(
            [open.path, open.side, open.same, open.y],
            [path, side, true, y],
            `${at}: ${JSON.stringify(open)}`,
          );
          if (output && place === "/schedule")
            await page.screenshot({
              path: `${output}/side-${side.split("/")[0]}-${width}.png`,
            });
          // Back is Close, in one step.
          if (side === "credits") await page.goBack();
          else await close.click();
          await close.waitFor({ state: "detached" });
          const shut = await state(page);
          assert.deepEqual(
            [shut.path, shut.side, shut.same, shut.y],
            [path, null, true, y],
            `${at} closed: ${JSON.stringify(shut)}`,
          );
          assert.deepEqual(
            reads.slice(before).filter((read) => !OWN.test(read)),
            [],
            `${at} read the page again`,
          );
        }
      }
      // The old addresses still lead there, over the first page.
      for (const [old, side] of [
        ["settings?tab=duties&", "settings/duties"],
        ["settings?tab=extra-usage&", "credits"],
        ["blocked?", "blocked"],
        ["profile?view=profile&", "profile"],
        ["/profile?", "profile"],
      ]) {
        // A path of its own stands at the root of the host.
        const at = old.startsWith("/") ? old : `/apps/player/${old}`;
        await page.goto(playerUrl(origin, "/schedule"));
        await page.locator("main h1, main h2").first().waitFor();
        await page.goto(`${origin}${at}guild=${guildId}`);
        await page
          .getByRole("button", { name: "Close" })
          .last()
          .waitFor()
          .catch(() => {
            throw new Error(
              `${width} ${old} opened nothing: ${page.url()} ${errors.join()}`,
            );
          });
        const now = await state(page);
        assert.deepEqual(
          [now.path, now.side],
          ["/apps/player", side],
          `${width} ${old}: ${JSON.stringify(now)}`,
        );
        // The old entry is replaced: Back leaves in one step.
        await page.goBack();
        await page.waitForURL(/\/apps\/player\/schedule/, { timeout: 8000 });
      }
      // The same path with nothing more is still My season.
      await page.goto(playerUrl(origin, "/profile"));
      await page.locator("main h1, main h2").first().waitFor();
      await page.waitForLoadState("networkidle");
      const season = await state(page);
      assert.deepEqual(
        [season.path, season.side],
        ["/apps/player/profile", null],
        `${width} My season: ${JSON.stringify(season)}`,
      );
    } finally {
      await page.close();
    }
  }
}
