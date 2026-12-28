import assert from "node:assert/strict";
import { asSaid } from "./said.mjs";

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
  const button = (name, root = page) =>
    root.getByRole("button", { name, exact: true });
  // A task stands at the side of a wide page and is a sheet on a narrower one.
  const wide = page.viewportSize().width >= 1100;
  const task = (name) =>
    page.getByRole(wide ? "region" : "dialog", { name, exact: true });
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
        json: { error: "That file isn’t a roster.", field: "file" },
      });
    return route.fulfill({
      json: {
        summary: "1 player added",
        rows: 2,
        added: 1,
        adds: ["Ada"],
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
    const update = button("Sync all");
    await update.evaluate((node) => {
      node.click();
      node.click();
    });
    await update.and(page.locator(":disabled")).waitFor();
    await screenshot("league-updating");
    lock.resolve();
    await page.getByText(asSaid("Checking the league for 2 teams.")).waitFor();
    assert.deepEqual(
      updates.map((row) => row.teamId),
      leagueBase.teams.map((team) => team.id),
    );
    const review = page
      .getByRole("radiogroup", { name: "League" })
      .getByRole("radio", { name: "Changes, 201 to decide" });
    await review.click();
    const changes = page.getByRole("list", { name: "Changes to decide" });
    await changes.locator(".office-changes__what > button").click();
    const pane = task(rink.opponent);
    await button("Use rink schedule", pane).waitFor();
    const times = (await pane.locator("dd").allTextContents()).map((value) =>
      value.replaceAll("\u00a0", " "),
    );
    assert.deepEqual(times, ["1:30 AM PDT", "1:30 AM PST"]);
    await button("Use rink schedule", pane).click();
    await pane
      .getByRole("alert")
      .getByText(asSaid("That changed. Look again."))
      .waitFor();
    assert.ok(await button("Keep ours", pane).isDisabled());
    await screenshot("league-stale");
    await button("Refresh change", pane).click();
    // The save and the new empty list can arrive in the same render. Hold
    // history so a second dismissal cannot race the browser's first Back.
    if (!wide)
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
    await button("Keep ours", pane).click();
    await page.getByText("Nothing to decide").waitFor();
    if (!wide)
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
    // The last change answered leaves the focus on what stands in its place.
    await page.locator(":focus", { hasText: "Nothing to decide" }).waitFor();
    // Cancelling a game asks first, and says who is told.
    const gone = heldRow("gone", "missing", {
      tells: { players: 2, channel: false },
    });
    const settled = data;
    data = { ...data, held: [gone], heldTotal: 1 };
    await page.reload();
    await changes.locator(".office-changes__what > button").click();
    await button("Cancel game", task(gone.opponent)).click();
    const sure = page.getByRole("dialog", { name: /^Cancel / });
    await sure.getByText("Tells 2 players who are in or maybe").waitFor();
    await page.keyboard.press("Escape");
    await sure.waitFor({ state: "hidden" });
    data = settled;
    await page.reload();
    await page.getByText("Nothing to decide").waitFor();
    await page.goto(url);
    // With no source to update, the file is the page's own button and not in its menu.
    await button("More").click();
    await page.getByRole("menuitem", { name: "Rulebook" }).waitFor();
    assert.equal(
      await page.getByRole("menuitem", { name: "Add from a file" }).count(),
      0,
    );
    await page.keyboard.press("Escape");
    await screenshot("league-upload-only");
    await button("Add from a file").click();
    const form = task("Add from a file");
    // Only a roster can come in, so there is nothing to choose, and the field says so.
    const file = form.getByLabel(/^Roster/);
    await file.waitFor({ state: "attached" });
    assert.equal(await form.getByRole("radio").count(), 0);
    const submit = form.getByRole("button", { name: "Upload" });
    // Nothing can be sent before a file is chosen.
    assert.ok(await submit.isDisabled());
    assert.equal(uploads.length, 0);
    await file.setInputFiles({
      name: "roster.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("name\nAda"),
    });
    await submit.click();
    await form.getByText(asSaid("That file isn’t a roster.")).waitFor();
    await screenshot("league-upload-error");
    await submit.click();
    // The file is shown before anything is added.
    await form.getByText("2 players in the file").waitFor();
    await form.getByText("To add", { exact: true }).waitFor();
    assert.equal(uploads[1].check, true);
    await form.getByRole("button", { name: "Add 1 player" }).click();
    // The task keeps its name and says whose roster it is.
    const done = task("Add from a file");
    await done.getByText(asSaid("Row 2 needs a name.")).waitFor();
    await done
      .getByText(`${data.uploadTeams[0].name} roster`, { exact: true })
      .waitFor();
    const players = done.getByRole("link", { name: "Open players" });
    await players.waitFor();
    const target = new URL(await players.getAttribute("href"), origin);
    assert.equal(target.pathname, "/people");
    assert.equal(target.searchParams.get("team"), data.uploadTeams[0].id);
    assert.equal(uploads[2].check, undefined);
    assert.equal(uploads[2].kind, "roster");
    await screenshot("league-upload-roster");
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await screenshot("league-upload-roster-large");
    await button("Done", done).click();
    await done.waitFor({ state: "hidden" });
    if (wide) {
      // The page's button works every time, and another place closes what it opened.
      const entry = button("Add from a file");
      const seasons = page
        .locator(".office-league__places")
        .getByRole("radio", { name: "Seasons" });
      const picked = {
        name: "roster.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("name\nAda"),
      };
      await entry.click();
      await form.getByRole("button", { name: "Close" }).click();
      await form.waitFor({ state: "hidden" });
      await page.waitForURL((url) => !url.searchParams.has("part"));
      await entry.click();
      await file.setInputFiles(picked);
      await seasons.click();
      const ask = page.getByRole("dialog", { name: "Discard changes?" });
      await ask
        .getByRole("button", { name: /^(Cancel|Keep editing)$/ })
        .click();
      await form.waitFor();
      await seasons.click();
      await button(/^Discard( changes)?$/, ask).click();
      await page.waitForURL(
        (url) => url.searchParams.get("part") === "seasons",
      );
      await form.waitFor({ state: "hidden" });

      // Another server is picked with a button, and unsaved words are asked about once.
      const other = "100000000000000009";
      const grants = {
        administrator: true,
        manager: true,
        operator: true,
        scheduler: true,
        enabledModules: ["team", "sharpening", "stick-puck"],
      };
      const lists = /\/api\/(profile-)?servers(\?.*)?$/;
      const two = (route) =>
        route.fulfill({
          json: {
            servers: [
              { id: guildId, name: "North Shore", ...grants },
              { id: other, name: "South Bay", ...grants },
            ],
          },
        });
      await page.route(lists, two);
      await page.goto(`${url}&part=upload`);
      await file.setInputFiles(picked);
      const pick = async () => {
        const south = page.getByRole("button", { name: /South Bay/ });
        if (!(await south.isVisible())) {
          await button("My account").click();
          await page.getByRole("button", { name: /^Switch server/ }).click();
        }
        await south.click();
      };
      await pick();
      await ask
        .getByRole("button", { name: /^(Cancel|Keep editing)$/ })
        .click();
      assert.equal(new URL(page.url()).searchParams.get("guild"), guildId);
      await pick();
      await button(/^Discard( changes)?$/, ask).click();
      await page.waitForURL((now) => now.searchParams.get("guild") === other);
      assert.equal(await ask.count(), 0);
      await page.unroute(lists, two);
    }

    // A team's sheet and one source's attempts have an address: a reload brings them back.
    const [team] = leagueBase.teams;
    const source = {
      id: JSON.stringify([team.id, "schedule-check"]),
      name: team.name,
      task: "Game schedule",
      attempts: [
        {
          id: "failed",
          at: Date.parse("2026-11-01T08:00:00Z"),
          outcome: "Failed",
        },
      ],
    };
    const history = (url) =>
      url.pathname === "/api/settings" && url.searchParams.get("sync") === "1";
    await page.route(history, (route) => route.fulfill({ json: [source] }));
    data = leagueBase;
    await page.goto(`${url}&side=league/${team.id}`);
    const sheet = task(team.name);
    await sheet.locator("button.office-league__feed").first().click();
    const attempts = page.getByRole("list", { name: "Attempts" });
    await attempts.getByText("Failed", { exact: true }).waitFor();
    await screenshot("league-attempts");
    await page.reload();
    await attempts.getByText("Failed", { exact: true }).waitFor();
    assert.equal(
      new URL(page.url()).searchParams.get("side"),
      `league/${team.id}/${source.id}`,
    );
    await page.goto(`${url}&side=league/${team.id}`);
    await sheet.waitFor();
    await page.goto(`${url}&side=league/nobody`);
    await page.waitForURL((now) => !now.searchParams.has("side"));
    await page.unroute(history);
  } finally {
    lock.resolve();
    await page.unroute(league, read);
    await page.unroute(action, decide);
    await page.unroute(upload, importFile);
  }
}
