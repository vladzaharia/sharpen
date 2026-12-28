import assert from "node:assert/strict";
import { appSwitch } from "../account-controls.mjs";
import { fixtureMedia } from "../browser-media.mjs";
import {
  guildId,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  registration,
  setTextScale,
  sharpeningPayload,
} from "../player-checks/fixture.mjs";
import { payload as gamePayload } from "../player-checks/game.mjs";
import {
  allTours,
  button,
  checkCue,
  chooseTour,
  coach,
  mockTours,
  offer,
  target,
} from "./harness.mjs";

export async function stride({
  browser,
  origin,
  output,
  width,
  height,
  scale = 100,
}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
  });
  await context.clock.install({ time: PINNED_NOW * 1000 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  await fixtureMedia(page);
  const player = await mockPlayer(page, origin, {
    meFields: { gameDay: false },
    apps: [
      {
        id: "player",
        route: "/apps/player",
        servers: [{ guildId, name: "Owls Hockey", icon: null, context: "" }],
      },
      // One app has no menu, and the tours are asked for in the menu.
      {
        id: "gameday",
        route: "/apps/gameday",
        servers: [{ guildId, name: "Owls Hockey", icon: null, context: "" }],
      },
    ],
  });
  const state = await mockTours(page, origin, [
    "strideMessages",
    "strideAnswer",
    "strideIce",
    "strideSlot",
    "strideJoin",
  ]);
  const shot = (id) =>
    page.screenshot({ path: `${output}/stride-${width}-${scale}-${id}.png` });
  try {
    await page.goto(playerUrl(origin, "/profile"));
    await setTextScale(page, scale);
    await offer(page).waitFor();
    assert.equal(
      await offer(page).locator("h2").textContent(),
      "Set reminders",
    );
    assert.equal(
      await offer(page).evaluate((el) => el.contains(document.activeElement)),
      false,
    );
    assert.deepEqual(state.writes, []);
    await shot("invite");
    await button(offer(page), "Not now").click();
    await offer(page).waitFor({ state: "detached" });
    await page.reload();
    await setTextScale(page, scale);
    await target(page, "player-settings-link").waitFor();
    await appSwitch(page).click();
    await button(page, "Guides and tours").waitFor();
    await shot("entry");
    await button(page, "Guides and tours").click();
    const picker = page.locator(".tour-guides");
    await picker.waitFor();
    await allTours(picker);
    for (const label of [
      "Set reminders",
      "Reserve sharpening",
      "Find public ice",
    ])
      assert.equal(await button(picker, label).count(), 1);
    for (const label of ["Join your team", "Answer a game"])
      assert.equal(await button(picker, label).count(), 0);
    await shot("picker");
    await page.goBack();
    await picker.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await page
      .getByRole("dialog", { name: "Switch apps" })
      .waitFor({ state: "detached" });
    await chooseTour(page, "Set reminders");
    const cue = await checkCue(page, "player-settings-link", "1 of 4");
    await shot("profile");
    await button(cue, "Next").click();
    await checkCue(page, "player-messages", "2 of 4");
    await shot("messages");
    await button(cue, "Next").click();
    await checkCue(page, "player-reminders", "3 of 4");
    await shot("reminders");
    await button(cue, "Next").click();
    await checkCue(page, "player-sub-requests", "4 of 4");
    await shot("subs");
    if (width === 390) {
      await page.setViewportSize({ width: 812, height: 375 });
      await checkCue(page, "player-sub-requests", "4 of 4");
      await page.setViewportSize({ width, height });
      await checkCue(page, "player-sub-requests", "4 of 4");
    }
    await button(cue, "Back").click();
    await checkCue(page, "player-reminders", "3 of 4");
    await button(cue, "Next").click();
    await checkCue(page, "player-sub-requests", "4 of 4");
    const done = page.waitForRequest(
      (req) => req.method() === "POST" && req.postDataJSON().status === "done",
    );
    await button(cue, "Done").click();
    await done;
    await coach(page).waitFor({ state: "detached" });
    assert.equal(
      await target(page, "player-sub-requests").evaluate(
        (el) => el.querySelector("input:checked") === document.activeElement,
      ),
      true,
    );
    assert.equal(await button(page, "Messages").count(), 0);
    assert.ok(
      await page.getByRole("list", { name: "Sub positions" }).isVisible(),
    );
    assert.ok(state.reads.every((r) => r.surface === "player"));
    assert.deepEqual(
      state.writes.map((w) => [w.status, w.step]),
      [
        ["dismissed", 0],
        ["started", 0],
        ["started", 1],
        ["started", 2],
        ["started", 3],
        ["started", 2],
        ["started", 3],
        ["done", 3],
      ],
    );
    if (width === 390) {
      // Replay from another page must use the actual Profile destination.
      await page.goto(playerUrl(origin, "/games"));
      await chooseTour(page, "Set reminders");
      await checkCue(page, "player-settings-link", "1 of 4");
      assert.equal(new URL(page.url()).pathname, "/apps/player/profile");
      await page.keyboard.press("Escape");
      await coach(page).waitFor({ state: "detached" });
      await page.waitForFunction(
        (node) => document.activeElement === node,
        await appSwitch(page).elementHandle(),
      );
      assert.equal(state.progress.strideMessages.status, "done");
      state.refuse = true;
      const refused = page.waitForResponse(
        (response) =>
          response.url().includes("/api/tours") && response.status() === 403,
      );
      await page.reload();
      await refused;
      assert.equal(await coach(page).count(), 0);
      assert.equal(await offer(page).count(), 0);
      const again = page.waitForResponse(
        (response) =>
          response.url().includes("/api/tours") && response.status() === 403,
      );
      await appSwitch(page).click();
      await page.getByRole("dialog", { name: "Switch apps" }).waitFor();
      await again;
      assert.equal(await button(page, "Guides and tours").count(), 0);
      await page.keyboard.press("Escape");
      await page
        .getByRole("dialog", { name: "Switch apps" })
        .waitFor({ state: "detached" });
      state.refuse = false;
      await target(page, "player-settings-link").waitFor();
      await chooseTour(page, "Set reminders");
      await checkCue(page, "player-settings-link", "1 of 4");
      await button(cue, "Close tour").click();
      await coach(page).waitFor({ state: "detached" });
    }
    const open = async (path, ...available) => {
      state.available = available;
      for (const id of available) delete state.progress[id];
      const [route, query] = path.split("?");
      await page.goto(playerUrl(origin, route) + (query ? `&${query}` : ""));
      await setTextScale(page, scale);
    };
    const visit = { page, player, state, open, shot, width, origin };
    await joinAndReserve(visit);
    await publicIce(visit);
    await gameReply(visit);
    assert.deepEqual(errors, []);
    assert.deepEqual(player.actions, []);
  } catch (error) {
    await shot("error");
    console.error({
      errors,
      url: page.url(),
      last: state.writes.at(-1),
      body: (await page.locator("body").textContent()).slice(-370),
    });
    throw error;
  } finally {
    await context.close();
  }
}

async function start(page, label) {
  const invitation = offer(page);
  await invitation.waitFor();
  assert.equal(await invitation.locator("h2").textContent(), label);
  await button(invitation, "Start tour").click();
}

async function finish(page) {
  // The next page offers other tours, so this record lands first.
  const saved = page.waitForResponse((response) =>
    response.request().postData()?.includes('"status":"done"'),
  );
  await button(coach(page), "Done").click();
  await coach(page).waitFor({ state: "detached" });
  await saved;
}

async function joinAndReserve({ page, player, open, shot, width }) {
  player.meFields = {
    registered: false,
    personId: null,
    prefs: null,
    teams: [],
    gameDay: false,
  };
  await open("/profile", "strideJoin", "strideMessages");
  await start(page, "Join your team");
  const cue = await checkCue(page, "player-register", "1 of 3");
  await shot("register");
  // The card's button does the step's act and is named after it.
  await cue.locator(".tour-card__act--go").click();
  await checkCue(page, "player-jersey", "2 of 3");
  const form = page.locator(".stride-register");
  // The form stands on My profile, a page: the card stands beside it.
  assert.equal(new URL(page.url()).pathname, "/apps/player/me");
  assert.equal(await form.locator(".coach").count(), 0);
  await shot("jersey");
  await button(cue, "Next").click();
  await checkCue(page, "player-team", "3 of 3");
  await shot("team");
  await page.keyboard.press("Escape");
  await cue.waitFor({ state: "detached" });
  await form.waitFor();
  assert.equal(
    await form.locator("input[name=number]").inputValue(),
    registration.number,
  );

  if (width === 390) {
    player.meFields.registration = {
      ...registration,
      memberships: [{ id: "t1", name: "Ice Owls", numeral: "21" }],
    };
    await open("/profile", "strideJoin");
    await start(page, "Join your team");
    await checkCue(page, "player-register", "1 of 2");
    await target(page, "player-register").click();
    await checkCue(page, "player-memberships", "2 of 2");
    assert.equal(await target(page, "player-jersey").count(), 0);
    await finish(page);
    player.meFields = {
      gameDay: false,
      leagueSuggestions: [
        {
          claimed: true,
          target: "p1",
          name: "Hollander",
          teamName: "Ice Owls",
          league: "League",
          contested: false,
          logo: null,
          numeral: "21",
        },
      ],
    };
    await open("/profile", "strideJoin", "strideMessages");
    await start(page, "Join your team");
    await checkCue(page, "player-claim-pending");
    await shot("claim");
    await finish(page);
  }

  player.meFields = { gameDay: false };
  player.sharpening = sharpeningPayload(PINNED_NOW, { reservations: [] });
  await open("/sharpening", "strideSlot");
  await start(page, "Reserve sharpening");
  await checkCue(page, "player-reserve", "1 of 3");
  await shot("reserve");
  await target(page, "player-reserve").click();
  await checkCue(page, "player-slot-time", "2 of 3");
  assert.equal(await page.locator(".coach").count(), 1);
  await button(cue, "Next").click();
  await checkCue(page, "player-slot-hollow", "3 of 3");
  await shot("hollow");
  await button(cue, "Back").click();
  await checkCue(page, "player-slot-time", "2 of 3");
  await button(cue, "Next").click();
  await checkCue(page, "player-slot-hollow", "3 of 3");
  await finish(page);
  await button(page, "Go back").click();

  if (width === 390) {
    player.sharpening = sharpeningPayload(PINNED_NOW);
    await open("/profile", "strideSlot");
    await chooseTour(page, "Reserve sharpening");
    await checkCue(page, "player-reservation");
    await shot("reservation");
    await finish(page);
    player.sharpening.reservations[0].canChange = false;
    await open("/sharpening", "strideSlot");
    await start(page, "Reserve sharpening");
    await checkCue(page, "player-cancel-only");
    await finish(page);
    player.sharpening.reservations = [];
    player.sharpening.sessions = player.sharpening.sessions.filter(
      (session) => session.full || session.closed,
    );
    await open("/sharpening", "strideSlot");
    await page
      .getByRole("heading", { name: "Sessions", exact: true })
      .waitFor();
    assert.equal(await target(page, "player-reserve").count(), 0);
    assert.equal(await offer(page).count(), 0);
  }
}

async function publicIce({ page, player, open, shot, width }) {
  // Public ice works without a roster, a team, or the sharpening module.
  player.enabledModules = ["stick-puck"];
  const search = "day=2026-12-11&mode=all&view=agenda&types=drop-in&rinks=r2";
  await open(`/schedule?${search}`, "strideIce", "strideMessages");
  await start(page, "Find public ice");
  const cue = await checkCue(page, "player-ice-filter", "1 of 3");
  await shot("calendar");
  await button(cue, "Next").click();
  await checkCue(page, "player-ice-time", "2 of 3");
  const time = target(page, "player-ice-time");
  assert.match(await time.textContent(), /Iceplex/);
  await shot("rink");
  await time.click();
  await checkCue(page, "player-ice-going", "3 of 3");
  await shot("ice");
  await finish(page);
  for (const [key, value] of new URLSearchParams(search))
    assert.equal(new URL(page.url()).searchParams.get(key), value);
  assert.deepEqual(player.icePicks, {});
  player.enabledModules = undefined;
  if (width === 390) {
    await open("/schedule?day=2026-12-10&mode=mine&view=agenda", "strideIce");
    await start(page, "Find public ice");
    await checkCue(page, "player-ice-all", "1 of 4");
    assert.equal(new URL(page.url()).searchParams.get("mode"), "mine");
    await button(cue, "Next").click();
    await checkCue(page, "player-ice-filter", "2 of 4");
    await button(cue, "Next").click();
    await checkCue(page, "player-ice-time", "3 of 4");
    assert.equal(new URL(page.url()).searchParams.get("mode"), "all");
    await button(cue, "Close tour").click();
    await cue.waitFor({ state: "detached" });
    await open(
      "/schedule?day=2026-12-10&mode=all&view=agenda&types=team",
      "strideIce",
    );
    await target(page, "player-ice-filtered").waitFor();
    await chooseTour(page, "Find public ice");
    await checkCue(page, "player-ice-filtered");
    await finish(page);
    assert.equal(new URL(page.url()).searchParams.get("types"), "team");
    player.empty = true;
    await open("/schedule?mode=all", "strideIce");
    await page.getByText("Nothing on").first().waitFor();
    assert.equal(await offer(page).count(), 0);
    player.empty = false;
  }
}

async function gameReply({ page, player, state, open, shot, width, origin }) {
  player.scenario = "day";
  player.meFields = { gameDay: false };
  let game = gamePayload("day", PINNED_NOW);
  function select(id, team) {
    state.gameTeams.set(id, team);
    game.game = { ...game.game, id, teamId: team };
    game.hero = { ...game.hero, game: game.game };
  }
  await page.route(`${origin}/api/player/games/*`, (route) => {
    assert.equal(route.request().method(), "GET");
    assert.ok(route.request().url().includes(game.game.id));
    return route.fulfill({ json: { csrf: "csrf", guildId, ...game } });
  });
  select("g-hero", "t1");
  if (width === 390) {
    // The first tap beside the offer's strip does what it says: the strip stays until the
    // click has landed, since a phone drops the click of a press that changes the page.
    await open("", "strideAnswer");
    await offer(page).waitFor();
    await target(page, "player-game-details").hover();
    await page.mouse.down();
    await page.waitForTimeout(150);
    assert.equal(await offer(page).count(), 1);
    await page.mouse.up();
    await page.getByRole("dialog", { name: /^(Tonight|Today)/ }).waitFor();
    await offer(page).waitFor({ state: "detached" });
  }
  await open("", "strideAnswer");
  await start(page, "Answer a game");
  const cue = await checkCue(page, "player-game-time", "1 of 5");
  const next = async (anchor, count) => {
    await button(cue, "Next").click();
    await checkCue(page, anchor, count);
  };
  await shot("game");
  await next("player-answer", "2 of 5");
  await shot("answer");
  await next("player-late", "3 of 5");
  await shot("late");
  await next("player-game-details", "4 of 5");
  // Below 1100 px the answered game's details are behind "Details", in its sheet. The step
  // opens it by itself the first time, so that it comes once; after Back the reader does.
  const openDetails = async (byCard = false) => {
    const row = page.locator(
      '[role="dialog"] [data-tour="player-game-details"]',
    );
    if (!(await row.count())) {
      const way = target(page, "player-game-details");
      const through = (await way.getAttribute("data-tour-through")) !== null;
      await way.click();
      if (!through) return;
    }
    // The sheet must bring the step's own control into sight, and the card must lead on to it:
    // a row below the fold with a button that only moved the keyboard left the tour stuck.
    await page.waitForFunction(() => {
      const node = document.querySelector(
        '[role="dialog"] [data-tour="player-game-details"]',
      );
      const box = node?.getBoundingClientRect();
      return !!box && box.top >= 0 && box.bottom <= innerHeight;
    });
    if (byCard)
      await cue.getByRole("button", { name: "Open", exact: true }).click();
    else await row.click();
  };
  const tall = page.viewportSize();
  if (width === 390) await page.setViewportSize({ width, height: 600 });
  await openDetails(true);
  await checkCue(page, "player-game-replies", "5 of 5");
  assert.equal(new URL(page.url()).pathname, "/apps/player/games/g-hero");
  await page.setViewportSize(tall);
  await shot("replies");
  if (width === 390) {
    await button(cue, "Back").click();
    await checkCue(page, "player-game-details", "4 of 5");
    assert.equal(new URL(page.url()).pathname, "/apps/player");
    await openDetails();
    await checkCue(page, "player-game-replies", "5 of 5");
    assert.equal(new URL(page.url()).pathname, "/apps/player/games/g-hero");
  }
  await finish(page);
  assert.equal(state.writes.at(-1).game, "g-hero");

  if (width !== 390) return;
  // A limited sub sees their own deadline and position without roster steps.
  player.scenario = "quiet";
  state.gameTeams.set("g-ask", "t2");
  await open("", "strideAnswer");
  // Another game stands open: nothing is offered for the ask that lies shut under it.
  const ask = page.locator('[data-job^="sub-"] button.ui-strip__press');
  await ask.and(page.locator('[aria-expanded="false"]')).waitFor();
  assert.equal(await offer(page).count(), 0);
  await ask.click();
  await start(page, "Answer a game");
  await checkCue(page, "player-game-time", "1 of 4");
  await next("player-turn", "2 of 4");
  await next("player-position", "3 of 4");
  await shot("position");
  await next("player-invite", "4 of 4");
  await shot("invitation");
  await finish(page);

  // A directly selected game retains the calendar return context and its
  // actual reply state. Never substitute the next game from Home.
  for (const [view, second, third] of [
    ["moved", "player-reconfirm"],
    ["full", "player-full"],
    ["waitlist", "player-answer", "player-waiting"],
    ["sub", "player-deadline", "player-position"],
  ]) {
    game = gamePayload(view, PINNED_NOW);
    if (view === "full") game.game.mine = null;
    select(`g-${view}`, `team-${view}`);
    const search =
      "origin=schedule&day=2026-12-11&mode=all&view=agenda&types=team&teams=t1";
    await open(`/games/g-${view}?${search}`, "strideAnswer");
    await start(page, "Answer a game");
    const count = third ? 4 : 3;
    await checkCue(page, "player-game-time", `1 of ${count}`);
    await next(second, `2 of ${count}`);
    if (third) await next(third, `3 of ${count}`);
    await shot(view);
    await next(
      view === "sub" ? "player-invite" : "player-game-replies",
      `${count} of ${count}`,
    );
    await finish(page);
    for (const [key, value] of new URLSearchParams(search))
      assert.equal(new URL(page.url()).searchParams.get(key), value);
    assert.equal(state.writes.at(-1).game, `g-${view}`);
  }
  // Real access can end between a start and a reply. The active guide
  // must disappear as soon as a progress write is refused.
  game = gamePayload("sub", PINNED_NOW);
  select("g-revoked", "lost");
  await open("/games/g-revoked", "strideAnswer");
  const started = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().includes("/api/tours") &&
      response.request().postDataJSON().game === "g-revoked" &&
      response.status() === 200,
  );
  await start(page, "Answer a game");
  await started;
  await checkCue(page, "player-game-time", "1 of 4");
  state.refuse = true;
  const denied = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().includes("/api/tours") &&
      response.status() === 403,
  );
  await button(cue, "Next").click();
  await denied;
  await cue.waitFor({ state: "detached" });
  state.refuse = false;
  const before = state.writes.length;
  game = gamePayload("cancelled", PINNED_NOW);
  select("g-cancelled", "cancelled");
  await open("/games/g-cancelled", "strideAnswer");
  await page.getByText("Cancelled", { exact: true }).first().waitFor();
  assert.equal(await offer(page).count(), 0);
  assert.equal(state.writes.length, before);
}
