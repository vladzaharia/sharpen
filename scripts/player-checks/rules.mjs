import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { digest } from "../mobile-browser-fixture.mjs";
import { guildId, mockPlayer, playerUrl, RULES, settle } from "./fixture.mjs";
import { payload } from "./game.mjs";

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
    const query = page.url();
    assert.equal(new URL(query).searchParams.get("q"), "three");
    await page.getByRole("link", { name: "Three penalties in a game" }).click();
    const all = page.getByRole("button", { name: "All rules" });
    await all.waitFor();
    const linked = new URL(page.url());
    assert.match(linked.searchParams.get("rule"), /^[a-f0-9]{32}$/);
    assert.equal(linked.searchParams.has("q"), false);
    await page.goBack();
    await all.waitFor({ state: "hidden" });
    assert.equal(page.url(), query);
    assert.equal(await page.getByRole("searchbox").inputValue(), "three");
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
    // A direct address marks Rulebook in the side pane; the phone's bar holds no
    // place for it and offers the way back in the header.
    const nav = page.getByRole("navigation", { name: "Places" });
    const current = nav.locator('[aria-current="page"]');
    const back = (name) =>
      width < 768
        ? page.getByRole("banner").getByRole("button", { name: "Back" })
        : page.getByRole("link", { name });
    if (width < 768) assert.equal(await current.count(), 0);
    else assert.match(await current.textContent(), /Rulebook/);
    await back("Back to Settings").waitFor();
    await page.goto(playerUrl(origin, "/settings"), {
      waitUntil: "domcontentloaded",
    });
    const settings = page
      .getByRole("group", { name: "General" })
      .getByRole("link", { name: "Rulebook" });
    await settings.focus();
    await settle(page);
    await noOverflow(page, `rules in Settings ${width}`);
    await page.screenshot({ path: `${output}/rules-settings-${width}.png` });
    await settings.press("Enter");
    await page.waitForURL(/\/apps\/player\/rules/);
    await page.locator(".player-rule").first().waitFor();
    await page.goBack();
    await settings.waitFor();
    assert.ok(
      await settings.evaluate((link) => link === document.activeElement),
    );

    // The return address stays in this visit, out of the shareable URL.
    await page.route(`${origin}/api/player/games/g1*`, (route) =>
      route.fulfill({
        json: { ...payload("day", state.now), guildId, csrf: "csrf" },
      }),
    );
    await page.goto(
      `${playerUrl(origin, "/games/g1")}&origin=schedule&day=2026-12-12&teams=t1`,
    );
    // The game page keeps its Rulebook way among its details.
    await page.getByRole("button", { name: /^Details/ }).click();
    const shortcut = page
      .getByRole("dialog", { name: "Details" })
      .getByRole("link", { name: "Rulebook" });
    await shortcut.focus();
    await settle(page);
    await noOverflow(page, `game shortcut ${width}`);
    await page.screenshot({ path: `${output}/rules-game-${width}.png` });
    await shortcut.press("Enter");
    await page.locator(".player-rule").first().waitFor();
    assert.equal(page.url(), playerUrl(origin, "/rules"));
    await back("Back to Game details").click();
    await shortcut.waitFor();
    assert.ok(
      await shortcut.evaluate((link) => link === document.activeElement),
    );
    const restored = new URL(page.url()).searchParams;
    assert.equal(restored.get("day"), "2026-12-12");
    assert.equal(restored.get("teams"), "t1");
    assert.equal(restored.get("origin"), "schedule");
    await context.close();
  }

  // An installed app's search link opens just the matching published entry.
  const direct = await open(browser, origin, 390);
  const rule = RULES[0];
  const key = digest(rule.rule_set_id, rule.key, rule.title, rule.url);
  await direct.page.goto(`${playerUrl(origin, "/rules")}&rule=${key}`);
  await direct.page.getByRole("button", { name: "All rules" }).waitFor();
  assert.equal(
    await direct.page.locator(".player-rule .rule-title").textContent(),
    rule.title,
  );
  await direct.context.close();

  const disabled = await open(browser, origin, 390, {
    enabledModules: ["sharpening"],
  });
  const deniedReads = [];
  disabled.page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/player/rules")
      deniedReads.push(request.url());
  });
  await disabled.page.goto(playerUrl(origin, "/rules"));
  await disabled.page.waitForURL(/\/apps\/player\/schedule/);
  await disabled.page
    .getByRole("navigation", { name: "Places" })
    .getByRole("link", { name: "Calendar" })
    .waitFor();
  assert.equal(
    await disabled.page.getByRole("link", { name: "Rulebook" }).count(),
    0,
  );
  assert.deepEqual(deniedReads, []);
  await disabled.context.close();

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
  await failed.page.getByRole("button", { name: "Try again" }).click();
  await failed.page.locator(".player-rule").first().waitFor();
  await failed.context.close();
}
