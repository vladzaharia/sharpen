import assert from "node:assert/strict";
import { openAccount, pickTeam } from "../account-controls.mjs";
import { assertTouchLink, backTo, fixtureMedia } from "../browser-media.mjs";
import { days } from "../calendar-lines.mjs";
import { asSaid } from "../said.mjs";
import {
  game,
  guildId,
  iceSession,
  mePayload,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  setTextScale,
  settle,
  sharpeningPayload,
} from "./fixture.mjs";

import { payload } from "./game.mjs";

const heights = { 320: 640, 390: 844, 820: 1180, 1440: 900 };
const button = (parent, name) =>
  parent.getByRole("button", { name, exact: true });
const sheet = (page) => page.getByRole("dialog");
const day = (page, date) => page.locator(`main [data-day="${date}"]`);
/** The stack of days: each plan is a line, and one of them is open. */
const lines = (page) => days(page).getByRole("heading", { level: 2 });
const line = (page, name) =>
  days(page).getByRole("heading", { level: 2, name });
/** What the open line shows. A day of one plan is open and has no press. */
const opened = (page) => days(page).locator("section");
async function openLine(page, name) {
  const target = line(page, name);
  await target.first().waitFor();
  const press = target.getByRole("button");
  if (!(await press.count())) return days(page);
  if ((await press.getAttribute("aria-expanded")) !== "true")
    await press.click();
  await days(page).getByRole("button", { name, expanded: true }).waitFor();
  // The line that was open folds away first.
  await opened(page).nth(1).waitFor({ state: "detached" });
  return opened(page);
}
const shutLine = (page) =>
  days(page).getByRole("button", { expanded: true }).click();
/** Who comes, where it is: a sheet on a phone, beside the page on a desktop. */
async function details(page) {
  if (page.viewportSize().width >= 1100) return page.locator("body");
  await button(opened(page), "Details").click();
  await sheet(page).waitFor();
  return sheet(page);
}
const filterButton = (page) =>
  page.getByRole("main").getByRole("button", { name: /^Filter/ });
const answers = (scope) =>
  scope.getByRole("group", { name: /^(Your answer for|Going to) / });
/** An answer is kept on the open plan, which stays open. */
async function reply(page, press) {
  const saved = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/player/action",
  );
  await press.click();
  await saved;
  await press.and(page.locator("[aria-pressed=true]")).waitFor();
  await settle(page);
  assert.equal(
    await days(page).getByRole("button", { expanded: true }).count(),
    1,
  );
}
/** Month is a press beside the arrows; pressed again it gives the week. */
async function view(page, name) {
  const month = page.getByRole("button", { name: "Month", exact: true });
  const on = (await month.getAttribute("aria-pressed")) === "true";
  if (on !== (name === "Month")) await month.click();
}
/** The bar on a phone, the pane beside a wider page. */
const currentPlace = (page) =>
  page
    .getByRole("navigation", { name: "Places" })
    .locator("[aria-current=page]");
/** The sheet the rink's plan stands on: lit on arrival, ours where my room is lit, pressed once
 * chosen. */
const standing = (id) =>
  `.rinks-plan__view:not([data-old]) [data-pin="${id}"]:is([data-lit], [data-ours], [aria-pressed="true"])`;
const query = (page) => new URL(page.url()).searchParams;

