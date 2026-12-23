import assert from "node:assert/strict";
import { digest } from "../mobile-browser-fixture.mjs";

const entry = (group, key, topic, title, body, over = {}) => ({
  rule_set_id: group === "league" ? "set1" : "set2",
  key,
  topic,
  title,
  body,
  citation: group === "league" ? "Guidelines, p.4" : "401(b), p.83",
  page: 4,
  league_decides: 0,
  overrides: null,
  sort: 1,
  seed_title: title,
  seed_body: body,
  version: 1,
  group,
  provider: group === "league" ? "khl" : null,
  edited: false,
  url: `https://example.test/${group}.pdf#page=4`,
  replaces: null,
  ...over,
});
const view = {
  sets: [],
  league: { id: "set1", title: "League guidelines" },
  usah: { id: "set2", title: "USA Hockey" },
  groups: [
    {
      id: "set1",
      title: "League guidelines",
      url: "https://example.test/league.pdf",
    },
    { id: "set2", title: "USA Hockey", url: "https://example.test/usah.pdf" },
  ],
  topics: ["captains", "penalties", "suspensions"],
  entries: [
    entry(
      "league",
      "captains",
      "captains",
      "Captains",
      "Each team names one Captain and up to two Alternates.",
    ),
    entry(
      "league",
      "penalty-lengths",
      "penalties",
      "Penalty lengths",
      "A minor is 2 minutes, a major 5 and a misconduct 10.",
      { edited: true },
    ),
    entry(
      "league",
      "three-penalty",
      "suspensions",
      "Three penalties",
      "A third penalty of the same kind in a season sits a game.",
      { league_decides: 1 },
    ),
    entry(
      "usah",
      "usah-penalties",
      "penalties",
      "Misconduct",
      "A misconduct ends with the penalty time served.",
    ),
  ],
  values: [],
  canEdit: false,
  canBind: false,
  csrf: "csrf",
  guildId: "g1",
};

