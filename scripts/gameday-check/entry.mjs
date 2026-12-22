import assert from "node:assert/strict";
import { openTeams } from "../account-controls.mjs";
import { assertAppHeader } from "../browser-media.mjs";

/** Home and the states that stand in for a game: none, several, denied, offline, a game that is gone. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, game, now } = h;
  {
    // A direct game can finish loading while the captain is choosing another app.
    const { page, context } = await open(size);
    const read = Promise.withResolvers();
    const pattern = `${h.origin}/api/gameday/game?*`;
    try {
      await page.route(pattern, async (route) => {
        await read.promise;
        return route.fallback();
      });
      await Promise.all([page.waitForRequest(pattern), page.goto(url("/g1"))]);
      const switcher = page.getByRole("link", { name: "Rally, Switch apps" });
      const picker = page.getByRole("dialog", { name: "Switch apps" });
      await switcher.waitFor();
      const links = await page
        .locator(".app-header a, .app-identity button")
        .elementHandles();
      assert.equal(links.length, 3, "Only Back, Switch apps and My account");
      assert.equal(
        await page.locator(".app-nav, .app-dock, .game-hero").count(),
        0,
      );
      await switcher.press("Enter");
      await picker.locator('[aria-current="page"]:focus').waitFor();
      const footer = picker.getByRole("link", { name: "My apps" });
      await footer.focus();
      read.resolve();
      await page.locator(".gd-steps").waitFor();
      assert.ok(
        await footer.evaluate((node) => node === document.activeElement),
        "Opening the game reset the app picker",
      );
      for (const link of links)
        assert.ok(await link.evaluate((node) => node.isConnected));
      await page.keyboard.press("Escape");
      await picker.waitFor({ state: "hidden" });
      await switcher.and(page.locator(":focus")).waitFor();
    } finally {
      read.resolve();
      await context.close();
    }
  }
  {
    const t = await open(size, (s) => (s.games = []));
    await t.page.goto(url());
    await t.page.getByRole("heading", { name: "No upcoming games" }).waitFor();
    assert.equal(
      await t.page
        .locator(".app-header a[href*='from=app']")
        .getByText("Rally")
        .count(),
      1,
    );
    await noOverflow(t, "none");
    await shot(t, "home-none");
    await t.context.close();
  }
  {
    // A game today: the hero, the steps and one dock button into the game.
    const t = await open(size, (s) => (s.apps = ["gameday", "player"]));
    await t.page.goto(url());
    await t.page.getByRole("link", { name: "Open roll call" }).waitFor();
    assert.equal(await t.page.getByRole("heading", { level: 1 }).count(), 1);
    const header = t.page.locator(".app-header");
    await assertAppHeader(t.page);
    await noOverflow(t, "game day");
    await shot(t, "home-game-day");
    await t.page.getByRole("link", { name: "Open roll call" }).click();
    await t.page.waitForURL(/\/apps\/gameday\/g1\?/);
    await t.page
      .getByRole("heading", { name: "Blue Team vs Wolves" })
      .waitFor();
    assert.equal(await t.page.getByRole("heading", { level: 1 }).count(), 1);
    await header.getByRole("link", { name: "Back", exact: true }).click();
    await t.page.waitForURL(`${url()}&team=t1`);
    await t.context.close();
  }
  {
    // Two teams: a chooser; picking one shows its Home.
    const t = await open(size, (s) => {
      s.teams = [
        { id: "t1", name: "Blue Team", logo: null },
        { id: "t2", name: "Red Team", logo: null },
      ];
      s.games = [
        game("g1", { startsAt: now + 3 * 86400 }),
        game("g2", { teamId: "t2", startsAt: now + 4 * 86400 }),
      ];
    });
    await t.page.goto(url());
    await openTeams(t.page, "Blue Team");
    const red = t.page.getByRole("radio", { name: /Red Team/ });
    await red.waitFor();
    await noOverflow(t, "chooser");
    await shot(t, "home-chooser");
    await red.click();
    await t.page.locator(".header-team").getByText("Red Team").waitFor();
    await t.page.getByRole("heading", { name: "Red Team vs Hawks" }).waitFor();
    const day = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      weekday: "short",
    }).format((now + 4 * 86400) * 1000);
    assert.ok(
      (await t.page.locator(".game-hero__top").textContent()).includes(day),
    );
    await openTeams(t.page, "Red Team");
    assert.ok(await red.isChecked());
    await t.context.close();
  }
  for (const [name, status, code, text] of [
    ["denied", 403, "not-captain", "Captains and Alternates only"],
    ["teams-off", 403, "teams-off", "Teams is off."],
  ]) {
    const t = await open(size, (s) => {
      s.today = (route) =>
        route.fulfill({ status, json: { error: text, code } });
    });
    await t.page.goto(url());
    await t.page.getByText(text).waitFor();
    await t.page
      .getByRole("link", { name: "Rally, Switch apps", exact: true })
      .waitFor();
    await shot(t, `home-${name}`);
    await t.context.close();
  }
  {
    const t = await open(
      size,
      (s) => (s.games = [game("g1", { status: "cancelled" })]),
    );
    await t.page.goto(url("/g1"));
    await t.page.getByText("Cancelled.").waitFor();
    await t.page.getByRole("link", { name: "Change game" }).waitFor();
    await shot(t, "game-cancelled");
    await t.context.close();
  }
  {
    const t = await open(size, (s) => {
      s.today = (route) => route.abort("failed");
    });
    await t.page.goto(url());
    await t.page.getByText("You are offline.").waitFor();
    await t.page.getByRole("button", { name: "Try again" }).first().waitFor();
    await shot(t, "home-offline");
    await t.context.close();
  }
  {
    // Opened in a tab with no session, the apps page goes to sign-in rather than into the app.
    const t = await open(size, (s) => (s.unframed = true));
    const apps = new URL("/apps", url());
    apps.search = new URL(url()).search;
    await t.page.goto(apps.href, { waitUntil: "commit" });
    await t.page.waitForURL((address) =>
      address.pathname.startsWith("/signin"),
    );
    await t.context.close();
  }
}
