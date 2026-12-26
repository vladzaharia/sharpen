import assert from "node:assert/strict";
import { assertLayerFits } from "./browser-media.mjs";
import { asSaid } from "./said.mjs";

/** Two sources use the same reference. The archived one is the only one we may remove. */
export async function checkSeasonChanges({
  page,
  origin,
  guildId,
  screenshot,
  league,
  season,
  asAdmin,
}) {
  const entry = {
    id: "2120",
    key: "league:second:2120",
    name: "Summer Playoffs 2024",
    source: "Harbor Hockey League",
    first: Date.UTC(2024, 7, 29, 2) / 1000,
    last: Date.UTC(2024, 8, 3, 1) / 1000,
    status: "archived",
  };
  const other = {
    ...entry,
    key: "league:first:2120",
    name: "Winter 2026",
    source: "City league",
    first: Date.UTC(2026, 0, 9, 2) / 1000,
    last: Date.UTC(2026, 1, 4, 1) / 1000,
    status: "running",
  };
  let alone = false;
  let preview = {
    version: 0,
    token: "open",
    deletedAt: null,
    blocking: 1,
    firstBlocker: "pending",
    first: entry.first,
    last: entry.last,
    teams: ["Blue Team", "Red Team"],
    games: 14,
    connected: 2,
    missing: 0,
    reviews: 0,
  };
  const writes = [];
  const reads = [];
  const hold = Promise.withResolvers();
  const match = (url) =>
    url.origin === origin &&
    ["/api/team/season", "/api/team/league", "/api/team/action"].includes(
      url.pathname,
    );
  const routeFor = async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    const deleted = preview.deletedAt !== null;
    if (url.pathname === "/api/team/league")
      return route.fulfill({
        json: {
          ...league,
          seasons: deleted ? (alone ? [] : [other]) : [other, entry],
          deletedSeasons: deleted ? [entry] : [],
          teams: deleted && alone ? [] : league.teams,
          newSeason: null,
        },
      });
    if (url.pathname === "/api/team/season") {
      reads.push(url.searchParams.get("id"));
      return route.fulfill({
        json: {
          ...season,
          ...entry,
          guildId,
          version: preview.version,
          status: preview.blocking ? "running" : entry.status,
          firstGameAt: entry.first,
          lastGameAt: entry.last,
          removal: preview,
          teams: season.teams.filter((team) =>
            preview.teams.includes(team.name),
          ),
          schedule: season.schedule.map((row) => ({
            ...row,
            first: entry.first,
            last: entry.last,
            games: 7,
            overlaps: 0,
          })),
          clashes: [],
        },
      });
    }
    writes.push({
      guild: url.searchParams.get("guild"),
      csrf: req.headers()["x-csrf-token"],
      ...req.postDataJSON(),
    });
    if (writes.length === 1) {
      preview = { ...preview, token: "revised", missing: 2 };
      return route.fulfill({
        status: 400,
        json: { error: "The season changed. Review it again." },
      });
    }
    if (!deleted) {
      await hold.promise;
    }
    preview = {
      ...preview,
      token: deleted ? "restored" : "removed",
      deletedAt: deleted ? null : league.now,
      version: preview.version + 1,
    };
    await route.fulfill({ json: { saved: true, version: preview.version } });
  };
  await page.route(match, routeFor);
  const role = (kind, name, root = page) =>
    root.getByRole(kind, { name, exact: true });
  const button = (name, root) => role("button", name, root);
  const more = button("More");
  const remove = role("menuitem", "Delete season");
  const dialog = role("dialog", `Delete ${entry.name}?`);
  const confirm = button("Delete season", dialog);
  // The arrow before the season's name, or on a phone the bar's.
  const back = button("All seasons")
    .or(button("Back"))
    .filter({ visible: true });
  const openSeason = async () => {
    await role("link", entry.name).click();
    // League still has its own More button while the season loads.
    await role("heading", entry.name).waitFor();
    assert.equal(reads.at(-1), entry.key);
  };
  const open = async () => {
    await more.focus();
    await page.keyboard.press("Enter");
    await remove.focus();
    await page.keyboard.press("Enter");
    await dialog.waitFor();
    // A short viewport opens at the title so the full decision is readable.
    const cancel = button("Keep season", dialog).and(page.locator(":focus"));
    const heading = role("heading", `Delete ${entry.name}?`, dialog);
    await cancel.or(heading.and(page.locator(":focus"))).waitFor();
    await assertLayerFits(dialog, "Delete season");
  };
  try {
    await page.goto(`${origin}/league?guild=${guildId}&part=seasons`);
    const filter = role("searchbox", "Find a season");
    await filter.fill("unknown");
    await button("Clear search").click();
    await filter.fill("2120");
    assert.equal(
      await role("list", "Seasons").getByRole("listitem").count(),
      2,
    );
    await filter.fill("summer");
    await page.waitForURL((url) => url.searchParams.get("q") === "summer");
    await openSeason();
    // The way back returns to the list as it was searched.
    await back.click();
    await page.waitForURL(
      (url) =>
        url.pathname === "/league" &&
        url.searchParams.get("q") === "summer" &&
        url.searchParams.get("part") === "seasons",
    );
    await openSeason();
    // A season with an open game offers no delete, only the way to the game.
    const blocked = role("dialog", `${entry.name} still has games`);
    const openBlocked = async () => {
      await more.focus();
      await page.keyboard.press("Enter");
      await remove.focus();
      await page.keyboard.press("Enter");
      await blocked.waitFor();
      await assertLayerFits(blocked, "Delete season, blocked");
    };
    await openBlocked();
    assert.equal(await confirm.count(), 0);
    await screenshot("season-blocked");
    const seasonUrl = page.url();
    await button("Review games", blocked).click();
    await page.waitForURL((url) => url.pathname === "/games/pending");
    // The address moves before Games is drawn: leaving earlier cuts its own navigation short.
    await page.locator(".office-games__list").waitFor();
    await page.goto(seasonUrl);
    await role("heading", entry.name).waitFor();
    await openBlocked();
    await page.keyboard.press("Escape");
    await blocked.waitFor({ state: "hidden" });
    await more.and(page.locator(":focus")).waitFor();
    preview = {
      ...preview,
      token: "ended",
      blocking: 0,
      firstBlocker: undefined,
      missing: 1,
      reviews: 2,
    };
    await page.reload();
    await open();
    await button("Keep season", dialog).press("Enter");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(writes.length, 0);
    await open();
    assert.ok(await confirm.isDisabled());
    for (const text of [
      entry.source,
      "14 games",
      "Blue Team",
      "Red Team",
      "Aug 28",
      "Sep 2",
    ])
      await dialog.getByText(asSaid(text)).first().waitFor();
    await screenshot("season-delete");
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await dialog.getByRole("checkbox").focus();
    await assertLayerFits(dialog, "Delete season, enlarged");
    await screenshot("season-delete-large");
    await page.keyboard.press("Space");
    assert.ok(await dialog.getByRole("checkbox").isChecked());
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "";
    });
    await confirm.click();
    await dialog.getByRole("alert").waitFor();
    assert.ok(await confirm.isDisabled());
    await screenshot("season-stale");
    await button("Refresh preview", dialog).click();
    const revised = dialog.getByRole("checkbox", {
      name: /2 games without a score/,
    });
    await revised.waitFor();
    assert.equal(await revised.isChecked(), false);
    assert.ok(await confirm.isDisabled());
    await revised.check();
    await Promise.all([
      page.waitForRequest(
        (req) => new URL(req.url()).pathname === "/api/team/action",
      ),
      confirm.evaluate((control) => {
        control.click();
        control.click();
      }),
    ]);
    await confirm.and(page.locator('[aria-disabled="true"]')).waitFor();
    await confirm.press("Enter");
    await page.keyboard.press("Escape");
    assert.ok(await dialog.isVisible());
    assert.equal(writes.length, 2);
    hold.resolve();
    await role("list", "Deleted seasons").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("part"), "seasons");
    const current = role("list", "Seasons");
    await role("link", other.name, current).waitFor();
    assert.equal(await role("link", entry.name, current).count(), 0);
    // Even if the last linked team disappears, the League page still offers recovery.
    alone = true;
    preview = { ...preview, connected: 0 };
    await page.goto(`${origin}/league?guild=${guildId}`);
    const deleted = role("list", "Deleted seasons");
    await deleted.waitFor();
    await screenshot("season-deleted");
    await role("link", entry.name, deleted).click();
    await button("Restore season").click();
    const restore = role("dialog", `Restore ${entry.name}?`);
    await assertLayerFits(restore, "Restore season");
    await restore.getByText("No current team links").waitFor();
    await restore.getByText("No posts for past games.").waitFor();
    await screenshot("season-restore");
    await button("Restore season", restore).click();
    await role("link", entry.name, role("list", "Seasons")).waitFor();
    assert.equal(await deleted.count(), 0);
    assert.deepEqual(
      writes.map((w) => [
        w.guild,
        w.action,
        w.season,
        w.preview,
        w.confirmed,
        w.acknowledged,
      ]),
      [
        [guildId, "season-delete", entry.key, "ended", true, true],
        [guildId, "season-delete", entry.key, "revised", true, true],
        [guildId, "season-restore", entry.key, "removed", true, false],
      ],
    );
    assert.equal(new Set(writes.map((w) => w.requestId)).size, 3);
    assert.ok(writes.every((w) => w.csrf === season.csrf && w.requestId));
    // A stale admin view must not make removal available to a manager.
    asAdmin(false);
    await page.reload();
    await openSeason();
    const [previous, title, trigger] = await Promise.all([
      back.boundingBox(),
      role("heading", entry.name).boundingBox(),
      more.boundingBox(),
    ]);
    assert.ok(
      previous && title && trigger && previous.x < title.x + title.width,
      "The arrow, the season title and More are all on the page",
    );
    await more.click();
    await role("menuitem", "Rename").waitFor();
    assert.deepEqual(await more.boundingBox(), trigger);
    assert.equal(await remove.count(), 0);
    await page.keyboard.press("Escape");
    await back.click();
    await role("list", "Seasons").waitFor();
  } finally {
    hold.resolve();
    asAdmin(true);
    await page.unroute(match, routeFor);
  }
}
