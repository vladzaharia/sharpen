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

const keyOf = (rule) =>
  digest(rule.rule_set_id, rule.key, rule.title, rule.url);

/** Rules: the league's rules first, search and topic filtering, "/" for search, and the empty answer. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin } = h;
  const t = await open(size);
  await t.page.route(`${origin}/api/gameday/rules**`, (route) =>
    route.fulfill({ json: view }),
  );
  await t.page.goto(url("/team/rules"));
  // The front is the book's topics and the books themselves; a topic or a search lists rules.
  const rows = t.page.locator("[data-rule]");
  const topics = t.page.getByRole("list", { name: "Topics", exact: true });
  await topics.waitFor();
  await t.page.getByRole("heading", { level: 1, name: "Rulebook" }).waitFor();
  const books = t.page.getByRole("list", { name: "Books", exact: true });
  assert.deepEqual(
    await books
      .getByRole("link")
      .evaluateAll((links) =>
        links.map((link) => link.closest("li").textContent),
      ),
    ["League guidelines3 rules", "USA Hockey1 rule"],
  );
  const topicRow = (name) =>
    topics.getByRole("button", { name: new RegExp(`^${name}`) });
  assert.equal(await topics.getByRole("button").count(), 3);
  await noOverflow(t, "rules");
  await shot(t, "rules");

  // "/" jumps to the search field; typing narrows the list.
  await t.page.keyboard.press("/");
  const search = t.page.getByRole("searchbox", { name: "Find a rule" });
  assert.equal(
    await search.evaluate((el) => el === document.activeElement),
    true,
  );
  await search.fill("captain");
  await rows.first().waitFor();
  assert.equal(await rows.count(), 1);
  assert.match(await rows.first().textContent(), /Captains/);
  await search.fill("");

  // A topic lists its rules; each says on its own page what was changed or is left to the league.
  await topicRow("Penalties").click();
  await rows.first().waitFor();
  assert.equal(await rows.count(), 2);
  await shot(t, "rules-topic");
  // Without a signal a rule of the list still opens.
  await t.page.context().setOffline(true);
  await rows.filter({ hasText: "Penalty lengths" }).click();
  await t.page.getByRole("heading", { name: "Penalty lengths" }).waitFor();
  await t.page.getByText("(edited)").waitFor();
  await t.page.context().setOffline(false);
  await t.page.goBack();
  await rows.first().waitFor();
  await t.page.goBack();
  await topics.waitFor();
  await topicRow("Suspensions").click();
  await rows.filter({ hasText: "Three penalties" }).click();
  await t.page.getByText("League decides").waitFor();
  await t.page.goBack();
  await rows.first().waitFor();
  await t.page.goBack();
  await topics.waitFor();

  // Nothing found: the answer and Clear search.
  await search.fill("zamboni");
  await t.page.getByRole("heading", { name: /No rules\s*found/i }).waitFor();
  await shot(t, "rules-empty");
  await t.page
    .locator(".parts-rulebook__nothing")
    .getByRole("button", { name: "Clear search" })
    .click();
  await topics.waitFor();
  assert.equal(await search.inputValue(), "");

  // Asked from Rally: a failed try says so and offers another, which finds.
  const answers = [
    { status: 503, json: { error: "Broke." } },
    { json: { keys: [keyOf(view.entries[0])] } },
  ];
  await t.page.route(`${origin}/api/team/rules/search**`, (route) =>
    route.fulfill(answers.shift()),
  );
  await search.fill("zamboni");
  await t.page.getByRole("button", { name: "Ask the rulebook" }).click();
  await t.page
    .getByRole("heading", { name: /Couldn’t search\s*the rules/i })
    .waitFor();
  await shot(t, "rules-ask-failed");
  await t.page.getByRole("button", { name: "Try again" }).click();
  await t.page.getByRole("heading", { name: "1 rule" }).waitFor();
  assert.match(await rows.first().textContent(), /Captains/);
  await shot(t, "rules-ask-found");
  await search.fill("");
  await topics.waitFor();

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
  // A phone has the browser's own Back, which returns the keyboard to the
  // control that opened the book. A wider page has the places beside it, so
  // Settings is one press away, and the way back to a game stands on the book.
  const back = async (name) =>
    size[0] === "phone"
      ? page.goBack()
      : name === "Settings"
        ? h.toPlace(page, name)
        : page
            .locator(".parts-rulebook__back")
            .getByRole("link", { name, exact: true })
            .click();
  // From another page: over the book itself, its row only closes Settings.
  await page.goto(url(""));
  await h.toPlace(page, "Settings");
  const settings = page
    .locator(".stride-settings")
    .getByRole("link", { name: "Rulebook" });
  await settings.focus();
  await noOverflow(t, "Rulebook in Settings");
  await shot(t, "rules-settings");
  await settings.press("Enter");
  await topics.waitFor();
  assert.equal(new URL(page.url()).searchParams.get("team"), "t1");
  await back("Settings");
  await settings.waitFor();
  // Back returns the keyboard to what was pressed; a link forward, to the page's name.
  if (size[0] === "phone")
    await page.locator('.list-row__open[title="Rulebook"]:focus').waitFor();
  else await page.locator("h1:focus, h2:focus, a:focus").waitFor();

  // Leave the rulebook link shareable, then return to the same game and step.
  await page.goto(`${url("/g1")}&tab=roll&origin=schedule&day=2026-12-12`);
  // The menu is the way to the book; a phone says it in Everything.
  const options = page.getByRole("button", { name: "List" }).first();
  const reach = () => h.toPlace(page, "Rulebook");
  await noOverflow(t, "game before the book");
  await shot(t, "rules-game");
  await reach();
  await topics.waitFor();
  assert.equal(new URL(page.url()).searchParams.get("team"), "t1");
  await page.goBack();
  await (size[0] === "desktop"
    ? page.locator("h1").first()
    : options
  ).waitFor();
  const restored = new URL(page.url()).searchParams;
  assert.equal(restored.get("day"), "2026-12-12");
  assert.equal(restored.get("team"), "t1");
  assert.equal(restored.get("origin"), "schedule");
  assert.equal(restored.get("tab"), "roll");

  if (size[0] === "phone") {
    // An installed app can still open a single, authorized entry.
    const rule = view.entries[0];
    await page.goto(`${url("/team/rules")}&team=t1&rule=${keyOf(rule)}`);
    await page
      .locator(".parts-rulebook__rule")
      .getByRole("heading", { name: rule.title })
      .waitFor();
    assert.equal(await rows.count(), 0);
    await page.getByRole("button", { name: "Rulebook", exact: true }).click();
    await topics.waitFor();
  }
  await t.context.close();
}