async function openCalendar(
  browser,
  origin,
  width,
  initial = {},
  options = {},
) {
  const context = await browser.newContext({
    viewport: { width, height: heights[width] },
    // The device is already on Friday. Calendar is still on Thursday in the club.
    timezoneId: "Pacific/Auckland",
    hasTouch: width < 500,
    ...options,
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, {
    today: "2026-12-10",
    scheduleNow: true,
    ...initial,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  async function visit(search = "") {
    await page.goto(playerUrl(origin, "/schedule") + search, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("heading", { level: 1, name: "Calendar" }).waitFor();
    await lines(page).first().waitFor();
  }
  const end = async () => {
    assert.deepEqual(errors, []);
    await context.close();
  };
  return { page, state, visit, end };
}

async function shot(page, output, name) {
  await settle(page);
  const width = page.viewportSize().width;
  const overflow = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        "html, main, .calendar-schedule__head, .calendar-schedule__days, .calendar-schedule__pane, .calendar-schedule__filter, .ui-stack__inside, [role=dialog]",
      ),
    ]
      .filter((node) => node.scrollWidth > node.clientWidth + 1)
      .map((node) => [node.className, node.scrollWidth, node.clientWidth]),
  );
  assert.deepEqual(overflow, [], `${name}, ${width}: horizontal overflow`);
  await page.screenshot({ path: `${output}/calendar-${name}-${width}.png` });
}

/** A sheet on a phone, a pane beside the calendar where there is room. */
const filterPane = (page) =>
  page
    .getByRole("dialog", { name: "Filter", exact: true })
    .or(page.getByRole("region", { name: "Filter", exact: true }));
async function filters(page) {
  await filterButton(page).click();
  const dialog = filterPane(page);
  await dialog.waitFor();
  return dialog;
}
const chips = (dialog) =>
  dialog.getByRole("group", { name: "What" }).getByRole("button");
const chip = (dialog, name) =>
  dialog
    .getByRole("group", { name: "What" })
    .getByRole("button", { name, exact: true });
/** None picked is all of them, and then all are lit: put out the others. */
async function only(dialog, ...names) {
  for (const name of names)
    if ((await chip(dialog, name).getAttribute("aria-pressed")) !== "true")
      await chip(dialog, name).click();
  for (const name of await chips(dialog).allTextContents())
    if (
      !names.includes(name) &&
      (await chip(dialog, name).getAttribute("aria-pressed")) === "true"
    )
      await chip(dialog, name).click();
}
async function apply(page) {
  const dialog = filterPane(page);
  await dialog.getByRole("button", { name: /^Show \d+$/ }).click();
  await dialog.waitFor({ state: "hidden" });
}
/** My plans and All events stand under the head at every width. */
async function mode(page, name) {
  await page
    .getByRole("radiogroup", { name: "Show" })
    .getByRole("radio", { name, exact: true })
    .click();
}
async function expectDay(page, date, focus = false) {
  await page.waitForURL((url) => url.searchParams.get("day") === date);
  if (query(page).get("view") === "month")
    await page
      .locator(
        `main [data-day="${date}"][aria-pressed=true]${focus ? ":focus" : ""}`,
      )
      .waitFor();
}

async function agenda(browser, origin, output, width) {
  const { page, state, visit, end } = await openCalendar(
    browser,
    origin,
    width,
    {
      events: true,
      scheduleSharpening: true,
      scheduleRegions: true,
    },
  );
  await visit();
  await line(page, /Skills night/).waitFor();
  await line(page, /Pond hockey/).waitFor();
  await line(page, /Owls/).waitFor();
  await line(page, /Sharpening/).waitFor();
  const active = currentPlace(page);
  assert.deepEqual(await active.allTextContents(), ["Calendar"]);
  assert.equal(
    await page.getByRole("link", { name: /^(Ice times|Schedule)$/ }).count(),
    0,
  );
  assert.equal(query(page).get("mode"), "mine");
  assert.equal(query(page).get("day"), "2026-12-10");
  // The month stands beside the days of a desktop; elsewhere their name opens it.
  if (width >= 1280)
    await page.getByRole("heading", { name: "Dec 10 to Dec 16" }).waitFor();
  else {
    // The month opens over the days, and a press on one goes there and closes it.
    await button(page, "December, go to date").click();
    const jump = page.getByRole("dialog", { name: "December" });
    await jump.locator('[data-day="2026-12-18"]').click();
    await jump.waitFor({ state: "detached" });
    await expectDay(page, "2026-12-18");
    await button(page, "Today").click();
    await expectDay(page, "2026-12-10");
  }
  assert.equal(await button(page, "Today").count(), 0);
  if (width >= 1100) {
    // The small month stands beside the days.
    const today = page.locator(
      '.calendar-schedule__month-day[data-day="2026-12-10"]',
    );
    assert.equal(await today.getAttribute("aria-current"), "date");
    assert.equal(await today.getAttribute("aria-pressed"), "true");
  }
  assert.equal(await lines(page).count(), 6);
  await shot(page, output, "plans");
  if (width >= 1100) {
    // All replies stand from the first day that waits for one.
    await button(page, "All replies").click();
    await expectDay(page, "2026-12-11");
    assert.equal(query(page).get("mode"), "asks");
    await line(page, /Team dinner/).waitFor();
    await button(page, "Today").click();
    // Those that wait are a filter over my plans, and leave with it.
    const pane = await filters(page);
    await button(pane, "No reply").click();
    await apply(page);
    assert.equal(query(page).get("mode"), "mine");
    await expectDay(page, "2026-12-10");
    await line(page, /Skills night/).waitFor();
  }

  const open = line(page, /Team dinner/);
  const answered = line(page, /Skills night/);
  assert.match(await open.innerText(), /In or out\?/);
  assert.match(await answered.innerText(), /\bIn\b/);
  assert.match(await open.innerText(), /6:30\s*PM/);
  assert.match(await line(page, /Pond hockey/).innerText(), /Cancelled/);
  assert.match(await line(page, /Sharpening/).innerText(), /Slot 2/);
  const names = [];
  for (const title of ["Team dinner", "Skills night", "Film review"])
    names.push(
      (await line(page, title).getByText(title, { exact: true }).boundingBox())
        .x,
    );
  // The strips lean, so a line further down starts a few pixels further along.
  assert.ok(
    Math.max(...names) - Math.min(...names) <= 8,
    `Shared title column ${names}`,
  );

  for (const [name, counts] of [
    ["Skills night", "6 in, 2 maybe"],
    ["Film review", "4 in, 1 maybe, 1 out"],
    ["Pond hockey", null],
  ]) {
    const body = await openLine(page, new RegExp(name));
    if (counts) await body.getByText(counts, { exact: true }).waitFor();
    else await body.getByText("Cancelled", { exact: true }).waitFor();
    assert.equal(await answers(body).count(), name === "Skills night" ? 1 : 0);
  }
  let body = await openLine(page, /Sharpening/);
  await body.getByText(/1\/2 inch/).waitFor();
  await assertTouchLink(body.getByRole("link", { name: "Details" }));
  body = await openLine(page, /Owls/);
  await body.getByText("Waitlist, 2nd", { exact: true }).waitFor();
  // The way to the game's page stands with the rest about it.
  const about = await details(page);
  // A row of a list: the row is the target.
  const row = about
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: "Game details" }) });
  assert.ok((await row.boundingBox()).height >= 44);
  if (width < 1100) {
    await page.keyboard.press("Escape");
    await sheet(page).waitFor({ state: "hidden" });
  }

  body = await openLine(page, /Team dinner/);
  assert.equal(await body.getByText(/\d+ (in|maybe|out)/).count(), 0);
  // 6:30 in the club is 3:30 on Saturday afternoon where this device is.
  await body.getByText("3:30 PM New Zealand Time", { exact: true }).waitFor();
  await body.getByText(/^Until 7:30\sPM PT$/).waitFor();
  for (const choice of await answers(body).getByRole("button").all())
    await assertTouchLink(choice);
  await reply(page, button(answers(body), "Maybe"));
  // Shut again, the line says the answer.
  await shutLine(page);
  await line(page, /Team dinner.*Maybe/s).waitFor();
  const saved = state.actions.at(-1);
  assert.equal(saved.action, "event-answer");
  assert.equal(saved.eventId, "ev-open");
  assert.equal(saved.expectedVersion, null);
  assert.equal(saved.answer, "maybe");
  await page.reload({ waitUntil: "domcontentloaded" });
  await line(page, /Team dinner.*Maybe/s).waitFor();
  body = await openLine(page, /Team dinner/);
  await body.getByText("1 maybe", { exact: true }).waitFor();
  assert.equal(
    await button(answers(body), "Maybe").getAttribute("aria-pressed"),
    "true",
  );
  await shutLine(page);

  await mode(page, "All events");
  await line(page, /Drop-in.*Full/s)
    .first()
    .waitFor();
  await shot(page, output, "all");
  let dialog = await filters(page);
  assert.deepEqual(
    await dialog
      .getByRole("group")
      .evaluateAll((nodes) =>
        nodes
          .map((node) => node.getAttribute("aria-label"))
          .filter((label) => ["What", "Teams", "Rinks"].includes(label)),
      ),
    ["What", "Teams", "Rinks"],
  );
  await shot(page, output, "filters");
  assert.deepEqual(await chips(dialog).allTextContents(), [
    "Games",
    "Practices",
    "Team events",
    "Stick and Puck",
    "Drop-in",
    "Sharpening",
  ]);
  await only(dialog, "Games");
  await shot(page, output, "types");
  await button(dialog, "Ice Owls").click();
  await apply(page);
  await button(page, "Filter, All events, Games, Ice Owls").waitFor();
  assert.equal(query(page).get("teams"), "t1");
  assert.equal(query(page).get("include"), "game");
  await lines(page).nth(1).waitFor({ state: "detached" });
  assert.equal(await lines(page).count(), 1);
  const originalDay = query(page).get("day");
  for (const [from, to, id] of [
    ["Ice Owls", "Purple Team", "t2"],
    ["Purple Team", "All teams", null],
    ["All teams", "Ice Owls", "t1"],
  ]) {
    await pickTeam(page, to, from);
    assert.equal(query(page).get("teams"), id);
    assert.equal(query(page).get("include"), "game");
    assert.equal(query(page).get("day"), originalDay);
  }
  dialog = await filters(page);
  await only(dialog, "Practices");
  // It is said before the press, and may still be carried into another month.
  assert.ok(await button(dialog, "Show 0").isEnabled(), "Show 0 is shut");
  // A saved link can still ask for what no longer stands.
  const none = new URL(page.url());
  none.searchParams.set("include", "practice");
  await page.goto(none.href);
  await days(page).getByText("No match").waitFor();
  await button(days(page), "Clear filters").click();
  await line(page, /Team dinner/).waitFor();
  // Whose plans they are is no filter: it stays.
  await button(page, "Filter, All events").waitFor();
  assert.equal(query(page).get("mode"), "all");

  dialog = await filters(page);
  const region = dialog.getByLabel("Region");
  assert.deepEqual(await region.locator("option").allTextContents(), [
    "All regions",
    "South Sound",
    "North Sound",
  ]);
  const search = dialog.getByRole("searchbox", { name: "Find a rink" });
  assert.equal(
    await search.evaluate((el) => el === document.activeElement),
    false,
  );
  await region.selectOption("south");
  await dialog.getByLabel(/^Iceplex/).check();
  await search.fill("Kraken");
  await dialog.getByText("No rink by that name.").waitFor();
  const guides = button(dialog, "Rink guides");
  await assertTouchLink(guides);
  await guides.click();
  // At a wide width the list stands in the pane beside the map.
  await page.getByRole("list", { name: "Rinks" }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/apps/player/rink-guides");
  await page.goBack();
  await button(page, "Filter, All events").waitFor();
  dialog = await filters(page);
  await dialog.getByLabel(/^Glacier/).waitFor();
  await dialog.getByLabel(/^Iceplex/).check();
  await search.fill("kRa");
  await dialog.getByLabel(/^Kraken/).check();
  await search.clear();
  const picked = dialog
    .getByRole("group", { name: "Rinks" })
    .getByRole("checkbox", { checked: true });
  assert.equal(await picked.count(), 2);
  await shot(page, output, "rinks");
  await button(dialog, "Clear").click();
  assert.equal(await picked.count(), 0);
  await dialog.getByLabel(/^Kraken/).check();
  await apply(page);
  assert.equal(query(page).get("rinks"), "r1");
  await line(page, /Kraken/)
    .first()
    .waitFor();
  assert.equal(await line(page, /Drop-in.*Full/s).count(), 0);
  dialog = await filters(page);
  await button(dialog, "Clear").click();
  await apply(page);
  assert.equal(query(page).get("rinks"), null);
  await button(page, "Filter, All events").waitFor();
  await mode(page, "My plans");
  await button(page, "Filter, My plans").waitFor();

  await view(page, "Month");
  await day(page, "2026-12-13").click();
  await expectDay(page, "2026-12-13");
  await shot(page, output, "month");
  assert.equal(
    await day(page, "2026-12-13").getAttribute("aria-label"),
    "Sun 13 December 2026, 2 events",
  );
  await day(page, "2026-12-21").click();
  await expectDay(page, "2026-12-21");
  await line(page, /Cancelled/).waitFor();
  // My own plans only: no public ice beside the cancelled evening.
  assert.equal(await line(page, /Drop-in|Stick and Puck/).count(), 0);
  // Only one rink has reached its publication horizon.
  assert.equal(await page.getByText(/rink times .*published/i).count(), 0);
  await button(page, "Next month").click();
  await expectDay(page, "2027-01-21");
  const grid = page.locator("main [data-day]");
  assert.equal(await grid.count(), 42);
  assert.equal(
    await day(page, "2027-01-01").evaluate(
      (el) =>
        Array.from(el.parentElement.querySelectorAll("button")).indexOf(el) % 7,
    ),
    5,
  );
  assert.equal(
    await day(page, "2026-12-31").getAttribute("data-outside"),
    "true",
  );
  await button(page, "Previous month").click();
  await expectDay(page, "2026-12-21");
  await line(page, /Cancelled/).waitFor();
  await button(page, "Today").click();
  await expectDay(page, "2026-12-10");
  await view(page, "Agenda");
  await line(page, /Team dinner/).waitFor();

  // Glacier lists only Stick and Puck, even on days with no sessions.
  dialog = await filters(page);
  await only(dialog, "Drop-in");
  await dialog.getByLabel(/^Iceplex/).waitFor();
  assert.equal(await dialog.getByLabel(/^Glacier/).count(), 0);
  await shot(page, output, "drop-in-rinks");
  await end();
}

