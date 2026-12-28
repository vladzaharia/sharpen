import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { digest } from "../mobile-browser-fixture.mjs";
import { guildId, mockPlayer, playerUrl, RULES, settle } from "./fixture.mjs";
import { payload } from "./game.mjs";

const widths = [390, 820, 1440];
const heights = { 390: 844, 820: 1180, 1440: 900 };

async function open(browser, origin, width, initial = {}) {
  const context = await browser.newContext({
    viewport: { width, height: heights[width] ?? 800 },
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
    // What is typed stays out of the address.
    await page.waitForTimeout(400);
    const query = page.url();
    assert.equal(new URL(query).searchParams.has("q"), false);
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
    .getByText("Couldn’t load the rulebook")
    .waitFor();
  await failed.page.screenshot({
    path: `${output}/rules-failure-390.png`,
    fullPage: true,
  });
  failed.state.rulesFail = false;
  await failed.page.getByRole("button", { name: "Try again" }).click();
  await book(failed.page);
  await failed.context.close();

  await asked(browser, origin, output, 390);
}

/** Words typing has nothing for are put to the server: every state of that one button. */
export async function asked(browser, origin, output, width, shot = "ask") {
  const { page, context } = await open(browser, origin, width);
  const rule = RULES[0];
  const key = digest(rule.rule_set_id, rule.key, rule.title, rule.url);
  const asks = [];
  let answer;
  await page.route(`${origin}/api/team/rules/search*`, async (route) => {
    const request = route.request();
    asks.push({
      body: request.postDataJSON(),
      csrf: request.headers()["x-csrf-token"],
    });
    // Each answer waits for the check to give it.
    await route.fulfill(await new Promise((give) => (answer = give)));
  });
  const given = async (reply) => {
    while (!answer) await page.waitForTimeout(20);
    answer(reply);
    answer = undefined;
  };
  const search = page.getByRole("searchbox", { name: "Find a rule" });
  const ask = page.getByRole("button", { name: "Ask the rulebook" });
  const clear = page
    .getByRole("button", { name: "Clear search" })
    .filter({ hasText: "Clear search" });
  const heading = (name) =>
    page.getByRole("heading", { level: 2, name, exact: true });
  const picture = async (name) => {
    await settle(page);
    await noOverflow(page, `${shot} ${name} ${width}`);
    await page.screenshot({ path: `${output}/${shot}-${name}-${width}.png` });
  };
  await page.goto(playerUrl(origin, "/rules"), {
    waitUntil: "domcontentloaded",
  });
  await book(page);

  // Nothing typed matches: one button asks, one clears.
  await search.fill("zamboni rage");
  await heading("No rules found").waitFor();
  await settle(page);
  const stood = await clear.boundingBox();
  const main = await ask.boundingBox();
  assert.equal(stood.height, main.height);
  // Side by side, or one under the other in a narrow column.
  if (stood.y !== main.y) {
    assert.equal(stood.x, main.x);
    assert.equal(stood.width, main.width);
  }
  const label = () =>
    ask.evaluate((button) => {
      const text = document.createRange();
      text.selectNodeContents(
        [...button.childNodes].find((n) => n.nodeType === 3),
      );
      const { x, y, width } = text.getBoundingClientRect();
      return { x, y, width };
    });
  const written = await label();
  await picture("empty");
  for (const scale of ["", "200%"]) {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.evaluate((to) => {
      document.documentElement.style.fontSize = to;
    }, scale);
    await picture(scale ? "large" : "narrow");
    for (const button of [ask, clear])
      assert.ok(
        await button.evaluate((b) => {
          const { left, right } = b.getBoundingClientRect();
          return (
            b.scrollWidth <= b.clientWidth && left >= 0 && right <= innerWidth
          );
        }),
        `nothing cut at 320 ${scale}`,
      );
  }
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "";
  });
  await page.setViewportSize({ width, height: heights[width] ?? 800 });
  await settle(page);

  // Enter asks. The button is busy under its own name and nothing moves.
  await search.press("Enter");
  await page.locator('button[aria-busy="true"]').waitFor();
  assert.equal(await ask.isDisabled(), true);
  assert.deepEqual(await clear.boundingBox(), stood);
  // The sign stands in room kept for it: the label stays, clear of the sign.
  assert.deepEqual(await label(), written);
  const sign = await ask.locator(".in-flight").boundingBox();
  assert.ok(sign.x >= main.x && sign.x + sign.width <= written.x);
  await heading("No rules found").waitFor();
  assert.equal(await found(page).count(), 0);
  await picture("busy");
  await given({ json: { keys: [key] } });
  await heading("1 rule").waitFor();
  await found(page).filter({ hasText: rule.title }).waitFor();
  assert.deepEqual(asks, [{ body: { q: "zamboni rage" }, csrf: "csrf" }]);
  assert.equal(
    await page.evaluate(() =>
      JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes(
        "zamboni",
      ),
    ),
    false,
  );
  await picture("found");

  // One more letter is back on typing, and a late answer to other words is dropped.
  await search.fill("zamboni rages");
  await heading("No rules found").waitFor();
  await ask.click();
  while (!answer) await page.waitForTimeout(20);
  await search.fill("zamboni ragess");
  assert.equal(await ask.isEnabled(), true);
  const late = page.waitForResponse(/api\/team\/rules\/search/);
  await given({ json: { keys: [key] } });
  await late;
  await settle(page);
  assert.equal(await found(page).count(), 0);
  await heading("No rules found").waitFor();

  // Nothing fits: the asking goes, the clearing stays.
  await ask.click();
  await given({ json: { keys: [] } });
  await ask.waitFor({ state: "detached" });
  await heading("No rules found").waitFor();
  await clear.waitFor();
  await picture("fits-nothing");

  // A request that fails is refused in its place, and asked again.
  await search.fill("zamboni fumes");
  await ask.click();
  await given({ status: 500, json: { error: "Broke." } });
  await heading("Couldn’t search the rules").waitFor();
  await clear.waitFor();
  await picture("failed");
  await page.getByRole("button", { name: "Try again" }).click();
  await given({ json: { keys: [key] } });
  await heading("1 rule").waitFor();

  const unwritten = async (words) => {
    await page.waitForTimeout(400);
    assert.equal(new URL(page.url()).searchParams.has("q"), false);
    const kept = await page.evaluate(
      () =>
        JSON.stringify(history.state) +
        JSON.stringify(localStorage) +
        JSON.stringify(sessionStorage),
    );
    assert.ok(!kept.includes(words), `${words} was kept`);
  };
  const listed = page.getByRole("link", { name: rule.title });
  const andBack = async () => {
    await listed.click();
    await ruleTitle(page, rule.title).waitFor();
    await page.goBack();
    await listed.waitFor();
  };
  // Back from a rule: the typed words and their rules.
  await search.fill("three penalties");
  await andBack();
  assert.equal(await search.inputValue(), "three penalties");
  await unwritten("three penalties");
  // And the asked ones, without asking again.
  await search.fill("puck over the glass");
  await ask.click();
  await given({ json: { keys: [key] } });
  await listed.waitFor();
  const times = asks.length;
  await andBack();
  assert.equal(await search.inputValue(), "puck over the glass");
  assert.equal(asks.length, times);
  await unwritten("puck over the glass");
  // A link that carries words fills the field and is written without them.
  await page.goto(`${playerUrl(origin, "/rules")}&q=three`);
  await listed.waitFor();
  const steps = await page.evaluate(() => history.length);
  await page.waitForURL((url) => !url.searchParams.has("q"));
  assert.equal(await search.inputValue(), "three");
  assert.equal(await page.evaluate(() => history.length), steps);
  // A reload starts afresh.
  await page.reload({ waitUntil: "domcontentloaded" });
  await book(page);
  assert.equal(await search.inputValue(), "");

  // Without a signal typing still works, and the button waits.
  await context.setOffline(true);
  await search.fill("zamboni ice");
  await heading("No rules found").waitFor();
  await ask.and(page.locator(":disabled")).waitFor();
  const before = asks.length;
  await search.press("Enter");
  await picture("offline");
  assert.equal(asks.length, before);
  await search.fill("three");
  await found(page).filter({ hasText: rule.title }).waitFor();
  await context.close();
}
