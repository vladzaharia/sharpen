import assert from "node:assert/strict";
import {
  backTo,
  fixtureMedia,
  openWithHeaderFocus,
} from "../browser-media.mjs";
import { dismissals, gameNotice } from "../game-notice-check.mjs";
import {
  eventFixtures,
  guildId,
  homePayload,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  setTextScale,
  settle,
  zone,
} from "./fixture.mjs";
import { payload } from "./game.mjs";

const now = PINNED_NOW;
const start = now + 9.5 * 3600;
const drinks = start + 125 * 60;

function match() {
  const data = payload("published", now);
  const game = data.game;
  game.startsAt = start;
  game.endsAt = start + 75 * 60;
  game.place = data.rink;
  data.sharpening = null;
  const notice = {
    id: "first",
    gameId: game.id,
    audience: "team",
    by: "Sam Ortiz",
    text: "Use the west entrance.",
    createdAt: now - 600,
    updatedAt: now - 60,
    version: 2,
  };
  data.hero.announcements = [
    notice,
    {
      ...notice,
      id: "older",
      by: null,
      text: "Bring dark jerseys.",
      updatedAt: now - 400,
    },
    { ...notice, id: "other", gameId: "g2", text: "Other team’s note" },
    { ...notice, id: "draft", audience: "private", text: "Private draft" },
  ];
  const gathering = {
    ...eventFixtures({ "ev-open": drinks })[0],
    gameId: game.id,
    game: {
      id: game.id,
      startsAt: start,
      linkedStartsAt: start,
      endsAt: game.endsAt,
      kind: game.kind,
      opponent: game.opponent,
      status: game.state,
      timeZone: zone,
    },
    timeZone: zone,
    title: "Post-game drinks",
    place: "Booth 12",
    endsAt: drinks + 70 * 60,
  };
  const twin = {
    ...gathering,
    id: "other-team",
    gameId: "g2",
    game: { ...gathering.game, id: "g2" },
    teamId: "t2",
    teamName: "Purple Team",
    place: "Other rink",
  };
  const later = {
    ...gathering,
    id: "off-week",
    title: "Team breakfast",
    startsAt: drinks + 8 * 86400,
    endsAt: drinks + 8 * 86400 + 3600,
  };
  data.hero.events = [gathering, later];
  const home = {
    ...homePayload("day", now),
    hero: data.hero,
    stream: [twin, gathering].map((event) => ({
      kind: "event",
      actBy: null,
      startsAt: event.startsAt,
      event,
    })),
    sharpening: [],
    lastGame: null,
  };
  return { data, home, game, gathering, twin, notice };
}

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const link = (page, name) => page.getByRole("link", { name, exact: true });
const row = (page, hasText) => page.locator(".calendar-row", { hasText });
const replies = (page) =>
  page.getByRole("dialog", { name: "Post-game drinks" });
const noLeaks = async (page) => {
  assert.doesNotMatch(
    await page.locator(".player-page").textContent(),
    /Other team’s note|Private draft|Other rink/,
  );
};

