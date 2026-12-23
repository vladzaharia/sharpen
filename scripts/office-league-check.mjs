import assert from "node:assert/strict";

export async function checkLeagueControls({
  page,
  origin,
  guildId,
  leagueBase,
  heldRow,
  screenshot,
}) {
  const url = `${origin}/league?guild=${guildId}`;
  const league = `${origin}/api/team/league?*`;
  const action = `${origin}/api/team/action*`;
  const upload = `${origin}/api/team/upload*`;
  const button = (name) => page.getByRole("button", { name, exact: true });
  const updates = [];
  const uploads = [];
  const lock = Promise.withResolvers();
  const rink = heldRow("rink", "edited", {
    source: "rink",
    field: "time",
    seenAt: 10,
    startsAt: Date.parse("2026-11-01T08:30:00Z") / 1000,
    leagueAt: Date.parse("2026-11-01T09:30:00Z") / 1000,
  });
  let data = { ...leagueBase, held: [rink], heldTotal: 201 };
  const read = (route) => route.fulfill({ json: data });
  const decide = async (route) => {
    const body = route.request().postDataJSON();
    updates.push(body);
    if (body.action === "sync-now") {
      await lock.promise;
    } else if (body.seenAt === 10) {
      data = { ...data, held: [{ ...rink, seenAt: 11 }] };
      return route.fulfill({
        status: 400,
        json: { error: "That changed. Look again." },
      });
    } else data = { ...data, held: [], heldTotal: 0 };
    return route.fulfill({ json: { saved: true } });
  };
  const importFile = (route) => {
    uploads.push(route.request().postDataJSON());
    if (uploads.length === 1)
      return route.fulfill({
        status: 400,
        json: { error: "That file isn't a roster.", field: "file" },
      });
    return route.fulfill({
      json: {
        summary: "1 player added",
        rows: 2,
        added: 1,
        skipped: 1,
        warnings: ["Row 2 needs a name."],
      },
    });
  };
  await page.route(league, read);
  await page.route(action, decide);
  await page.route(upload, importFile);
  try {
    await page.goto(url);
    const update = button("Update all");
    await update.evaluate((node) => {
      node.click();
      node.click();
    });
    await update.and(page.locator(":disabled")).waitFor();
    await screenshot("league-updating");
    lock.resolve();
    await page.getByText("Checking the league for 2 teams.").waitFor();
    assert.deepEqual(
      updates.map((row) => row.teamId),
      leagueBase.teams.map((team) => team.id),
    );
    const review = page
      .getByRole("group", { name: "League" })
      .getByRole("button", { name: "Review" });
    assert.match(await review.textContent(), /201/);
    await review.click();
    const row = page
      .getByRole("list", { name: "Changes to review" })
      .getByRole("link");
    await row.click();
    await button("Use rink schedule").waitFor();
    const times = (
      await page.locator(".league-comparison dd").allTextContents()
    ).map((value) => value.replaceAll("\u00a0", " "));
    assert.deepEqual(times, ["1:30 AM PDT", "1:30 AM PST"]);
    await button("Use rink schedule").click();
    await page.getByText("That changed. Look again.").waitFor();
    assert.ok(await button("Keep ours").isDisabled());
    await screenshot("league-stale");
    await button("Refresh change").click();
    // The save and the new empty list can arrive in the same render. Hold
    // history so a second dismissal cannot race the browser's first Back.
    const sheet = page.locator(".league-decision-sheet");
    const onPhone = await sheet.isVisible();
    if (onPhone)
      // The shell goes back through the Navigation API where the browser has it.
      await page.evaluate(() => {
        const back = history.back.bind(history);
        const traverse = window.navigation?.traverseTo;
        const held = [];
        history.back = () => held.push(back);
        if (traverse)
          window.navigation.traverseTo = (key) => {
            held.push(() => traverse.call(window.navigation, key));
            return {};
          };
        window.finishReview = () => {
          history.back = back;
          if (traverse) window.navigation.traverseTo = traverse;
          if (held.length === 1) held[0]();
          return held.length;
        };
      });
    await button("Keep ours").click();
    await page.getByText("No changes to review.").waitFor();
    if (onPhone)
      assert.equal(await page.evaluate(() => window.finishReview()), 1);
    await page.waitForURL(
      (url) =>
        url.searchParams.get("part") === "review" &&
        !url.searchParams.has("change"),
    );
    assert.deepEqual(
      updates.slice(2).map(({ decision, seenAt }) => [decision, seenAt]),
      [
        ["apply", 10],
        ["keep", 11],
      ],
    );
    data = {
      ...data,
      features: { ...data.features, sync: false },
      uploadTeams: [{ ...data.uploadTeams[0], roster: true, schedule: false }],
    };
    await page.goto(url);
    await button("Upload").click();
    const form = page.getByRole("dialog", { name: "Upload" });
    assert.ok(
      await form.getByRole("button", { name: "Schedule" }).isDisabled(),
    );
    assert.equal(
      await form
        .getByRole("button", { name: "Roster" })
        .getAttribute("aria-pressed"),
      "true",
    );
    const file = form.locator('input[type="file"]');
    const submit = form.getByRole("button", { name: "Upload" });
    await submit.click();
    await file.and(page.locator(":focus")).waitFor();
    assert.equal(uploads.length, 0);
    await file.setInputFiles({
      name: "roster.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("name\nAda"),
    });
    await submit.click();
    await form.getByText("That file isn't a roster.").waitFor();
    await screenshot("league-upload-error");
    await submit.click();
    // The file is shown before anything is added.
    await form.getByText("2 players in the file").waitFor();
    assert.equal(uploads[1].check, true);
    await form.getByRole("button", { name: "Add 1 player" }).click();
    const players = form.getByRole("link", { name: "Open players" });
    await players.waitFor();
    const target = new URL(await players.getAttribute("href"), origin);
    assert.equal(target.pathname, "/players");
    assert.equal(target.searchParams.get("team"), data.uploadTeams[0].id);
    assert.equal(uploads[2].check, undefined);
    assert.equal(uploads[2].kind, "roster");
    await screenshot("league-upload-roster");
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await screenshot("league-upload-roster-large");
    await form.getByRole("button", { name: "Done" }).click();
    await form.waitFor({ state: "hidden" });
  } finally {
    lock.resolve();
    await page.unroute(league, read);
    await page.unroute(action, decide);
    await page.unroute(upload, importFile);
  }
}
