import assert from "node:assert/strict";
import { openAccount, openTeams } from "../account-controls.mjs";
import { assertTouchLink, backTo, fixtureMedia } from "../browser-media.mjs";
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
const day = (page, date) => page.locator(`[data-day="${date}"]`);
const row = (page, hasText) => page.locator(".calendar-row", { hasText });
const action = (row) => row.locator(".calendar-action > button");
const selected = (page) => page.locator("[data-day][aria-pressed=true]");
/** The bar on a phone, the pane beside a wider page. */
const currentPlace = (page) =>
  page
    .getByRole("navigation", { name: "Places" })
    .locator("[aria-current=page]");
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
    await page.locator(".calendar-events[aria-busy=false]").waitFor();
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
        "html, main, .calendar-heading, .calendar-days, .calendar-controls, .calendar-row, .calendar-option, .calendar-action, [role=dialog]",
      ),
    ]
      .filter((node) => node.scrollWidth > node.clientWidth + 1)
      .map((node) => [node.className, node.scrollWidth, node.clientWidth]),
  );
  assert.deepEqual(overflow, [], `${name}, ${width}: horizontal overflow`);
  await page.screenshot({ path: `${output}/calendar-${name}-${width}.png` });
}

async function group(page, name) {
  const dialog = sheet(page);
  if (!(await dialog.isVisible()))
    await page.locator(".calendar-filter").click();
  const group = dialog.locator(`[data-group=${name}]`);
  const label = { types: "Event type", rinks: "Rink", teams: "Team" }[name];
  await group.click();
  await dialog.getByRole("heading", { name: label, exact: true }).waitFor();
  assert.equal(await dialog.getByRole("heading").count(), 1);
  return dialog;
}
async function apply(page) {
  const dialog = sheet(page);
  await button(dialog, "Done").click();
  await button(dialog, "Apply").click();
  await dialog.waitFor({ state: "hidden" });
}
async function expectDay(page, date, focus = false) {
  await page
    .locator(`[data-day="${date}"][aria-pressed=true]${focus ? ":focus" : ""}`)
    .waitFor();
  await page.locator(".calendar-events[aria-busy=false]").waitFor();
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
  await row(page, "Skills night").waitFor();
  const active = currentPlace(page);
  assert.deepEqual(await active.allTextContents(), ["Calendar"]);
  assert.equal(
    await page.getByRole("link", { name: /^(Ice times|Schedule)$/ }).count(),
    0,
  );
  assert.equal(
    await button(page, "My plans").getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(await selected(page).getAttribute("aria-current"), "date");
  assert.equal(await selected(page).getAttribute("data-day"), "2026-12-10");
  assert.equal(
    await page.locator(".calendar-list").getAttribute("aria-label"),
    "Dec 10–16",
  );
  assert.equal(await page.locator(".calendar-row").count(), 6);
  await shot(page, output, "plans");

  const [open, answered, ended, cancelled] = [
    "Team dinner",
    "Skills night",
    "Film review",
    "Pond hockey",
  ].map((title) => row(page, title));
  for (const item of [open, answered]) await assertTouchLink(action(item));
  for (const item of [ended, cancelled])
    assert.equal(await action(item).count(), 0);
  await cancelled.getByText("Cancelled", { exact: true }).waitFor();
  await answered.getByText("6 in, 2 maybe", { exact: true }).waitFor();
  await ended.getByText("4 in, 1 maybe, 1 out", { exact: true }).waitFor();
  assert.equal(await open.getByText(/\d+ (in|maybe|out)/).count(), 0);
  assert.equal(await action(open).textContent(), "Reply");
  assert.equal(await action(answered).textContent(), "In");
  assert.match(
    await open.locator(".calendar-time").textContent(),
    /6:30–7:30\s*PM PT/,
  );
  assert.match(
    await open.locator(".calendar-visitor").textContent(),
    /Sat 3:30–4:30\s*PM (NZDT|GMT\+13)/,
  );
  const slot = row(page, "Slot 2");
  await slot.getByText(/1\/2 inch/).waitFor();
  await assertTouchLink(slot.getByRole("link", { name: "Details" }));
  await assertTouchLink(row(page, "Owls").locator(".calendar-link a"));

  const before = await action(open).boundingBox();
  await action(open).click();
  await button(sheet(page), "Maybe").click();
  await sheet(page).waitFor({ state: "hidden" });
  await open.getByText("1 maybe", { exact: true }).waitFor();
  await settle(page);
  const after = await action(open).boundingBox();
  assert.equal(before.x, after.x);
  assert.equal(before.width, after.width);
  assert.equal(after.height, before.height);
  const saved = state.actions.at(-1);
  assert.equal(saved.action, "event-answer");
  assert.equal(saved.eventId, "ev-open");
  assert.equal(saved.expectedVersion, null);
  assert.equal(saved.answer, "maybe");
  await page.reload({ waitUntil: "domcontentloaded" });
  await open.getByText("1 maybe", { exact: true }).waitFor();
  assert.equal(await action(open).textContent(), "Maybe");

  await button(page, "All events").click();
  await row(page, "Iceplex").filter({ hasText: "Drop-In" }).waitFor();
  await shot(page, output, "all");
  const names = await page
    .locator(".calendar-names > strong")
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().x),
    );
  assert.ok(
    Math.max(...names) - Math.min(...names) <= 1,
    "Shared title column",
  );
  const filter = page.locator(".calendar-filter");
  await filter.click();
  const dialog = sheet(page);
  assert.deepEqual(
    await dialog
      .locator("[data-group]")
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.group)),
    ["types", "rinks", "teams"],
  );
  await shot(page, output, "filters");
  await group(page, "types");
  assert.equal(await dialog.getByRole("checkbox").count(), 4);
  await dialog
    .getByRole("checkbox", { name: "Stick and Puck", exact: true })
    .waitFor();
  await dialog.getByLabel("Team events", { exact: true }).check();
  const include = dialog.getByLabel("Include");
  assert.deepEqual(await include.locator("option").allTextContents(), [
    "All team events",
    "Games",
    "Practices",
    "Gatherings",
  ]);
  await include.selectOption("game");
  await shot(page, output, "types");
  await button(dialog, "Done").click();
  await group(page, "teams");
  await dialog.getByLabel("Blue Team").check();
  await apply(page);
  await page
    .locator(".calendar-active", { hasText: "Games · Blue Team" })
    .waitFor();
  assert.equal(query(page).get("teams"), "t1");
  assert.equal(query(page).get("include"), "game");
  assert.equal(await page.locator(".calendar-row").count(), 1);
  const originalDay = query(page).get("day");
  for (const [from, to, id] of [
    ["Blue Team", "Purple Team", "t2"],
    ["Purple Team", "All teams", null],
    ["All teams", "Blue Team", "t1"],
  ]) {
    const picker = await openTeams(page, from);
    await picker.getByRole("radio", { name: to }).click();
    await picker.waitFor({ state: "hidden" });
    assert.equal(query(page).get("teams"), id);
    assert.equal(query(page).get("include"), "game");
    assert.equal(query(page).get("day"), originalDay);
  }
  await group(page, "types");
  await include.selectOption("practice");
  await apply(page);
  await page.getByText("No matching events.", { exact: true }).waitFor();
  await button(page, "Clear filters").click();
  await open.waitFor();

  await group(page, "rinks");
  const region = dialog.getByLabel("Region");
  assert.deepEqual(await region.locator("option").allTextContents(), [
    "All regions",
    "South Sound",
    "North Sound",
  ]);
  const search = dialog.getByLabel("Search rinks");
  assert.equal(
    await search.evaluate((el) => el === document.activeElement),
    false,
  );
  await region.selectOption("south");
  await dialog.getByLabel(/^Iceplex/).check();
  await search.fill("Kraken");
  await dialog.getByText("No matching rinks.").waitFor();
  const guides = button(dialog, "Seattle rink guides");
  await assertTouchLink(guides);
  await guides.click();
  const directory = page.locator(".rg-browser");
  await directory.getByRole("navigation", { name: "Seattle rinks" }).waitFor();
  assert.equal(query(page).get("venue"), "seattle");
  await page.goBack();
  await directory.waitFor({ state: "hidden" });
  assert.equal(await search.inputValue(), "Kraken");
  await search.clear();
  await region.selectOption("");
  assert.ok(await dialog.getByLabel(/^Iceplex/).isChecked());
  await dialog.getByLabel(/^Glacier/).waitFor();
  await search.fill("kRa");
  await dialog.getByLabel(/^Kraken/).check();
  await search.clear();
  assert.equal(await dialog.locator("input:checked").count(), 2);
  await shot(page, output, "rinks");
  await button(dialog, "Clear rinks").click();
  await dialog.getByLabel(/^Kraken/).check();
  await apply(page);
  assert.equal(query(page).get("rinks"), "r1");
  await row(page, "Kraken").first().waitFor();
  assert.equal(
    await row(page, "Drop-In").filter({ hasText: "Iceplex" }).count(),
    0,
  );
  await page
    .locator(".calendar-active")
    .getByText("Clear", { exact: true })
    .click();
  await page.locator(".calendar-active").waitFor({ state: "hidden" });
  await button(page, "Month").click();
  await day(page, "2026-12-13").click();
  await expectDay(page, "2026-12-13");
  await shot(page, output, "month");
  assert.equal(
    await day(page, "2026-12-13").getAttribute("aria-label"),
    "Sun 13 December 2026, 2 events",
  );
  await day(page, "2026-12-21").click();
  await row(page, "Cancelled").waitFor();
  assert.equal(await page.locator(".ice-listings").count(), 0);
  // Only one rink has reached its publication horizon.
  assert.equal(await page.getByText(/rink times .*published/i).count(), 0);
  await button(page, "Next month").click();
  await expectDay(page, "2027-01-21");
  assert.equal(await page.locator(".calendar-days button").count(), 42);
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
  await row(page, "Cancelled").waitFor();
  await button(page, "Today").click();
  await expectDay(page, "2026-12-10");
  await button(page, "Agenda").click();
  await open.waitFor();

  // Glacier lists only Stick and Puck, even on days with no sessions.
  await group(page, "types");
  await dialog.getByLabel("Drop-In", { exact: true }).check();
  await button(dialog, "Done").click();
  await group(page, "rinks");
  await dialog.getByLabel(/^Iceplex/).waitFor();
  assert.equal(await dialog.getByLabel(/^Glacier/).count(), 0);
  await shot(page, output, "drop-in-rinks");
  await end();
}

