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
  const back = page.getByRole("link", { name: "Back to Settings" });
  await back.click();
  const settings = page
    .getByRole("group", { name: "General" })
    .getByRole("link", { name: "Rulebook" });
  await settings.focus();
  await noOverflow(t, "Rulebook in Settings");
  await shot(t, "rules-settings");
  await settings.press("Enter");
  await rows.first().waitFor();
  assert.equal(new URL(page.url()).searchParams.get("team"), "t1");
  await back.click();
  await settings.waitFor();
  assert.ok(await settings.evaluate((link) => link === document.activeElement));

  // Leave the rulebook link shareable, then return to the same game and step.
  await page.goto(`${url("/g1")}&tab=roll&origin=schedule&day=2026-12-12`);
  const options = page.getByRole("button", { name: "Options", exact: true });
  await options.click();
  const shortcut = page
    .getByRole("dialog", { name: "Options" })
    .getByRole("link", { name: "Rulebook" });
  await shortcut.focus();
  await noOverflow(t, "game shortcut");
  await shot(t, "rules-game");
  await shortcut.press("Enter");
  await rows.first().waitFor();
  assert.equal(page.url(), `${url("/team/rules")}&team=t1`);
  assert.equal(
    await nav.locator('[aria-current="page"]').textContent(),
    "Calendar",
  );
  await page.getByRole("link", { name: "Back to game", exact: true }).click();
  await options.waitFor();
  assert.ok(
    await options.evaluate((button) => button === document.activeElement),
  );
  const restored = new URL(page.url()).searchParams;
  assert.equal(restored.get("day"), "2026-12-12");
  assert.equal(restored.get("team"), "t1");
  assert.equal(restored.get("origin"), "schedule");
  assert.equal(restored.get("tab"), "roll");

  if (size[0] === "phone") {
    // Game day uses the same sheet without a game URL.
    await page.goto(url());
    await options.click();
    await shortcut.click();
    await rows.first().waitFor();
    await page.getByRole("link", { name: "Back to Game day" }).click();
    await options.waitFor();
    assert.ok(
      await options.evaluate((button) => button === document.activeElement),
    );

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
