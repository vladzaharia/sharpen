import assert from "node:assert/strict";
import { openAccount } from "../account-controls.mjs";
import { toPlace } from "../gameday-harness.mjs";
import {
  accountControls,
  button,
  closeSettings,
  command,
  installPhone,
  onAccount,
  phoneAgenda,
  task,
  userAgent,
  watchTripRendering,
} from "../mobile-browser-fixture.mjs";
import { mockAccount } from "../my-sign-in-check.mjs";
import { asSaid } from "../said.mjs";

const now = Date.parse("2026-12-11T01:15:00Z") / 1000;
const startsAt = now + 2 * 3600;
const endsAt = startsAt + 75 * 60;

/** Account and Credits are pages of their own: neither waits for the other. */
async function accountDuringLoad(page, url) {
  // Narrow enough that Settings stands as a sheet over a page that scrolls.
  await page.setViewportSize({ width: 1040, height: 570 });
  const settings = page.locator(".stride-settings");
  const credits = Promise.withResolvers();
  await page.route(
    "**/api/gameday/credits**",
    async (route) => {
      await credits.promise;
      await route.fallback();
    },
    { times: 1 },
  );
  try {
    await page.goto(`${url}&tab=account`);
    await page.getByRole("heading", { name: "Account", exact: true }).waitFor();
    await button(page, "Add email").waitFor();
    assert.equal(await button(page, "History").count(), 0);
    // The rows are drawn once the credits are known.
    credits.resolve();
    await page.goto(url);
    await settings.getByRole("link", { name: /^Credits/ }).click();
    await page.getByRole("heading", { name: "Credits", exact: true }).waitFor();
  } finally {
    credits.resolve();
  }
  // A team without Hone+ buys nothing, so its page has no prices.
  await button(page, "History").waitFor();
  // Shut, the focus is back on the row that opened them.
  await button(page, "Back to Settings").click();
  await settings
    .getByRole("link", { name: /^Credits/ })
    .and(page.locator(":focus"))
    .waitFor();
}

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
    title: "Ice Owls vs Wolves",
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
    bench: ["Line 1 · Dolo · Hollander · Dunlop"],
  };
  if (platform)
    await installPhone(
      page,
      h.origin,
      platform,
      phoneAgenda("gameday", h.guildId, now, t.server.teams, [
        { gameId: game.id, teamId: game.teamId, dressMinutes: 10, plan },
      ]),
      gameDay,
    );
  return { t, plan };
}

/** The rows that need this device sit behind its own door, where there are any.
 * @param {import("playwright").Locator} panel */
