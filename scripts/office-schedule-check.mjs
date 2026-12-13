import assert from "node:assert/strict";

// Back and forward must preserve the choice between the active season
// (omitted in a fresh URL) and an explicit selection of all seasons.
export async function checkGameDates({
  page,
  origin,
  guildId,
  team,
  team2,
  gameRow,
  screenshot,
}) {
  const list = `${origin}/games?guild=${guildId}`;
  const pattern = `${origin}/api/team/games?*`;
  const { promise, resolve } = Promise.withResolvers();
  const model = {
    manager: true,
    now: Date.now() / 1000,
    teams: [team, team2],
    seasons: [
      { ref: "s1", name: "Fall 2026" },
      { ref: "s2", name: "Spring 2027" },
    ],
    season: "s1",
    games: [
      gameRow("g-last", -9),
      gameRow("g-next", 3, { problem: "failed", locker_room: "LR5" }),
      gameRow("g-held", 10, { opponent: "Orcas", opponent_team_id: null }),
      gameRow("g-next-season", 90, {
        season_ref: "s2",
        team_id: team2.id,
        opponent: "Orcas",
        opponent_team_id: null,
      }),
    ],
    timeZone: "America/Los_Angeles",
    csrf: "fixture-csrf",
    guildId,
  };
  let data = { ...model, teams: [], games: [] };
  const fixture = async (route) => {
    await promise;
    return route.fulfill({ json: data });
  };
  const button = (name) => page.getByRole("button", { name, exact: true });
  const pick = async (name, option) => {
    await page.getByRole("combobox", { name, exact: true }).click();
    await page.getByRole("option", { name: option }).click();
  };
  const upcoming = button("Upcoming");
  const past = button("Past");
  const rows = page.locator(".games-schedule .list-row");
  await page.route(pattern, fixture);
  try {
    await page.goto(list);
    await page.locator("#main .pending").waitFor();
    resolve();
    await page.getByText("No teams.").waitFor();
    assert.match(
      await page.locator("#main .empty a").getAttribute("href"),
      /\/teams\?/,
    );
    await screenshot("games-no-teams");

    data = { ...model, manager: false };
    await page.reload();
    await page.getByText("Only a manager can view games.").waitFor();
    assert.equal(await button("Add game").count(), 0);
    assert.equal(await rows.count(), 0);
    data = { ...model, guildId: "other" };
    await page.reload();
    await page.getByText("Server changed.").waitFor();
    assert.equal(await button("Add game").count(), 0);
    data = model;
    await button("Retry").click();
    await page.locator('[data-tour="office-next-game"]').waitFor();
    assert.equal(await rows.count(), 2);
    assert.match(await upcoming.textContent(), /2 games/);
    assert.match(await past.textContent(), /1 game$/);
    await screenshot("games-dates");
    await pick("Season", "All seasons");
    await page.waitForURL((url) => url.searchParams.get("season") === "");
    assert.equal(await rows.count(), 3);
    await pick("Team", team.name);
    await page.waitForURL((url) => url.searchParams.get("team") === team.id);
    assert.equal(await rows.count(), 2);
    await page
      .getByRole("searchbox", { name: "Opponent or rink" })
      .fill("orcas");
    await page.waitForURL(/q=orcas/);
    assert.equal(await rows.count(), 1);
    await screenshot("games-filtered");
    const link = new URL(await rows.locator("a").getAttribute("href"), origin);
    assert.equal(link.searchParams.get("season"), "");
    assert.equal(link.searchParams.get("team"), team.id);
    assert.equal(link.searchParams.get("q"), "orcas");
    await past.focus();
    await page.keyboard.press("Space");
    await page.getByText("No games.").waitFor();
    assert.equal(await past.getAttribute("aria-pressed"), "true");
    assert.match(await past.textContent(), /0 games/);
    await page.goBack();
    await page.locator('[data-tour="office-next-game"]').waitFor();
    assert.equal(await upcoming.getAttribute("aria-pressed"), "true");
    assert.equal(await rows.count(), 1);
    await page.goForward();
    await button("Clear filters").click();
    await page.waitForURL(
      (url) => !url.searchParams.has("q") && !url.searchParams.has("team"),
    );
    assert.equal(await rows.count(), 1);
    await upcoming.click();
    await page.locator(".games-schedule .list-row").nth(2).waitFor();

    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await past.scrollIntoViewIfNeeded();
    await screenshot("games-large");
    await button("Add game").click();
    const editor = page.getByRole("dialog", { name: "Add game" });
    await editor.waitFor();
    await screenshot("games-large-add");
    await page.keyboard.press("Escape");
    await editor.waitFor({ state: "hidden" });
    await button("Add game").and(page.locator(":focus")).waitFor();
  } finally {
    resolve();
    await page.unroute(pattern, fixture);
  }
}
