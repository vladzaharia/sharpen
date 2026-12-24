import assert from "node:assert/strict";
import { assertStyleOrder, fixtureMedia } from "./browser-media.mjs";
import {
  guildId,
  member,
  officeReads,
  peopleList,
  peopleRows,
  playersFixture,
  team,
} from "./office-fixture.mjs";

/** The People page: the list, a person beside it, the row's menu, letters and the two links. */
export async function checkOfficePeople(browser, origin, _fixture, output) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
    timezoneId: "Europe/Stockholm",
  });
  const page = await context.newPage();
  const failures = [];
  const writes = [];
  const reads = [];
  let letter = "player";
  let broken = false;
  page.on("pageerror", (e) => failures.push(e.message));
  await fixtureMedia(page);
  await officeReads(page);
  await page.route(`${origin}/api/**`, async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (request.method() !== "GET") {
      const body = request.postDataJSON();
      writes.push(body);
      if (body.action === "rank-set") letter = body.rank;
      if (body.action === "rank-clear") letter = "player";
      return route.fulfill({ json: { saved: true } });
    }
    if (pathname === "/api/people") {
      reads.push(searchParams);
      return broken
        ? route.fulfill({ status: 400, json: { error: "People unavailable." } })
        : route.fulfill({ json: peopleList(searchParams) });
    }
    // Jane Doe's place on her team, with the letter as it was last written.
    if (
      pathname === "/api/team/team" &&
      searchParams.get("id") === playersFixture.teams[0].id
    )
      return route.fulfill({
        json: {
          csrf: "fixture-csrf",
          guildId,
          timeZone: "America/Los_Angeles",
          team: { ...team, ...playersFixture.teams[0] },
          manager: true,
          administrator: true,
          members: [
            member("pa", "Jane Doe", "17", letter, {
              fromRoles: null,
              override: letter === "player" ? null : letter,
            }),
          ],
          history: [],
          messages: null,
        },
      });
    return route.fallback();
  });

  const main = page.getByRole("main");
  const table = main.getByRole("table", { name: "People" });
  const search = main.getByRole("searchbox");
  const count = main.locator(".ui-band__fact");
  const more = main.getByRole("button", { name: "Load more", exact: true });
  const named = (name) => table.getByRole("button", { name, exact: true });
  const rows = table.locator("tbody").getByRole("row");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const item = (name) => page.getByRole("menuitem", { name, exact: true });
  const rank = (name) => page.getByRole("menuitemradio", { name, exact: true });
  const heading = (name) => page.getByRole("heading", { name, exact: true });
  const query = (key) => new URL(page.url()).searchParams.get(key);
  const focused = (locator) =>
    locator.evaluate((element) => element === document.activeElement);
  const wrote = async (action, expected) => {
    for (let turn = 0; turn < 100; turn++) {
      if (writes.some((write) => write.action === action)) break;
      await page.waitForTimeout(50);
    }
    assert.ok(
      writes.some((write) => write.action === action),
      `no ${action} write`,
    );
    const { requestId, ...sent } = writes.findLast(
      (write) => write.action === action,
    );
    assert.deepEqual(sent, { action, ...expected });
  };
  const screenshot = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      `${name} is no wider than the window`,
    );
    await page.screenshot({ path: `${output}/people-${name}.png` });
  };
  const openMenu = async (name) => {
    await button(`Actions for ${name}`).click();
    const menu = page.getByRole("menu");
    await menu.waitFor();
    return menu;
  };
  try {
    // The old address lands on the same filter.
    await page.goto(`${origin}/profiles?guild=${guildId}&registered=1`);
    await table.waitFor();
    assert.equal(new URL(page.url()).pathname, "/people");
    assert.equal(query("show"), "registered");

    await page.goto(`${origin}/people?guild=${guildId}`);
    await named("Jane Doe").waitFor();
    assert.equal(await count.textContent(), String(peopleRows.length));
    assert.equal(await rows.count(), 100);
    await assertStyleOrder(page, "screens");
    await screenshot("list");

    await more.click();
    await named("Taylor 100").waitFor();
    assert.equal(await rows.count(), peopleRows.length);
    assert.equal(await more.count(), 0);
    assert.equal(query("offset"), "100");

    // Search is the server's, and starts the list again.
    await search.fill("Jane");
    await page.waitForURL((url) => url.searchParams.get("q") === "Jane");
    await named("Taylor 100").waitFor({ state: "detached" });
    assert.equal(query("offset"), null);
    assert.equal(reads.at(-1).get("q"), "Jane");
    assert.equal(await count.textContent(), `1 of ${peopleRows.length}`);

    await search.fill("");
    await page.waitForURL((url) => !url.searchParams.has("q"));
    await button("Not linked").first().waitFor();
    await main.getByRole("button", { name: /^Players \d+$/ }).click();
    await page.waitForURL((url) => url.searchParams.get("show") === "players");
    assert.equal(reads.at(-1).get("show"), "players");
    await search.fill("Taylor");
    await main.getByText("No players match", { exact: true }).waitFor();
    await button("Search everybody").click();
    await named("Taylor 001").waitFor();
    assert.equal(query("show"), null);
    assert.equal(query("q"), "Taylor");
    await search.fill("");
    await named("Jane Doe").waitFor();

    // A person opens beside the list; Escape gives the focus back to the row.
    await named("Jane Doe").focus();
    await page.keyboard.press("Enter");
    await heading("Jane Doe").waitFor();
    assert.equal(query("side"), "person/pa");
    assert.ok(await table.isVisible());
    await screenshot("person");
    await page.keyboard.press("Escape");
    await heading("Jane Doe").waitFor({ state: "detached" });
    assert.equal(query("side"), null);
    assert.ok(await focused(named("Jane Doe")), "focus is back on the row");

    // A letter set from the row's menu and cleared in the side.
    await openMenu("Jane Doe");
    assert.equal(await rank("None").getAttribute("aria-checked"), "true");
    await screenshot("menu");
    await rank("C").click();
    await wrote("rank-set", {
      teamId: "blue",
      personId: "pa",
      rank: "captain",
    });
    await page.keyboard.press("Escape");
    await openMenu("Jane Doe");
    await page
      .getByRole("menuitemradio", { name: "C", checked: true })
      .waitFor();
    await page.keyboard.press("Escape");
    await named("Jane Doe").click();
    await heading("Jane Doe").waitFor();
    await button("Clear letter").click();
    await wrote("rank-clear", { teamId: "blue", personId: "pa" });
    await button("Clear letter").waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await heading("Jane Doe").waitFor({ state: "detached" });
    // And the menu clears it too.
    await openMenu("Jane Doe");
    await rank("A").click();
    await wrote("rank-set", {
      teamId: "blue",
      personId: "pa",
      rank: "alternate",
    });
    await page.keyboard.press("Escape");
    await openMenu("Jane Doe");
    await rank("None").click();
    await wrote("rank-set", {
      teamId: "blue",
      personId: "pa",
      rank: "player",
    });
    await page.keyboard.press("Escape");

    // A league person without Discord is linked to a Discord account.
    await openMenu("Jamie Holt");
    await item("Link").click();
    await heading("Jamie Holt").waitFor();
    assert.equal(query("side"), "person/px");
    await page.getByRole("radio", { name: "Account", exact: true }).check({
      force: true,
    });
    await page.getByText("Link account", { exact: true }).first().click();
    await page.getByRole("combobox", { name: "Account" }).click();
    await page.getByRole("option", { name: /^Jamie H/ }).click();
    await button("Link account").click();
    await heading("Merge profiles").waitFor();
    await screenshot("link");
    await button("Merge").click();
    await wrote("player-merge", {
      personId: "px",
      discordId: "100000000000000407",
      fields: { name: "account", team: "account" },
      letters: [],
    });

    // A Discord person is linked to the league person who was suggested.
    await page.goto(`${origin}/people?guild=${guildId}&side=person/pc`);
    await button("Accept").click();
    await wrote("player-link", {
      items: [
        {
          personId: "pc",
          targetRef: "khl:990001:900006",
          expectedSuggestions: ["khl:990001:900006"],
        },
      ],
      expectedCandidates: ["pc"],
      expectedLink: {
        holderId: null,
        previous: null,
        accountId: "100000000000000403",
      },
    });

    // A phone opens and leaves a person the same way.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${origin}/people?guild=${guildId}`);
    await named("Jane Doe").click();
    await heading("Jane Doe").waitFor();
    await screenshot("phone-person");
    await page.keyboard.press("Escape");
    await heading("Jane Doe").waitFor({ state: "detached" });
    assert.ok(await focused(named("Jane Doe")), "focus is back on the row");
    await screenshot("phone-list");
    assert.ok(
      await button("Actions for Jane Doe").evaluate(
        (element) => element.getBoundingClientRect().right <= innerWidth,
      ),
      "the row's menu button is inside a phone's window",
    );

    broken = true;
    await page.goto(`${origin}/people?guild=${guildId}`);
    await main.getByText("People unavailable.").waitFor();
    assert.equal(await table.count(), 0);
    broken = false;
    await button("Try again").click();
    await table.waitFor();
    assert.deepEqual(failures, []);
  } finally {
    await context.close();
  }
}