async function replies(browser, origin, output) {
  const { page, state, visit, end } = await openCalendar(browser, origin, 390, {
    events: true,
    waitlistSeat: "goalie",
    // An open ice time reads the shop for its skates.
    sharpening: sharpeningPayload(PINNED_NOW),
  });
  await visit();
  const match = line(page, /Owls/);
  await line(page, /Owls.*Waitlist, 2nd/s).waitFor();
  // Shutting a plan goes back to before it was open.
  const step = () => page.evaluate(() => navigation.currentEntry.index);
  const before = await step();
  let body = await openLine(page, /Owls/);
  assert.equal(await step(), before + 1);
  const address = page.url();
  await shutLine(page);
  await body.waitFor({ state: "detached" });
  assert.equal(await step(), before);
  // One that came with the address has nothing before it to go back to.
  await page.goto("about:blank");
  await page.goto(address, { waitUntil: "domcontentloaded" });
  await body.waitFor();
  const direct = await step();
  await shutLine(page);
  await body.waitFor({ state: "detached" });
  assert.equal(await step(), direct);
  assert.equal(query(page).has("replyGame"), false);
  body = await openLine(page, /Owls/);
  await body.getByText(/^Until \d+:\d\d\sPM PT$/).waitFor();
  await body.getByText("Waitlist, 2nd", { exact: true }).waitFor();
  assert.equal(await button(body, "In").getAttribute("aria-pressed"), "true");
  await reply(page, button(body, "Maybe"));
  const saved = state.actions.at(-1);
  assert.equal(saved.action, "answer");
  assert.equal(saved.status, "maybe");
  assert.equal(saved.expectedVersion, 1);
  assert.ok(saved.expectedStartsAt > PINNED_NOW);
  assert.match(saved.requestId, /^[0-9a-f-]{36}$/);

  // A stale write or a bad connection keeps the last committed answer.
  body = await openLine(page, /Owls/);
  // The line keeps the waitlist place; the open day shows the saved answer.
  await body.getByRole("button", { name: "Maybe", pressed: true }).waitFor();
  state.refuse = "fail";
  await button(body, "Out").click();
  await page.getByText(asSaid("Couldn’t save that.")).first().waitFor();
  await body.getByRole("button", { name: "Maybe", pressed: true }).waitFor();
  assert.ok(await button(body, "Out").isEnabled());
  await reply(page, button(body, "Out"));
  await shutLine(page);
  await match.getByText("Out", { exact: true }).waitFor();
  assert.equal(state.actions.at(-1).expectedVersion, 2);

  // A full skater list does not prevent a goalie pick.
  await mode(page, "All events");
  const drop = line(page, /Drop-in.*Full/s);
  await drop.waitFor();
  assert.equal(await drop.getByText(/Waitlist/).count(), 0);
  body = await openLine(page, /Drop-in.*Full/s);
  await body.getByText(/^\d+ skaters, \d+ goalies?$/).waitFor();
  assert.ok(await button(body, "Skater").isDisabled());
  await assertTouchLink(body.getByRole("link", { name: /Rink site/ }));
  const rinkGuide = body.getByRole("button", { name: /rink guide/ });
  await assertTouchLink(rinkGuide);
  await rinkGuide.click();
  await page.locator(".rinks-guide .rinks-plan__view").waitFor();
  assert.match(query(page).get("side"), /^rink\/iceplex/);
  await page.goBack();
  await page.locator(".rinks-guide").waitFor({ state: "hidden" });
  assert.ok(await button(body, "Skater").isDisabled());
  await reply(page, button(body, "Goalie"));
  await shutLine(page);
  await line(page, /Drop-in.*Going, goalie/s).waitFor();
  const going = state.actions.at(-1);
  assert.equal(going.action, "ice-pick");
  assert.equal(going.going, true);
  assert.equal(going.as, "goalie");
  assert.match(going.requestId, /^[0-9a-f-]{36}$/);
  await mode(page, "My plans");
  await page.reload({ waitUntil: "domcontentloaded" });
  const mine = line(page, /Drop-in.*Going, goalie/s);
  await mine.waitFor();
  assert.equal(await line(page, /Kraken/).count(), 0);
  await shot(page, output, "saved");
  await mine.getByRole("button").focus();
  await page.keyboard.press("Enter");
  await button(opened(page), "Remove pick").focus();
  await page.keyboard.press("Enter");
  await mine.waitFor({ state: "detached" });
  await line(page, /Drop-in/).waitFor({ state: "detached" });
  await expectDay(page, "2026-12-10");
  // The line that had the focus is gone: the focus stays in the days.
  await page.waitForFunction(
    () => document.activeElement && document.activeElement !== document.body,
  );
  assert.equal(state.actions.at(-1).going, false);
  await end();
}

