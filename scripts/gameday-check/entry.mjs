import assert from "node:assert/strict";
import {
  accountTrigger,
  appSwitch,
  closeAccount,
  openTeams,
  teamChoice,
} from "../account-controls.mjs";
import { asSaid } from "../said.mjs";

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
      const switcher = appSwitch(page);
      const picker = page.getByRole("dialog", { name: "Switch apps" });
      await switcher.waitFor();
      // A game still loading: the header switches apps and opens the account, no dock or hero.
      await page
        .getByRole("banner")
        .getByRole("button", { name: /^My account/ })
        .waitFor();
      assert.equal(await page.locator(".app-dock, .game-hero").count(), 0);
      // Back comes and goes with what the game turns out to be; these two stay.
      const controls = [
        await switcher.elementHandle(),
        await accountTrigger(page).elementHandle(),
      ];
      await switcher.press("Enter");
      await picker.locator('[aria-current="page"]:focus').waitFor();
      const footer = picker.getByRole("link", { name: "My apps" });
      await footer.focus();
      read.resolve();
      await page.getByRole("region", { name: "Roll call" }).first().waitFor();
      assert.ok(
        await footer.evaluate((node) => node === document.activeElement),
        "Opening the game reset the app picker",
      );
      for (const control of controls)
        assert.ok(await control.evaluate((node) => node.isConnected));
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
    await appSwitch(t.page).waitFor();
    await noOverflow(t, "none");
    await shot(t, "home-none");
    await t.context.close();
  }
  {
    // A game today: the hero, the steps and one dock button into the game.
    const t = await open(size, (s) => (s.apps = ["gameday", "player"]));
    await t.page.goto(url());
    // The roll waits under the open job, its count showing; a press brings it up.
    const slab = t.page.getByRole("button", { name: "Roll call 0 of 6" });
    await slab.waitFor();
    assert.equal(await t.page.getByRole("heading", { level: 1 }).count(), 1);
    await appSwitch(t.page).waitFor();
    await noOverflow(t, "game day");
    await shot(t, "home-game-day");
    await slab.click();
    await t.page.getByRole("link", { name: "Open roll call" }).click();
    await t.page.waitForURL(/\/apps\/gameday\/g1\?/);
    await t.page
      .getByRole("heading", { level: 2, name: /^vs Wolves .*Puck drop/ })
      .waitFor();
    assert.equal(await t.page.getByRole("heading", { level: 1 }).count(), 1);
    // The next lineup is a place of the bar itself: Next leads home.
    await h.toPlace(
      t.page,
      /^(\s*, \d+ left)?\s*Next(\s*, \d+ left|\s+\d+ to do)?\s*$/,
    );
    await t.page.waitForURL(`${url()}&team=t1`);
    await t.context.close();
  }
  {
    // Two teams: a chooser; picking one shows its Home.
    const t = await open(size, (s) => {
      s.teams = [
        { id: "t1", name: "Ice Owls", logo: null },
        { id: "t2", name: "Barn Owls", logo: null },
      ];
      s.games = [
        game("g1", { startsAt: now + 3 * 86400 }),
        game("g2", { teamId: "t2", startsAt: now + 4 * 86400 }),
      ];
    });
    await t.page.goto(url());
    await openTeams(t.page, "Ice Owls");
    const red = teamChoice(t.page, /Barn Owls/);
    await red.waitFor();
    await noOverflow(t, "chooser");
    await shot(t, "home-chooser");
    await red.click();
    await closeAccount(t.page);
    await t.page.getByRole("banner").getByText("Barn Owls").waitFor();
    const day = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      weekday: "short",
    }).format((now + 4 * 86400) * 1000);
    // The team's own next game, with its day.
    await t.page
      .getByRole("heading", { name: new RegExp(`^vs Fog Hawks .*${day}$`) })
      .waitFor();
    await openTeams(t.page, "Barn Owls");
    assert.equal(await red.getAttribute("aria-pressed"), "true");
    await t.context.close();
  }
  for (const [name, status, code, text, shown] of [
    [
      "denied",
      403,
      "not-captain",
      "Captains and Alternates only",
      "Captains and Alternates only",
    ],
    ["teams-off", 403, "teams-off", "Teams is off.", "Rally is off"],
  ]) {
    const t = await open(size, (s) => {
      s.today = (route) =>
        route.fulfill({ status, json: { error: text, code } });
    });
    await t.page.goto(url());
    await t.page.getByText(asSaid(shown)).first().waitFor();
    if (name === "denied")
      await t.page.getByRole("link", { name: "Open Stride" }).waitFor();
    await appSwitch(t.page).waitFor();
    await shot(t, `home-${name}`);
    await t.context.close();
  }
  {
    const t = await open(
      size,
      (s) => (s.games = [game("g1", { status: "cancelled" })]),
    );
    await t.page.goto(url("/g1"));
    await t.page.getByRole("region", { name: "Cancelled" }).first().waitFor();
    // The called-off game keeps its own way to another one.
    await t.page
      .getByRole("region", { name: "Cancelled" })
      .first()
      .getByRole("link", { name: "Calendar" })
      .waitFor();
    await shot(t, "game-cancelled");
    await t.context.close();
  }
  {
    const t = await open(size, (s) => {
      s.today = (route) => route.abort("failed");
    });
    await t.page.goto(url());
    await t.page.getByText("Couldn’t load").first().waitFor();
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
