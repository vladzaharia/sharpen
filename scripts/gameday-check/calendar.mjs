import assert from "node:assert/strict";
import {
  backControl,
  closeAccount,
  openAccount,
  teamChoice,
  toPlace,
} from "../account-controls.mjs";
import { openWithHeaderFocus } from "../browser-media.mjs";
import { settled } from "../calendar-lines.mjs";
import { calendarIcePayload, setTextScale } from "../player-checks/fixture.mjs";

const day = "2026-12-11";
const at = (date, time) => Date.parse(`${date}T${time}:00-08:00`) / 1000;
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const params = (page) => Object.fromEntries(new URL(page.url()).searchParams);
const row = (page, key) => page.locator(`[data-job="${key}"]`);
const strip = (line) => line.locator(".ui-strip__press").first();
const ready = (page) =>
  page.locator(".calendar-schedule [data-job]").first().waitFor();
const action = (line, name) => line.getByRole("link", { name, exact: true });
const change = (line) => line.getByRole("button", { name: /^Change game/ });

/** Opens the line of a plan where it stands. One that the address names is open already. */
async function openPlan(page, key) {
  const line = row(page, key);
  await strip(line).waitFor();
  if ((await strip(line).getAttribute("aria-expanded")) !== "true")
    await strip(line).click();
  await line.locator("section.ui-stack__body").waitFor();
  await settled(page);
  return line;
}

async function closePlan(page, key) {
  await strip(row(page, key)).click();
  await row(page, key).locator("section.ui-stack__body").waitFor({
    state: "detached",
  });
}

const closeDialog = async (page) => {
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
};

async function openCalendar(h, size) {
  const teams = [
    { id: "t1", name: "Ice Owls", logo: h.logo("#6695a7") },
    { id: "t2", name: "Evergreens", logo: h.logo("#169b88") },
  ];
  const startsAt = at(day, "18:30");
  const endsAt = at(day, "19:45");
  const t = await h.open(size, (s) => {
    s.teams = teams;
    s.leagueLinked = true;
    s.now = at(day, "09:00");
    s.games = [
      h.game("g1", {
        team: teams[0],
        opponent: "Northshore",
        date: day,
        startsAt,
        endsAt,
        rink: "Sno-King Kirkland",
        nudgeable: ["p2"],
      }),
      h.game("g2", {
        team: teams[1],
        teamId: teams[1].id,
        opponent: "South Sound",
        date: day,
        startsAt,
        endsAt,
      }),
      h.game("g3", {
        team: teams[0],
        date: "2026-12-13",
        startsAt: at("2026-12-13", "12:00"),
        endsAt: at("2026-12-13", "13:00"),
        opponent: "",
        kind: "practice",
        rink: "Sno-King Snoqualmie B",
        nudgeable: [],
      }),
    ];
  });
  const { page, server } = t;
  const who = {
    viewer: server.viewer,
    guildId: h.guildId,
    csrf: server.csrf,
    timeZone: "America/Los_Angeles",
  };
  const event = {
    id: "e1",
    gameId: "g1",
    teamId: "t1",
    title: "Post-game drinks",
    startsAt: at(day, "23:10"),
    endsAt: at("2026-12-12", "00:20"),
    place: "Rink cafe",
    note: "",
    cancelled: false,
    version: 0,
    counts: { in: 7, out: 0, maybe: 1 },
  };
  await page.route(`${h.origin}/api/gameday/bench/events**`, (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const query = new URL(route.request().url()).searchParams;
    const visible =
      query.get("team") === event.teamId &&
      event.endsAt > Number(query.get("from")) &&
      event.startsAt < Number(query.get("to"));
    const g = server.games.find((game) => game.id === event.gameId);
    const game = g && {
      id: g.id,
      opponent: g.opponent,
      kind: g.kind,
      status: g.status,
      startsAt: g.startsAt,
      endsAt: g.endsAt,
      timeZone: who.timeZone,
      linkedStartsAt: startsAt,
    };
    return route.fulfill({
      json: {
        ...who,
        mayManage: true,
        events: visible ? [{ ...event, game }] : [],
      },
    });
  });
  const picks = {
    "drop-in-2026-12-11": "skater",
    "stick-puck-2026-12-12": "going",
  };
  const personal = [];
  await page.route(`${h.origin}/api/player/ice**`, (route) => {
    const { searchParams } = new URL(route.request().url());
    const ice = calendarIcePayload({
      now: server.now,
      from: searchParams.get("from"),
      to: searchParams.get("to"),
      picks,
    });
    return route.fulfill({ json: { ...who, ...ice } });
  });
  await page.route(`${h.origin}/api/player/action**`, (route) => {
    const payload = route.request().postDataJSON();
    personal.push(payload);
    const { key, going, as } = payload;
    if (going) picks[key] = as || "going";
    else delete picks[key];
    return route.fulfill({ json: { mine: going, as, changed: true } });
  });
  return { ...t, personal };
}