// A practice can stay "started" in the API long after its scheduled end.
// The device is three hours ahead. A refresh sent during practice arrives
// afterward, while the reader is looking at a teammate's line.
async function practiceEnd({ browser, origin, output }) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  const pending = Promise.withResolvers();
  try {
    const page = await context.newPage();
    await page.clock.setSystemTime((now + 3 * 3600) * 1000);
    await fixtureMedia(page);
    await mockPlayer(page, origin);
    const api = `${origin}/api/player`;
    const data = payload("started", now);
    Object.assign(data.game, {
      kind: "practice",
      opponent: "",
      opponentTeamLogo: null,
      place: data.rink,
      endsAt: now + 27,
    });
    const base = { guildId, csrf: "csrf" };
    const home = {
      ...homePayload("day", now),
      hero: data.hero,
      stream: [],
      sharpening: [],
      lastGame: null,
    };
    await page.route(`${api}?*`, (route) =>
      route.fulfill({ json: { ...base, ...home } }),
    );
    await page.route(`${api}/games/g1?*`, async (route) => {
      const json = { ...base, ...data };
      if (json.now === data.game.endsAt - 1) await pending.promise;
      await route.fulfill({ json });
    });
    await page.goto(playerUrl(origin));
    const hero = page.getByRole("region", { name: "Next", exact: true });
    await hero.getByText("On the ice", { exact: true }).waitFor();
    await link(page, "Open game").click();
    await page.getByRole("button", { name: /Lineup$/ }).click();
    await page.getByRole("heading", { name: "Line 1", exact: true }).waitFor();
    const next = page.waitForRequest(`${api}/games/g1?*`);
    data.now = data.game.endsAt - 1;
    data.rink = "Iceplex Rink 3";
    data.game.place = data.rink;
    await page.clock.fastForward(21000);
    await next;
    await page.clock.fastForward(6000);
    const over = page.getByText("Practice is over", { exact: true });
    // What the reader was looking at is still open after the end.
    const lineup = page.getByRole("region", { name: "Lineup", exact: true });
    const teammate = lineup.getByRole("link", { name: "Ann Wu", exact: true });
    await page
      .getByRole("button", { name: /^Opponent Watch/ })
      .waitFor({ state: "detached" });
    await teammate.waitFor();
    await page.getByRole("button", { name: /^Practice/ }).click();
    await over.waitFor();
    pending.resolve();
    // Wait until the delayed read has actually painted.
    await link(page, data.rink).waitFor();
    await settle(page);
    await over.waitFor();
    const main = page.getByRole("main");
    assert.doesNotMatch(
      await main.textContent(),
      /late|skaters|Who’s in|Open goal|Awaiting result|No score reported/i,
    );
    assert.equal(await page.getByRole("radio").count(), 0);
    await page.screenshot({ path: `${output}/practice-ended.png` });
    await setTextScale(page, 200);
    await settle(page);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({ path: `${output}/practice-ended-zoom.png` });
    await setTextScale(page, null);
    data.now = data.game.endsAt + 3 * 3600;
    home.now = data.now;
    await backTo(page, "Home").click();
    await settle(page);
    await page.clock.fastForward(21000);
    await hero.getByRole("heading", { name: /^Practice Ended/ }).waitFor();
    assert.doesNotMatch(await hero.textContent(), /late|of 11|No goalie/i);
    await page.screenshot({ path: `${output}/practice-ended-home.png` });
    await link(page, "Practice details").click();
    await page.getByRole("button", { name: /Lineup$/ }).click();
    await teammate.waitFor();
    assert.doesNotMatch(await lineup.textContent(), /late/i);
    assert.equal(await lineup.getByRole("img", { name: /late/i }).count(), 0);
  } finally {
    pending.resolve();
    await context.close();
  }
}

