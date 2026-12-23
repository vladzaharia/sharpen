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
    await page.getByRole("main").locator(".pending").waitFor();
    resolve();
    await page.getByText("No teams.").waitFor();
    assert.match(
      await page.getByRole("main").locator(".empty a").getAttribute("href"),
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
    await button("Try again").click();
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

    // The first 300 games precede today. The office calendar still finds
    // tomorrow's games, and its page/season follow the game detail links.
    const club = Array.from({ length: 311 }, (_, i) => {
      const other = i === 1 || i === 310;
      return gameRow(
        i === 252 ? "g-next" : `game-${i}`,
        i < 303 ? i - 303 : i - 302,
        {
          team_id: other ? team2.id : team.id,
          season_ref: other ? "s2" : "s1",
          rink: other ? "Studio" : "Arena",
          opponent: i === 0 || i === 309 ? "Orcas" : `Owls ${i}`,
          opponent_team_id: null,
        },
      );
    });
    const reads = [];
    const calendar = async (route) => {
      const params = new URL(route.request().url()).searchParams;
      reads.push(Object.fromEntries(params));
      const period = params.get("when");
      const season = params.get("season") ?? "s1";
      const q = params.get("q")?.toLowerCase() ?? "";
      if (params.get("team") === "gone")
        return route.fulfill({
          status: 400,
          json: { error: "Team unavailable." },
        });
      if (q === "denied")
        return route.fulfill({
          status: 403,
          json: { error: "Game access changed." },
        });
      const matched = club.filter(
        (game) =>
          (season === "all" || season === game.season_ref) &&
          (!params.has("team") || params.get("team") === game.team_id) &&
          (game.opponent.toLowerCase().includes(q) ||
            game.rink.toLowerCase().includes(q)),
      );
      const ahead = matched.filter((game) => game.ends_at >= model.now);
      const done = matched.filter((game) => game.ends_at < model.now).reverse();
      const range = period === "past" ? done : ahead;
      const pages = Math.max(1, Math.ceil(range.length / 50));
      const number = Math.min(pages, Number(params.get("page")) || 1);
      return route.fulfill({
        json: {
          ...model,
          games: range.slice((number - 1) * 50, number * 50),
          page: {
            number,
            pages,
            upcoming: ahead.length,
            past: done.length,
            boundary: null,
            chooseSeason: true,
          },
        },
      });
    };
    await page.route(pattern, calendar);
    try {
      await page.goto(list);
      await page.getByText("Owls 303", { exact: false }).waitFor();
      assert.equal(reads.at(-1).calendar, "1");
      assert.equal(await rows.count(), 7);
      assert.match(await past.textContent(), /302 games/);
      await past.click();
      const forward = button("Next page");
      await forward.waitFor();
      assert.equal(await rows.count(), 50);
      await forward.press("Enter");
      await page.waitForURL((url) => url.searchParams.get("page") === "2");
      await page.locator(".games-schedule h2:focus").waitFor();
      const open = rows.first().getByRole("link");
      const detail = new URL(await open.getAttribute("href"), origin);
      assert.equal(detail.pathname, "/games/g-next");
      assert.equal(detail.searchParams.get("page"), "2");
      assert.equal(detail.searchParams.get("range"), "past");
      await open.click();
      await page
        .getByRole("main")
        .getByRole("link", { name: "Games", exact: true })
        .click();
      await button("Page 2 of 7").waitFor();
      assert.equal(
        await button("Page 2 of 7").getAttribute("aria-current"),
        "page",
      );
      assert.equal(
        await open.getAttribute("href"),
        detail.pathname + detail.search,
      );
      await button("Previous page").click();
      await page.waitForURL((url) => !url.searchParams.has("page"));
      await forward.waitFor();
      await page.goBack();
      await button("Page 2 of 7").waitFor();
      const search = page.getByRole("searchbox", { name: "Opponent or rink" });
      await search.fill("ORCAS");
      await page.getByText("Orcas", { exact: false }).first().waitFor();
      assert.equal(await rows.count(), 1);
      assert.equal(new URL(page.url()).searchParams.has("page"), false);
      assert.equal(await forward.count(), 0);
      assert.match(await upcoming.textContent(), /1 game$/);
      assert.match(await past.textContent(), /1 game$/);
      await upcoming.click();
      await page.waitForURL((url) => !url.searchParams.has("range"));
      await rows.first().waitFor();
      assert.match(await open.getAttribute("href"), /game-309/);
      await search.fill("studio");
      await page.getByText("No games.").waitFor();
      await pick("Season", "All seasons");
      await page.getByText("Owls 310", { exact: false }).waitFor();
      await pick("Team", team2.name);
      await rows.first().waitFor();
      assert.equal(reads.at(-1).team, team2.id);
      assert.equal(reads.at(-1).season, "all");
      await page.goto(`${list}&range=past&page=7`);
      const last = button("Page 7 of 7");
      await last.waitFor();
      assert.equal(await rows.count(), 2);
      assert.equal(await forward.getAttribute("aria-disabled"), "true");
      await screenshot("games-page");
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      await last.scrollIntoViewIfNeeded();
      await screenshot("games-page-large");
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "";
      });
      await page.goto(`${list}&team=gone`);
      await page
        .getByRole("link", { name: "Clear filters", exact: true })
        .click();
      await rows.first().waitFor();
      assert.equal(reads.at(-1).team, undefined);
      await search.fill("denied");
      await page.getByText("Game access changed.").waitFor();
      assert.equal(await rows.count(), 0);
      assert.equal(await button("Add game").count(), 0);
    } finally {
      await page.unroute(pattern, calendar);
    }
  } finally {
    resolve();
    await page.unroute(pattern, fixture);
  }
}