/** Both the old Schedule URL and the new Calendar use the same dates, controls,
 * personal picks and team. No team context may travel with a rink choice. */
export async function run(h, size) {
  const { shot, noOverflow, url, guildId, origin } = h;
  const t = await openCalendar(h, size);
  const { page, server, personal } = t;
  await page.clock.install({ time: server.now * 1000 });
  const room = {
    source: null,
    label: null,
    canReport: true,
    revision: "pending",
  };
  server.games[0].room = room;
  const game = row(page, "game-g1");
  const link = action(game, "Game details");
  const gathering = row(page, "event-e1");
  const pick = row(page, "ice-drop-in-2026-12-11");
  const filter = page.getByRole("button", { name: /^Filter, / });
  const sheet = page.getByRole("dialog");
  await openWithHeaderFocus(
    page,
    `${url("/team/games")}&team=t1&return=%2F%2Funtrusted.test%2F&extra=no`,
    `${origin}/api/gameday/today?*`,
    page.locator(".calendar-schedule"),
  );
  await page.waitForURL(
    (u) => u.pathname.endsWith("/team/calendar") && u.searchParams.has("mode"),
  );
  await ready(page);
  assert.deepEqual(params(page), {
    guild: guildId,
    team: "t1",
    mode: "mine",
    view: "agenda",
    day,
  });
  assert.equal(
    await page.getByRole("link", { name: /Schedule|Ice times/ }).count(),
    0,
  );
  // Where only the bar stands, a page it has no place for is marked in Everything.
  const everything = page.getByRole("button", {
    name: "Everything",
    exact: true,
  });
  const current = page
    .getByRole("link", { name: "Calendar", exact: true })
    .and(page.locator('[aria-current="page"]'));
  if (await everything.isVisible()) {
    await everything.click();
    await current.waitFor();
    await page.keyboard.press("Escape");
    await current.waitFor({ state: "hidden" });
  } else await current.waitFor();
  assert.deepEqual(
    await page
      .locator(".calendar-schedule [data-job]")
      .evaluateAll((rows) => rows.map((entry) => entry.dataset.job)),
    [
      "game-g1",
      "ice-drop-in-2026-12-11",
      "event-e1",
      "ice-stick-puck-2026-12-12",
      "game-g3",
    ],
  );
  await strip(game).getByText("Northshore", { exact: true }).waitFor();
  await openPlan(page, "game-g3");
  await row(page, "game-g3")
    .locator('a.rink-place-link[href*="side=rink"]')
    .waitFor();
  await closePlan(page, "game-g3");
  await strip(gathering).getByText("7 in").waitFor();
  await openPlan(page, "event-e1");
  await gathering.getByText("7 players in", { exact: true }).waitFor();
  await gathering.getByText(/^Until Sat 12:20\sAM PT$/).waitFor();
  await noOverflow(t, "Calendar agenda");
  await shot(t, "calendar-mixed");
  if (size[0] === "phone") {
    await setTextScale(page, 200);
    await noOverflow(t, "Calendar at double text size");
    await shot(t, "calendar-double-text");
    await setTextScale(page, null);
  } else if (size[0] === "tablet") {
    await closePlan(page, "event-e1");
    await setTextScale(page, 75);
    // Below 1100 px the calendar has no side: whose plans is chosen under Filter.
    await page.getByRole("button", { name: /^Filter, / }).click();
    const beside = page.getByRole("dialog");
    await settled(page);
    const choice = (name) =>
      beside
        .getByRole("radiogroup", { name: "Whose" })
        .getByText(name, { exact: true })
        .boundingBox();
    const mine = await choice("My plans");
    const all = await choice("All events");
    assert.equal(mine.y, all.y, "Calendar choices stay on one line");
    await noOverflow(t, "Calendar with smaller text");
    await closeDialog(page);
    await setTextScale(page, null);
    await openPlan(page, "event-e1");
  }
  await gathering.getByRole("link", { name: "After Northshore" }).click();
  await page.locator(".gd-information").waitFor();
  assert.equal(params(page).origin, "schedule");
  await page.goBack();
  await gathering.locator("a:focus").waitFor();
  await openPlan(page, "ice-drop-in-2026-12-11");
  assert.equal(await button(pick, "Skater").isDisabled(), true);
  await button(pick, "Goalie").click();
  // The pick is saved on the open plan, and its line says it once shut.
  await pick.getByRole("button", { name: "Remove pick" }).waitFor();
  await pick
    .locator("section.ui-stack__body")
    .getByText(/, going, goalie$/i)
    .waitFor();
  await closePlan(page, "ice-drop-in-2026-12-11");
  await strip(pick).getByText("Going, goalie").waitFor();
  assert.deepEqual(
    personal.map(({ action, as, team, teamId }) => [action, as, team, teamId]),
    [["ice-pick", "goalie", undefined, undefined]],
  );
  assert.equal(t.writes.length, 0);

  // Closing goes back over what opening added.
  await openPlan(page, "ice-drop-in-2026-12-11");
  const before = await page.evaluate(() => history.length);
  await closePlan(page, "ice-drop-in-2026-12-11");
  await page.waitForURL((u) => !u.searchParams.has("iceTime"));
  assert.equal(await page.evaluate(() => history.length), before);
  await page.goForward();
  await page.waitForURL((u) => u.searchParams.has("iceTime"));
  await page.goBack();
  await page.waitForURL((u) => !u.searchParams.has("iceTime"));

  assert.equal(await filter.getAttribute("aria-label"), "Filter, My plans");
  await filter.click();
  await page.getByRole("dialog", { name: "Filter" }).waitFor();
  await sheet.getByText("My plans", { exact: true }).first().waitFor();
  await shot(t, "calendar-filter");
  const what = sheet.getByRole("group", { name: "What" });
  await button(what, "Practices").click();
  await button(what, "Team events").click();
  await button(what, "Stick and Puck").click();
  await sheet.getByRole("checkbox", { name: /Iceplex/ }).check();
  await sheet
    .getByRole("button", { name: /^(Show \d+|Nothing to show)$/ })
    .click();
  await page.waitForURL((u) => u.searchParams.has("rinks"));
  await page
    .getByRole("button", { name: /^Filter, All events, .*Iceplex/ })
    .waitFor();
  const selection = {
    guild: guildId,
    team: "t1",
    day,
    mode: "all",
    types: "team,drop-in",
    include: "game",
    rinks: "r2",
    view: "month",
  };
  const prior = page.url();
  await page.getByRole("radio", { name: "Month" }).check();
  await page.waitForURL((u) => u.searchParams.get("view") === "month");
  assert.deepEqual(params(page), selection);
  await page.goBack();
  await page.waitForURL(prior);
  await page.goForward();
  await page.waitForURL((u) => u.searchParams.get("view") === "month");
  assert.deepEqual(params(page), selection);
  assert.equal(await gathering.count(), 0);
  await pick.waitFor();
  await noOverflow(t, "Filtered Calendar month");
  assert.deepEqual(
    await page
      .locator(".calendar-schedule__month-day > span:first-child")
      .evaluateAll((days) =>
        days
          .filter((day) => {
            const text = document.createRange();
            text.selectNodeContents(day);
            const cell = day.parentElement.getBoundingClientRect();
            const at = text.getBoundingClientRect();
            return text.getClientRects().length > 1 || at.right > cell.right;
          })
          .map((day) => day.textContent),
      ),
    [],
    "a day's number stands on one line inside its square",
  );
  await shot(t, "calendar-month");
  // In a month the arrows move one day.
  await strip(game).focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForURL((u) => u.searchParams.get("day") === "2026-12-12");
  await page.goBack();
  await page.waitForURL((u) => u.searchParams.get("day") === day);
  const open = { ...selection, replyGame: "g1" };
  await openPlan(page, "game-g1");
  assert.deepEqual(params(page), open);
  await change(game).waitFor();
  await action(game, "Roll call").waitFor();
  await noOverflow(t, "Game overview");
  await shot(t, "calendar-overview");
  await action(game, "Rink guide").click();
  await h.planMark(page, "r1");
  assert.deepEqual(params(page), { ...open, side: "rink/kirkland/1" });
  await page.getByText("Screens", { exact: true }).waitFor();
  Object.assign(room, {
    source: "team",
    label: "3",
    reportedBy: "Kim Lee",
    revision: "1",
  });
  server.revision++;
  await t.advance(21_000);
  await page.getByText("Shared by Kim Lee").first().waitFor();
  await page
    .getByRole("region", { name: "Plan" })
    .locator(
      '.rinks-plan__view:not([data-old]) [data-pin="l3"][aria-pressed="true"]',
    )
    .waitFor();
  await page.goBack();
  await action(game, "Rink guide").waitFor();
  assert.deepEqual(params(page), open);
  const venue = game.locator(".rink-place-link");
  await venue.focus();
  await page.keyboard.press("Enter");
  await h.planMark(page, "r1");
  assert.deepEqual(params(page), { ...open, side: "rink/kirkland/1" });
  await page.goBack();
  await game.locator(".rink-place-link:focus").waitFor();
  assert.deepEqual(params(page), open);
  await link.focus();
  await page.keyboard.press("Enter");
  await page.locator(".gd-information").waitFor();
  assert.deepEqual(params(page), {
    ...open,
    origin: "schedule",
    tab: "game",
  });
  await page.reload();
  await backControl(page).click();
  await game.locator(".ui-strip__press:focus").waitFor();
  assert.deepEqual(params(page), open);
  await closePlan(page, "game-g1");
  await page.waitForURL((u) => !u.searchParams.has("replyGame"));
  assert.deepEqual(params(page), selection);

  await filter.click();
  await sheet.getByRole("checkbox", { name: "Evergreens" }).check();
  await sheet
    .getByRole("button", { name: /^(Show \d+|Nothing to show)$/ })
    .click();
  await strip(row(page, "game-g2")).getByText("South Sound").waitFor();
  assert.deepEqual(params(page), { ...selection, team: "t2" });
  assert.equal(await game.count(), 0);
  assert.equal(await gathering.count(), 0);
  await openAccount(page);
  await teamChoice(page, /^Ice Owls/).click();
  await closeAccount(page);
  await game.waitFor();
  assert.deepEqual(params(page), selection);
  await button(page, "Next month").click();
  await page.waitForURL((u) => u.searchParams.get("day") === "2027-01-11");
  await game.waitFor({ state: "detached" });
  await button(page, "Previous month").click();
  await game.waitFor();
  assert.deepEqual(params(page), selection);
  // The ice is read apart from the games.
  await pick.waitFor();
  // Clearing the filters keeps the list.
  await filter.click();
  await button(sheet, "Clear").click();
  await sheet.getByRole("button", { name: /^Show \d+$/ }).click();
  await page.waitForURL((u) => !u.searchParams.has("rinks"));
  assert.equal(params(page).mode, "all");
  await page
    .getByRole("button", { name: "Filter, All events", exact: true })
    .waitFor();
  // All replies goes to the day of the first plan that waits for one.
  await page.goto(
    `${url("/team/calendar")}&team=t1&day=2026-12-13&view=month&mode=mine`,
  );
  await ready(page);
  if (page.viewportSize().width >= 1100) {
    await button(page, "All replies").click();
  } else {
    // There the same list is a choice under Filter, and the day stays.
    assert.equal(await button(page, "Details").count(), 0);
    await page.getByRole("button", { name: /^Filter, / }).click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("radio", { name: "No reply" }).click();
    await sheet
      .getByRole("button", { name: /^(Show \d+|Nothing to show)$/ })
      .click();
    await page.waitForURL((u) => u.searchParams.get("mode") === "asks");
    await page.goto(
      `${url("/team/calendar")}&team=t1&day=${day}&view=month&mode=asks`,
    );
    await ready(page);
  }
  await page.waitForURL((u) => u.searchParams.get("mode") === "asks");
  assert.equal(params(page).day, day);
  await game.waitFor();
  // A plan that came with the address is closed in place, with nothing under it.
  await page.goto(
    `${url("/team/calendar")}&team=t1&day=${day}&mode=mine&view=agenda&replyEvent=e1`,
  );
  await gathering.locator("section.ui-stack__body").waitFor();
  const entries = await page.evaluate(() => history.length);
  await closePlan(page, "event-e1");
  await page.waitForURL((u) => !u.searchParams.has("replyEvent"));
  assert.equal(await page.evaluate(() => history.length), entries);
  assert.deepEqual(t.errors, []);
  if (size[0] !== "phone") {
    await page.goto(`${url("/team/calendar")}&team=t2&day=2026-12-14`);
    await ready(page);
    await row(page, "ice-drop-in-2026-12-16").waitFor();
    assert.equal(params(page).mode, "all");
    if (page.viewportSize().width >= 1100) {
      await page.getByRole("radio", { name: "My plans" }).click();
    } else {
      await page.getByRole("button", { name: /^Filter, / }).click();
      const sheet = page.getByRole("dialog");
      await sheet.getByRole("radio", { name: "My plans" }).click();
      await sheet
        .getByRole("button", { name: /^(Show \d+|Nothing to show)$/ })
        .click();
    }
    await page
      .getByRole("region", { name: "Days" })
      .getByText("Bye week")
      .waitFor();
    assert.equal(params(page).mode, "mine");
    assert.deepEqual(t.errors, []);
    await t.context.close();
    return;
  }

  // A failed personal feed cannot hide the working game, or vice versa.
  await page.route(`${origin}/api/player/ice**`, (route) =>
    route.fulfill({ status: 503, json: { error: "Rink times unavailable." } }),
  );
  await page.reload();
  await page.getByText("Rink times unavailable").waitFor();
  await openPlan(page, "game-g1");
  await link.waitFor();
  await shot(t, "calendar-ice-failed");
  assert.equal(await pick.count(), 0);

  // A grant lost on return must not reopen cached private fixtures or actions.
  await link.click();
  await page.locator(".gd-information").waitFor();
  server.teams = server.teams.filter(({ id }) => id !== "t1");
  await page.goBack();
  await page.getByRole("heading", { name: "Team not found" }).waitFor();
  assert.equal(await page.getByText("Northshore").count(), 0);
  assert.equal(await button(page, "Add").count(), 0);
  assert.deepEqual(t.errors, []);
  await t.context.close();
  await actions(h);
  await pendingChanges(h);
}

