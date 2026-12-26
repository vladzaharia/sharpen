import assert from "node:assert/strict";
import { Temporal } from "@js-temporal/polyfill";
import { openLine } from "../calendar-lines.mjs";
import { asSaid } from "../said.mjs";

const path = "/api/gameday/bench/events";
const zone = "America/Los_Angeles";
const local = (date, time) =>
  Temporal.PlainDateTime.from(`${date}T${time}`).toZonedDateTime(zone, {
    disambiguation: "reject",
  }).epochMilliseconds / 1000;
const button = (page, name) => page.getByRole("button", { name, exact: true });
// A task stands beside the page at the desktop width and on a sheet below it.
const sheet = (page, name) =>
  page
    .getByRole("dialog", { name, exact: true })
    .or(page.getByRole("region", { name, exact: true }));
const closure = { state: "hidden" };

/** The game and Calendar hold the same gathering. The Workshop tests cover
 * the real grants, independent answers, revisions and replay ledger. */
export async function run(h, size) {
  const date = "2026-12-31",
    tomorrow = "2027-01-01";
  const startsAt = local(date, "22:15");
  const game = h.lineupGame({
    startsAt,
    endsAt: local(date, "23:30"),
    date,
    events: [],
    announcements: [],
  });
  const later = h.game("g2", {
    startsAt: local(tomorrow, "21:00"),
    endsAt: local(tomorrow, "22:15"),
    events: [],
  });
  const games = [game, later];
  const before = structuredClone(game.answers);
  const t = await h.open(
    size,
    (s) => {
      s.games = games;
      s.now = local(date, "21:37");
      s.viewer.personId = "p1";
    },
    { timezoneId: "America/New_York" },
  );
  const { page, server } = t;
  await page.clock.install({ time: server.now * 1000 });
  const same = {
    id: "dinner",
    title: "Team dinner",
    place: "Clubhouse",
    teamId: "t1",
    startsAt: local(tomorrow, "18:30"),
    endsAt: local(tomorrow, "20:00"),
    note: "",
    cancelled: false,
    version: 2,
    gameId: null,
    game: null,
    answers: [
      { personId: "p2", name: "Sam Ortiz", numeral: "00", answer: "maybe" },
      { personId: "p3", name: "Sam Ortiz", numeral: "7", answer: "out" },
      { personId: "p4", name: "Kim Lee", numeral: "0", answer: "in" },
    ],
    counts: { in: 1, maybe: 1, out: 1 },
  };
  const events = [
    same,
    { ...same, id: "foreign", teamId: "t2", place: "Private table" },
    { ...same, id: "gone", cancelled: true, place: "Closed" },
  ];
  const writes = [];
  const receipts = new Map();
  const sync = () => {
    for (const event of events) {
      const fixture = games.find((g) => g.id === event.gameId);
      event.game = fixture
        ? {
            id: fixture.id,
            startsAt: fixture.startsAt,
            endsAt: fixture.endsAt,
            opponent: fixture.opponent,
            kind: fixture.kind,
            status: fixture.status,
            timeZone: zone,
            linkedStartsAt: event.reference,
          }
        : null;
    }
    for (const fixture of games)
      fixture.events = events
        .filter((e) => e.gameId === fixture.id)
        .map(({ answers, ...rest }) => rest);
    server.revision++;
  };
  await page.route(`${h.origin}${path}**`, async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      const query = new URL(request.url()).searchParams;
      assert.equal(query.get("team"), "t1");
      const visible = events.filter(
        (e) =>
          e.endsAt > Number(query.get("from")) &&
          e.startsAt < Number(query.get("to")),
      );
      return route.fulfill({
        json: {
          guildId: h.guildId,
          viewer: server.viewer,
          timeZone: zone,
          csrf: server.csrf,
          events: visible,
          mayManage: true,
        },
      });
    }
    const body = request.postDataJSON();
    // A page that leaves before the answer sends its change again. The server
    // knows the request and gives the first answer.
    if (receipts.has(body.requestId))
      return route.fulfill({ json: receipts.get(body.requestId) });
    writes.push(body);
    assert.equal(body.team, "t1");
    assert.ok(body.requestId);
    const add = body.action === "event-add";
    const current = add
      ? {
          teamId: body.team,
          id: body.requestId,
          version: 0,
          gameId: null,
          cancelled: false,
          note: "",
          counts: { in: 0, maybe: 0, out: 0 },
          answers: [],
        }
      : events.find((e) => e.id === body.eventId);
    assert.equal(current.teamId, "t1");
    if (!add) assert.equal(body.expectedVersion, current.version);
    if (body.gameId !== undefined) {
      const fixture = games.find((g) => g.id === body.gameId);
      if (fixture && fixture.startsAt !== body.confirmGameStartsAt)
        return route.fulfill({
          status: 400,
          json: {
            error: "The game time changed.",
            code: "bad-input",
            field: "gameId",
          },
        });
      assert.equal(body.confirmGameStartsAt, fixture?.startsAt);
      current.gameId = body.gameId;
      current.reference = fixture?.startsAt;
    }
    if (body.date) {
      current.startsAt = local(body.date, body.start);
      current.endsAt = local(body.endDate ?? body.date, body.end);
      current.title = body.title;
      current.place = body.place;
    }
    if (body.action === "event-cancel") current.cancelled = true;
    current.version++;
    if (add) events.push(current);
    sync();
    const { answers, counts, ...receipt } = current;
    const json = { saved: true, changed: true, current: { ...receipt } };
    receipts.set(body.requestId, json);
    return route.fulfill({ json });
  });

  // The game's own events stand on its page: beside it, or behind Details below the desktop width.
  const reveal = async () => {
    if (size[0] !== "desktop") await button(page, "Details").click();
  };
  await page.goto(`${h.url("/g1")}&tab=game`);
  await reveal();
  const section = page.locator(".ui-group").filter({
    has: page.locator(".ui-group__head", { hasText: "Team events" }),
  });
  const addTo = sheet(page, "Add to game");
  const open = async () => {
    await button(section, "Add event").click();
    await button(addTo, "New event").waitFor();
  };
  await open();
  await h.shot(t, "game-event-existing");
  await addTo.getByText("Team dinner").waitFor();
  assert.equal(
    await addTo.getByText("Private table", { exact: false }).count(),
    0,
  );
  assert.equal(await addTo.getByText("Closed", { exact: false }).count(), 0);
  await h.noOverflow(t, "link an event");
  await button(addTo, "New event").click();
  const add = sheet(page, "Add event");
  const title = add.getByLabel("Title");
  await title.fill("Post-game drinks");
  await add.getByLabel("Place").fill("Rink café");
  assert.equal(
    await add.getByLabel("Date", { exact: true }).inputValue(),
    date,
  );
  assert.equal(
    await add.getByLabel("Start", { exact: true }).inputValue(),
    "23:45",
  );
  assert.equal(await add.getByLabel("End date").inputValue(), tomorrow);
  assert.equal(
    await add.getByLabel("End", { exact: true }).inputValue(),
    "00:45",
  );
  assert.equal(
    await add.getByLabel("Game", { exact: true }).inputValue(),
    game.id,
  );
  await h.noOverflow(t, "overnight event");
  await h.shot(t, "game-event-overnight");
  await button(add, "Add event").click();
  await add.waitFor(closure);
  await section.getByText("Post-game drinks").waitFor();
  await section.getByText("To send").waitFor(closure);
  assert.equal(writes.at(-1).endDate, tomorrow);
  assert.equal(writes.at(-1).gameId, game.id);
  await section.getByText("11:45 PM, Rink café").waitFor();
  await section.scrollIntoViewIfNeeded();
  await h.shot(t, "game-event-home");

  const details = async () => {
    await page.goto(`${h.url("/g1")}&tab=game`);
    await reveal();
    await button(section, "Add event").waitFor();
  };
  await details();
  // An event is edited on its own page; this comes back to the game it was opened from.
  const back = async () => {
    await page.goBack();
    const add = button(section, "Add event");
    await add.or(button(page, "Details")).first().waitFor();
    if (!(await add.isVisible())) await reveal();
    await add.waitFor();
  };
  const edit = sheet(page, "Edit event");
  const editRow = async (name) => {
    await section
      .locator(".list-row")
      .filter({ hasText: name })
      .locator(".list-row__open")
      .click();
    await button(page, "Edit event").click();
    await edit.waitFor();
  };
  await editRow("Post-game drinks");
  await edit.getByLabel("Place").fill("North café");
  await button(edit, "Save").click();
  await edit.waitFor(closure);
  assert.equal(writes.at(-1).endDate, tomorrow);
  assert.ok(!("gameId" in writes.at(-1)));
  await details();
  await section.getByText("North café").waitFor();

  const link = async (verb = "Link") => {
    await open();
    await addTo
      .getByRole("button", { name: new RegExp(`^${verb} Team dinner`) })
      .click();
  };
  await link();
  await addTo.waitFor(closure);
  const dinner = section.locator("li", { hasText: "Team dinner" });
  await dinner.waitFor();
  assert.deepEqual(Object.keys(writes.at(-1)).sort(), [
    "action",
    "confirmGameStartsAt",
    "eventId",
    "expectedVersion",
    "gameId",
    "requestId",
    "team",
  ]);
  assert.equal(writes.at(-1).eventId, "dinner");
  // The row says who is in, when and where; pressing it opens the event.
  await dinner.getByText("1 in").waitFor();
  await dinner.getByText("6:30 PM, Clubhouse").waitFor();
  await dinner.locator(".list-row__open").click();
  await page.getByRole("button", { name: /^1 in$/ }).click();
  const replies = sheet(page, "Replies");
  // Each answer is a group under its own head, with how many gave it.
  const answered = async () => {
    const out = replies.locator(".ui-group__head", { hasText: "Out" });
    await out.waitFor();
    const heads = await replies.locator(".ui-group__head").allTextContents();
    assert.deepEqual(
      heads.slice(0, 3).map((head) => head.replaceAll(/\s/g, "")),
      ["In1", "Maybe1", "Out1"],
    );
  };
  await answered();
  assert.equal(await replies.getByText("Sam Ortiz").count(), 2);
  assert.equal(await replies.getByText("00", { exact: true }).count(), 1);
  assert.equal(await replies.getByText("0", { exact: true }).count(), 1);
  await h.noOverflow(t, "event replies");
  await h.shot(t, "game-event-replies");
  const linkedReplies = page.url();
  assert.equal(new URL(linkedReplies).searchParams.get("replies"), "dinner");
  await page.goBack();
  await replies.waitFor(closure);
  await page.goForward();
  await answered();
  assert.equal(page.url(), linkedReplies);
  await page.keyboard.press("Escape");
  await replies.waitFor(closure);
  await details();

  await editRow("Team dinner");
  await t.context.setOffline(true);
  await button(edit, "Unlink from game").click();
  await edit.waitFor(closure);
  await back();
  await dinner.waitFor(closure);
  await section.getByText("Event link · To send").waitFor();
  assert.equal(same.gameId, "g1");
  await t.context.setOffline(false);
  await section.getByText("Event link · To send").waitFor(closure);
  for (let left = 100; left && writes.at(-1).gameId !== null; left--)
    await page.waitForTimeout(100);
  assert.equal(writes.at(-1).gameId, null);
  assert.ok(!("date" in writes.at(-1)));
  assert.equal(same.answers.length, 3);

  await details();
  await link();
  await addTo.waitFor(closure);
  await editRow("Team dinner");
  await edit.getByLabel("Game", { exact: true }).selectOption("g2");
  await button(edit, "Save").click();
  await edit.waitFor(closure);
  await back();
  await dinner.waitFor(closure);
  assert.equal(writes.at(-1).gameId, "g2");
  await link("Move");
  const moving = sheet(page, "Move it to Wolves?");
  await moving.getByText(/leaves Hawks, .*goes to Wolves, /).waitFor();
  await h.shot(t, "game-event-relink");
  await button(moving, "Move event").click();
  await moving.waitFor(closure);
  await dinner.waitFor();
  assert.equal(same.gameId, "g1");
  assert.equal(same.answers.length, 3);

  game.startsAt += 1800;
  game.endsAt += 1800;
  sync();
  await details();
  await section.getByText(/Game moved/).waitFor();
  await editRow("Post-game drinks");
  await h.shot(t, "game-event-review");
  // The second move happens after the form opened. The old confirmation
  // cannot stand for the new start or make us discard the draft.
  const previous = game.startsAt;
  game.startsAt += 900;
  game.endsAt += 900;
  sync();
  await button(edit, "Keep event time").click();
  await edit.getByText(asSaid("The game time changed.")).waitFor();
  assert.equal(writes.at(-1).confirmGameStartsAt, previous);
  await edit
    .getByRole("option", { name: /Wolves.*11:00/ })
    .waitFor({ state: "attached" });
  assert.equal(await edit.getByLabel("Place").inputValue(), "North café");
  await button(edit, "Keep event time").click();
  await edit.waitFor(closure);
  assert.equal(writes.at(-1).confirmGameStartsAt, game.startsAt);
  assert.ok(!("date" in writes.at(-1)));
  await details();
  await editRow("Team dinner");
  await edit.getByLabel("Start", { exact: true }).fill("19:00");
  await button(edit, "Save").click();
  await edit.waitFor(closure);
  assert.equal(writes.at(-1).confirmGameStartsAt, game.startsAt);
  assert.equal(same.startsAt, local(tomorrow, "19:00"));
  await back();
  await section.getByText(/Game moved/).waitFor(closure);
  await section.scrollIntoViewIfNeeded();
  await h.shot(t, "game-event-details");
  await h.noOverflow(t, "linked details");

  await page.goto(
    `${h.url("/team/games")}&team=t1&day=${tomorrow}&view=agenda`,
  );
  // The day's cancelled gathering keeps its own line, so the live one is named by its replies.
  const calendar = await openLine(page, /Team dinner.*\d+ in/);
  await calendar.getByText("Clubhouse").first().waitFor();
  // The way to its game stands behind More.
  const after = page.getByRole("menuitem", { name: /After Wolves/ });
  await button(calendar, "More").click();
  await after.waitFor();
  await page.keyboard.press("Escape");
  await after.waitFor(closure);
  assert.equal(await page.getByText("Private table").count(), 0);
  await calendar.getByRole("button", { name: /1 player in/ }).click();
  await answered();
  assert.equal(await replies.getByText("Sam Ortiz").count(), 2);
  await page.keyboard.press("Escape");
  await replies.waitFor(closure);
  await button(calendar, "More").click();
  await after.click();
  await reveal();
  await dinner.waitFor();
  await editRow("Team dinner");
  await button(edit, "Cancel event").click();
  const confirm = sheet(page, "Cancel Team dinner?");
  await button(confirm, "Cancel event").click();
  await confirm.waitFor(closure);
  await back();
  await dinner.getByText("Cancelled").waitFor();
  assert.equal(writes.at(-1).eventId, "dinner");
  assert.equal(writes.at(-1).action, "event-cancel");
  // A named answers read can be the first endpoint to notice a lost role.
  const revoked = (route) =>
    route.fulfill({
      status: 403,
      json: { error: "Captains and Alternates only.", code: "not-captain" },
    });
  await page.route(`${h.origin}${path}**`, revoked);
  await page.route(`${h.origin}/api/gameday/game?**`, revoked);
  const drinks = section.locator("li", { hasText: "Post-game drinks" });
  await drinks.getByText("0 in").waitFor();
  await drinks.locator(".list-row__open").click();
  await section.waitFor(closure);
  await replies.waitFor(closure);
  assert.equal(await button(page, "Add announcement").count(), 0);
  assert.deepEqual(game.answers, before);
  assert.deepEqual(t.writes, []);
  await t.context.close();
}