// Read grants are reevaluated with every game snapshot. A failed result can
// still be retried after the game, when a pregame card can no longer be sent.
export async function checkGameRights({
  page,
  origin,
  guildId,
  gameDetail,
  screenshot,
}) {
  const game = (id) => `${origin}/games/${id}?guild=${guildId}`;
  const pattern = `${origin}/api/team/game?*`;
  const action = `${origin}/api/team/action*`;
  const base = (id) => ({
    ...gameDetail(id),
    guildId,
    timeZone: "America/Los_Angeles",
    csrf: "fixture-csrf",
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const next = base("g-next");
  const final = {
    ...base("g-old"),
    checkable: true,
    checkedToday: false,
    posts: ["card", "result"].map((key) => ({
      key,
      label: key === "card" ? "Who's in" : "Result",
      state: "failed",
      at: next.now - 3600,
      error: "The channel is missing.",
      retryable: key === "result",
    })),
  };
  const payloads = [];
  let response = { status: 404, json: { error: "Game not found." } };
  let refusal = null;
  const read = (route) => route.fulfill(response);
  const write = (route) => {
    payloads.push(route.request().postDataJSON());
    if (refusal) return route.fulfill(refusal);
    return route.fulfill({ json: { saved: true } });
  };
  await page.route(pattern, read);
  await page.route(action, write);
  try {
    await page.goto(`${game("g-next")}&range=past&q=wolves`);
    await page.getByText("Game not found.").waitFor();
    await page
      .getByRole("main")
      .getByRole("link", { name: "Games", exact: true })
      .click();
    await page.waitForURL(
      (url) =>
        url.pathname === "/games" &&
        url.searchParams.get("range") === "past" &&
        url.searchParams.get("q") === "wolves",
    );
    await page.locator(".games-schedule .list-row").first().waitFor();
    assert.equal(
      await page
        .getByRole("searchbox", { name: "Opponent or rink" })
        .inputValue(),
      "wolves",
    );
    response = { json: final };
    await page.goto(`${game("g-old")}&part=posts`);
    await button("Check again").waitFor();
    assert.equal(await button("Try again").count(), 1);
    await screenshot("game-final-post");
    await button("Try again").click();
    await page.getByText("Retrying.", { exact: true }).waitFor();
    assert.equal(payloads[0].action, "post-retry");
    assert.equal(payloads[0].key, "result");
    await button("Check again").click();
    await page.getByText("Checking again", { exact: true }).waitFor();
    assert.equal(payloads[1].action, "game-check-again");
    response = { json: { ...final, checkedToday: true } };
    await page.reload();
    await button("Check again").waitFor();
    assert.equal(await button("Check again").isDisabled(), true);

    response = {
      json: {
        ...next,
        lineup: {
          ...next.lineup,
          lines: next.lineup.lines.filter((line) => line.kind === "goal"),
        },
      },
    };
    await page.goto(`${game("g-next")}&part=lineup`);
    await button("Full lineup").click();
    await page.waitForURL((url) => url.searchParams.get("line") === "all");
    await page.goBack();
    await page.locator('.game-lineup [data-place="G"]').waitFor();
    await page.goForward();
    await button("Full lineup")
      .and(page.locator('[aria-pressed="true"]'))
      .waitFor();
    await button("Goalie").click();
    await page
      .locator('.game-lineup [data-place="G"]')
      .getByText("Vic Hart")
      .waitFor();
    await screenshot("game-goalie");
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await screenshot("game-large");
    await button("Edit").click();
    const edit = page.getByRole("dialog");
    await edit.getByLabel("Rink", { exact: true }).fill("Updated arena");
    await screenshot("game-edit-large");
    refusal = { status: 403, json: { error: "No longer a manager." } };
    response = refusal;
    await edit.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("No longer a manager.").waitFor();
    assert.equal(await edit.count(), 0);
    assert.equal(await page.locator(".game-hero").count(), 0);
    // The shell names the place; the matchup is gone with the game.
    assert.equal(await page.title(), "Games · Front Office");
    assert.equal(payloads.length, 3);

    response = { json: { ...next, seasonDeleted: true } };
    await page.goto(`${game("g-next")}&part=posts`);
    await page.locator(".game-hero").waitFor();
    for (const name of [
      "Edit",
      "Try again",
      "Game actions",
      "Restore game",
      "Check again",
    ])
      assert.equal(await button(name).count(), 0);
    response = { json: base("g-last") };
    await page.goto(game("g-last"));
    await button("Edit result").click();
    const result = page.getByRole("dialog", { name: "Edit result" });
    const ours = result.getByLabel("Ice Owls");
    const theirs = result.getByLabel("Wolves");
    const save = result.getByRole("button", { name: "Save", exact: true });
    const previous = payloads.length;
    // Native number inputs accept exponents. The team score requires digits.
    await ours.fill("1e1");
    await save.click();
    await result.getByText("Enter a number from 0 to 99.").waitFor();
    await ours.and(page.locator(":focus")).waitFor();
    await screenshot("game-score-error");
    assert.equal(payloads.length, previous);
    await ours.fill("3");
    refusal = {
      status: 400,
      json: { error: "Enter a number from 0 to 99.", field: "goalsAgainst" },
    };
    await save.click();
    await theirs.and(page.locator('[aria-invalid="true"]:focus')).waitFor();
    assert.equal(await ours.inputValue(), "3");
    refusal = null;
    await theirs.fill("1");
    await save.click();
    await result.waitFor({ state: "hidden" });
    assert.deepEqual(
      [payloads.at(-1).goalsFor, payloads.at(-1).goalsAgainst],
      ["3", "1"],
    );

    response = { json: { ...base("g-last"), seasonDeleted: true } };
    await page.goto(game("g-last"));
    await page.locator(".game-hero").waitFor();
    assert.equal(await button("Edit result").count(), 0);
    assert.equal(await button("Check again").count(), 0);
  } finally {
    await page.unroute(pattern, read);
    await page.unroute(action, write);
  }
}