// The inline list starts below the fold on a small phone. A late or Out
// player still needs every message, even while a dismissal is in flight.
async function phoneNotices({ browser, origin, output }) {
  const page = await browser.newPage({
    viewport: { width: 320, height: 568 },
    reducedMotion: "reduce",
  });
  const pending = Promise.withResolvers();
  try {
    await fixtureMedia(page);
    await mockPlayer(page, origin);
    const { data, home, game, notice } = match();
    const older = data.hero.announcements[1];
    const base = { guildId, csrf: "notice-csrf" };
    await page.route(`${origin}/api/player?*`, (route) =>
      route.fulfill({ json: { ...base, ...home } }),
    );
    await page.route(`${origin}/api/player/games/g1?*`, (route) =>
      route.fulfill({ json: { ...base, ...data } }),
    );
    const writes = await dismissals(page, origin, base, async (route) => {
      await pending.promise;
      return route.fulfill({ json: { dismissed: true } });
    });
    const { region, dismiss, shows } = gameNotice(page);
    const list = page.locator(".game-announcements");
    const all = link(page, "All announcements");
    const message = region.getByRole("status");
    game.mine.late = true;
    game.mine.runningLate = { at: now, minutes: 15 };
    notice.text =
      "Use the west entrance. The lobby doors are locked. The rink office moved us to room 4. Get your jersey from Sam before warmup. Leave bags in our room and take skates to the bench. The first line is on the ice at 9:10. If you need a ride back, meet Kim at the west gate.";
    data.hero.announcements.push({ ...notice, id: "blank", text: "  " });
    // Each surface can receive its first announcement after the header.
    for (const path of ["/games/g1", ""])
      await openWithHeaderFocus(
        page,
        playerUrl(origin, path),
        `${origin}/api/player${path}?*`,
        region,
      );
    await all.waitFor();
    await shows(notice.text);
    await button(page, "15 minutes late").waitFor();
    await page.screenshot({ path: `${output}/announcement-phone.png` });
    await page.locator(".game-hero").click();
    await page.keyboard.press("Escape");
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    const poll = page.waitForResponse(`${origin}/api/player?*`);
    await page.clock.fastForward(21000);
    await poll;
    await shows(notice.text);
    await page.evaluate(() => scrollTo(0, 0));
    await setTextScale(page, 200);
    await shows(notice.text);
    assert.ok(await region.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await page.screenshot({ path: `${output}/announcement-phone-zoom.png` });
    assert.deepEqual(writes, []);
    await dismiss.focus();
    await page.keyboard.press("Shift+Tab");
    assert.ok(await message.evaluate((el) => el === document.activeElement));
    await page.keyboard.press("End");
    await page.keyboard.press("Tab");
    assert.ok(await dismiss.evaluate((el) => el.matches(":focus-visible")));
    await page.keyboard.press("Enter");
    await shows(older.text);
    assert.ok(await message.evaluate((el) => el === document.activeElement));
    await page.keyboard.press("Enter");
    await shows(older.text);
    const saved = page.waitForResponse("**/api/announcements/dismiss*");
    pending.resolve();
    await saved;
    assert.deepEqual(writes, [
      {
        team: game.teamId,
        gameId: game.id,
        announcementId: notice.id,
        expectedVersion: notice.version,
      },
    ]);
    // A fresh authorized read knows the exact version dismissed. Home
    // still lists that newest note while the next unread one stays up.
    notice.dismissed = true;
    Object.assign(game.mine, { status: "out", late: false, runningLate: null });
    await page.reload();
    await shows(older.text);
    const out = page.getByRole("radio", { name: "Out", exact: true });
    assert.ok(await out.isChecked());
    await out.scrollIntoViewIfNeeded();
    await list.getByText(notice.text).waitFor();
    await page.screenshot({ path: `${output}/announcement-out.png` });
    await all.click();
    await list.getByText(older.text).waitFor();
    await shows(older.text);
    await Promise.all([
      page.waitForResponse("**/api/announcements/dismiss*"),
      dismiss.click(),
    ]);
    await region.waitFor({ state: "hidden" });
    assert.deepEqual(await list.locator("p").allTextContents(), [
      notice.text,
      older.text,
    ]);
    assert.deepEqual(writes[1], {
      team: game.teamId,
      gameId: game.id,
      announcementId: older.id,
      expectedVersion: older.version,
    });
    older.dismissed = true;
    await page.reload();
    await list.getByText(older.text).waitFor();
    assert.equal(await region.count(), 0);
    // An edit is new even when its previous version was dismissed.
    notice.version++;
    notice.dismissed = false;
    notice.text = "Meet at the east gate instead.";
    await page.clock.fastForward(21000);
    await shows(notice.text);
    // A key press begun on this version cannot dismiss the next one.
    await dismiss.focus();
    await page.keyboard.down("Space");
    notice.version++;
    notice.text = "The east gate opens at 9.";
    await page.clock.fastForward(21000);
    await shows(notice.text);
    await page.keyboard.up("Space");
    await shows(notice.text);
    await page.context().setOffline(true);
    await dismiss.press("Enter");
    await region.waitFor({ state: "hidden" });
    assert.ok(
      await page
        .getByRole("main")
        .evaluate((el) => el === document.activeElement),
    );
    await list.getByText(notice.text).waitFor();
    const online = page.waitForResponse(`${origin}/api/player/games/g1?*`);
    await page.context().setOffline(false);
    await page.clock.fastForward(21000);
    await online;
    await settle(page);
    assert.equal(await region.count(), 0);
    assert.equal(writes.length, 2);
  } finally {
    pending.resolve();
    await page.context().close();
  }
}

export default async function check({ browser, origin, output }) {
  await practiceEnd({ browser, origin, output });
  await phoneNotices({ browser, origin, output });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    timezoneId: "America/New_York",
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    await fixtureMedia(page);
    const state = await mockPlayer(page, origin);
    const { data, game, home, notice, gathering, twin } = match();
    const base = { guildId, csrf: "csrf" };
    const api = `${origin}/api/player`;
    let denied = false;
    let lost;
    let loseNext = false;
    let held;
    await page.route(`${api}?*`, (route) =>
      route.fulfill({ json: { ...base, ...home } }),
    );
    await page.route(`${api}/games/g1?*`, async (route) => {
      await held;
      return denied
        ? route.fulfill({ status: 404, json: { error: "Not found." } })
        : route.fulfill({ json: { ...base, ...data } });
    });
    await page.route(`${api}/action*`, (route) => {
      const body = route.request().postDataJSON();
      state.actions.push(body);
      const event = [gathering, twin].find(
        (event) => event.id === body.eventId,
      );
      if (!event || denied)
        return route.fulfill({
          status: 400,
          json: { error: "Event not found." },
        });
      if (lost && lost.requestId === body.requestId)
        return route.fulfill({ json: lost.result });
      if (body.expectedVersion !== event.myAnswerVersion)
        return route.fulfill({
          status: 409,
          json: { error: "Answers changed." },
        });
      event.myAnswer = body.answer;
      event.myAnswerVersion = (event.myAnswerVersion ?? -1) + 1;
      event.counts = { in: 0, maybe: 0, out: 0, [body.answer]: 1 };
      const result = {
        answer: {
          eventId: event.id,
          status: event.myAnswer,
          version: event.myAnswerVersion,
          changed: true,
        },
        counts: event.counts,
      };
      if (loseNext) {
        loseNext = false;
        lost = { requestId: body.requestId, result };
        return route.fulfill({
          status: 503,
          json: { error: "Reply not confirmed." },
        });
      }
      return route.fulfill({ json: result });
    });
    const refresh = async () => {
      const result = page.waitForResponse((response) =>
        response.url().startsWith(`${api}/games/g1?`),
      );
      await page.clock.fastForward(21000);
      await result;
    };
    const shot = async (name) => {
      await settle(page);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await page.screenshot({ path: `${output}/extras-${name}.png` });
    };
    await page.goto(playerUrl(origin));
    await link(page, "All announcements").waitFor();
    const announcements = page.locator(".game-announcements");
    const { region, shows } = gameNotice(page);
    await shows(notice.text);
    const blue = row(page, "Post-game drinks · Blue Team");
    const purple = row(page, "Post-game drinks · Purple Team");
    const open = (where) => where.locator(".calendar-action button").click();
    const reply = async (where, choice) => {
      await open(where);
      await button(replies(page), choice).click();
      await replies(page).waitFor({ state: "hidden" });
      await where
        .getByRole("button", { name: new RegExp(`^${choice},`) })
        .waitFor();
    };
    assert.equal(await blue.count(), 1);
    assert.equal(await purple.count(), 1);
    assert.equal(await row(page, "Team breakfast").count(), 1);
    assert.equal(await announcements.locator("li").count(), 1);
    assert.match(
      await announcements.textContent(),
      /Sam Ortiz · 11:59\s*AM PT/,
    );
    assert.match(await blue.textContent(), /11:35\s*PM – Fri 12:45\s*AM PT/);
    assert.match(await blue.textContent(), /Fri 2:35–3:45\s*AM EST/);
    await shot("home");
    await button(page, "Add note").click();
    const note = page.getByRole("textbox", { name: "Note" });
    await note.fill("I need to leave early.");
    await region.waitFor({ state: "hidden" });
    notice.text = "Use the north entrance.";
    notice.version++;
    await page.clock.fastForward(21000);
    await announcements.getByText(notice.text).waitFor();
    assert.equal(await note.inputValue(), "I need to leave early.");
    await page.keyboard.press("Escape");
    await shows(notice.text);
    await reply(blue, "Out");
    await reply(purple, "Maybe");
    assert.deepEqual(
      state.actions.map(({ eventId, answer }) => [eventId, answer]),
      [
        ["ev-open", "out"],
        ["other-team", "maybe"],
      ],
    );
    assert.ok(
      await page.getByRole("radio", { name: "In", exact: true }).isChecked(),
    );
    await page.clock.fastForward(6000);
    await link(page, "All announcements").click();
    await announcements.getByText("Bring dark jerseys.").waitFor();
    await backTo(page, "Home").waitFor();
    assert.equal(await announcements.locator("li").count(), 2);
    await noLeaks(page);
    assert.equal(await blue.getByRole("link").count(), 0);
    assert.match(
      await page.locator(".pgame-visitor").textContent(),
      /Fri 12:30–1:45\s*AM EST/,
    );
    await shows(notice.text);
    await shot("game");
    await button(page, "Running late").click();
    notice.text = "Meet in room 2.";
    notice.version++;
    await refresh();
    await announcements.getByText(notice.text).waitFor();
    await button(page, "15 minutes late").waitFor();
    await region.waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await shows(notice.text);
    await open(blue);
    gathering.myAnswerVersion++;
    gathering.myAnswer = "in";
    gathering.counts = { in: 1, maybe: 0, out: 0 };
    await button(replies(page), "Maybe").click();
    await replies(page)
      .locator("button[aria-pressed=true]", { hasText: "In" })
      .waitFor();
    assert.equal(state.actions.at(-1).expectedVersion, 0);
    await page.keyboard.press("Escape");
    // A moved game invalidates a personal note, but never shifts the event
    // or changes its reply. A postponement leaves the gathering available.
    await button(page, "Add note").click();
    await note.fill("Arriving at the old start.");
    game.previousStartsAt = start;
    game.startsAt += 900;
    game.endsAt += 900;
    game.reconfirm = true;
    gathering.game.startsAt = game.startsAt;
    await refresh();
    await button(page, "Still in").waitFor();
    await note.waitFor({ state: "hidden" });
    await page
      .locator(".player-moved")
      .getByText(/was 9:30/)
      .waitFor();
    assert.match(await blue.textContent(), /11:35\s*PM/);
    await blue.getByRole("button", { name: /^In,/ }).waitFor();
    await shot("moved");
    game.state = "postponed";
    gathering.game.status = "postponed";
    await refresh();
    await page.locator(".game-hero").getByText("Postponed").waitFor();
    await blue.getByRole("button", { name: /^In,/ }).waitFor();
    assert.equal(await page.locator(".pgame-mine").count(), 0);
    game.reconfirm = false;
    game.state = "started";
    gathering.game.status = "scheduled";
    data.hero.stage = "started";
    // Cross the scheduled end before another server read. The stale
    // "started" row still has a late skater, but the gathering remains open.
    data.now = game.endsAt - 7;
    await refresh();
    await page.getByText("In progress", { exact: true }).waitFor();
    assert.equal(await page.getByRole("radio").count(), 0);
    const lineup = page.locator(".pgame-published");
    await button(page, "Line 1").click();
    await lineup.getByText("15 minutes late").waitFor();
    await open(blue);
    await page.clock.fastForward(8000);
    await settle(page);
    assert.match(
      await page.locator(".game-hero").textContent(),
      /Awaiting result/,
    );
    assert.match(await lineup.textContent(), /Published lineup.*Ann Wu/);
    assert.doesNotMatch(await lineup.textContent(), /late|skaters|Open goal/i);
    assert.equal(
      await page.locator(".pgame-replies,.pgame-mine,.pgame-own").count(),
      0,
    );
    await button(replies(page), "Out").waitFor();
    game.state = "final";
    game.result = { ...payload("scoreOnly", now).game.result, mvp: null };
    game.myLine = null;
    data.played = { goalies: [], skaters: [], goals: [], goalRows: [] };
    data.hero.stage = "final";
    data.now = game.endsAt + 30;
    await refresh();
    await page.locator(".game-hero").getByText(/Final/).waitFor();
    await page.getByText("Published lineup", { exact: true }).waitFor();
    loseNext = true;
    await button(replies(page), "Out").click();
    await page.getByText("Reply not confirmed.").waitFor();
    assert.ok(state.actions.at(-1).requestId);
    await button(replies(page), "Out").click();
    await replies(page).waitFor({ state: "hidden" });
    assert.deepEqual(state.actions.at(-2), state.actions.at(-1));
    assert.equal(gathering.myAnswerVersion, 2);
    assert.equal(state.actions.at(-1).expectedVersion, 1);
    await lineup.getByText("Ann Wu").waitFor();
    assert.doesNotMatch(await lineup.textContent(), /late|skaters|Open goal/i);
    assert.equal(
      await page.locator(".pgame-replies,.pgame-own,.pgame-skaters").count(),
      0,
    );
    await page.evaluate(() =>
      document.querySelector(".player-page").scrollTo(0, 0),
    );
    await shot("final");
    await setTextScale(page, 200);
    await shot("final-zoom");
    await setTextScale(page, null);
    // A gathering closes by its own clock even if its stale payload says
    // that a reply is still allowed.
    await open(blue);
    await replies(page).waitFor();
    data.now = gathering.endsAt;
    await refresh();
    await blue.getByText("Ended").waitFor();
    assert.equal(await blue.getByRole("button").count(), 0);
    await replies(page).waitFor({ state: "hidden" });
    gathering.endsAt += 1800;
    game.state = "cancelled";
    gathering.game.status = "cancelled";
    game.result = null;
    await refresh();
    await page.locator(".game-hero").getByText("Cancelled").waitFor();
    assert.equal(await lineup.count(), 0);
    assert.equal(
      await replies(page).count(),
      0,
      "Extending the gathering must not reopen an expired sheet",
    );
    await open(blue);
    denied = true;
    await button(replies(page), "In").click();
    await page.getByText("This game is no longer available.").waitFor();
    assert.equal(
      await page
        .locator(".game-announcements,.game-notice,.calendar-row,[role=dialog]")
        .count(),
      0,
    );
    // A cached member page cannot reappear during a later guest-only read.
    denied = false;
    await page.reload();
    await announcements.getByText(notice.text).waitFor();
    // After a reload the phone's Back follows history, so go Home by the places.
    await page
      .getByRole("navigation", { name: "Places" })
      .getByRole("link", { name: /^Next/ })
      .click();
    await link(page, "All announcements").waitFor();
    const read = Promise.withResolvers();
    held = read.promise;
    await link(page, "All announcements").click();
    await page.locator(".player-loading").waitFor();
    assert.equal(
      await page.locator(".game-announcements,.game-notice").count(),
      0,
    );
    game.state = "scheduled";
    game.guest = { state: "accepted", seat: "goalie", position: null };
    data.whoIsIn.viewerIsSub = true;
    data.now = now;
    data.hero.stage = "day";
    read.resolve();
    await page.locator(".player-guest").waitFor();
    assert.equal(
      await page
        .locator(
          ".game-announcements,.game-notice,.calendar-row,.pgame-published,.pgame-mine",
        )
        .count(),
      0,
    );
    // The same guest has a different team membership on Home.
    home.teams = home.teams.filter((team) => team.id === twin.teamId);
    await backTo(page, "Home").click();
    await page.locator(".player-guest").waitFor();
    await purple.waitFor();
    assert.equal(await blue.count(), 0);
    assert.equal(
      await page.locator(".game-announcements,.game-notice").count(),
      0,
    );
  } finally {
    await context.close();
  }
}
