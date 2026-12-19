import assert from "node:assert/strict";
import {
  accountControls,
  button,
  command,
  installPhone,
  phoneAgenda,
  settingsIndex,
  userAgent,
  watchTripRendering,
} from "../mobile-browser-fixture.mjs";
import { mockAccount } from "../my-sign-in-check.mjs";

const now = Date.parse("2026-12-11T01:15:00Z") / 1000;
const startsAt = now + 2 * 3600;
const endsAt = startsAt + 75 * 60;

async function captain(h, size, platform, gameDay = "team") {
  const game = h.lineupGame({
    now,
    startsAt,
    endsAt,
    date: "2026-12-10",
    time: "19:15",
    rollCall: { by: null, at: null },
    jersey: "light",
    lockerRoom: "Locker room 2",
  });
  game.roster.published.at = now - 600;
  const t = await h.open(
    size,
    (server) => {
      server.now = now;
      server.games = [game];
    },
    { userAgent: platform && userAgent("Rally", platform) },
  );
  const { page } = t;
  watchTripRendering(page, t.errors);
  await t.context.clock.install({ time: now * 1000 });
  const plan = {
    id: "game-g1",
    kind: "game",
    team: game.team.name,
    title: "Blue Team vs Wolves",
    place: game.rink,
    start: startsAt * 1000,
    end: endsAt * 1000,
    zone: "America/Los_Angeles",
    confirmed: true,
    captain: true,
    cancelled: false,
    jersey: game.jersey,
    room: game.lockerRoom,
    roll: { active: true, expected: 6, arrived: 0, missing: 1, goalies: 1 },
    published: game.roster.published.at * 1000,
    bench: ["Line 1 · Sam Ortiz · Kim Lee · Jo Park"],
  };
  if (platform)
    await installPhone(
      page,
      h.origin,
      platform,
      phoneAgenda("gameday", h.guildId, now, t.server.teams, [
        { gameId: game.id, teamId: game.teamId, role: "skater", plan },
      ]),
      gameDay,
    );
  return { t, plan };
}