/** Yesterday's drop-in: who was there says so, and takes it back. */
async function went(browser, origin, output) {
  const { page, state, visit, end } = await openCalendar(browser, origin, 390);
  await visit("&mode=all&view=agenda&day=2026-12-09");
  // An open line has its place below: it is found by its name alone.
  const open = async (name) => {
    await line(page, name).getByRole("button").click();
    await days(page)
      .getByRole("button", { name: /Drop-in/, expanded: true })
      .waitFor();
    await opened(page).nth(1).waitFor({ state: "detached" });
    return opened(page);
  };
  let body = await open(/Drop-in.*Kraken/s);
  await body.getByText(/^\d+ skaters?, \d+ goalies? went$/).waitFor();
  assert.equal(await body.getByText(/going/i).count(), 0);
  await reply(page, button(body, "I was in goal"));
  const said = state.actions.at(-1);
  assert.equal(said.action, "ice-pick");
  assert.equal(said.went, true);
  assert.equal(said.as, "goalie");
  await shot(page, output, "went");
  await shutLine(page);
  await line(page, /Drop-in.*Went, goalie/s).waitFor();
  await mode(page, "My plans");
  await line(page, /Drop-in.*Went, goalie/s).waitFor();
  body = await open(/Drop-in.*Went, goalie/s);
  await button(body, "Didn’t go").click();
  await line(page, /Drop-in/).waitFor({ state: "detached" });
  assert.equal(state.actions.at(-1).going, false);
  await end();
}

async function publicIce(browser, origin, output) {
  const slot = (name, offset, options) =>
    iceSession(PINNED_NOW, {
      key: name,
      surface: name,
      name: null,
      startsAt: PINNED_NOW + offset,
      endsAt: PINNED_NOW + offset + 3600,
      ...options,
    });
  const closed = { state: "started", canGo: false, goingAs: [] };
  // Older responses used the booking calendar's name for both sheets.
  const everett = {
    ...closed,
    rinkId: "everett",
    rinkName: "Everett Community Ice Rink",
  };
  const { page, visit, end } = await openCalendar(browser, origin, 390, {
    scheduleNow: false,
    // An open ice time reads the shop for its skates.
    sharpening: sharpeningPayload(PINNED_NOW),
    iceSessions: [
      // A week later nobody says any more that they went.
      slot("Community Rink", -3600, { ...everett, wentUntil: PINNED_NOW }),
      slot("Main Rink", -1800, {
        ...everett,
        kind: "stick-puck",
        lockerRooms: "1 & 3",
      }),
      slot("Small Ice", 3600, {
        rinkName: "Sno-King Renton",
        spots: "20 left",
        kind: "stick-puck",
        goingCount: 0,
        goingSkaters: 0,
        goingGoalies: 0,
        goingAs: [],
      }),
      slot("Rink 2", 7200, {
        name: "Novice",
        group: "Skaters in Division 6 or lower",
        lockerRooms: "5 & 7",
        spots: "1 skater spot left, Goalies full",
        goingAs: ["skater"],
      }),
      slot("Rink 1", 8100, {
        kind: "stick-puck",
        gear: "Full gear, bring your own pucks",
        goingAs: [],
      }),
      slot("Rink A", 9300, {
        name: "Skills & gameplay",
        group: "Skills classes",
        rinkName: "Sno-King Snoqualmie",
        goingAs: ["goalie"],
        defaultAs: "goalie",
        spots: "Skaters full, 1 goalie spot left",
      }),
      slot("Rink 3", 10800, {
        spots: "Full",
        state: "full",
        goingAs: [],
        canGo: false,
        mine: true,
        as: "goalie",
      }),
    ],
  });
  await visit("&mode=all&view=agenda");
  const guide = page.locator(".rinks-guide");
  // Two lines can share a name and differ by their time, which the open
  // line no longer says. So hold the press itself, not its name.
  const open = async (name) => {
    const press = await line(page, name).getByRole("button").elementHandle();
    if ((await press.getAttribute("aria-expanded")) !== "true")
      await press.click();
    await page.waitForFunction(
      (node) => node.getAttribute("aria-expanded") === "true",
      press,
    );
    return opened(page);
  };
  const none = async (scope, text) =>
    assert.equal(await scope.getByText(text).count(), 0);
  const exact = (scope, text) =>
    scope.getByText(text, { exact: true }).waitFor();
  // The pane says where: the sheet on its own row, its locker room on the next.
  const roomRow = async (scope, rooms) =>
    scope
      .getByRole("listitem")
      .filter({ has: page.getByText(rooms, { exact: true }) })
      .getByText("Posted by the rink", { exact: true })
      .waitFor();
  // The hidden words stand out of the line, so the name has a space before their comma.
  const rinkLink = (body, place) => button(body, `${place} , rink guide`);
  // The floor plan and the way there are in the rink guide, a step away.
  const pinned = async (link, id) => {
    await link.click();
    await guide.locator(standing(id)).waitFor();
  };
  const closeGuide = async () => {
    await page.goBack();
    await guide.waitFor({ state: "hidden" });
  };
  const shutDetails = async () => {
    await page.keyboard.press("Escape");
    await sheet(page).waitFor({ state: "hidden" });
  };

  await line(page, /^Stick and Puck 11:30AM PT In progress/).waitFor();
  await settle(page);
  // A state is read whole on the thinnest row.
  assert.deepEqual(
    await days(page)
      .locator(".calendar-schedule__day-line")
      .evaluateAll((all) =>
        all
          .filter((node) => node.scrollWidth > node.clientWidth)
          .map((node) => node.textContent),
      ),
    [],
  );
  let body = await open(/^Stick and Puck 11:30AM PT In progress/);
  await rinkLink(body, "Everett, Main").waitFor();
  await exact(body, "In progress");
  await button(body, "I went").waitFor();
  assert.equal(await button(body, "I’m going").count(), 0);
  assert.equal(await body.locator("fieldset").count(), 0);
  assert.equal(await answers(body).count(), 0);
  let more = await details(page);
  await more.getByText("Everett, Main", { exact: true }).last().waitFor();
  await roomRow(more, "Locker rooms 1 & 3");
  await none(more, /Check the screens/);
  assert.equal(await button(more, "Share room").count(), 0);
  await shutDetails();
  await pinned(rinkLink(body, "Everett, Main"), "r2");
  await closeGuide();

  body = await open(/^Drop-in 11:00/);
  await exact(body, "Ended");
  await rinkLink(body, "Everett, Community").waitFor();
  assert.equal(await body.locator("fieldset, .ice-choices").count(), 0);
  assert.equal(await answers(body).count(), 0);
  more = await details(page);
  await none(more, /Posted by the rink/);
  await none(more, /Check the screens/);
  await shutDetails();
  await pinned(rinkLink(body, "Everett, Community"), "r1");
  await closeGuide();

  body = await open(/^Stick and Puck.*1:00PM/);
  await button(body, "I’m going").waitFor();
  await none(body, /Visible to/);
  await none(body, "0 players");
  assert.equal(await button(body, "Share room").count(), 0);
  more = await details(page);
  await more
    .getByText(asSaid("Check the screens or ask at the information window."))
    .waitFor();
  await none(more, /Visible to/);
  assert.equal(await button(more, "Share room").count(), 0);
  await shutDetails();
  await shot(page, output, "going");
  assert.match(
    await body.getByRole("link", { name: "Directions" }).getAttribute("href"),
    /12620.*Renton/,
  );
  const renton = () => rinkLink(opened(page), "Sno-King Renton, Small Ice");
  await pinned(renton(), "r2");
  assert.equal(new URL(page.url()).pathname, "/apps/player/schedule");
  assert.equal(query(page).get("side"), "rink/renton/2");
  await page.waitForFunction(() => {
    const pin = document.querySelector(".rinks-guide [data-pin=r2][data-lit]");
    if (!pin) return false;
    const { top, bottom } = pin.getBoundingClientRect();
    return top >= 0 && bottom <= innerHeight;
  });
  const plan = guide.locator(".rinks-plan__view:not([data-old])");
  const picked = plan.locator('[data-pin="r1"][aria-pressed="true"]');
  await plan.locator('[data-pin="r1"]').click();
  await picked.waitFor();
  // The block has the way there, and so do the facts under it.
  await button(guide, "Parking and directions").first().click();
  const drive = guide.getByRole("radio", { name: "Drive", checked: true });
  await drive.waitFor();
  assert.match(query(page).get("side"), /^rink\/renton\/2\/getting-here/);
  await guide.getByRole("radio", { name: "Transit" }).check();
  assert.match(
    await guide.getByRole("link", { name: "Google Maps" }).getAttribute("href"),
    /12620.*Renton.*travelmode=transit/,
  );
  // The chosen place was one step: Back leaves it, and Back again closes the guide.
  await page.goBack();
  await guide.locator(standing("r2")).waitFor();
  assert.equal(query(page).get("side"), "rink/renton/2");
  await closeGuide();
  await button(opened(page), "I’m going").waitFor();

  body = await open(/Skills & gameplay/);
  await page.getByRole("region", { name: /Skills & gameplay/ }).waitFor();
  await exact(body, "Skills classes");
  const role = (name) =>
    answers(opened(page)).getByRole("button", { name, exact: true });
  assert.ok(await role("Skater").isDisabled());
  assert.ok(await role("Goalie").isEnabled());
  await shot(page, output, "skills");
  await pinned(rinkLink(body, "Sno-King Snoqualmie, Rink A"), "r1");
  await closeGuide();

  body = await open(/^Stick and Puck 2:15/);
  await exact(body, "Full gear, bring your own pucks");
  more = await details(page);
  await more.getByText(/Check the screens/).waitFor();
  await shutDetails();

  await line(page, /Novice drop-in.*Skaters in Division 6 or lower/).waitFor();
  body = await open(/Novice drop-in/);
  await exact(body, "Skaters in Division 6 or lower");
  assert.ok(await role("Goalie").isDisabled());
  assert.ok(await role("Skater").isEnabled());
  more = await details(page);
  await roomRow(more, "Locker rooms 5 & 7");
  await none(more, /Check the screens/);
  await shutDetails();
  await shot(page, output, "goalies-full");
  await pinned(rinkLink(body, "Iceplex, Rink 2"), "r2");
  await closeGuide();

  await open(/^Drop-in.*3:00PM/);
  // Full: the pick can be taken back, but not turned into another.
  assert.ok(await button(opened(page), "Remove pick").isEnabled());
  assert.equal(await answers(opened(page)).count(), 0);
  await end();
}

