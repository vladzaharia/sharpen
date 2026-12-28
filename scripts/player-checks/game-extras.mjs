import assert from "node:assert/strict";
import {
  backTo,
  fixtureMedia,
  openWithHeaderFocus,
} from "../browser-media.mjs";
import { dismissals } from "../game-notice-check.mjs";
import { asSaid } from "../said.mjs";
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
const noLeaks = async (scope) => {
  assert.doesNotMatch(
    await scope.textContent(),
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
    await page.getByRole("link", { name: "Practice", exact: true }).click();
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
    const teammate = lineup.getByRole("link", { name: /^Ann Wu ?Center$/ });
    await page
      .getByRole("button", { name: /^Opponent Watch/ })
      .waitFor({ state: "detached" });
    await teammate.waitFor();
    await page.getByRole("button", { name: /^Practice/ }).click();
    await over.waitFor();
    pending.resolve();
    // Wait until the delayed read has actually painted.
    await link(page, "Iceplex, Rink 3").waitFor();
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
    await page
      .getByRole("link", { name: "Open practice", exact: true })
      .click();
    await page.getByRole("button", { name: /Lineup$/ }).click();
    await teammate.waitFor();
    assert.doesNotMatch(await lineup.textContent(), /late/i);
    assert.equal(await lineup.getByRole("img", { name: /late/i }).count(), 0);
  } finally {
    pending.resolve();
    await context.close();
  }
}

// The announcements of a game stand in its Details, on the page of the game and
// on Next. A dot on the button says that one is new.
const newsAt = (page, title) => {
  const sheet = page.getByRole("dialog", { name: title, exact: true });
  const said = sheet.getByRole("status");
  return {
    sheet,
    said,
    dot: button(page, "Details, new announcement"),
    plain: button(page, "Details"),
    dismiss: button(sheet, "Dismiss"),
    shows: (text) => said.getByText(text, { exact: true }).waitFor(),
    close: async () => {
      await button(sheet, "Close").click();
      await sheet.waitFor({ state: "hidden" });
    },
  };
};