export async function run(h, size) {
  const platform = size[0] === "phone" ? "iOS" : "Android";
  const { t, plan } = await captain(h, size, platform);
  const { page } = t;
  const lineup = `${h.url("/g1")}&tab=lineup`;
  const bench = button(page, "Bench sheet");
  const follow = button(page, "Follow team");
  try {
    plan.roll.active = false;
    await page.goto(h.url(""));
    await follow.waitFor();
    assert.equal(
      await follow.evaluate((button) => {
        const box = button.getBoundingClientRect();
        return button.contains(
          document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2,
          ),
        );
      }),
      true,
      "The trip control should be reachable above the rink",
    );
    await h.shot(t, "mobile-home");
    await page.goto(lineup);
    await bench.waitFor();
    await follow.waitFor();
    assert.deepEqual(
      await page
        .locator(".phone-trip > button")
        .evaluateAll((buttons) =>
          buttons.map((button) => [
            button.offsetHeight === buttons[0].offsetHeight,
            getComputedStyle(button).cursor,
          ]),
        ),
      [
        [true, "pointer"],
        [true, "pointer"],
      ],
    );
    await h.shot(t, "mobile-bench");
    await bench.click();
    assert.equal((await command(page, "print")).plan, plan.id);
    await follow.click();
    await button(page, "Stop following").waitFor();
    plan.roll.active = true;
    await h.step(t, "roll").click();
    await button(page, "Stop following").click();
    await follow.waitFor();
    assert.equal(await button(page, "Follow roll call").count(), 0);
    await h.shot(t, "mobile-roll");
    // Outside the viewport check, a crowded toolbar can still push the last
    // filter out of its own group and under the adjacent search control.
    const filters = page.locator(".gd-roll-filters .segmented");
    assert.ok(
      await filters.evaluate(
        (group) => group.scrollWidth <= group.clientWidth + 1,
      ),
      `Attendance filters crowded at ${size[1]}px`,
    );
    const sent = await page.evaluate(() =>
      window.phoneCalls
        .filter((c) => c.action === "follow")
        .map((c) => [c.plan, c.enabled]),
    );
    assert.deepEqual(sent, [
      [plan.id, true],
      [plan.id, false],
    ]);

    await page.goto(`${h.url("/team/calendar")}&team=t1`);
    await page
      .locator(".app-nav")
      .getByRole("link", { name: "Settings" })
      .waitFor();
    assert.equal(await button(page, "Phone").count(), 0);
    assert.equal(
      await page.getByRole("link", { name: "Back", exact: true }).count(),
      0,
    );
    await page
      .locator(".app-nav")
      .getByRole("link", { name: "Settings" })
      .click();
    await button(page, "Upcoming trips").waitFor();
    assert.equal(await page.locator(".app-identity a").count(), 0);
    assert.equal(
      await page
        .getByRole("link", { name: /Switch apps|My apps|Account|Back/ })
        .count(),
      0,
    );
    const brand = page.locator(".app-switcher .app-wordmark");
    assert.equal(
      new URL(await brand.getAttribute("href"), h.origin).pathname,
      "/apps/gameday",
    );
    assert.equal(await button(page, "Find ice").count(), 0);
    await h.shot(t, "mobile-settings");
    await accountControls(page, (name) => h.shot(t, `mobile-${name}`));
    await button(page, "Upcoming trips").click();
    const sheet = page.getByRole("dialog");
    await sheet.getByText("Locker room 2 · Light jersey").waitFor();
    await button(sheet, "Add to calendar").waitFor();
    await button(sheet, "Follow team").waitFor();
    assert.equal(await button(sheet, "Find ice").count(), 0);
    assert.equal(
      await sheet
        .getByRole("switch", { name: /private calendar|Reminders/ })
        .count(),
      0,
    );
    await h.shot(t, "mobile-trip");
    await button(sheet, "Drive estimate").click();
    const estimate = button(sheet, "Estimate drive from here");
    if (platform === "iOS") {
      await estimate.click();
      assert.equal((await command(page, "drive")).plan, plan.id);
    } else {
      await sheet
        .getByRole("spinbutton", { name: "Drive in minutes" })
        .fill("35");
      assert.equal(await estimate.count(), 0);
    }
    await sheet.getByText("Leave 10 min earlier").waitFor();
    await h.shot(t, "mobile-drive");
    await button(sheet, "Use for this trip").click();
    await sheet.getByText("Full schedule").waitFor();
    await sheet.locator(".trip-summary").getByText("6:05 PM").waitFor();

    if (size[0] === "phone") {
      // The cached game can still be from a previous viewer. Neither a
      // print nor a follow command may cross that member boundary.
      const viewer = t.server.viewer;
      t.server.viewer = { ...viewer, discordId: "200000000000000002" };
      await page.goto(lineup);
      await h
        .step(t, "lineup")
        .and(page.locator("[aria-current=step]"))
        .waitFor();
      await command(page, "sync");
      assert.equal(await follow.count(), 0);
      assert.equal(await bench.count(), 0);
      t.server.viewer = viewer;

      // A newer publication cannot print a stale cached bench sheet.
      plan.published -= 1000;
      await page.goto(`${h.url("/g1")}&tab=roll`);
      await follow.waitFor();
      await h.step(t, "lineup").click();
      await h
        .step(t, "lineup")
        .and(page.locator("[aria-current=step]"))
        .waitFor();
      assert.equal(await bench.count(), 0);

      const settings = `${h.url("/team/settings")}&team=t1`;
      const device = `${h.origin}/api/gameday/device**`;
      const denied = "Rally trips are for Captains and Alternates.";
      await page.route(
        device,
        (route) =>
          route.fulfill({
            status: 403,
            json: { error: denied, code: "rally-seat" },
          }),
        { times: 1 },
      );
      const refused = page.waitForResponse(device);
      await page.goto(settings);
      assert.equal((await refused).status(), 403);
      await button(page, "Add email").waitFor();
      await button(page, "Upcoming trips").waitFor({ state: "hidden" });
      assert.equal(await page.getByText(denied, { exact: true }).count(), 0);
      assert.equal((await command(page, "clear")).revoked, true);
      assert.equal(await button(page, "Retry").count(), 0);
      assert.equal(await button(page, "Upcoming trips").count(), 0);
      await h.shot(t, "mobile-manager");
      await page.route(
        device,
        (route) =>
          route.fulfill({
            status: 503,
            json: { error: "Service unavailable." },
          }),
        { times: 1 },
      );
      await page.reload();
      const failure = page.getByText("Couldn’t refresh trips.");
      await failure.waitFor();
      await button(page, "Retry").click();
      await button(page, "Calendar sync").waitFor();
      await failure.waitFor({ state: "hidden" });
      await button(page, "Upcoming trips").click();
      await sheet.getByText("Locker room 2 · Light jersey").waitFor();

      await page.route(`${h.origin}/api/gameday/today**`, (route) =>
        route.fulfill({
          status: 403,
          json: { code: "not-captain", error: "Captains and Alternates only." },
        }),
      );
      await page.goto(h.url(""));
      await button(page, "Sign out").waitFor();
      assert.equal(
        await page.getByRole("link", { name: /My apps|Account|Back/ }).count(),
        0,
      );
    }
    // A result saved after the last shift does not end the trip home.
    const game = t.server.games[0];
    game.startsAt = now - 95 * 60;
    game.endsAt = now - 20 * 60;
    game.status = "final";
    plan.start = game.startsAt * 1000;
    plan.end = game.endsAt * 1000;
    plan.final = true;
    for (const name of ["roll", "bench", "published", "room", "jersey"])
      delete plan[name];
    await page.goto(`${h.url("/g1")}&tab=after`);
    await follow.click();
    await button(page, "Stop following").waitFor();
    await h.shot(t, "mobile-wrap-up");
    await page.getByRole("link", { name: "Game details" }).click();
    await button(page, "Trip").click();
    await sheet.locator(".trip-summary").getByText("Head home").waitFor();
    assert.equal(await button(sheet, "Directions").count(), 0);
    assert.equal(await button(sheet, "Add to calendar").count(), 0);
    await h.shot(t, "mobile-return");
    await button(sheet, "Stop following").click();
    await button(sheet, "Follow team").waitFor();
    assert.equal((await command(page, "follow")).enabled, false);
    assert.deepEqual(t.writes, []);
    assert.deepEqual(t.benchWrites, []);
  } finally {
    await t.context.close();
  }
  if (size[0] === "phone") {
    // The previous installed game-day version still presents a personal trip.
    const { t: previous } = await captain(h, size, platform, true);
    try {
      await previous.page.goto(lineup);
      await button(previous.page, "Follow trip").waitFor();
      assert.equal(await button(previous.page, "Follow team").count(), 0);
    } finally {
      await previous.context.close();
    }
    const { t: legacy, plan: oldPlan } = await captain(
      h,
      size,
      platform,
      false,
    );
    try {
      await legacy.page.goto(lineup);
      await button(legacy.page, "Bench sheet").waitFor();
      assert.equal(await button(legacy.page, "Follow trip").count(), 0);
      await h.step(legacy, "roll").click();
      await button(legacy.page, "Follow roll call").click();
      await button(legacy.page, "Stop following").click();
      const game = legacy.server.games[0];
      game.startsAt = now + 15 * 60;
      oldPlan.start = game.startsAt * 1000;
      await legacy.page.goto(h.url(""));
      await legacy.page.locator(".gd-roll-tools").waitFor();
      await button(legacy.page, "Follow roll call").waitFor();
      assert.equal(await button(legacy.page, "Follow trip").count(), 0);
    } finally {
      await legacy.context.close();
    }
  }
  if (size[0] === "desktop") {
    const { t: web } = await captain(h, size);
    try {
      await web.page.goto(lineup);
      await h
        .step(web, "lineup")
        .and(web.page.locator("[aria-current=step]"))
        .waitFor();
      assert.equal(await button(web.page, "Bench sheet").count(), 0);
      await h.step(web, "roll").click();
      await web.page.locator(".gd-roll-tools").waitFor();
      assert.equal(await button(web.page, "Follow roll call").count(), 0);
      assert.equal(await button(web.page, "Follow trip").count(), 0);
      assert.equal(await button(web.page, "Follow team").count(), 0);
      const account = await mockAccount(web.page, h.origin);
      const settings = `${h.url("/team/settings")}&team=t1`;
      let tripReads = 0;
      await web.page.route(`${h.origin}/api/gameday/device**`, (route) => {
        tripReads++;
        return route.abort();
      });
      await web.page.goto(settings);
      await button(web.page, "Upcoming trips").waitFor();
      await button(web.page, "Link Apple").waitFor();
      assert.equal(await button(web.page, "Calendar sync").count(), 0);
      // Resize across the 42rem content threshold one pixel at a time. The
      // heading menu and section list must switch together in both directions.
      const desktop = web.page.viewportSize();
      for (const width of [741, 740, 741]) {
        await web.page.setViewportSize({ width, height: 820 });
        await settingsIndex(web.page);
      }
      await web.page.setViewportSize(desktop);
      web.server.canPlanTrips = false;
      await web.page.reload();
      await button(web.page, "Add email").waitFor();
      assert.equal(await button(web.page, "Upcoming trips").count(), 0);
      assert.equal(tripReads, 0);
      assert.deepEqual(account.writes, []);
      await h.shot(web, "web-manager-settings");
    } finally {
      await web.context.close();
    }
  }
}