// A missing lineup and a missing scorebook must not hide published film.
// Session controls are personal. The room belongs to this game and team.
async function gameOverview(browser, origin, output) {
  const { page, visit, end } = await openCalendar(
    browser,
    origin,
    390,
    {},
    { timezoneId: "America/Los_Angeles" },
  );
  const base = { guildId, csrf: "csrf", timeZone: "America/Los_Angeles" };
  const me = mePayload();
  const team = { ...me.teams[0], id: "t1", hone: "plus" };
  const rink = "KCI Smrt";
  const now = Date.parse("2026-12-11T18:00Z") / 1000;
  const room = {
    label: "7",
    source: "team",
    reportedBy: "Hollander",
    canReport: true,
    revision: "r1",
  };
  const fixture = (id, offset, overrides) =>
    game(id, now, {
      rink,
      place: rink,
      teamId: team.id,
      teamName: team.name,
      jersey: "dark",
      startsAt: now + offset,
      endsAt: now + offset + 3600,
      waitlist: null,
      spot: null,
      mine: null,
      ...overrides,
    });
  const future = fixture("next", 3600, { opponent: "Northshore", room });
  const past = fixture("earlier", -7200, {
    opponent: "Wolves",
    state: "ended",
    kind: "scrimmage",
  });
  const rows = [past, future];
  const requested = [];
  await page.route(`${origin}/api/player/me**`, (r) =>
    r.fulfill({ json: { ...base, ...me, teams: [team] } }),
  );
  await page.route(`${origin}/api/player/schedule**`, (r) => {
    const search = new URL(r.request().url()).searchParams;
    return r.fulfill({
      json: {
        ...base,
        now,
        teams: [team],
        from: search.get("from"),
        to: search.get("to"),
        items: rows.map((game) => ({
          type: "game",
          game,
          startsAt: game.startsAt,
        })),
        arenas: [],
      },
    });
  });
  await page.route(`${origin}/api/player/hone**`, (r) => {
    requested.push(new URL(r.request().url()).searchParams.get("team"));
    return r.fulfill({
      json: {
        ...base,
        team: team.id,
        plus: true,
        hone: true,
        // This player now trains as a goalie. The scrimmage remains in
        // their skater history, including when there's only a recording.
        practice: { self: null, usual: "goalie", priorities: [] },
        next: null,
        last: null,
        replays: [
          { id: "other-film", game: "another", seconds: 60 },
          { id: "right-film", game: past.id, kind: "scrimmage", seconds: 75 },
        ],
      },
    });
  });
  await page.route(`${origin}/api/player/games/**`, (r) => {
    const detail = payload("upcoming", PINNED_NOW);
    const pick = rows.find((x) => r.request().url().includes(`/games/${x.id}`));
    assert.ok(pick);
    return r.fulfill({
      json: {
        ...detail,
        ...base,
        now,
        rink,
        game: pick,
        room: pick.room,
        lockerRoom: pick.room?.label,
        lineup: null,
        played: null,
        ask: null,
        hero: { ...detail.hero, game: pick, announcements: [], events: [] },
      },
    });
  });
  try {
    await visit("&day=2026-12-11&mode=all&view=agenda&types=team");
    // The room is on the game's own page, a step from the open day.
    const dialog = page.getByRole("main");
    let body = await openLine(page, /Northshore/);
    await (await details(page))
      .getByRole("link", { name: "Game details" })
      .click();
    await dialog.getByRole("button", { name: "Room 7", exact: true }).waitFor();
    await dialog.getByRole("link", { name: "Iceplex, Rink 2" }).click();
    // The guide stands beside the game and knows its room.
    const guide = page.locator(".rinks-guide");
    await page.locator(standing("l7")).waitFor();
    await guide.getByText("Shared by Hollander").waitFor();
    await button(guide, "Update room").waitFor();
    await shot(page, output, "reply-game");
    assert.equal(await dialog.getByText("Watch replay").count(), 0);
    // A second player enters the room, then the rink posts an assignment
    // while the first player is still editing the previous report.
    Object.assign(room, { label: "9", reportedBy: "Wu", revision: "r2" });
    await page.clock.fastForward(21_000);
    await guide.locator(standing("l9")).waitFor();
    await guide.getByText("Shared by Wu").waitFor();
    await button(guide, "Update room").click();
    const form = page.getByRole("dialog", { name: "Update room" });
    await form.waitFor();
    Object.assign(room, {
      label: "11",
      source: "official",
      reportedBy: null,
      revision: "r3",
      canReport: false,
    });
    await page.clock.fastForward(21_000);
    await form.getByText("Posted by the rink, Locker room 11").waitFor();
    assert.ok(await button(form, "Update room").isDisabled());
    await page.keyboard.press("Escape");
    await guide.locator(standing("l11")).waitFor();
    assert.equal(await button(guide, "Update room").count(), 0);
    await visit("&day=2026-12-11&mode=all&view=agenda&types=team");
    body = await openLine(page, /Wolves/);
    const replay = (target) =>
      target.getByRole("link", { name: /Watch replay/ });
    // On a phone the film's door is on the game page; the wide calendar
    // also carries it in the pane beside the open game.
    assert.equal(await answers(body).count(), 0);
    assert.equal(await replay(body).count(), 0);
    await shot(page, output, "scrimmage");
    const size = page.viewportSize();
    await page.setViewportSize({ width: 1440, height: 900 });
    await replay(page).waitFor();
    await page.setViewportSize(size);
    body = opened(page);
    await (await details(page))
      .getByRole("link", { name: /Game details|The recap/ })
      .click();
    // The calendar has a "Details" of its own, and stands until the game is drawn.
    const film = () =>
      button(page.locator(".stride-game-before"), "Details").click();
    await film();
    await page.getByRole("dialog", { name: "Details" }).waitFor();
    await replay(page).waitFor();
    const href = new URL(await replay(page).getAttribute("href"), origin);
    assert.equal(href.searchParams.get("game"), "right-film");
    assert.equal(href.searchParams.get("role"), "skater");
    assert.equal(href.searchParams.get("team"), team.id);
    assert.equal(href.searchParams.get("section"), "replays");
    assert.ok(requested.length && requested.every((t) => t === team.id));
    // A revoked tier removes the entry point even when the game remains.
    const before = requested.length;
    team.hone = "training";
    await page.reload();
    // The sheet is in the address, so it is open again after the reload.
    await page.getByRole("dialog", { name: "Details" }).waitFor();
    assert.equal(await replay(page).count(), 0);
    assert.equal(requested.length, before);
  } finally {
    await end();
  }
}