// A late or Out player on a small phone still needs every message, even while a
// dismissal is in flight.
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
    const news = newsAt(page, "Details");
    const { sheet, said, dot, plain, dismiss, shows } = news;
    game.mine.late = true;
    game.mine.runningLate = { at: now, minutes: 15 };
    notice.text =
      "Use the west entrance. The lobby doors are locked. The rink office moved us to room 4. Get your jersey from Sam before warmup. Leave bags in our room and take skates to the bench. The first line is on the ice at 9:10. If you need a ride back, meet Kim at the west gate.";
    data.hero.announcements.push({ ...notice, id: "blank", text: "  " });
    // Each surface can receive its first announcement after the header.
    for (const path of ["", "/games/g1"])
      await openWithHeaderFocus(
        page,
        playerUrl(origin, path),
        `${origin}/api/player${path}?*`,
        dot,
      );
    await button(page, "15 min late").waitFor();
    await dot.click();
    await shows(notice.text);
    await sheet.getByText("1 more", { exact: true }).waitFor();
    const poll = page.waitForResponse(`${origin}/api/player/games/g1?*`);
    await page.clock.fastForward(21000);
    await poll;
    await shows(notice.text);
    await page.screenshot({ path: `${output}/announcement-phone.png` });
    await setTextScale(page, 200);
    await shows(notice.text);
    await dismiss.scrollIntoViewIfNeeded();
    assert.ok(
      await sheet.evaluate((el) =>
        [el, ...el.querySelectorAll(".layer-body")].every(
          (box) => box.scrollWidth <= box.clientWidth,
        ),
      ),
    );
    await page.screenshot({ path: `${output}/announcement-phone-zoom.png` });
    await setTextScale(page, null);
    assert.deepEqual(writes, []);
    const focused = () => said.evaluate((el) => el === document.activeElement);
    await dismiss.focus();
    await page.keyboard.press("Enter");
    await shows(older.text);
    assert.ok(await focused());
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
    // A fresh authorized read knows the exact version dismissed.
    notice.dismissed = true;
    Object.assign(game.mine, { status: "out", late: false, runningLate: null });
    await page.reload();
    await shows(older.text);
    assert.equal(await said.getByText(notice.text).count(), 0);
    await news.close();
    assert.equal(
      await button(page, "Out").getAttribute("aria-pressed"),
      "true",
    );
    await dot.click();
    await page.screenshot({ path: `${output}/announcement-out.png` });
    await Promise.all([
      page.waitForResponse("**/api/announcements/dismiss*"),
      dismiss.click(),
    ]);
    // With none left to dismiss, all of them stay to read.
    await dismiss.waitFor({ state: "hidden" });
    await shows(notice.text);
    await shows(older.text);
    assert.deepEqual(writes[1], {
      team: game.teamId,
      gameId: game.id,
      announcementId: older.id,
      expectedVersion: older.version,
    });
    older.dismissed = true;
    await page.reload();
    await shows(older.text);
    await shows(notice.text);
    assert.equal(await dismiss.count(), 0);
    await news.close();
    await plain.waitFor();
    assert.equal(await dot.count(), 0);
    // An edit is new even when its previous version was dismissed, and it is
    // noticed on the open page without Details.
    notice.version++;
    notice.dismissed = false;
    notice.text = "Meet at the east gate instead.";
    await page.clock.fastForward(21000);
    await dot.click();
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
    await dismiss.waitFor();
    await page.context().setOffline(true);
    await dismiss.press("Enter");
    await dismiss.waitFor({ state: "hidden" });
    assert.ok(await focused());
    await shows(notice.text);
    const online = page.waitForResponse(`${origin}/api/player/games/g1?*`);
    await page.context().setOffline(false);
    await page.clock.fastForward(21000);
    await online;
    await settle(page);
    assert.equal(await dismiss.count(), 0);
    assert.equal(writes.length, 2);
    // Next keeps its own in the Details of the game, with the same Dismiss.
    notice.version++;
    notice.text = "Bring both jerseys.";
    const onNext = newsAt(page, /^(Tonight|Tomorrow)$/);
    await page.goto(playerUrl(origin));
    await onNext.dot.click();
    await onNext.shows(notice.text);
    await Promise.all([
      page.waitForResponse("**/api/announcements/dismiss*"),
      onNext.dismiss.click(),
    ]);
    await onNext.dismiss.waitFor({ state: "hidden" });
    assert.equal(writes[2].expectedVersion, notice.version);
    await onNext.close();
    await onNext.plain.waitFor();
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
      // A note written for the old start is refused.
      if (body.note !== undefined && body.expectedStartsAt !== game.startsAt)
        return route.fulfill({
          status: 409,
          json: { error: "Answers changed." },
        });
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
    const news = newsAt(page, "Details");
    const { sheet, said } = news;
    const onNext = newsAt(page, /^(Tonight|Tomorrow)$/);
    const drinks = (where, name) =>
      button(
        where.getByRole("group", { name: "Your answer for Post-game drinks" }),
        name,
      );
    const pressed = (name) =>
      sheet
        .getByRole("group", { name: "Your answer for Post-game drinks" })
        .getByRole("button", { name, exact: true, pressed: true })
        .waitFor();
    const openDetails = async () => {
      await page.getByRole("button", { name: /^Details(, new|$)/ }).click();
      await sheet.waitFor();
    };
    // Next: the announcement of the game and what comes after it.
    await onNext.dot.click();
    await onNext.shows(notice.text);
    assert.match(
      await onNext.said.textContent(),
      /Sam Ortiz, \d{1,2}:59\s[AP]M/,
    );
    await onNext.sheet.getByText("1 more", { exact: true }).waitFor();
    await onNext.sheet.getByText("Team breakfast").first().waitFor();
    assert.match(await onNext.sheet.textContent(), /2:35\s*AM/);
    await noLeaks(onNext.sheet);
    await shot("home");
    await drinks(onNext.sheet, "Out").click();
    await onNext.sheet
      .getByRole("button", { name: "Out", exact: true, pressed: true })
      .first()
      .waitFor();
    assert.deepEqual(
      state.actions.map(({ eventId, answer }) => [eventId, answer]),
      [["ev-open", "out"]],
    );
    await onNext.close();
    assert.equal(
      await button(page, "In").first().getAttribute("aria-pressed"),
      "true",
    );
    // The page of the game: a changed one is noticed with Details closed.
    await page.goto(playerUrl(origin, "/games/g1"));
    await openDetails();
    await news.shows(notice.text);
    await noLeaks(sheet);
    assert.match(await sheet.textContent(), /Fri 12:30–1:45\s*AM\sEST/);
    await shot("game");
    await news.dismiss.click();
    await news.shows("Bring dark jerseys.");
    await news.dismiss.click();
    await news.dismiss.waitFor({ state: "hidden" });
    await news.close();
    await news.plain.waitFor();
    notice.text = "Meet in room 2.";
    notice.version++;
    await refresh();
    await news.dot.waitFor();
    // A removed one leaves the open sheet.
    await openDetails();
    await news.shows(notice.text);
    const kept = data.hero.announcements;
    data.hero.announcements = kept.filter(({ id }) => id !== notice.id);
    await refresh();
    await said.getByText(notice.text).waitFor({ state: "detached" });
    await news.shows("Bring dark jerseys.");
    data.hero.announcements = kept;
    await refresh();
    await news.shows(notice.text);
    // A reply made on an older version is refused and shows the answer kept.
    await pressed("Out");
    gathering.myAnswerVersion++;
    gathering.myAnswer = "in";
    gathering.counts = { in: 1, maybe: 0, out: 0 };
    await drinks(sheet, "Maybe").click();
    await pressed("In");
    assert.equal(state.actions.at(-1).expectedVersion, 0);
    await news.close();
    // A moved game invalidates a personal note, but never shifts the event
    // or changes its reply. A postponement leaves the gathering available.
    await button(page, "Add note").click();
    const note = page.getByRole("textbox", { name: "Note" });
    await note.fill("Arriving at the old start.");
    game.previousStartsAt = start;
    game.startsAt += 900;
    game.endsAt += 900;
    game.reconfirm = true;
    gathering.game.startsAt = game.startsAt;
    await refresh();
    await page.getByText("The time moved").waitFor();
    await button(page, "Save").click();
    await note.waitFor({ state: "hidden" });
    assert.equal(state.actions.at(-1).expectedStartsAt, start);
    await openDetails();
    assert.match(await sheet.textContent(), /11:35\s*PM\sPT/);
    await pressed("In");
    await news.close();
    await shot("moved");
    game.state = "postponed";
    gathering.game.status = "postponed";
    await refresh();
    await page.getByText("Postponed", { exact: true }).first().waitFor();
    await openDetails();
    await pressed("In");
    await news.close();
    // Who is late stands in the lineup until the game starts.
    game.reconfirm = false;
    game.state = "scheduled";
    gathering.game.status = "scheduled";
    await refresh();
    await page.getByRole("button", { name: /Lineup$/ }).click();
    const lineup = page.getByRole("region", { name: "Lineup", exact: true });
    await lineup.getByRole("radio", { name: "Line 1", exact: true }).check();
    await lineup.getByRole("img", { name: /late/i }).waitFor();
    game.state = "started";
    data.hero.stage = "started";
    // Cross the scheduled end before another server read. The stale
    // "started" row still has a late skater, but the gathering remains open.
    data.now = game.endsAt - 7;
    await refresh();
    await lineup
      .getByRole("img", { name: /late/i })
      .waitFor({ state: "detached" });
    assert.doesNotMatch(await lineup.textContent(), /late|Open goal/i);
    // Back to the block of the night, where Details is.
    await page.getByRole("button", { name: /vs Ice Hogs/ }).click();
    await openDetails();
    await page.clock.fastForward(8000);
    await settle(page);
    await page.getByText("No score yet", { exact: true }).waitFor();
    await pressed("In");
    await news.close();
    assert.equal(await page.getByRole("radio").count(), 0);
    assert.doesNotMatch(
      await page.getByRole("main").textContent(),
      /late|Open goal/i,
    );
    game.state = "final";
    game.result = { ...payload("scoreOnly", now).game.result, mvp: null };
    game.myLine = null;
    data.played = { goalies: [], skaters: [], goals: [], goalRows: [] };
    data.hero.stage = "final";
    data.now = game.endsAt + 30;
    await refresh();
    await page.getByText("Final", { exact: false }).first().waitFor();
    assert.doesNotMatch(
      await page.getByRole("main").textContent(),
      /late|Open goal|Who’s in/i,
    );
    await openDetails();
    loseNext = true;
    await drinks(sheet, "Out").click();
    await page.getByText(asSaid("Reply not confirmed.")).waitFor();
    assert.ok(state.actions.at(-1).requestId);
    await drinks(sheet, "Out").click();
    await pressed("Out");
    assert.deepEqual(state.actions.at(-2), state.actions.at(-1));
    assert.equal(gathering.myAnswerVersion, 2);
    assert.equal(state.actions.at(-1).expectedVersion, 1);
    await shot("final");
    await setTextScale(page, 200);
    await shot("final-zoom");
    await setTextScale(page, null);
    // A gathering closes by its own clock even if its stale payload says
    // that a reply is still allowed.
    data.now = gathering.endsAt;
    await refresh();
    await drinks(sheet, "Out").waitFor({ state: "detached" });
    gathering.endsAt += 1800;
    game.state = "cancelled";
    gathering.game.status = "cancelled";
    game.result = null;
    await news.close();
    await refresh();
    await page.getByText(asSaid("Cancelled"), { exact: true }).waitFor();
    assert.equal(await lineup.count(), 0);
    await openDetails();
    denied = true;
    await drinks(sheet, "In").click();
    await page.getByRole("heading", { name: "Game not found" }).waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.doesNotMatch(
      await page.locator("body").textContent(),
      /Meet in room|Post-game drinks/,
    );
    // A cached member page cannot reappear during a later guest-only read.
    denied = false;
    await page.goto(playerUrl(origin, "/games/g1"));
    await openDetails();
    await news.shows(notice.text);
    await news.close();
    await page
      .getByRole("navigation", { name: "Places" })
      .getByRole("link", { name: /^Next/ })
      .click();
    await page.getByRole("button", { name: /^Details/ }).waitFor();
    const read = Promise.withResolvers();
    held = read.promise;
    game.state = "scheduled";
    game.guest = {
      state: "accepted",
      askId: "ask-1",
      seat: "goalie",
      position: null,
    };
    data.whoIsIn.viewerIsSub = true;
    data.now = now;
    data.hero.stage = "day";
    await page.clock.fastForward(21000);
    await page.goBack();
    read.resolve();
    await page.getByText(/^Subbing/).waitFor();
    await openDetails();
    assert.equal(await said.count(), 0);
    assert.equal(await news.dot.count(), 0);
    assert.doesNotMatch(await sheet.textContent(), /Meet in room/);
  } finally {
    await context.close();
  }
}