/** Rules: the league's rules first, search and topic filtering, "/" for search, and the empty answer. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin } = h;
  const t = await open(size);
  await t.page.route(`${origin}/api/gameday/rules**`, (route) =>
    route.fulfill({ json: view }),
  );
  await t.page.goto(url("/team/rules"));
  const rows = t.page.locator(".gd-rule");
  await rows.first().waitFor();
  assert.equal(await rows.count(), 4);
  await t.page.getByRole("heading", { level: 1, name: "Rulebook" }).waitFor();
  const library = t.page.locator(".rule-library");
  assert.deepEqual(await library.locator("h2").allTextContents(), [
    "League guidelines",
    "USA Hockey",
  ]);
  await library.getByRole("link", { name: "League guidelines" }).waitFor();
  assert.equal(
    await library
      .locator(".rule-topic ul")
      .first()
      .evaluate((list) => getComputedStyle(list).listStyleType),
    "none",
  );
  assert.match(await rows.first().textContent(), /Captains/);
  await t.page
    .locator(".rule-book")
    .first()
    .locator("summary")
    .filter({ hasText: "Penalties" })
    .click();
  await t.page
    .locator(".rule-book")
    .first()
    .locator("summary")
    .filter({ hasText: "Suspensions" })
    .click();
  await rows
    .filter({ hasText: "Penalty lengths" })
    .getByText("Edited")
    .waitFor();
  await rows
    .filter({ hasText: "Three penalties" })
    .getByText("League decides")
    .waitFor();
  await rows
    .getByRole("heading", { name: "Penalty lengths", level: 3 })
    .waitFor();
  await noOverflow(t, "rules");
  await shot(t, "rules");

  // "/" jumps to the search field; typing narrows the list.
  await t.page.keyboard.press("/");
  const search = t.page.getByRole("searchbox", { name: "Search rules" });
  assert.equal(
    await search.evaluate((el) => el === document.activeElement),
    true,
  );
  await search.fill("captain");
  await rows.first().waitFor();
  assert.equal(await rows.count(), 1);
  await search.fill("");

  const topic = t.page.getByRole("combobox", { name: "Topic" });
  await topic.click();
  await t.page.getByRole("option", { name: "Penalties", exact: true }).click();
  assert.equal(await rows.count(), 2);
  assert.equal(await topic.textContent(), "Penalties");
  await shot(t, "rules-topic");

  // Nothing found: the answer and Clear.
  await search.fill("zamboni");
  await t.page.getByText("No rules found.").waitFor();
  await shot(t, "rules-empty");
  await t.page.getByRole("button", { name: "Clear" }).click();
  await rows.first().waitFor();
  assert.equal(await rows.count(), 4);

  const { page } = t;
  // The side says where this is; a phone says it in Everything.
  if (size[0] !== "phone")
    assert.equal(
      await page
        .getByRole("link", { name: "Rulebook", exact: true, disabled: false })
        .and(page.locator('[aria-current="page"]'))
        .count(),
      1,
    );
  // A wider page names where it goes back to. A phone has the browser's own
  // Back here, which returns the keyboard to the control that opened the book.
  const back = async (name) =>
    size[0] === "phone"
      ? page.goBack()
      : page.getByRole("link", { name, exact: true }).click();
  if (size[0] === "phone") await h.toPlace(page, "Settings");
  else await back("Back to Settings");
  const settings = page
    .getByRole("group", { name: "General" })
    .getByRole("link", { name: "Rulebook" });
  await settings.focus();
  await noOverflow(t, "Rulebook in Settings");
  await shot(t, "rules-settings");
  await settings.press("Enter");
  await rows.first().waitFor();
  assert.equal(new URL(page.url()).searchParams.get("team"), "t1");
  await back("Back to Settings");
  await settings.waitFor();
  // Back returns the keyboard to what was pressed; a link forward, to the page's name.
  if (size[0] === "phone") await page.locator(".rulebook-link:focus").waitFor();
  else await page.locator("h1:focus, a:focus").waitFor();

  // Leave the rulebook link shareable, then return to the same game and step.
  await page.goto(`${url("/g1")}&tab=roll&origin=schedule&day=2026-12-12`);
  // In the pane of the game: beside the page, or behind Details below the desktop width.
  const options = page.getByRole("button", { name: "Details" }).first();
  const shortcut = page
    .locator(".rally-day__menu")
    .getByRole("link", { name: "Rulebook" });
  const reach = async () => {
    if (size[0] !== "desktop") await options.click();
  };
  await reach();
  await shortcut.focus();
  await noOverflow(t, "game shortcut");
  await shot(t, "rules-game");
  await shortcut.press("Enter");
  await rows.first().waitFor();
  assert.equal(page.url(), `${url("/team/rules")}&team=t1`);
  if (size[0] !== "phone")
    await page
      .getByRole("link", { name: "Rulebook", exact: true })
      .and(page.locator('[aria-current="page"]'))
      .waitFor();
  await back("Back to game");
  await (size[0] === "desktop" ? shortcut : options).waitFor();
  // The keyboard lands on the control or the page's name, never on nothing.
  await page.locator("h1:focus, button:focus").waitFor();
  const restored = new URL(page.url()).searchParams;
  assert.equal(restored.get("day"), "2026-12-12");
  assert.equal(restored.get("team"), "t1");
  assert.equal(restored.get("origin"), "schedule");
  assert.equal(restored.get("tab"), "roll");

  if (size[0] === "phone") {
    // Game day uses the same sheet without a game URL.
    await page.goto(url());
    await reach();
    await shortcut.click();
    await rows.first().waitFor();
    // And the header's own Back returns from it.
    await page
      .getByRole("banner")
      .getByRole("button", { name: "Back", exact: true })
      .click();
    await options.waitFor();
    await page.locator("h1:focus, button:focus").waitFor();

    // An installed app can still open a single, authorized entry.
    const rule = view.entries[0];
    const key = digest(rule.rule_set_id, rule.key, rule.title, rule.url);
    await page.goto(`${url("/team/rules")}&team=t1&rule=${key}`);
    await page.getByRole("button", { name: "All rules" }).waitFor();
    assert.equal(await rows.count(), 1);
    assert.match(await rows.textContent(), /Captains/);
  }
  await t.context.close();
}