async function back(browser, origin) {
  const { page, state, visit, end } = await openCalendar(browser, origin, 390, {
    events: true,
    scheduleSharpening: true,
  });
  const gameId = "g-2026-12-13";
  let held;
  await page.route(`${origin}/api/player/games/${gameId}**`, async (route) => {
    await held?.promise;
    const detail = payload("upcoming", PINNED_NOW);
    const startsAt = Date.parse("2026-12-14T03:15:00Z") / 1000;
    const row = game(gameId, PINNED_NOW, {
      opponent: "Owls",
      startsAt,
      endsAt: startsAt + 3600,
    });
    return route.fulfill({
      json: {
        ...detail,
        game: row,
        hero: { ...detail.hero, game: row },
        csrf: "csrf",
        guildId,
      },
    });
  });
  const search =
    "&day=2026-12-11&mode=all&view=agenda&types=team,drop-in,sharpening&teams=t1&rinks=r2";
  await visit(search);
  const current = currentPlace(page);
  // The window scrolls under 1100 px, the page itself from there on.
  const scrollTop = () =>
    page.evaluate(() =>
      innerWidth < 1100 ? scrollY : document.querySelector("main").scrollTop,
    );
  const back = backTo(page, "Calendar");
  await openLine(page, /Owls/);
  // The way to the game's page is in the sheet of the open day.
  const press = opened(page).getByRole("button", { name: "Details" });
  const match = sheet(page).getByRole("link", { name: "Game details" });
  const venue = opened(page).locator(".rink-place-link");
  await assertTouchLink(venue);
  const selection = Object.fromEntries(query(page));
  await venue.click();
  await page.locator(standing("r2")).waitFor();
  assert.match(query(page).get("side"), /^rink\//);
  await page.goBack();
  await venue.waitFor();
  assert.deepEqual(Object.fromEntries(query(page)), selection);
  await days(page).locator(".rink-place-link:focus").waitFor();
  await line(page, /Team dinner/)
    .getByRole("button")
    .focus();
  await page.reload({ waitUntil: "domcontentloaded" });
  await days(page)
    .getByRole("button", { name: /Team dinner/ })
    .and(page.locator(":focus"))
    .waitFor();
  for (const from of ["browser", "link", "reload", "removed"]) {
    await settle(page);
    await press.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await press.focus();
    const top = await scrollTop();
    assert.ok(top > 0);
    if (from === "reload") {
      // The open plan is drawn before the rest of the game is read.
      held = Promise.withResolvers();
      await page.reload({ waitUntil: "domcontentloaded" });
      await press.waitFor();
      await settle(page);
      held.resolve();
    } else {
      await press.click();
      await match.click();
      await back.waitFor();
      // The first game opened has its page still to load.
      await match.waitFor({ state: "detached" });
      // A game is a page of its own, under none of the bar's places.
      await current.waitFor({ state: "detached" });
      assert.equal(query(page).get("origin"), "schedule");
      assert.equal(query(page).get("rinks"), "r2");
      if (from === "browser") await page.goBack();
      else {
        if (from === "link")
          await page.reload({ waitUntil: "domcontentloaded" });
        if (from === "removed") state.empty = true;
        await back.click();
      }
    }
    if (from === "removed") {
      await expectDay(page, "2026-12-11");
      await lines(page).first().waitFor();
    } else {
      // The same day is open again, at the same place.
      await days(page)
        .getByRole("button", { name: /Owls/, expanded: true })
        .waitFor();
      // Focus is back on the open day's line.
      await days(page)
        .getByRole("button", { name: /Owls/, expanded: true })
        .and(page.locator(":focus"))
        .waitFor();
      // The focus can come back a frame before the router puts the place back.
      // A page that stands at its end and is left moves by up to three pixels.
      await page.waitForFunction(
        (top) =>
          Math.abs(
            (innerWidth < 1100
              ? scrollY
              : document.querySelector("main").scrollTop) - top,
          ) < 4,
        top,
      );
      assert.ok(
        Math.abs((await scrollTop()) - top) < 4,
        `Calendar position on ${from}: ${await scrollTop()} was ${top}`,
      );
    }
    for (const [key, value] of new URLSearchParams(search.slice(1)))
      assert.equal(query(page).get(key), value);
    assert.deepEqual(await current.allTextContents(), ["Calendar"]);
  }
  await end();
}

async function keyboard(browser, origin, output) {
  const { page, state, visit, end } = await openCalendar(
    browser,
    origin,
    320,
    { events: true, waitlistSeat: "goalie" },
    { reducedMotion: "reduce" },
  );
  await visit(
    "&day=2026-02-30&types=invalid&view=week&mode=unknown&rinks=expired",
  );
  await expectDay(page, "2026-12-10");
  await page.waitForURL((url) => url.searchParams.get("view") === "agenda");
  assert.equal(query(page).has("types"), false);
  assert.equal(query(page).has("rinks"), false);
  assert.equal(
    await page
      .locator(".ui-stack__block")
      .first()
      .evaluate((row) => getComputedStyle(row).animationName),
    "none",
  );
  const list = page.locator(".calendar-schedule__days");
  // Real touches: the pull takes hold of the pointer. Only Chromium's CDP can
  // send them, so another engine leaves the pulls out, and only those.
  const chromium = page.context().browser().browserType().name() === "chromium";
  if (!chromium) console.log("schedule: the pulls need Chromium's CDP");
  const fingers = chromium && (await page.context().newCDPSession(page));
  const swipe = async (from, to, y = 5, on = list) => {
    await settle(page);
    await on.scrollIntoViewIfNeeded();
    const box = await on.boundingBox();
    const top = Math.max(box.y, 0) + 20;
    const touch = (type, x, dy) =>
      fingers.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y: top + dy }],
      });
    await touch("touchStart", from, 0);
    for (let step = 1; step <= 6; step += 1)
      await touch("touchMove", from + ((to - from) * step) / 6, (y * step) / 6);
    await touch("touchEnd");
  };
  if (chromium) {
    await swipe(233, 55);
    await expectDay(page, "2026-12-17");
    await swipe(50, 230);
    await expectDay(page, "2026-12-10");
    // Far enough to turn, but more down than across.
    await swipe(230, 130, 110);
    await settle(page);
    assert.equal(query(page).get("day"), "2026-12-10");
  }
  await button(page, "Next week").click();
  await expectDay(page, "2026-12-17");
  await button(page, "Next week").click();
  await expectDay(page, "2026-12-24");
  await button(page, "Today").click();
  await expectDay(page, "2026-12-10");
  await setTextScale(page, 150);
  await line(page, /Owls.*Waitlist, 2nd/s).scrollIntoViewIfNeeded();
  await shot(page, output, "goalie-waitlist");
  await page.evaluate(() => {
    scrollTo(0, 0);
    document.querySelector("main").scrollTo(0, 0);
  });
  await shot(page, output, "large-agenda");
  await view(page, "Month");
  await page.locator("main [data-day][aria-pressed=true]").focus();
  for (const [key, date] of [
    ["ArrowRight", "2026-12-11"],
    ["ArrowDown", "2026-12-18"],
    ["Home", "2026-12-13"],
    ["End", "2026-12-19"],
    ["PageDown", "2027-01-19"],
    ["Shift+PageUp", "2026-01-19"],
    ["Shift+PageDown", "2027-01-19"],
    ["PageUp", "2026-12-19"],
  ]) {
    await page.keyboard.press(key);
    await expectDay(page, date, true);
  }
  await shot(page, output, "large-month");
  if (chromium) {
    // In the month view the month itself is pulled.
    await swipe(235, 35, 5, page.locator("main [data-day][aria-pressed=true]"));
    await expectDay(page, "2027-01-19");
    // The plans under it are of one day, and are pulled from day to day.
    await swipe(233, 55);
    await expectDay(page, "2027-01-20");
    await swipe(50, 230);
    await expectDay(page, "2027-01-19");
  }
  // The month is the way to any day: its arrows, then a press on the day.
  await button(page, "Next month").click();
  await expectDay(page, "2027-02-19");
  await button(page, "Next month").click();
  await expectDay(page, "2027-03-19");
  await page.locator('main [data-day="2027-03-14"]').click();
  await expectDay(page, "2027-03-14");
  assert.ok(
    state.reads.some(
      (search) =>
        search.includes("from=2027-02-27") && search.includes("to=2027-04-03"),
    ),
  );
  await button(page, "Today").click();
  await expectDay(page, "2026-12-10");
  await setTextScale(page, 200);
  await shot(page, output, "zoom-month");
  const dates = await page.locator("main [data-day]").evaluateAll((buttons) =>
    buttons.map((node) => {
      const { width, height, left, right } = node.getBoundingClientRect();
      return [
        width >= 44,
        height >= 44,
        left >= 0,
        right <= innerWidth,
        node.scrollWidth <= node.clientWidth + 1,
      ];
    }),
  );
  assert.equal(dates.length, 35);
  assert.ok(
    dates.every((all) => all.every(Boolean)),
    JSON.stringify(dates.filter((all) => !all.every(Boolean))),
  );
  await filterButton(page).focus();
  await page.keyboard.press("Enter");
  await sheet(page).waitFor();
  await shot(page, output, "zoom-types");
  await page.keyboard.press("Escape");
  await filterButton(page).and(page.locator(":focus")).waitFor();
  await end();
}