async function replies(browser, origin, output) {
  const { page, state, visit, end } = await openCalendar(browser, origin, 390, {
    events: true,
    waitlistSeat: "goalie",
  });
  await visit();
  const match = row(page, "Owls");
  await match.getByText(/2nd on the goalie waitlist/).waitFor();
  await action(match).click();
  const dialog = sheet(page);
  assert.equal(await button(dialog, "In").getAttribute("aria-pressed"), "true");
  await button(dialog, "Maybe").click();
  await dialog.waitFor({ state: "hidden" });
  await action(match).filter({ hasText: "Maybe" }).waitFor();
  const saved = state.actions.at(-1);
  assert.equal(saved.action, "answer");
  assert.equal(saved.status, "maybe");
  assert.equal(saved.expectedVersion, 1);
  assert.ok(saved.expectedStartsAt > PINNED_NOW);
  assert.match(saved.requestId, /^[0-9a-f-]{36}$/);

  // A stale write or a bad connection keeps the last committed answer.
  state.refuse = "fail";
  await action(match).click();
  await button(dialog, "Out").click();
  await page.getByText("Couldn’t save that.").first().waitFor();
  assert.equal(
    await button(dialog, "Maybe").getAttribute("aria-pressed"),
    "true",
  );
  assert.ok(await button(dialog, "Out").isEnabled());
  await button(dialog, "Out").click();
  await dialog.waitFor({ state: "hidden" });
  await action(match).filter({ hasText: "Out" }).waitFor();
  assert.equal(state.actions.at(-1).expectedVersion, 2);

  // A full skater list does not prevent a goalie pick.
  await button(page, "All events").click();
  const drop = row(page, "Iceplex").filter({ hasText: "Drop-In" });
  await drop.getByText(/Skaters full/).waitFor();
  assert.equal(await drop.getByText(/Waitlist/).count(), 0);
  await action(drop).click();
  assert.ok(await button(dialog, "Skater").isDisabled());
  await assertTouchLink(dialog.getByRole("link", { name: /Rink site/ }));
  const rinkGuide = button(dialog, "Rink guide");
  await assertTouchLink(rinkGuide);
  await dialog.locator(".rg-preview-plan").waitFor();
  await rinkGuide.click();
  await page.locator(".rg-browser .rg-map").waitFor();
  assert.equal(query(page).get("venue"), "iceplex");
  await page.goBack();
  await page.locator(".rg-browser").waitFor({ state: "hidden" });
  assert.ok(await button(dialog, "Skater").isDisabled());
  await button(dialog, "Goalie").click();
  await dialog.waitFor({ state: "hidden" });
  await action(drop).filter({ hasText: "Goalie" }).waitFor();
  const going = state.actions.at(-1);
  assert.equal(going.action, "ice-pick");
  assert.equal(going.going, true);
  assert.equal(going.as, "goalie");
  assert.match(going.requestId, /^[0-9a-f-]{36}$/);
  await button(page, "My plans").click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await action(drop).filter({ hasText: "Goalie" }).waitFor();
  assert.equal(await row(page, "Kraken").count(), 0);
  await shot(page, output, "saved");
  await action(drop).focus();
  await page.keyboard.press("Enter");
  await button(dialog, "Remove pick").focus();
  await page.keyboard.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await drop.waitFor({ state: "hidden" });
  await expectDay(page, "2026-12-10", true);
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
    iceSessions: [
      slot("Community Rink", -3600, everett),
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
        spots: "1 skater spot left · Goalies full",
        goingAs: ["skater"],
      }),
      slot("Rink 1", 8100, {
        kind: "stick-puck",
        gear: "Full gear · Bring your own pucks",
        goingAs: [],
      }),
      slot("Rink A", 9300, {
        name: "Skills & gameplay",
        group: "Skills classes",
        rinkName: "Sno-King Snoqualmie",
        goingAs: ["goalie"],
        defaultAs: "goalie",
        spots: "Skaters full · 1 goalie spot left",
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
  await visit();
  await button(page, "All events").click();
  const dialog = sheet(page);
  const main = row(page, "Main Rink");
  const community = row(page, "Community Rink");
  const venue = "Angel of the Winds Arena";
  await button(main, `${venue} · Main Rink · Rink guide`).waitFor();
  assert.match(
    await action(main).getAttribute("aria-label"),
    /Angel of the Winds Arena · Main Rink/,
  );
  await action(main).click();
  await dialog.getByText("In progress", { exact: true }).waitFor();
  await dialog.locator(".rg-event-title strong", { hasText: venue }).waitFor();
  await dialog
    .getByText("1 & 3 · Posted by the rink", { exact: true })
    .waitFor();
  assert.equal(await dialog.getByText(/Check the screens/).count(), 0);
  assert.equal(await button(dialog, "Share room").count(), 0);
  await dialog
    .locator('.rg-preview-plan [data-place="r2"][data-sheet]')
    .waitFor();
  assert.equal(await dialog.locator("fieldset").count(), 0);
  await page.keyboard.press("Escape");
  await button(
    community,
    `${everett.rinkName} · Community Rink · Rink guide`,
  ).waitFor();
  await action(community).click();
  await dialog.getByText("Ended", { exact: true }).waitFor();
  await dialog
    .locator(".rg-event-title strong", { hasText: everett.rinkName })
    .waitFor();
  await dialog
    .locator('.rg-preview-plan [data-place="r1"][data-sheet]')
    .waitFor();
  assert.equal(await dialog.getByText(/Posted by the rink/).count(), 0);
  assert.equal(await dialog.locator("fieldset, .ice-choices").count(), 0);
  assert.equal(await dialog.getByText(/Check the screens/).count(), 0);
  await page.goBack();
  await dialog.waitFor({ state: "hidden" });
  await action(row(page, "Small Ice")).click();
  await button(dialog, "I’m going").waitFor();
  assert.equal(await dialog.getByText(/Visible to/).count(), 0);
  await dialog
    .getByText("Check the screens or ask at the information window.")
    .waitFor();
  assert.equal(await button(dialog, "Share room").count(), 0);
  assert.equal(await dialog.getByText("0 players").count(), 0);
  const floor = dialog.locator(".rg-preview-plan");
  await floor
    .locator('[data-place="r2"][data-sheet][aria-pressed="true"]')
    .waitFor();
  await shot(page, output, "going");
  await floor.locator('[data-place="r1"]').click();
  await floor.locator('[data-place="r1"][aria-pressed="true"]').waitFor();
  await button(dialog, "Directions").click();
  const directions = page.getByRole("dialog", { name: "Directions" });
  await directions.getByRole("radio", { name: "Transit" }).check();
  assert.match(
    await directions
      .getByRole("link", { name: "Google Maps" })
      .getAttribute("href"),
    /12620.*Renton.*travelmode=transit/,
  );
  await page.keyboard.press("Escape");
  await directions.waitFor({ state: "hidden" });
  await button(dialog, "Rink guide").click();
  const browserGuide = page.locator(".rg-browser");
  await browserGuide
    .locator('.rg-map-pin[data-place="r2"][data-sheet]')
    .waitFor();
  assert.equal(new URL(page.url()).pathname, "/apps/player/schedule");
  assert.equal(query(page).get("venue"), "renton");
  assert.equal(query(page).get("pad"), "2");
  await page.waitForFunction(() => {
    const dialog = document.querySelector(".rg-browser");
    const pin = dialog?.querySelector(".rg-map-pin[data-sheet]");
    if (!pin) return false;
    const bounds = pin.getBoundingClientRect();
    const view = dialog.getBoundingClientRect();
    return bounds.top >= view.top && bounds.bottom <= view.bottom;
  });
  await button(browserGuide, "Getting here").click();
  await browserGuide.locator(".rg-route").waitFor();
  assert.equal(query(page).get("venuePage"), "arrival");
  await page.goBack();
  await browserGuide
    .locator('.rg-map-pin[data-place="r2"][data-sheet]')
    .waitFor();
  await page.goBack();
  await browserGuide.waitFor({ state: "hidden" });
  await floor.locator('[data-place="r1"][aria-pressed="true"]').waitFor();
  await button(dialog, "I’m going").waitFor();
  await page.keyboard.press("Escape");
  await action(row(page, "Skills & gameplay")).click();
  await dialog.getByRole("heading", { name: "Skills & gameplay" }).waitFor();
  await dialog.getByText("Skills classes", { exact: true }).waitFor();
  await dialog.locator('[data-place="r1"][aria-pressed=true]').waitFor();
  assert.ok(await button(dialog, "Skater").isDisabled());
  assert.ok(await button(dialog, "Goalie").isEnabled());
  await shot(page, output, "skills");
  await page.keyboard.press("Escape");
  await action(
    row(page, "Rink 1").filter({ hasText: "Stick and Puck" }),
  ).click();
  await dialog
    .getByText("Full gear · Bring your own pucks", { exact: true })
    .waitFor();
  await dialog.getByText(/Check the screens/).waitFor();
  await page.keyboard.press("Escape");
  const novice = row(page, "Novice drop-in");
  await novice.getByText(/Skaters in Division 6 or lower/).waitFor();
  await action(novice).click();
  await dialog
    .getByText("Skaters in Division 6 or lower", { exact: true })
    .waitFor();
  await dialog
    .getByText("5 & 7 · Posted by the rink", { exact: true })
    .waitFor();
  assert.equal(await dialog.getByText(/Check the screens/).count(), 0);
  await dialog
    .locator('.rg-preview-plan [data-place="r2"][data-sheet]')
    .waitFor();
  assert.ok(await button(dialog, "Goalie").isDisabled());
  assert.ok(await button(dialog, "Skater").isEnabled());
  await shot(page, output, "goalies-full");
  await page.keyboard.press("Escape");
  await action(row(page, "Rink 3").filter({ hasText: "Drop-In" })).click();
  for (const choice of ["Skater", "Goalie"])
    assert.ok(await button(dialog, choice).isDisabled());
  assert.ok(await button(dialog, "Remove pick").isEnabled());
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
    reportedBy: "Kim Lee",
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
    const dialog = page.locator(".calendar-details");
    await action(row(page, "Northshore")).click();
    await dialog.locator('[data-place="l7"][aria-pressed="true"]').waitFor();
    await dialog.getByText("Shared by Kim Lee").waitFor();
    await button(dialog, "Update room").waitFor();
    await shot(page, output, "reply-game");
    await dialog.getByRole("link", { name: "Rink guide" }).click();
    await page
      .locator('.rg-map-pin[data-place="l7"][aria-pressed="true"]')
      .waitFor();
    await backTo(page, "Calendar").click();
    await dialog.waitFor();
    assert.equal(await dialog.getByText("Watch replay").count(), 0);
    // A second player enters the room, then the rink posts an assignment
    // while the first player is still editing the previous report.
    Object.assign(room, { label: "9", reportedBy: "Alex Kim", revision: "r2" });
    await page.clock.fastForward(21_000);
    await dialog.locator('[data-place="l9"][aria-pressed="true"]').waitFor();
    await dialog.getByText("Shared by Alex Kim").waitFor();
    await button(dialog, "Update room").click();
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
    await form.getByText("Posted by the rink · Locker room 11").waitFor();
    assert.ok(await button(form, "Update room").isDisabled());
    await page.keyboard.press("Escape");
    await dialog.locator('[data-place="l11"][aria-pressed="true"]').waitFor();
    assert.equal(await button(dialog, "Update room").count(), 0);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await action(row(page, "Wolves")).click();
    const replay = (target) =>
      target.getByRole("link", { name: /Watch replay/ });
    await replay(dialog).waitFor();
    const href = new URL(await replay(dialog).getAttribute("href"), origin);
    assert.equal(href.searchParams.get("game"), "right-film");
    assert.equal(href.searchParams.get("role"), "skater");
    assert.equal(href.searchParams.get("team"), team.id);
    assert.equal(href.searchParams.get("section"), "replays");
    assert.equal(
      await dialog.locator(".player-pair, .rg-game-actions").count(),
      0,
    );
    await shot(page, output, "scrimmage");
    await dialog.getByRole("link", { name: "Game details" }).click();
    await replay(page).waitFor();
    assert.ok(requested.length && requested.every((t) => t === team.id));
    // A revoked tier removes the entry point even when the game remains.
    const before = requested.length;
    team.hone = "training";
    await page.reload();
    await page.locator(".pgame .rg-preview").waitFor();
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
  await page.route(`${origin}/api/player/games/${gameId}**`, (route) => {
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
  const match = row(page, "Owls").locator(".calendar-link a");
  const current = currentPlace(page);
  // The window scrolls under 1100 px, the page itself from there on.
  const scrollTop = () =>
    page.evaluate(() =>
      innerWidth < 1100 ? scrollY : document.querySelector("main").scrollTop,
    );
  const back = backTo(page, "Calendar");
  await match.waitFor();
  const venue = row(page, "Owls").locator(".rink-place-link");
  await assertTouchLink(venue);
  const selection = Object.fromEntries(query(page));
  await venue.click();
  await page.locator('.rg-map-pin[data-place="r2"][data-sheet]').waitFor();
  assert.equal(query(page).get("entry"), "venue");
  await back.click();
  await venue.waitFor();
  assert.deepEqual(Object.fromEntries(query(page)), selection);
  await row(page, "Owls").locator(".rink-place-link:focus").waitFor();
  await action(row(page, "Team dinner")).focus();
  await page.reload({ waitUntil: "domcontentloaded" });
  await row(page, "Team dinner")
    .locator(".calendar-action button:focus")
    .waitFor();
  for (const from of ["browser", "link", "reload", "removed"]) {
    await settle(page);
    await match.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await match.focus();
    const top = await scrollTop();
    assert.ok(top > 0);
    if (from === "reload") {
      await page.reload({ waitUntil: "domcontentloaded" });
    } else {
      await match.click();
      await back.waitFor();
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
    if (from === "removed") await expectDay(page, "2026-12-11", true);
    else {
      await page
        .locator(`[data-calendar-key="game-${gameId}"] a:focus`)
        .waitFor();
      assert.ok(
        Math.abs((await scrollTop()) - top) < 2,
        `Calendar position on ${from}`,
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
      .locator(".calendar-row")
      .first()
      .evaluate((row) => getComputedStyle(row).animationName),
    "none",
  );
  const list = page.locator(".calendar-days");
  const swipe = (from, to, y = 5) =>
    list.evaluate(
      (node, [from, to, y]) => {
        const touch = (type, x, y) => {
          const point = { clientX: x, clientY: y };
          const event = new Event(type, { bubbles: true });
          Object.assign(event, {
            touches: type === "touchstart" ? [point] : [],
            changedTouches: [point],
          });
          node.dispatchEvent(event);
        };
        touch("touchstart", from, 0);
        touch("touchend", to, y);
      },
      [from, to, y],
    );
  await swipe(233, 55);
  await expectDay(page, "2026-12-17");
  await swipe(50, 230);
  await expectDay(page, "2026-12-10");
  await swipe(230, 155, 70);
  await settle(page);
  assert.equal(await selected(page).getAttribute("data-day"), "2026-12-10");
  await button(page, "Next 7 days").click();
  await expectDay(page, "2026-12-17");
  await button(page, "Next 7 days").click();
  await expectDay(page, "2026-12-24");
  await button(page, "Today").click();
  await expectDay(page, "2026-12-10");
  await setTextScale(page, 150);
  await row(page, /2nd on the goalie waitlist/).scrollIntoViewIfNeeded();
  await shot(page, output, "goalie-waitlist");
  await page.evaluate(() => {
    scrollTo(0, 0);
    document.querySelector("main").scrollTo(0, 0);
  });
  await shot(page, output, "large-agenda");
  await button(page, "Month").click();
  await selected(page).focus();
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
  await swipe(235, 35);
  await expectDay(page, "2027-01-19");
  await page.locator(".calendar-jump").click();
  await sheet(page).getByLabel("Date", { exact: true }).fill("2027-03-14");
  await button(sheet(page), "Go to date").click();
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
  const dates = await list.locator("button").evaluateAll((buttons) =>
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
  await page.locator(".calendar-filter").focus();
  await page.keyboard.press("Enter");
  await sheet(page).waitFor();
  await group(page, "types");
  await shot(page, output, "zoom-types");
  await page.keyboard.press("Escape");
  await page.locator(".calendar-filter:focus").waitFor();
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
      await row(page, "Slot 2").waitFor();
      await shot(page, output, "personal");
    } else if (ice) {
      await row(page, "Drop-In").first().waitFor();
      assert.equal(
        await button(page, "All events").first().getAttribute("aria-pressed"),
        "true",
      );
      await shot(page, output, "no-team");
    } else {
      await page.getByText("No plans.", { exact: true }).waitFor();
      assert.equal(await page.locator(".calendar-filter").count(), 0);
    }
    if (ice) {
      const dialog = await group(page, "types");
      assert.equal(await dialog.getByLabel("Team events").count(), 0);
      assert.equal(
        await dialog.getByLabel("Sharpening").count(),
        Number(sharp),
      );
      await dialog.getByLabel("Drop-In", { exact: true }).check();
      await apply(page);
      assert.equal(query(page).get("mode"), "all");
      await row(page, "Drop-In").first().waitFor();
      await action(row(page, "Drop-In").first()).click();
      await button(sheet(page), "Goalie").click();
      await sheet(page).waitFor({ state: "hidden" });
    }
    await nav.getByRole("link", { name: /^Next/ }).click();
    await page.getByRole("heading", { level: 1, name: "Next" }).waitFor();
    if (ice) await row(page, "Drop-In").filter({ hasText: "Goalie" }).waitFor();
    if (sharp) {
      await row(page, "Slot 2").getByRole("link", { name: "Details" }).click();
      await page
        .getByRole("heading", { level: 1, name: "Sharpening" })
        .waitFor();
      assert.equal(await page.locator("main a[href*='/games/']").count(), 0);
    }
    await (await openAccount(page))
      .getByRole("link", { name: "My profile" })
      .click();
    await button(page, sharp ? "Edit profile" : "Set up profile").click();
    const editor = sheet(page);
    await editor.getByLabel("Name", { exact: true }).waitFor();
    assert.equal(await editor.getByText("Team", { exact: true }).count(), 0);
    assert.equal(await editor.getByText("Hollow", { exact: true }).count(), 0);
    await page.keyboard.press("Escape");
    await editor.waitFor({ state: "hidden" });
    await page.goto(playerUrl(origin, "/games"), {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("heading", { level: 1, name: "Calendar" }).waitFor();
    await page.locator(".calendar-events[aria-busy=false]").waitFor();
    assert.ok(state.actions.every((body) => body.action === "ice-pick"));
    assert.ok(
      calls.every(
        (path) =>
          path === "/api/player/ice" ||
          path === "/api/player/action" ||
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
  await row(page, "Drop-In").first().waitFor();
  assert.equal(
    await page.locator(".calendar-events").getAttribute("aria-busy"),
    "true",
  );
  assert.equal(await page.getByText("No plans.", { exact: true }).count(), 0);
  first.resolve();
  await row(page, "Team dinner").waitFor();

  state.scheduleFail = true;
  await visit("&mode=all&types=team,drop-in&teams=t1");
  await row(page, "Drop-In").first().waitFor();
  await page.getByText("Couldn’t load that.").first().waitFor();
  assert.equal(query(page).get("teams"), "t1");
  await shot(page, output, "plans-unavailable");
  await day(page, "2026-12-11").click();
  await expectDay(page, "2026-12-11");
  assert.equal(query(page).get("teams"), "t1");
  assert.equal(query(page).get("types"), "team,drop-in");
  state.scheduleFail = false;
  // The frame's own notice offers a retry too; use the one beside the list.
  await button(
    page.getByRole("region", { name: "Events" }),
    "Try again",
  ).click();
  await row(page, "Team dinner").waitFor();

  state.iceFail = true;
  await visit("&mode=all&types=team,drop-in&rinks=r1");
  await row(page, "Team dinner").waitFor();
  await page.getByText("Rink times unavailable.").first().waitFor();
  assert.equal(query(page).get("rinks"), "r1");
  await shot(page, output, "rinks-unavailable");
  await button(page, "Month").click();
  await page.locator(".calendar[data-view=month]").waitFor();
  assert.equal(query(page).get("rinks"), "r1");
  await button(page, "Agenda").click();
  await page.locator(".calendar[data-view=agenda]").waitFor();
  assert.equal(query(page).get("types"), "team,drop-in");
  state.iceFail = false;
  await button(page, "Try again").click();
  await row(page, "Drop-In").filter({ hasText: "Kraken" }).waitFor();

  await visit();
  const rinks = await group(page, "rinks");
  assert.equal(await rinks.getByLabel("Region").count(), 0);
  await rinks.getByLabel(/^Kraken/).check();
  await apply(page);
  assert.equal(query(page).get("mode"), "all");
  await row(page, "Kraken").first().waitFor();

  state.scheduleNoIce = true;
  await visit("&types=drop-in&rinks=r1");
  await row(page, "Team dinner").waitFor();
  await page.locator(".calendar-filter").click();
  assert.equal(await sheet(page).locator("[data-group=rinks]").count(), 0);
  await group(page, "types");
  assert.equal(await sheet(page).getByLabel("Drop-In").count(), 0);
  await page.keyboard.press("Escape");

  state.scheduleNoIce = false;
  await visit("&view=month&day=2026-12-16");
  await row(page, "Drop-In").first().waitFor();
  assert.equal(query(page).get("mode"), "all");
  await button(page, "My plans").click();
  await page.getByText("No plans.", { exact: true }).waitFor();
  await page.reload();
  await page.getByText("No plans.", { exact: true }).waitFor();
  assert.equal(query(page).get("mode"), "mine");

  state.empty = true;
  await visit();
  await page.getByText("No events.", { exact: true }).waitFor();
  await button(page, "My plans").click();
  await page.getByText("No plans.", { exact: true }).waitFor();
  await page
    .locator(".calendar-events")
    .getByRole("button", { name: "All events" })
    .click();
  await page.getByText("No events.", { exact: true }).waitFor();
  await button(page, "Next 7 days").click();
  await expectDay(page, "2026-12-17");
  await shot(page, output, "empty");
  await end();
}

export default async function calendar({ browser, origin, output }) {
  await gameOverview(browser, origin, output);
  await publicIce(browser, origin, output);
  await access(browser, origin, output);
  await feeds(browser, origin, output);
  await keyboard(browser, origin, output);
  await replies(browser, origin, output);
  await back(browser, origin, output);
  for (const width of [390, 820, 1440])
    await agenda(browser, origin, output, width);
}