async function openPhoneRows(panel) {
  const door = panel.getByRole("button", { name: /^This (phone|tablet)$/ });
  if (await door.count()) await door.click();
  return panel;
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
    // Below the desktop width the pane of today is behind Details.
    if (size[1] < 1100) await button(page, "Details").first().click();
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
      "The team control should be reachable above the rink",
    );
    await h.shot(t, "mobile-home");
    await page.goto(lineup);
    // What the phone does for the lineup stands in its setup.
    await button(page, "Lineup setup").click();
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
    await page.keyboard.press("Escape");
    await bench.waitFor({ state: "hidden" });
    plan.roll.active = true;
    // Roll call is a place of the game, reached without leaving the app.
    await page.getByRole("link", { name: /^Change game, / }).click();
    if (size[0] === "phone") await button(page, "Everything").click();
    await page
      .getByRole("link", { name: /^Roll call/ })
      .filter({ visible: true })
      .first()
      .click();
    // Below the desktop width the trip's button stands beside roll call, behind List.
    if (size[1] < 1100) await button(page, "List").click();
    await button(page, "Stop following").click();
    await follow.waitFor();
    assert.equal(await button(page, "Follow roll call").count(), 0);
    await h.shot(t, "mobile-roll");
    // Outside the viewport check, a crowded toolbar can still push the last
    // filter out of its own group and under the adjacent search control.
    const filters = page.getByRole("group", { name: "Show", exact: true });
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
    await page.getByRole("link", { name: "Next", exact: true }).waitFor();
    assert.equal(await button(page, "Phone").count(), 0);
    assert.equal(
      await page.getByRole("link", { name: "Back", exact: true }).count(),
      0,
    );
    // The side draws its other groups with the team's data.
    await page.locator(".calendar-schedule [data-job]").first().waitFor();
    await toPlace(page, "Settings");
    const settings = page.locator(".stride-settings");
    await settings.waitFor();
    const shut = await closeSettings(page);
    const from = page.url();
    const panel = await openAccount(page);
    assert.equal(
      await panel.getByRole("link", { name: /My apps|Back/ }).count(),
      0,
    );
    await panel.getByRole("button", { name: /^This (phone|tablet)$/ }).click();
    await panel.getByRole("link", { name: "Notifications" }).waitFor();
    await panel.getByRole("link", { name: "Calendar sync" }).waitFor();
    await h.shot(t, "rally-mobile-account");
    await panel.getByRole("button", { name: "Back to My account" }).click();
    const localAccount = panel.getByRole("link", {
      name: "Account",
      exact: true,
    });
    const destination = new URL(
      await localAccount.getAttribute("href"),
      h.origin,
    );
    assert.equal(destination.origin, h.origin);
    assert.equal(destination.pathname, "/apps/gameday/team/settings");
    assert.equal(destination.searchParams.get("tab"), "account");
    await localAccount.click();
    await panel.waitFor({ state: "hidden" });
    await onAccount(page).waitFor();
    await page.goBack();
    await page.waitForURL(from);
    if (shut) await toPlace(page, "Settings");
    await settings.waitFor();
    // The way back of the page that was left may stand for a moment longer. Settings has an Account row of its own.
    await page
      .getByRole("link", { name: /Switch apps|My apps|Account|Back/ })
      .and(page.locator(":not(.stride-settings *)"))
      .first()
      .waitFor({ state: "detached" });
    // Behind the sheet the header is inert.
    const brand = page
      .getByRole("banner", { includeHidden: true })
      .getByRole("link", {
        name: "Rally, home",
        exact: true,
        includeHidden: true,
      });
    assert.equal(
      new URL(await brand.getAttribute("href"), h.origin).pathname,
      "/apps/gameday",
    );
    assert.equal(await button(page, "Find ice").count(), 0);
    await h.shot(t, "mobile-settings");
    await accountControls(page, (name) => h.shot(t, `mobile-${name}`));
    // The phone's copy of the schedule opens from the game's own page.
    await page.goto(`${h.url("/g1")}&tab=game`);
    // Below the desktop width it stands behind Details.
    if (size[1] < 1100) await button(page, "Details").click();
    await button(page, "Team schedule").click();
    const sheet = task(page, "Team schedule");
    await sheet.getByText("Locker room 2, Light jersey").waitFor();
    await button(sheet, "Add to calendar").waitFor();
    await button(sheet, "Follow team").waitFor();
    assert.equal(await button(sheet, "Find ice").count(), 0);
    assert.equal(
      await sheet
        .getByRole("switch", { name: /private calendar|Reminders/ })
        .count(),
      0,
    );
    const times = sheet.locator(".trip-summary");
    assert.deepEqual(await times.locator("dt").allTextContents(), [
      "Dressed by",
      "Puck drop",
      "Finish",
    ]);
    const said = await times.locator("dd").allTextContents();
    assert.deepEqual(
      said.map((time) => time.replace(/\s/g, " ")),
      ["7:05 PM", "7:15 PM", "8:30 PM"],
    );
    await button(sheet, "Directions").waitFor();
    for (const label of [
      "Drive estimate",
      "Travel times",
      "Trip",
      "Upcoming trips",
      "Pack",
      "Head home",
    ])
      assert.equal(await page.getByText(label, { exact: true }).count(), 0);
    const refresh = (await command(page, "sync")).snapshot;
    assert.deepEqual(JSON.parse(refresh.refresh), {
      teamIds: null,
      kinds: ["game", "practice", "event"],
    });
    for (const field of ["pack", "leave", "arrive", "back", "headHome"])
      assert.ok(!Object.hasOwn(refresh.plans[0], field));
    await h.shot(t, "mobile-team-schedule");
    await button(sheet, "Add to calendar").click();
    assert.equal((await command(page, "save")).plan, plan.id);
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    if (size[1] < 1100) {
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    }
    const local = page
      .getByRole("dialog")
      .or(page.locator("section.shell-side--task"));
    const named = (name) => task(page, name);
    // Below the desktop width the settings are a sheet again once a part is shut.
    await closeSettings(page);
    await (await openPhoneRows(await openAccount(page)))
      .getByRole("link", { name: "Notifications" })
      .click();
    await local
      .getByRole("switch", { name: "Schedule alerts", exact: true })
      .waitFor();
    assert.equal(await local.getByText(/leave|trip/i).count(), 0);
    await page.keyboard.press("Escape");
    await named("Notifications").waitFor({ state: "hidden" });
    await closeSettings(page);
    await (await openPhoneRows(await openAccount(page)))
      .getByRole("link", { name: "Calendar sync" })
      .click();
    await button(local, "Calendar choices").click();
    await button(local, "Save choices").waitFor();
    for (const kind of ["Games", "Practices", "Team events"])
      await local.getByText(kind, { exact: true }).waitFor();
    for (const kind of ["Public ice", "Sharpening", "Confirmed plans only"])
      assert.equal(await local.getByText(kind, { exact: true }).count(), 0);
    await page.keyboard.press("Escape");
    // From a tablet up the choices are a step, and one press goes one step back.
    if (size[0] !== "phone") {
      await button(local, "Calendar choices").waitFor();
      await page.keyboard.press("Escape");
    }
    await named("Calendar sync").waitFor({ state: "hidden" });

    if (size[0] === "phone") {
      // The cached game can still be from a previous viewer. Neither a
      // print nor a follow command may cross that member boundary.
      const viewer = t.server.viewer;
      t.server.viewer = { ...viewer, discordId: "200000000000000002" };
      await page.goto(lineup);
      await page.getByRole("region", { name: "Lineup", exact: true }).waitFor();
      await command(page, "sync");
      assert.equal(await follow.count(), 0);
      assert.equal(await bench.count(), 0);
      t.server.viewer = viewer;

      // A newer publication cannot print a stale cached bench sheet.
      plan.published -= 1000;
      await page.goto(`${h.url("/g1")}&tab=roll`);
      await button(page, "List").click();
      await follow.waitFor();
      await page.keyboard.press("Escape");
      await follow.waitFor({ state: "detached" });
      // Within the app, so the cached game is still the one on screen.
      await page
        .getByRole("navigation", { name: "Places" })
        .getByRole("link", { name: "Lineup", exact: true })
        .click();
      await page.getByRole("region", { name: "Lineup", exact: true }).waitFor();
      assert.equal(await bench.count(), 0);

      const settings = `${h.url("/team/settings")}&team=t1`;
      const device = `${h.origin}/api/gameday/device**`;
      const denied = "Team schedules are for Captains and Alternates.";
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
      await page.goto(`${settings}&tab=trips`);
      assert.equal((await refused).status(), 403);
      await button(page, "Team schedule").waitFor({ state: "hidden" });
      assert.equal(await page.getByText(denied, { exact: true }).count(), 0);
      assert.equal((await command(page, "clear")).revoked, true);
      assert.equal(await button(page, "Try again").count(), 0);
      assert.equal(await button(page, "Team schedule").count(), 0);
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
      const failure = page.getByText(asSaid("Couldn’t refresh the schedule"));
      await failure.waitFor();
      await button(page, "Try again").click();
      await button(page, "Calendar sync").waitFor();
      await failure.waitFor({ state: "hidden" });
      await button(page, "Team schedule").click();
      await sheet.getByText("Locker room 2, Light jersey").waitFor();

      await page.route(`${h.origin}/api/gameday/today**`, (route) =>
        route.fulfill({
          status: 403,
          json: { code: "not-captain", error: "Captains and Alternates only." },
        }),
      );
      await page.goto(h.url(""));
      await page
        .getByRole("heading", { name: "Captains and Alternates only" })
        .waitFor();
      const expired = await openAccount(page);
      await button(expired, "Sign out").waitFor();
      await openPhoneRows(expired);
      assert.equal(
        await expired
          .getByRole("link", { name: /Settings|Notifications|Calendar sync/ })
          .count(),
        0,
      );
      assert.equal(
        await page.getByRole("link", { name: /My apps|Account|Back/ }).count(),
        0,
      );
    }
    // A captain can follow wrap-up after a final without a personal trip home.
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
    // With no list beside it, wrap-up keeps the pane behind Details at every width.
    await button(page, "Details").click();
    await follow.click();
    await button(page, "Stop following").waitFor();
    await h.shot(t, "mobile-wrap-up");
    await page.getByRole("link", { name: "Game details" }).click();
    // Another place shuts the sheet: below the desktop width its own Details opens it.
    if (size[1] < 1100) await button(page, "Details").click();
    await button(page, "Stop following").waitFor();
    assert.equal(await button(page, "Trip").count(), 0);
    assert.equal(await button(page, "Team schedule").count(), 0);
    assert.equal(await button(page, "Directions").count(), 0);
    assert.equal(await button(page, "Add to calendar").count(), 0);
    await button(page, "Stop following").scrollIntoViewIfNeeded();
    await h.shot(t, "mobile-team-final");
    await button(page, "Stop following").click();
    await follow.waitFor();
    assert.equal((await command(page, "follow")).enabled, false);
    assert.deepEqual(t.writes, []);
    assert.deepEqual(t.benchWrites, []);
  } finally {
    await t.context.close();
  }
  if (size[0] === "phone") {
    // A previous game-day client cannot start a personal trip under Rally.
    const { t: previous } = await captain(h, size, platform, true);
    try {
      await previous.page.goto(lineup);
      await button(previous.page, "Lineup setup").click();
      await button(previous.page, "Bench sheet").waitFor();
      assert.equal(await button(previous.page, "Follow trip").count(), 0);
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
      await button(legacy.page, "Lineup setup").click();
      await button(legacy.page, "Bench sheet").waitFor();
      assert.equal(await button(legacy.page, "Follow trip").count(), 0);
      await legacy.page.keyboard.press("Escape");
      await button(legacy.page, "Bench sheet").waitFor({ state: "hidden" });
      await toPlace(legacy.page, "Roll call");
      // This client is the phone only: the pane is behind List.
      await button(legacy.page, "List").click();
      await button(legacy.page, "Follow roll call").click();
      await button(legacy.page, "Stop following").click();
      const game = legacy.server.games[0];
      game.startsAt = now + 15 * 60;
      oldPlan.start = game.startsAt * 1000;
      await legacy.page.goto(h.url(""));
      if (size[1] < 1100) await button(legacy.page, "Details").first().click();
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
      await web.page
        .getByRole("region", { name: "Lineup", exact: true })
        .waitFor();
      assert.equal(await button(web.page, "Bench sheet").count(), 0);
      await web.page
        .getByRole("navigation", { name: "Places" })
        .getByRole("link", { name: "Roll call", exact: true })
        .click();
      await web.page.getByRole("group", { name: "Roll call" }).waitFor();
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
      const rows = web.page.locator(".stride-settings .list-row__name");
      await web.page.goto(settings);
      await rows.getByText("Account", { exact: true }).waitFor();
      assert.equal(await rows.getByText("Trips and alarms").count(), 0);
      await web.page.goto(`${settings}&tab=account`);
      await button(web.page, "Add email").waitFor();
      assert.equal(await button(web.page, "Team schedule").count(), 0);
      assert.equal(await button(web.page, "Upcoming trips").count(), 0);
      await button(web.page, "Add Apple").waitFor();
      assert.equal(await button(web.page, "Calendar sync").count(), 0);
      const webControls = await openPhoneRows(await openAccount(web.page));
      assert.equal(
        await webControls
          .getByRole("link", { name: /Notifications|Calendar sync/ })
          .count(),
        0,
      );
      await web.page.keyboard.press("Escape");
      await webControls.waitFor({ state: "hidden" });
      // The list of pages is the index at every width, pane or sheet.
      const desktop = web.page.viewportSize();
      await web.page.goto(settings);
      for (const width of [741, 740, 741]) {
        await web.page.setViewportSize({ width, height: 820 });
        await rows.getByText("Account", { exact: true }).waitFor();
      }
      await web.page.setViewportSize(desktop);
      await web.page.goto(`${settings}&tab=account`);
      web.server.canPlanTrips = false;
      await web.page.reload();
      await button(web.page, "Add email").waitFor();
      assert.equal(await button(web.page, "Team schedule").count(), 0);
      assert.equal(tripReads, 0);
      assert.deepEqual(account.writes, []);
      await h.shot(web, "web-manager-settings");
      await accountDuringLoad(web.page, settings);
    } finally {
      await web.context.close();
    }
  }
}