async function access(browser, origin, output) {
  for (const enabledModules of [
    ["stick-puck", "sharpening"],
    ["stick-puck"],
    [],
  ]) {
    const sharp = enabledModules.includes("sharpening");
    const ice = enabledModules.includes("stick-puck");
    const { page, state, visit, end } = await openCalendar(
      browser,
      origin,
      390,
      {
        enabledModules,
        scheduleNoIce: !ice,
        scheduleSharpening: sharp,
        sharpening: sharpeningPayload(PINNED_NOW),
        profileExtra: { registered_at: sharp ? PINNED_NOW : null },
      },
    );
    const calls = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith("/api/player")) calls.push(url.pathname);
    });
    await visit();
    const nav = page.getByRole("navigation", { name: "Places" });
    const everything = nav.getByRole("button", { name: "Everything" });
    await nav.getByRole("link", { name: "Calendar" }).waitFor();
    await everything.click();
    // Sharpening is a place only on a server that has it.
    await page.getByRole("link", { name: "Calendar" }).first().waitFor();
    assert.equal(
      await page.getByRole("link", { name: "My skates" }).count(),
      Number(sharp),
    );
    // Without teams the profile holds what is left of the settings.
    await page.getByRole("link", { name: "My profile" }).waitFor();
    await everything.click();
    if (sharp) {
      await line(page, /Sharpening.*Slot 2/s).waitFor();
      await shot(page, output, "personal");
    } else if (ice) {
      await line(page, /Drop-in/)
        .first()
        .waitFor();
      assert.equal(query(page).get("mode"), "all");
      await shot(page, output, "no-team");
    } else {
      await days(page).getByText("Nothing on").waitFor();
      assert.equal(await filterButton(page).count(), 0);
    }
    if (ice) {
      if (sharp) await mode(page, "All events");
      const dialog = await filters(page);
      assert.equal(await chip(dialog, "Team events").count(), 0);
      assert.equal(await chip(dialog, "Sharpening").count(), Number(sharp));
      await only(dialog, "Drop-in");
      await apply(page);
      assert.equal(query(page).get("mode"), "all");
      await line(page, /Drop-in/)
        .first()
        .click();
      await reply(page, button(opened(page), "Goalie"));
    }
    await nav.getByRole("link", { name: /^Next/ }).click();
    await page.getByRole("heading", { level: 1, name: "Next" }).waitFor();
    if (ice) await line(page, /Drop-in.*Going, goalie/s).waitFor();
    if (sharp) {
      const body = await openLine(page, /Sharpening/);
      await body.getByRole("link", { name: "Details" }).click();
      await page
        .getByRole("heading", { level: 1, name: "My skates" })
        .waitFor();
      assert.equal(await page.locator("main a[href*='/games/']").count(), 0);
    }
    await (await openAccount(page))
      .getByRole("link", { name: "My profile" })
      .click();
    const own = page.getByRole("main");
    const edits = own.getByRole("button", { name: /^Name and number/ });
    await edits.waitFor();
    assert.equal(
      await own.getByRole("button", { name: /^Hollow/ }).count(),
      Number(sharp),
    );
    await edits.click();
    const edit = page
      .getByRole("dialog", { name: "Name and number" })
      .or(page.getByRole("region", { name: "Name and number" }));
    await edit.getByLabel("Name", { exact: true }).waitFor();
    assert.equal(await edit.getByLabel("Team", { exact: true }).count(), 0);
    await edit.getByRole("button", { name: "Close" }).click();
    await page.goto(playerUrl(origin, "/games"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("heading", { level: 1, name: "Calendar" }).waitFor();
    await lines(page).first().waitFor();
    assert.ok(state.actions.every((body) => body.action === "ice-pick"));
    assert.ok(
      calls.every(
        (path) =>
          path === "/api/player/ice" ||
          path === "/api/player/action" ||
          path === "/api/player/me" ||
          (sharp &&
            ["/api/player/schedule", "/api/player/sharpening"].includes(path)),
      ),
      calls.join(","),
    );
    assert.ok(
      state.reads.every(
        (read) => new URLSearchParams(read).get("types") === "sharpening",
      ),
    );
    await end();
  }
}