// Editing in Calendar must not take Back away from Game day. Adding from the
// game opens the new fixture only if the captain stayed on the original game.
async function pendingChanges(h) {
  const t = await openCalendar(h, h.sizes[0]);
  const { page, server } = t;
  const home = `${h.url()}&team=t1`;
  await page.goto(home);
  await toPlace(page, "Calendar");
  await ready(page);
  await openPlan(page, "game-g1");
  const month = page.url();
  const edit = Promise.withResolvers();
  server.action = () => edit.promise;
  await change(await openPlan(page, "game-g1")).click();
  const form = page.getByRole("dialog", { name: "Change", exact: true });
  await form.getByLabel("Date").fill("2027-01-11");
  const changed = await t.written(() => button(form, "Save").click());
  assert.equal(changed.gameId, "g1");
  // Back closes a sheet, but not one that is still saving.
  await form.locator('button[type="submit"]:disabled').waitFor();
  await page.goBack();
  await form.waitFor();
  assert.equal(page.url(), month);
  edit.resolve();
  await page.getByText("Game saved.").waitFor();
  await form.waitFor({ state: "detached" });
  // Calendar follows the game to its new day. Back returns, then reaches Game day.
  await page.waitForURL((u) => u.searchParams.get("day") === "2027-01-11");
  await page.goBack();
  await page.waitForURL(month);
  await ready(page);
  assert.equal(await form.count(), 0);
  // Back closes the open game first, then leaves Calendar.
  await page.goBack();
  await page.waitForURL((u) => !u.searchParams.has("replyGame"));
  await page.goBack();
  await page.waitForURL(home);

  await toPlace(page, "Calendar");
  await page.waitForURL((u) => u.searchParams.get("day") === day);
  await ready(page);
  const calendar = page.url();
  for (const leave of [true, false]) {
    const id = leave ? "first" : "second";
    const reply = Promise.withResolvers();
    server.action = async (route, fields) => {
      await reply.promise;
      const startsAt = at(fields.date, fields.time);
      server.games.push(
        h.game(id, { ...fields, startsAt, endsAt: startsAt + 4500 }),
      );
      return route.fulfill({
        json: {
          saved: true,
          changed: true,
          current: { gameId: id },
          revision: ++server.revision,
        },
      });
    };
    const plan = await openPlan(page, "game-g1");
    const opened = page.url();
    await action(plan, "Game details").click();
    await button(page, "Options").click();
    await button(page, "Add game").click();
    const sheet = page.getByRole("dialog", { name: "Add game" });
    await sheet.getByLabel("Team name").fill("Ravens");
    await sheet.getByLabel("Date").fill(day);
    await sheet.getByLabel("Time").fill("20:15");
    const added = await t.written(() => button(sheet, "Add game").click());
    assert.equal(added.action, "game-add");
    assert.equal(added.teamId, "t1");
    if (leave) {
      // Back waits for the save. Going further, as from a held Back button, leaves.
      await sheet.locator('button[type="submit"]:disabled').waitFor();
      await page.goBack();
      await sheet.waitFor();
      await page.evaluate(() => history.go(-2));
      await ready(page);
    }
    reply.resolve();
    await page.getByText("Game added.").first().waitFor();
    if (leave) {
      assert.equal(page.url(), opened);
      await strip(row(page, "game-first")).getByText("Ravens").waitFor();
    } else {
      await page.waitForURL(h.url("/second"));
      await button(page, "Options").waitFor();
    }
  }
  assert.deepEqual(
    t.writes.map(({ action }) => action),
    ["game-edit", "game-add", "game-add"],
  );
  await t.context.close();
}

