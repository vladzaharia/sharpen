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

/** The whole book: its topics and, under Books, every rule counted. */
const book = async (page) => {
  const topics = page.getByRole("list", { name: "Topics" });
  await topics.getByRole("listitem").nth(2).waitFor();
  assert.equal(await topics.getByRole("listitem").count(), 3);
  await page.getByText("2 rules", { exact: true }).waitFor();
  await page.getByText("1 rule", { exact: true }).waitFor();
};

const found = (page) => page.locator(".parts-rulebook__rows li");
const ruleTitle = (page, name) =>
  page.getByRole("heading", { level: 2, name, exact: true });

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
    await book(page);
    await page
      .getByRole("heading", { level: 1, name: "Rulebook", exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole("link", { name: "Kraken Hockey League guidelines" })
        .getAttribute("href"),
      "https://example.com/rules.pdf",
    );
    await noOverflow(page, `rules ${width}`);
    await settle(page);
    await page.screenshot({
      path: `${output}/rules-${width}.png`,
      fullPage: true,
    });
    // The whole book is read once, so the search needs no signal.
    await page
      .getByRole("searchbox", { name: "Find a rule", exact: true })
      .fill("three");
    await found(page).filter({ hasText: "Three penalties" }).waitFor();
    assert.equal(await found(page).count(), 1);
    await found(page).getByText("Page 13").waitFor();
    await settle(page);
    await page.screenshot({
      path: `${output}/rules-search-${width}.png`,
      fullPage: true,
    });
    await page.waitForURL((url) => url.searchParams.get("q") === "three");
    const query = page.url();
    assert.equal(new URL(query).searchParams.get("q"), "three");
    await page.getByRole("link", { name: "Three penalties in a game" }).click();
    await ruleTitle(page, "Three penalties in a game").waitFor();
    assert.match(
      await page.getByRole("link", { name: "Page 13" }).getAttribute("href"),
      /#page=13$/,
    );
    // The way back to the whole book.
    await page.getByRole("button", { name: "Rulebook", exact: true }).waitFor();
    const linked = new URL(page.url());
    assert.match(linked.searchParams.get("rule"), /^[a-f0-9]{32}$/);
    assert.equal(linked.searchParams.has("q"), false);
    await page.goBack();
    await found(page).first().waitFor();
    assert.equal(page.url(), query);
    assert.equal(await page.getByRole("searchbox").inputValue(), "three");
    // A search with no match says so.
    await page
      .getByRole("searchbox", { name: "Find a rule", exact: true })
      .fill("zzzz");
    await page
      .getByRole("heading", { name: "No rules found", exact: true })
      .waitFor();
    await noOverflow(page, `rules empty ${width}`);
    await page.screenshot({
      path: `${output}/rules-empty-${width}.png`,
      fullPage: true,
    });
    await page
      .getByRole("button", { name: "Clear search" })
      .filter({ hasText: "Clear search" })
      .click();
    await book(page);
    const search = page.getByRole("searchbox", {
      name: "Find a rule",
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
    if (width < 768) await back().waitFor();
    else assert.equal(await back("Settings").count(), 0);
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
    // They stand at the side where there is room, else over the page.
    const shortcut = page
      .getByRole("dialog", { name: "Details" })
      .or(page.getByRole("complementary", { name: "Details" }))
      .getByRole("link", { name: "Rulebook" });
    await shortcut.focus();
    await settle(page);
    await noOverflow(page, `game shortcut ${width}`);
    await page.screenshot({ path: `${output}/rules-game-${width}.png` });
    await shortcut.press("Enter");
    await book(page);
    assert.equal(page.url(), playerUrl(origin, "/rules"));
    await back("Game details").click();
    await shortcut.and(page.locator(":focus")).waitFor();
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
  await ruleTitle(direct.page, rule.title).waitFor();
  await direct.page
    .getByRole("button", { name: "Rulebook", exact: true })
    .click();
  await book(direct.page);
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
    .getByText("Couldn’t load the rulebook.")
    .waitFor();
  await failed.page.screenshot({
    path: `${output}/rules-failure-390.png`,
    fullPage: true,
  });
  failed.state.rulesFail = false;
  await failed.page.getByRole("button", { name: "Try again" }).click();
  await book(failed.page);
  await failed.context.close();
}