async function feeds(browser, origin, output) {
  const { page, state, visit, end } = await openCalendar(browser, origin, 390, {
    events: true,
  });
  const first = Promise.withResolvers();
  await page.route(
    `${origin}/api/player/schedule?**`,
    async (route) => {
      await first.promise;
      return route.fallback();
    },
    { times: 1 },
  );
  await page.goto(`${playerUrl(origin, "/schedule")}&mode=all`, {
    waitUntil: "domcontentloaded",
  });
  await line(page, /Drop-in/)
    .first()
    .waitFor();
  // A pending feed is not yet an empty calendar.
  assert.equal(
    await days(page)
      .getByText(/Nothing on|No match/)
      .count(),
    0,
  );
  first.resolve();
  await line(page, /Team dinner/).waitFor();

  state.scheduleFail = true;
  await visit("&mode=all&types=team,drop-in&teams=t1");
  await line(page, /Drop-in/)
    .first()
    .waitFor();
  await page.getByText("Couldn’t load the calendar").first().waitFor();
  assert.equal(query(page).get("teams"), "t1");
  await shot(page, output, "plans-unavailable");
  await button(page, "Next week").click();
  await expectDay(page, "2026-12-17");
  assert.equal(query(page).get("teams"), "t1");
  assert.equal(query(page).get("types"), "team,drop-in");
  await button(page, "Previous week").click();
  await expectDay(page, "2026-12-10");
  state.scheduleFail = false;
  // The frame's own notice offers a retry too; use the one above the days.
  await button(
    page.locator(".calendar-schedule__notices"),
    "Try again",
  ).click();
  await line(page, /Team dinner/).waitFor();

  state.iceFail = true;
  await visit("&mode=all&types=team,drop-in&rinks=r1");
  await line(page, /Team dinner/).waitFor();
  await page.getByText(asSaid("Couldn’t load ice times")).first().waitFor();
  assert.equal(query(page).get("rinks"), "r1");
  await shot(page, output, "rinks-unavailable");
  await view(page, "Month");
  await page.waitForURL((url) => url.searchParams.get("view") === "month");
  assert.equal(query(page).get("rinks"), "r1");
  await view(page, "Agenda");
  await page.waitForURL((url) => url.searchParams.get("view") === "agenda");
  assert.equal(query(page).get("types"), "team,drop-in");
  state.iceFail = false;
  await button(page, "Try again").click();
  await line(page, /Drop-in.*Kraken/s)
    .first()
    .waitFor();

  await visit();
  let dialog = await filters(page);
  assert.equal(await dialog.getByLabel("Region").count(), 0);
  await dialog.getByLabel(/^Kraken/).check();
  await apply(page);
  assert.equal(query(page).get("mode"), "all");
  await line(page, /Kraken/)
    .first()
    .waitFor();

  state.scheduleNoIce = true;
  await visit("&types=drop-in&rinks=r1");
  await line(page, /Team dinner/).waitFor();
  dialog = await filters(page);
  assert.equal(await dialog.getByRole("group", { name: "Rinks" }).count(), 0);
  assert.equal(await chip(dialog, "Drop-in").count(), 0);
  await page.keyboard.press("Escape");

  state.scheduleNoIce = false;
  await visit("&view=month&day=2026-12-16");
  await line(page, /Drop-in/)
    .first()
    .waitFor();
  assert.equal(query(page).get("mode"), "all");
  await mode(page, "My plans");
  await days(page).getByText("Nothing on").waitFor();
  await page.reload();
  await days(page).getByText("Nothing on").waitFor();
  assert.equal(query(page).get("mode"), "mine");

  state.empty = true;
  await visit();
  await days(page).getByText("Nothing on").waitFor();
  await mode(page, "My plans");
  // Only my plans are empty: the way to all events is offered.
  await button(days(page), "All events").click();
  await page.waitForURL((url) => url.searchParams.get("mode") === "all");
  await button(days(page), "All events").waitFor({ state: "detached" });
  await days(page).getByText("Nothing on").waitFor();
  await button(days(page), "Next 7 days").click();
  await expectDay(page, "2026-12-17");
  await shot(page, output, "empty");
  await end();
}

export default async function calendar({ browser, origin, output }) {
  await access(browser, origin, output);
  await feeds(browser, origin, output);
  await keyboard(browser, origin, output);
  await replies(browser, origin, output);
  await back(browser, origin, output);
  for (const width of [390, 820, 1440])
    await agenda(browser, origin, output, width);
  await gameOverview(browser, origin, output);
  await went(browser, origin, output);
  await publicIce(browser, origin, output);
}