async function actions(h) {
  const t = await openCalendar(h, h.sizes[0]);
  const { page, server } = t;
  const fixture = server.games[0];
  const next = "2027-01-11";
  server.action = (route, payload) => {
    if (payload.action === "game-add") {
      const startsAt = at(payload.date, payload.time);
      server.games.push(
        h.game("new", {
          ...payload,
          startsAt,
          endsAt: startsAt + 4500,
        }),
      );
      server.revision++;
      return route.fulfill({
        json: {
          saved: true,
          changed: true,
          current: { gameId: "new", status: "scheduled" },
          revision: server.revision,
        },
      });
    }
    if (payload.action !== "game-edit" || !payload.date) return;
    fixture.date = payload.date;
    fixture.startsAt = at(next, "18:30");
    fixture.endsAt = at(next, "19:45");
  };
  const sync = [];
  await page.route(`${h.origin}/api/gameday/bench/league**`, (route) => {
    sync.push(route.request().postDataJSON());
    return route.fulfill({
      json: { saved: true, changed: true, current: { syncedAt: server.now } },
    });
  });
  await page.goto(
    `${h.url("/team/calendar")}&team=t1&day=${day}&view=month&mode=mine`,
  );
  await ready(page);
  const game = row(page, "game-g1");
  const sheet = page.getByRole("dialog");
  const edit = change(game);
  const add = button(page, "Add");
  const nudge = game.getByRole("button", { name: /^Nudge 1/ });
  await openPlan(page, "game-g1");
  await nudge.click();
  // An open line covers the head, so Add is used from the days.
  await closePlan(page, "game-g1");
  await add.click();
  const synced = page.waitForResponse(`${h.origin}/api/gameday/bench/league**`);
  await button(sheet, "Sync now").click();
  await synced;
  assert.deepEqual(
    sync.map(({ action, team }) => [action, team]),
    [["sync-now", "t1"]],
  );
  await add.click();
  await sheet.getByRole("radio", { name: "Event" }).check();
  assert.equal(
    await sheet.locator("input[type=date]").first().inputValue(),
    day,
  );
  // The other kind is a change of the sheet, so it asks before it goes.
  await page.keyboard.press("Escape");
  await button(
    page.getByRole("dialog", { name: /Discard/ }),
    "Discard",
  ).click();
  await sheet.waitFor({ state: "detached" });
  await openPlan(page, "game-g1");
  await edit.click();
  await sheet.getByLabel("Date").fill(next);
  await button(sheet, "Save").click();
  await page.waitForURL((u) => u.searchParams.get("day") === next);
  await openPlan(page, "game-g1");
  await edit.waitFor();
  await closePlan(page, "game-g1");
  await button(page, "Previous month").click();
  await page.waitForURL((u) => u.searchParams.get("day") === day);
  await ready(page);
  await openPlan(page, "event-e1");
  await row(page, "event-e1")
    .getByText(/, new time/)
    .waitFor();
  assert.equal(await game.count(), 0);
  await closePlan(page, "event-e1");
  await button(page, "Next month").click();
  await openPlan(page, "game-g1");
  await game.getByRole("button", { name: /^Cancel game/ }).click();
  await page
    .getByRole("dialog", { name: "Cancel it?" })
    .getByRole("button", { name: "Cancel it" })
    .click();
  await game.getByText("Cancelled").first().waitFor();
  await openPlan(page, "game-g1");
  await game.getByRole("button", { name: /^Restore game/ }).click();
  await edit.waitFor();
  await closePlan(page, "game-g1");
  await add.click();
  assert.equal(await sheet.getByLabel("Date").inputValue(), next);
  await sheet.getByLabel("Team name").fill("Ravens");
  await sheet.getByLabel("Time").fill("14:15");
  await button(sheet, "Add game").click();
  await sheet.waitFor({ state: "detached" });
  assert.deepEqual(
    t.writes.map(({ action }) => action),
    ["game-nudge", "game-edit", "game-cancel", "game-restore", "game-add"],
  );
  assert.equal(t.writes.at(-1).date, next);
  assert.equal(t.writes.at(-1).teamId, "t1");
  assert.equal(params(page).view, "month");
  await strip(row(page, "game-new")).getByText("Ravens").waitFor();
  await openPlan(page, "game-g1");
  await nudge.waitFor();
  await t.context.setOffline(true);
  await game.locator("button[disabled]").first().waitFor();
  assert.equal(await edit.isDisabled(), true);
  assert.equal(await nudge.isDisabled(), true);
  await closePlan(page, "game-g1");
  await add.click();
  // Without a signal the sheet starts on an event, the one kind it can keep.
  assert.equal(
    await sheet.getByRole("radio", { name: "Event" }).isChecked(),
    true,
  );
  assert.equal(
    await sheet.getByRole("radio", { name: "Game", exact: true }).isDisabled(),
    true,
  );
  assert.equal(await button(sheet, "Sync now").isDisabled(), true);
  assert.equal(
    await sheet.getByRole("button", { name: "Add event" }).isDisabled(),
    false,
  );
  await h.shot(t, "calendar-offline");
  assert.deepEqual(t.errors, []);
  await t.context.close();
}
