import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { mockPlayer, playerUrl, settle } from "./fixture.mjs";

const widths = [390, 820, 1440];
const heights = { 390: 844, 820: 1180, 1440: 900 };

async function open(browser, origin, width, initial = {}) {
  const context = await browser.newContext({
    viewport: { width, height: heights[width] },
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, initial);
  return { page, state, context };
}

const noOverflow = async (page, label) =>
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    `${label}: wider than the viewport`,
  );

export default async function ({ browser, origin, output }) {
  for (const width of widths) {
    // The lookup: every rule at first, then the matches for the words typed.
    const { page, state, context } = await open(browser, origin, width);
    await page.goto(playerUrl(origin, "/rules"), {
      waitUntil: "domcontentloaded",
    });
    await page.locator(".player-rule").first().waitFor();
    assert.equal(await page.locator(".player-rule").count(), 3);
    await page
      .getByRole("heading", { name: "Rulebook", exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole("heading", { name: "USA Hockey", exact: true })
        .count(),
      0,
    );
    await page
      .getByRole("link", { name: "Kraken Hockey League guidelines" })
      .waitFor();
    await noOverflow(page, `rules ${width}`);
    await settle(page);
    await page.screenshot({
      path: `${output}/rules-${width}.png`,
      fullPage: true,
    });
    const typed = page.waitForResponse(
      (response) =>
        response.url().includes("/api/player/rules?") &&
        response.url().includes("q=three"),
    );
    await page
      .getByRole("searchbox", { name: "Search rules", exact: true })
      .fill("three");
    await typed;
    await page.waitForFunction(
      () => document.querySelectorAll(".player-rule").length === 1,
    );
    assert.equal(
      await page.locator(".player-rule .rule-title").textContent(),
      "Three penalties in a game",
    );
    const link = page.getByRole("link", { name: "KHL rules p.13" });
    assert.match(await link.getAttribute("href"), /#page=13$/);
    assert.equal(
      await page
        .getByRole("link", { name: "Kraken Hockey League guidelines" })
        .getAttribute("href"),
      "https://example.com/rules.pdf",
    );
    await settle(page);
    await page.screenshot({
      path: `${output}/rules-search-${width}.png`,
      fullPage: true,
    });
    // A search with no match says so.
    await page
      .getByRole("searchbox", { name: "Search rules", exact: true })
      .fill("zzzz");
    await page.getByText("No rules found").waitFor();
    await noOverflow(page, `rules empty ${width}`);
    await page.screenshot({
      path: `${output}/rules-empty-${width}.png`,
      fullPage: true,
    });
    assert.ok(state.reads.length >= 3);
    await page.getByRole("button", { name: "Clear search" }).click();
    await page.waitForFunction(
      () => document.querySelectorAll(".player-rule").length === 3,
    );
    const search = page.getByRole("searchbox", {
      name: "Search rules",
      exact: true,
    });
    assert.equal(await search.inputValue(), "");
    assert.equal(
      await search.evaluate((el) => el === document.activeElement),
      true,
    );
    // The navigation reaches it from Home.
    await page.goto(playerUrl(origin), { waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: "Rulebook" }).click();
    await page.waitForURL(/\/apps\/player\/rules/);
    await context.close();
  }

  // A failed read says so and retries.
  const failed = await open(browser, origin, 390, { rulesFail: true });
  await failed.page.goto(playerUrl(origin, "/rules"), {
    waitUntil: "domcontentloaded",
  });
  await failed.page
    .getByRole("alert")
    .getByText("Couldn’t load that.")
    .waitFor();
  await failed.page.screenshot({
    path: `${output}/rules-failure-390.png`,
    fullPage: true,
  });
  failed.state.rulesFail = false;
  await failed.page.getByRole("button", { name: "Retry" }).click();
  await failed.page.locator(".player-rule").first().waitFor();
  await failed.context.close();
}
