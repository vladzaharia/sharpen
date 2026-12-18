import assert from "node:assert/strict";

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
  await t.context.close();
}
