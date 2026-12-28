import assert from "node:assert/strict";
import { Resvg } from "@resvg/resvg-js";
import jsQR from "jsqr";
import { publicUrl } from "../../src/hosts.ts";
import { toPlace } from "../account-controls.mjs";
import { fixtureMedia } from "../browser-media.mjs";
import {
  button,
  command,
  digest,
  installPhone,
  linkControls,
  phoneAgenda,
  signInControls,
  userAgent,
  watchTripRendering,
} from "../mobile-browser-fixture.mjs";
import { asSaid } from "../said.mjs";
import {
  actionDone,
  calendarIcePayload,
  game,
  guildId,
  homePayload,
  mockPlayer,
  PINNED_NOW as now,
  playerUrl,
  RULES,
  schedulePayload,
  setTextScale,
  settle,
  sharpeningPayload,
  teams,
  zone,
} from "./fixture.mjs";
import { payload } from "./game.mjs";
import { kept } from "./offline.mjs";

const rule = RULES[0];
const ruleId = digest(rule.rule_set_id, rule.key, rule.title, rule.url);
const tonight = (at) => {
  const startsAt = at + 7 * 3600 + 15 * 60;
  return game("g1", at, {
    startsAt,
    endsAt: startsAt + 75 * 60,
    duties: ["pucks"],
  });
};
const row = tonight(now);
const { startsAt } = row;
/** One game tonight, 7 h 15 min from `at`, and a practice two days later. */
export function sample(at = now) {
  const row = tonight(at);
  const base = {
    id: "game-g1",
    team: row.teamName,
    kind: "game",
    title: "Ice Owls vs Northshore",
    place: row.place,
    start: row.startsAt * 1000,
    end: row.endsAt * 1000,
    zone,
    confirmed: true,
    cancelled: false,
  };
  const agenda = phoneAgenda("player", guildId, at, teams, []);
  agenda.entries = [
    {
      role: "skater",
      teamId: "t1",
      gameId: row.id,
      plan: {
        ...base,
        jersey: "dark",
        room: "3",
        spot: "Line 2, left wing",
        duties: ["Pucks"],
        dutyIds: [digest(agenda.scope, row.id, "pucks")],
      },
    },
    {
      role: "goalie",
      teamId: "t2",
      gameId: "g2",
      plan: {
        ...base,
        id: "game-g2",
        team: teams[1].name,
        kind: "practice",
        title: "Purple Team practice",
        start: base.start + 172800000,
        end: base.end + 172800000,
      },
    },
  ];
  agenda.rules = [
    {
      id: ruleId,
      title: rule.title,
      path: `/apps/player/rules?guild=${guildId}&rule=${ruleId}`,
    },
  ];
  return agenda;
}

const base = {
  id: "game-g1",
  start: startsAt * 1000,
  end: row.endsAt * 1000,
};

/** A dialog over the settings sheet, which is one itself. */
const sheet = (page) =>
  page.getByRole("dialog").filter({ hasNot: page.locator(".stride-settings") });
/** The calendar has read its days. */
const days = (page) => page.getByRole("region", { name: "Days" }).waitFor();
const list = (page) => page.getByRole("list").filter({ hasText: "Home" });
/** The night to scale: a third pane when wide, behind "Details" on a phone. */
async function pane(page, use) {
  const head = page.getByRole("heading", { name: "The night" });
  const opened = !(await head.isVisible());
  if (opened) await button(page, "Details").click();
  await head.waitFor();
  const result = await use();
  if (opened) {
    await page.keyboard.press("Escape");
    await head.waitFor({ state: "hidden" });
  }
  return result;
}
async function time(page, label, value) {
  await pane(page, () =>
    list(page)
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: label, exact: true }) })
      .locator("time")
      .filter({ hasText: value.replace(/ [AP]M$/, "") })
      .waitFor(),
  );
}
/** A row of what the phone does, pressed in the pane. */
const withPhone = (page, name) => pane(page, () => button(page, name).click());
/** My usual hours, as the trip settings count them while the minutes change. */
async function counted(page, label, value) {
  await page
    .getByRole("term")
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator("+ dd")
    .filter({ hasText: value.replace(/ [AP]M$/, "") })
    .waitFor();
}
const settingsPage = async (page) => {
  await withPhone(page, "Trip settings");
  await page.getByRole("form", { name: "Travel times" }).waitFor();
};
/** Back to the trip: the page's own way when wide, the bar's on a phone. */
async function backToTrip(page) {
  await page
    .getByRole("button", { name: "Trip", exact: true })
    .or(page.getByRole("banner").getByRole("button", { name: "Back" }))
    .first()
    .click();
  await page.waitForURL(
    (url) => url.searchParams.get("preference") === "trips",
  );
}
/** The trip page, from the settings of the account as a player opens it. */
async function openTrip(page) {
  if (await sheet(page).count()) {
    await page.keyboard.press("Escape");
    await sheet(page).waitFor({ state: "detached" });
  }
  // The trip keeps its address under settings, which the iOS app opens.
  const { origin } = new URL(page.url());
  const trip = new URL(playerUrl(origin, "/settings"));
  trip.searchParams.set("preference", "trips");
  await page.goto(trip.href);
  await page.getByRole("region", { name: "Trip", exact: true }).waitFor();
}

const toggle = (page, name) => page.getByRole("switch", { name, exact: true });

async function snap({ page, output }, name) {
  const { width } = page.viewportSize();
  await page.evaluate(() => document.fonts.ready);
  const wide = await page.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        ".phone-sheet, .trip-fit, .trip-event, .preference-links, main, dialog",
      ),
    ]
      .filter((node) => node.scrollWidth > node.clientWidth + 1)
      .map((node) => node.className || node.tagName),
  );
  assert.deepEqual(wide, [], `${name} at ${width}px`);
  await page.screenshot({
    path: `${output}/player-trip-${name}-${width}.png`,
    animations: "disabled",
  });
}

async function open({ browser, origin, output }, width, platform) {
  const context = await browser.newContext({
    viewport: {
      width,
      height: width === 390 ? 844 : width === 820 ? 1180 : 900,
    },
    reducedMotion: "reduce",
    timezoneId: zone,
    ...(platform && { userAgent: userAgent("Stride", platform) }),
  });
  const page = await context.newPage();
  const errors = [];
  watchTripRendering(page, errors);
  page.on("pageerror", (err) => errors.push(err.message));
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, {
    openSkaters: true,
    sharpening: sharpeningPayload(now),
  });
  const agenda = sample();
  if (platform) await installPhone(page, origin, platform, agenda);
  else {
    await page.route(`${origin}/api/player/device**`, (route) => {
      state.tripReads = (state.tripReads ?? 0) + 1;
      return route.fulfill({ json: agenda });
    });
  }
  const url = (path) => playerUrl(origin, path);
  await page.goto(url("/schedule"));
  await days(page);
  return { page, context, agenda, state, url, output, origin, errors };
}

/** Find ice is a side of the calendar, not a sheet over it. */
const finder = (page) => page.getByRole("main");
const iceLines = (page, name) =>
  page
    .getByRole("region", { name: "Days" })
    .getByRole("heading", { level: 2, name });
/** Opens the soonest listed skate of a kind, unless it is open already. */
async function openIce(page, name) {
  const press = iceLines(page, name).first().getByRole("button");
  await press.waitFor();
  if ((await press.getAttribute("aria-expanded")) !== "true")
    await press.click();
}
/** The roles the open skate offers: those that fit the way there and back. */
const roles = (page) =>
  finder(page)
    .getByRole("group", { name: /^Going to/ })
    .getByRole("button", { disabled: false });
async function openFinder(page) {
  await page.getByRole("radio", { name: "Find ice" }).click();
  await page.getByRole("heading", { level: 1, name: "Find ice" }).waitFor();
}
async function openHours(page) {
  await finder(page)
    .getByRole("button", { name: /^Hours/ })
    .click();
  const hours = page.getByRole("dialog", { name: "When you can skate" });
  await hours.waitFor();
  return hours;
}
/** Find ice for a trip that ends at midnight two days on. */
/** Off the trip's page: Settings opens beside the place, on a phone over it, and is shut again. */
async function throughSettings(page) {
  await toPlace(page, "All settings");
  const settings = page
    .locator(".shell-side--task, .shell-side--sheet")
    .filter({ has: page.locator(".stride-settings") });
  await settings.getByRole("button", { name: "Close", exact: true }).click();
  await settings.waitFor({ state: "hidden" });
}
async function findIce(page) {
  if (await sheet(page).count()) {
    await page.keyboard.press("Escape");
    await sheet(page).waitFor({ state: "detached" });
  }
  await toPlace(page, "Calendar");
  await page.getByRole("radio", { name: "Find ice" }).check({ force: true });
  await page.getByRole("heading", { level: 1, name: "Find ice" }).waitFor();
  const hours = await openHours(page);
  await hours.getByLabel("Return another day").check();
  await hours.getByLabel("Return date").fill("2026-12-13");
  await hours.getByLabel("Home by").fill("00:00");
  // Desktop WebKit keeps border-box even with the native appearance.
  // On iPhone that appearance forces content-box and overlaps the next time.
  const fields = await hours
    .locator('input:is([type="date"], [type="time"])')
    .evaluateAll((inputs) =>
      inputs.map((input) => ({
        name: input.name,
        appearance: getComputedStyle(input).appearance,
        width: input.offsetWidth,
        available: input.closest(".field").clientWidth,
      })),
    );
  assert.equal(fields.length, 4);
  for (const field of fields) {
    assert.equal(field.appearance, "none", field.name);
    assert.ok(field.width <= field.available + 1, field.name);
  }
  await button(hours, "Show ice").click();
  await hours.waitFor({ state: "detached" });
}
/** A page of the trip: a dialog on a phone, the third pane when wide. */
const task = (page, name) =>
  sheet(page)
    .filter({ has: page.getByRole("heading", { name, exact: true }) })
    .or(page.getByRole("region", { name, exact: true }))
    .first();
async function chooseTrip(page, name) {
  await button(page, "Trips").first().click();
  const list = task(page, "Trips");
  await button(list, name).click();
  await list.waitFor({ state: "detached" });
}
async function trip(t, platform) {
  const { page } = t;
  await openTrip(page);
  await time(page, "Leave", "6:15 PM");
  await snap(t, "summary");
  await pane(page, async () => {
    await button(page, "Add to calendar").waitFor();
    await list(page).getByText("Duty · Pucks", { exact: true }).waitFor();
    await list(page)
      .getByRole("listitem")
      .filter({ has: button(page, "Arrive") })
      .getByText("Locker room 3", { exact: true })
      .waitFor();
    await list(page)
      .getByRole("listitem")
      .filter({ has: button(page, "Dressed") })
      .getByText("Dark jersey")
      .waitFor();
  });
  await time(page, "Dressed", "7:05 PM");
  await time(page, "Puck drop", "7:15 PM");
  await snap(t, "phone");
  const { snapshot } = await command(page, "sync");
  assert.equal(snapshot.plans[0].leave, base.start - 60 * 60000);
  // Opening a trip sends no action until the player taps a control.
  assert.deepEqual(
    await page.evaluate(() =>
      window.phoneCalls
        .map(({ action }) => action)
        .filter((name) => name !== "sync"),
    ),
    [],
  );
  await withPhone(page, "Add to calendar");
  assert.equal((await command(page, "save")).plan, base.id);
  const drive = button(page, "Estimate drive from here");
  if (platform === "Android") {
    const open = button(page, "Drive time");
    if (await open.count()) {
      await open.click();
      // A dialog on a phone, the third pane beside the trip when wide.
      const panel = sheet(page).or(
        page.getByRole("region", { name: "Drive time", exact: true }),
      );
      await panel
        .getByRole("spinbutton", { name: "Drive in minutes" })
        .waitFor();
      assert.equal(await drive.count(), 0);
      await button(panel, "Close").click();
      await panel.waitFor({ state: "detached" });
    }
    await withPhone(page, "Review alarms in Clock");
    assert.equal((await command(page, "clock")).scope, t.agenda.scope);
    await settingsPage(page);
    assert.equal(await toggle(page, "Duties in Reminders").count(), 0);
    await backToTrip(page);
    return;
  }
  await chooseTrip(page, /Purple Team practice/);
  await time(page, "Leave", "6:00 PM");
  await chooseTrip(page, /Northshore/);
  await settingsPage(page);
  await page.evaluate(() => {
    window.deniedFeature = "reminders";
  });
  const reminders = toggle(page, "Duties in Reminders");
  await reminders.click();
  const denied = "Allow access to Reminders in your device’s settings.";
  await page.getByText(asSaid(denied)).waitFor();
  assert.equal(await reminders.isChecked(), false);
  assert.ok(
    await reminders.evaluate(
      (input, text) =>
        (input.getAttribute("aria-describedby") ?? "")
          .split(" ")
          .some((id) =>
            document.getElementById(id)?.textContent.includes(text),
          ),
      denied,
    ),
  );
  await page.evaluate(() => {
    delete window.deniedFeature;
  });
  await backToTrip(page);
  assert.equal(
    await page.getByText(asSaid("Couldn’t refresh your plans")).count(),
    0,
  );
  await settingsPage(page);
  await reminders.click();
  assert.equal((await command(page, "reminders")).enabled, true);
  await backToTrip(page);
  await withPhone(page, /^Alarm/);
  await pane(page, () => button(page, /^Cancel alarm/).waitFor());
  assert.equal((await command(page, "wake")).time, base.start - 105 * 60000);
  await withPhone(page, /^Cancel alarm/);
  await pane(page, () => button(page, /^Alarm/).waitFor());
  await settingsPage(page);
  const field = (name) => page.getByRole("spinbutton", { name, exact: true });
  const driveField = field("Drive to the rink");
  await driveField.waitFor();
  assert.equal(await drive.count(), 0);
  await snap(t, "travel");
  const save = button(page, "Save");
  await driveField.fill("361");
  await save.click();
  assert.ok(
    await driveField.evaluate((node) => node === document.activeElement),
  );
  await driveField.fill("25");
  await button(page, "Increase Drive to the rink by 5 min").click();
  assert.equal(await driveField.inputValue(), "30");
  const viewport = page.viewportSize();
  if (viewport.width === 820) {
    await page.setViewportSize({ width: 540, height: 780 });
    assert.equal(await driveField.inputValue(), "30");
    await page.setViewportSize(viewport);
    assert.equal(await driveField.inputValue(), "30");
  }
  await counted(page, "Leave", "6:10 PM");
  await field("Change, as a skater").fill("25");
  await field("Dressed before the start").fill("15");
  await counted(page, "Leave", "6:00 PM");
  await counted(page, "Home", "9:25 PM");
  await save.click();
  await page.getByText(asSaid("Travel times saved.")).waitFor();
  await counted(page, "Leave", "6:00 PM");
  await counted(page, "Dressed", "7:00 PM");
  await backToTrip(page);
  await time(page, "Leave", "6:00 PM");
  await button(page, "Drive time").click();
  await drive.waitFor();
  const calls = () =>
    page.evaluate(() =>
      window.phoneCalls.filter((c) => c.action === "drive").map((c) => c.plan),
    );
  assert.deepEqual(await calls(), []);
  await drive.click();
  const apply = button(page, "Use for this trip");
  await apply.waitFor();
  await task(page, "Drive time").getByText("Leave 5 min earlier").waitFor();
  await task(page, "Drive time").getByText(/5:55/).first().waitFor();
  assert.deepEqual(await calls(), [base.id]);
  const syncedLeave = async () =>
    (await command(page, "sync")).snapshot.plans.find((p) => p.id === base.id)
      .leave;
  assert.equal(await syncedLeave(), base.start - 75 * 60000);
  await snap(t, "drive-preview");
  await button(task(page, "Drive time"), "Cancel").click();
  await drive.click();
  await apply.click();
  await task(page, "Drive time").waitFor({ state: "detached" });
  await time(page, "Leave", "5:55 PM");
  await page.waitForFunction(
    ({ id, leave }) =>
      window.phoneCalls.some((c) =>
        c.snapshot?.plans.some((p) => p.id === id && p.leave === leave),
      ),
    { id: base.id, leave: base.start - 80 * 60000 },
  );
  await button(page, "Drive time").click();
  await button(task(page, "Drive time"), /^Use usual drive · 30 min/).click();
  await task(page, "Drive time").waitFor({ state: "detached" });
  await time(page, "Leave", "6:00 PM");
  // Location is explicitly requested and optional. Failure leaves manual entry usable.
  await page.evaluate(() => {
    window.driveError = "denied";
  });
  await button(page, "Drive time").click();
  await drive.click();
  await task(page, "Drive time")
    .getByText(/Location access is off/)
    .waitFor();
  await button(task(page, "Drive time"), "Enter minutes").click();
  await field("Drive in minutes").fill("37");
  await task(page, "Drive time").getByText("5:53 PM").first().waitFor();
  await snap(t, "manual");
  await page.keyboard.press("Escape");
  await button(page, "Discard").click();
  await task(page, "Drive time").waitFor({ state: "detached" });
  // Leaving without saving changes nothing, and another trip starts clean.
  await chooseTrip(page, /Purple Team practice/);
  await button(page, "Drive time").click();
  await drive.waitFor();
  assert.equal(await apply.count(), 0);
  await page.keyboard.press("Escape");
  await task(page, "Drive time").waitFor({ state: "detached" });
  await chooseTrip(page, /Northshore/);
  assert.equal(await syncedLeave(), base.start - 75 * 60000);
  await page.evaluate(() => {
    delete window.driveError;
  });
}

async function calendars(t) {
  const { page } = t;
  await openTrip(page);
  await settingsPage(page);
  await toggle(page, "Keep my calendar up to date").click();
  assert.equal((await command(page, "calendar")).enabled, true);
  await pane(page, async () =>
    assert.equal(await button(page, "Add to calendar").count(), 0),
  );
  await page.getByRole("button", { name: /^What goes in/ }).click();
  const filters = task(page, "What goes in my calendar");
  await filters.getByRole("checkbox", { name: "Purple Team" }).click();
  const all = filters.getByRole("checkbox", { name: "All teams" });
  assert.ok(await all.evaluate((node) => node.indeterminate));
  await filters.getByRole("checkbox", { name: "Purple Team" }).click();
  assert.ok(await all.isChecked());
  await filters.getByRole("checkbox", { name: "Purple Team" }).click();
  await filters.getByRole("checkbox", { name: "Team events" }).click();
  await filters
    .getByRole("switch", { name: "Block travel and changing as busy" })
    .click();
  const preview = filters.locator('dl[aria-label="Busy blocks"]');
  await preview.waitFor();
  const intervals = await preview
    .locator("time")
    .evaluateAll((nodes) => nodes.map((node) => Date.parse(node.dateTime)));
  await button(filters, "Save choices").scrollIntoViewIfNeeded();
  await snap(t, "filters");
  await button(filters, "Save choices").click();
  await filters.waitFor({ state: "detached" });
  await page.waitForFunction(() =>
    window.phoneCalls.some((c) =>
      c.snapshot?.plans.some((p) => p.kind === "busy"),
    ),
  );
  const { snapshot } = await command(page, "sync");
  const savedBlocks = snapshot.plans
    .filter((p) => p.kind === "busy" && p.end > snapshot.at)
    .slice(0, 2);
  assert.ok(savedBlocks.length > 0);
  assert.deepEqual(
    intervals,
    savedBlocks.flatMap((p) => [p.start, p.end]),
  );
  assert.equal(snapshot.plans.find((p) => p.id === "game-g2").include, false);
  assert.equal(snapshot.plans.find((p) => p.id === base.id).include, true);
  const preferences = JSON.parse(snapshot.refresh);
  assert.deepEqual(preferences.teamIds, ["t1"]);
  assert.ok(!preferences.kinds.includes("event"));
  assert.equal(preferences.trip.drive, 30);
  await toggle(page, "Check my private calendar").click();
  await button(page, "Choose calendars").waitFor();
  await page
    .getByRole("status")
    .filter({ hasText: /Calendar conflict.*Northshore/ })
    .waitFor();
  const conflict = await command(page, "conflicts");
  assert.equal(conflict.enabled, true);
  assert.deepEqual(conflict.ranges, [
    { id: base.id, start: base.start - 75 * 60000, end: base.end + 55 * 60000 },
  ]);
  await throughSettings(page);
  await page.evaluate(() => {
    window.conflictError = "failed";
  });
  await findIce(page);
  const failed = finder(page).getByText("Couldn’t check your calendars");
  await failed.waitFor();
  await page.evaluate(() => {
    delete window.conflictError;
  });
  await finder(page).getByRole("button", { name: "Try again" }).click();
  await failed.waitFor({ state: "detached" });
  await openIce(page, /Drop-in/);
  await roles(page).first().waitFor();
  const check = await command(page, "conflicts");
  assert.equal(check.enabled, false);
  const [skater, goalie] = check.ranges;
  assert.notEqual(skater.id, goalie.id);
  assert.equal(skater.start - goalie.start, 10 * 60000);
  assert.equal(goalie.end - skater.end, 10 * 60000);
  assert.deepEqual(Object.keys(goalie).sort(), ["end", "id", "start"]);
  // The phone marks the goalie trip busy, so only the skater one is offered.
  assert.deepEqual(await roles(page).allInnerTexts(), ["Skater"]);
  await iceLines(page, /Stick and Puck/)
    .first()
    .waitFor();
  await snap(t, "ice");
  await openTrip(page);
}

async function recovery(t) {
  const { page, agenda } = t;
  const label = "Check my private calendar";
  const refresh = async (accepted) => {
    agenda.at += 1000;
    await page.evaluate(
      ({ accepted, start, id }) => {
        window.syncResult = {
          ok: false,
          accepted,
          error: accepted ? "managed" : "stale",
        };
        window.phoneState.alarms = [
          { plan: id, time: start - 105 * 60000 },
          { plan: "game-retained", time: start + 86400000, reminder: true },
        ];
        window.phoneState.alerts = true;
      },
      { accepted, start: base.start, id: base.id },
    );
    await withPhone(page, "Refresh");
    await page
      .getByText(
        accepted
          ? "Another phone keeps this calendar. Turn it off there first"
          : "Plans changed. Try again",
      )
      .first()
      .waitFor();
  };
  await refresh(false);
  await settingsPage(page);
  assert.ok(await toggle(page, label).isDisabled());
  await throughSettings(page);
  await findIce(page);
  await finder(page).getByText("Couldn’t check your calendars").waitFor();
  await openTrip(page);
  await refresh(true);
  await snap(t, "alarms");
  await withPhone(page, /^Cancel reminder/);
  await pane(page, () =>
    button(page, /^Cancel reminder/).waitFor({ state: "detached" }),
  );
  const wake = await command(page, "wake");
  assert.equal(wake.plan, "game-retained");
  assert.equal(wake.enabled, false);
  await pane(page, () => button(page, /^Cancel alarm/).waitFor());
  await settingsPage(page);
  await toggle(page, "Trip alerts").click();
  assert.equal((await command(page, "alerts")).enabled, false);
  await toggle(page, label).click();
  await button(page, "Choose calendars").waitFor({ state: "hidden" });
  const stop = await command(page, "conflicts");
  assert.equal(stop.enabled, false);
  assert.deepEqual(stop.ranges, []);
  await page.evaluate(() => {
    window.syncResult = undefined;
  });
  await backToTrip(page);
}

async function tags(t) {
  const { page, origin } = t;
  await openTrip(page);
  // Read the real QR pixels and intercept the write before the host clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.tagText = text;
        },
      },
    });
  });
  await settingsPage(page);
  await page.getByRole("button", { name: "Bag and rink tags" }).click();
  const sheetHref = await task(page, "Bag and rink tags")
    .getByRole("link", { name: "Print tags" })
    .getAttribute("href");
  assert.equal(sheetHref, publicUrl("/docs/player/stride-tags.pdf", origin));
  for (const [kind, label] of [
    ["bag", "Pack my bag"],
    ["rink", "At the rink"],
  ]) {
    if (kind === "rink") {
      await task(page, "Bag and rink tags")
        .getByRole("radio", { name: label })
        .check({ force: true });
      await page.waitForURL(
        (url) => url.searchParams.get("preference") === "trips.tags.rink",
      );
      await page.goBack();
      await task(page, "Bag and rink tags")
        .getByRole("img", { name: "Pack my bag" })
        .waitFor();
      await page.goForward();
      await task(page, "Bag and rink tags")
        .getByRole("img", { name: label })
        .waitFor();
    }
    const code = task(page, "Bag and rink tags").getByRole("img", {
      name: label,
    });
    const svg = await code.evaluate((node) =>
      new XMLSerializer().serializeToString(node),
    );
    const { pixels, width, height } = new Resvg(svg).render();
    const path = publicUrl(`/apps/player/schedule?kit=${kind}`, origin);
    const link = new URL(path, origin).href;
    assert.equal(
      jsQR(new Uint8ClampedArray(pixels), width, height)?.data,
      link,
    );
    await snap(t, `tag-${kind}`);
    await button(task(page, "Bag and rink tags"), "Copy NFC link").click();
    assert.equal(await page.evaluate(() => window.tagText), link);
  }
}

async function bagAndRink(t) {
  const { page, url, agenda } = t;
  await tags(t);
  await task(page, "Bag and rink tags")
    .getByRole("link", { name: "See the rink" })
    .click();
  // The page behind it says the same of the game.
  await page
    .getByRole("region", { name: "At the rink" })
    .getByText("Line 2, left wing", { exact: true })
    .waitFor();
  await page.getByText("Pucks", { exact: true }).waitFor();
  await page.getByText("Locker room", { exact: true }).waitFor();
  await page.getByText("Dark jersey", { exact: true }).first().waitFor();
  await snap(t, "rink");
  await button(page, "Directions").click();
  assert.equal((await command(page, "directions")).plan, base.id);
  // The bag and the rink stand beside the page.
  const beside = page.locator(".shell-side__slot");
  const side = () => new URL(page.url()).searchParams.get("side");
  await button(beside, "Pack my bag").click();
  const item = (name) =>
    page
      .getByRole("group", { name: "In the bag" })
      .getByRole("button", { name, exact: true });
  const on = async (name) =>
    (await item(name).getAttribute("aria-pressed")) === "true";
  const packed = item("Dark jersey");
  await packed.click();
  assert.ok(await on("Dark jersey"));
  await snap(t, "bag");
  if (page.viewportSize().width !== 820) return;
  await page.reload();
  await packed.waitFor();
  assert.ok(await on("Dark jersey"));
  const saved = await page.evaluate(
    (scope) => localStorage.getItem(`packed.1.${scope}`),
    agenda.scope,
  );
  assert.deepEqual(Object.keys(JSON.parse(saved)), [
    digest(base.id, base.start, "Jersey · dark"),
  ]);
  const puck = item("Pucks");
  await puck.click();
  await page.reload();
  await puck.waitFor();
  assert.ok(await on("Pucks"));
  agenda.entries[0].plan.dutyIds = [digest(agenda.scope, row.id, "pucks", 2)];
  await page.reload();
  await puck.waitFor();
  assert.ok(!(await on("Pucks")));
  assert.ok(await on("Dark jersey"));
  agenda.entries[0].plan.jersey = "light";
  await page.goto(`${url("/schedule")}&kit=bag`);
  await item("Light jersey").waitFor();
  assert.ok(!(await on("Light jersey")));

  // A pinned second game should survive the change between bag and rink.
  await page.waitForURL(
    (url) => url.searchParams.get("side") === `kit/bag/${base.id}`,
  );
  const first = page.url();
  // The line of the game changes the game.
  await beside.getByRole("button", { expanded: true }).first().click();
  await beside.getByRole("button", { name: /Purple Team practice/ }).click();
  const goalie = item("Mask, throat guard");
  await goalie.waitFor();
  const second = page.url();
  assert.equal(side(), "kit/bag/game-g2");
  await page.goBack();
  await item("Light jersey").waitFor();
  assert.equal(page.url(), first);
  await page.goForward();
  await goalie.waitFor();
  assert.equal(page.url(), second);
  await page.reload();
  await goalie.waitFor();
  await button(beside, "At the rink").click();
  await button(beside, "Pack my bag").waitFor();
  assert.equal(side(), "kit/rink/game-g2");
  assert.ok(
    (
      await beside.getByRole("link", { name: "Open game" }).getAttribute("href")
    ).includes("/games/g2"),
  );
  await page.goto(`${url("/schedule")}&kit=bag&trip=game-removed`);
  await page.getByText("That game changed").waitFor();
  assert.equal(
    await page.getByRole("group", { name: "In the bag" }).count(),
    0,
  );
  await page.getByRole("button", { name: /Purple Team practice/ }).click();
  await goalie.waitFor();
  await page.reload();
  await goalie.waitFor();
}

async function gameDay(t) {
  const { page, origin, agenda, url } = t;
  const route = `${origin}/api/player/games/g1**`;
  const game = { ...row };
  const data = payload("upcoming", now);
  data.game = data.hero.game = game;
  data.sharpening = null;
  data.duties[0].duty = "pucks";
  await page.route(route, (request) =>
    request.fulfill({ json: { ...data, guildId, csrf: "csrf" } }),
  );
  await page.goto(url("/games/g1"));
  // Settings leads to the trip's own settings, not a second copy of them.
  await page.goto(url("/settings"));
  await page.getByRole("link", { name: "Trips and alarms" }).click();
  await page.waitForURL((to) => to.searchParams.get("side") === "trips");
  await page.getByRole("link", { name: /^Trip settings/ }).waitFor();
  await page.goto(url("/games/g1"));
  // The trip is followed and opened from the game's details.
  await button(page, "Details").click();
  const follow = button(page, "Follow trip");
  const stop = button(page, "Stop following");
  await follow.waitFor();
  await snap(t, "game");
  await follow.click();
  await stop.waitFor();
  const start = await command(page, "follow");
  assert.equal(start.plan, base.id);
  assert.equal(start.enabled, true);
  await button(page, "Trip").click();
  await page.getByRole("region", { name: "Trip", exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("preference"), "trips");
  await time(page, "Head home", "");
  await button(page, "Stop following").click();
  assert.equal((await command(page, "follow")).enabled, false);

  const stage = async (minutesUntilStart) => {
    game.state = minutesUntilStart > 0 ? "scheduled" : "started";
    game.startsAt = now + minutesUntilStart * 60;
    game.endsAt = game.startsAt + 75 * 60;
    Object.assign(agenda.entries[0].plan, {
      start: game.startsAt * 1000,
      end: game.endsAt * 1000,
    });
    await page.reload();
  };
  if (page.viewportSize().width === 390) {
    for (const [minutes, label, times] of [
      [45, "driving", ["Arrive", "Dressed", "Puck drop"]],
      [20, "dressing", ["Dressed", "Puck drop", "Final horn"]],
      [-5, "playing", ["Final horn", "Head home", "Home"]],
    ]) {
      await stage(minutes);
      await button(page, "Follow trip").waitFor();
      await pane(page, async () => {
        for (const name of times) await button(list(page), name).waitFor();
      });
      await snap(t, label);
    }
  }
  // The game has finished, with five minutes left before the drive home.
  await stage(-95);
  await button(page, "Follow trip").click();
  await button(page, "Stop following").waitFor();
  await snap(t, "return");
  await time(page, "Head home", "12:05 PM");
  await time(page, "Home", "12:30 PM");
  await button(page, "Stop following").click();
  assert.equal((await command(page, "follow")).enabled, false);
  await page.unroute(route);
  agenda.entries[0] = sample().entries[0];
  await page.goto(url("/schedule"));
  // The menu is opened next: not before the calendar has settled on its day.
  await page.getByRole("region", { name: "Days" }).waitFor();
}

async function privateReplies(t) {
  const { page, origin, url, state, agenda } = t;
  const common = { guildId, csrf: "csrf" };
  const game = { ...row, mine: null };
  const home = homePayload("day", now);
  home.hero.game = game;
  const fixture = agenda.entries[0];
  fixture.plan.confirmed = false;
  await page.route(`${origin}/api/player?**`, (route) =>
    route.fulfill({ json: { ...common, ...home } }),
  );
  await page.evaluate(
    (scope) =>
      localStorage.setItem(
        `hockey-plan.1.player.${scope}`,
        JSON.stringify({ check: true }),
      ),
    agenda.scope,
  );
  const busy = page.getByRole("dialog", {
    name: "Your calendar is busy during this trip",
  });
  await page.goto(url(""));
  await command(page, "sync");
  await page.getByRole("main").getByText("In", { exact: true }).first().click();
  await busy.getByText(/Thu, Dec 10 · 6:15 PM – 9:20 PM/).waitFor();
  assert.ok((await busy.textContent()).includes("Northshore"));
  await snap(t, "home-conflict");
  await button(busy, "Cancel").click();
  assert.deepEqual(state.actions, []);

  // A previously declined game needs its travel allowance checked, too.
  fixture.declined = true;
  const read = schedulePayload({ today: "2026-12-10", now });
  read.items = [
    {
      type: "game",
      startsAt,
      game: {
        ...row,
        mine: { ...row.mine, status: "out" },
      },
    },
  ];
  await page.route(`${origin}/api/player/schedule**`, (route) =>
    route.fulfill({ json: { ...common, ...read } }),
  );
  await page.goto(url("/schedule"));
  const saved = (await command(page, "sync")).snapshot;
  assert.ok(!saved.plans.some((p) => p.id === base.id));
  await page
    .getByRole("region", { name: "Days" })
    .getByRole("button", { name: /Northshore/ })
    .click();
  await page
    .getByRole("group", { name: /^Your answer/ })
    .getByRole("button", { name: "In", exact: true })
    .click();
  await busy.waitFor();
  const result = await command(page, "conflicts");
  assert.deepEqual(result.ranges, [
    {
      id: base.id,
      start: base.start - 60 * 60000,
      end: base.end + 50 * 60000,
    },
  ]);
  await snap(t, "calendar-conflict");
  await button(busy, "Cancel").click();
  await busy.waitFor({ state: "detached" });
  assert.deepEqual(state.actions, []);
}

async function links(t) {
  const { page, origin, url, agenda, state } = t;
  const path = (await command(page, "sync")).snapshot.rules[0].path;
  await page.goto(origin + path);
  await page
    .getByRole("heading", { level: 2, name: rule.title, exact: true })
    .waitFor();
  await page.getByRole("button", { name: "Rulebook", exact: true }).click();
  await page
    .getByRole("list", { name: "Topics" })
    .getByRole("listitem")
    .nth(2)
    .waitFor();

  const fixture = digest(
    row.id,
    row.teamId,
    row.opponent,
    row.startsAt,
    row.endsAt,
    row.place,
  );
  const check = digest(agenda.scope, fixture, null, false, null);
  Object.assign(agenda.entries[0].plan, { confirmed: false, reply: check });
  const data = payload("upcoming", now);
  data.game = { ...row, mine: null };
  data.hero.game = data.game;
  data.sharpening = null;
  data.duties[0].duty = "pucks";
  await page.route(`${origin}/api/player/games/g1**`, (route) =>
    route.fulfill({ json: { ...data, guildId, csrf: "csrf" } }),
  );
  const link = `${url("/games/g1")}&answer=in&check=`;
  await page.goto(link + digest("obsolete"));
  await page
    .getByText("This reminder is out of date. Review the game.")
    .waitFor();
  assert.equal(await button(page, "Confirm In").count(), 0);
  await button(page, "Dismiss").click();
  await page.waitForURL((u) => !u.searchParams.has("check"));
  await page.evaluate(
    (scope) =>
      localStorage.setItem(
        `hockey-plan.1.player.${scope}`,
        JSON.stringify({ check: true }),
      ),
    agenda.scope,
  );
  await page.goto(link + check);
  const confirm = button(page, "Confirm In");
  await confirm.waitFor();
  await snap(t, "confirm");
  assert.deepEqual(state.actions, []);
  await page
    .getByText("Your calendar is busy during this trip.", { exact: true })
    .waitFor();
  await confirm.click();
  await button(sheet(page), "Reply In").waitFor();
  assert.deepEqual(state.actions, []);
  await snap(t, "private-check");
  await button(sheet(page), "Cancel").click();
  assert.deepEqual(state.actions, []);
  await page.goto(link + check);
  await page
    .getByText("Your calendar is busy during this trip.", { exact: true })
    .waitFor();
  await confirm.click();
  const answer = actionDone(page, (action) => action.action === "answer");
  await button(sheet(page), "Reply In").click();
  await answer;
  await page.waitForURL(
    (u) => !u.searchParams.has("answer") && !u.searchParams.has("check"),
  );
  assert.equal(state.actions.length, 1);
  const [sent] = state.actions;
  assert.deepEqual(
    [sent.gameId, sent.status, sent.expectedFixture],
    [row.id, "in", fixture],
  );
}

async function calendarSearch(options) {
  const t = await open(options, 320, null);
  const { page, state, url } = t;
  const found = finder(page);
  const dialog = sheet(page);
  const filter = found.getByRole("button", { name: /^Filter/ });
  const what = (name) =>
    dialog.getByRole("group", { name: "What" }).getByRole("button", { name });
  const rink = (name) =>
    dialog.getByRole("checkbox", { name: new RegExp(`^${name}`) });
  const refine = async (choose) => {
    await filter.click();
    await choose();
    await button(dialog, /^Show/).click();
    await dialog.waitFor({ state: "detached" });
  };
  let original;
  const leave = async (kept = []) => {
    await page.getByRole("radio", { name: "All events" }).click();
    await page.getByRole("heading", { level: 1, name: "Calendar" }).waitFor();
    const back = new URL(page.url()).searchParams;
    for (const key of ["day", "view", "mode", ...kept])
      assert.equal(back.get(key), original.get(key), key);
    assert.equal(back.get("preference"), null);
  };
  const offered = async (names) => {
    await openIce(page, /Drop-in/);
    await roles(page).first().waitFor();
    assert.deepEqual(await roles(page).allTextContents(), names);
  };
  try {
    await page.goto(
      `${url("/schedule")}&view=agenda&mode=all&types=drop-in&rinks=r2&day=2026-12-11`,
    );
    await days(page);
    original = new URL(page.url()).searchParams;
    assert.equal(state.tripReads ?? 0, 0);
    await openFinder(page);
    await openIce(page, /Drop-in/);
    await roles(page).first().waitFor();
    // The day that was asked for is the one the ice is listed from.
    await page
      .getByRole("region", { name: "Days" })
      .getByText("Tomorrow", { exact: true })
      .waitFor();
    // What the calendar was narrowed to comes along.
    await refine(async () => {
      assert.equal(await what("Drop-in").getAttribute("aria-pressed"), "true");
      assert.ok(await rink("Iceplex").isChecked());
    });
    assert.match(await filter.getAttribute("aria-label"), /Drop-in, Iceplex$/);
    // Leaving keeps the calendar as it was asked for, and so does coming back.
    await leave(["types", "rinks"]);
    await openFinder(page);
    await refine(() =>
      dialog.getByRole("radio", { name: "Goalie" }).check({ force: true }),
    );
    await offered(["Goalie"]);
    await snap(t, "narrow");
    let hours = await openHours(page);
    await button(hours, "Travel times").click();
    await button(dialog, "Increase Drive to the rink by 5 min").click();
    await button(dialog, "Save").click();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await openIce(page, /Drop-in/);
    await found.getByText("Leave 7:50 PM").waitFor();
    await offered(["Goalie"]);
    await refine(async () => {
      await rink("Iceplex").uncheck({ force: true });
      await rink("Kraken").check({ force: true });
    });
    await refine(() => button(dialog, "Clear").click());
    await iceLines(page, /Drop-in/)
      .first()
      .waitFor();
    state.iceSessions = calendarIcePayload({
      openSkaters: true,
      from: "2026-12-10",
      to: "2026-12-16",
    }).sessions.sort((a, b) => b.startsAt - a.startsAt);
    await page.reload();
    await iceLines(page).nth(2).waitFor();
    // A reversed read still lists the soonest first.
    const order = await iceLines(page).allTextContents();
    assert.equal(order.length, 3);
    assert.match(order[1], /Stick and Puck.*7:00/);
    assert.match(order[2], /Drop-in.*12:00/);
    hours = await openHours(page);
    await hours.getByLabel("Leave after").fill("20:00");
    await hours.getByLabel("Home by").fill("19:59");
    await button(hours, "Show ice").click();
    await hours.getByText(asSaid("Choose a later return time.")).waitFor();
    await hours.getByLabel("Home by").fill("23:30");
    await button(hours, "Show ice").click();
    await hours.waitFor({ state: "detached" });
    await offered(["Skater"]);
    await snap(t, "hours");
    await leave();
    assert.deepEqual(state.actions, []);
  } finally {
    await t.context.close();
    assert.deepEqual(t.errors, []);
  }
}

/** What the phone offers beside my travel times: rink search, and widgets on Android. */
async function onPhone(page, shot) {
  await toggle(page, "Find rinks and rules in phone search").waitFor();
  const row = button(page, "Widgets");
  const apple = await page.evaluate(() =>
    navigator.userAgent.includes(" iOS "),
  );
  if (apple) return assert.equal(await row.count(), 0);
  await row.click();
  const choices = [
    ["Next game", "widget"],
    ["Schedule", "widgetSchedule"],
    ["Training", "widgetTraining"],
    ["My kit", "widgetKit"],
  ];
  const calls = () =>
    page.evaluate(() =>
      window.phoneCalls
        .map(({ action }) => action)
        .filter((action) => action.startsWith("widget")),
    );
  const before = await calls();
  for (const [label, action] of choices) {
    await button(page, `Add ${label}`).click();
    await page.waitForFunction(
      (action) =>
        window.phoneCalls.filter((c) => c.action.startsWith("widget")).at(-1)
          ?.action === action,
      action,
    );
  }
  assert.deepEqual(await calls(), [
    ...before,
    ...choices.map(([, action]) => action),
  ]);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 680 });
  await setTextScale(page, 200);
  try {
    for (const [label] of choices) {
      const add = button(page, `Add ${label}`);
      await add.scrollIntoViewIfNeeded();
      assert.ok(
        await add.evaluate((node) => {
          const box = node.getBoundingClientRect();
          return box.left >= 0 && box.right <= innerWidth;
        }),
        `Add ${label} fits a narrow screen at double text size`,
      );
    }
    await shot("widgets-large-text");
  } finally {
    await setTextScale(page, null);
    await page.setViewportSize(size);
  }
  await page.goBack();
  await button(page, "Add Next game").waitFor({ state: "detached" });
}

/** What the phone and the account offer. */
async function playerControls(t, shot) {
  const { page } = t;
  // Rink search and widgets stand on the trip's own settings page.
  await page.goto(`${t.url("/schedule")}&preference=trips.times`);
  await onPhone(page, shot);
  await toPlace(page, "All settings");
  const origin = new URL(page.url()).origin;
  const external = async (name, path) =>
    assert.equal(
      await page
        .getByRole("link", { name, exact: true })
        .evaluate((node) => node.href),
      new URL(publicUrl(path, origin), origin).href,
    );
  await external("Report a person or content", "/signin?report=abuse");
  await page.getByRole("link", { name: "Blocked people" }).first().waitFor();
  // The row under Settings: from 1100 px the menu beside it names the same door.
  await page
    .getByRole("list", { name: "Account" })
    .getByRole("link", { name: "Account", exact: true })
    .click();
  await external("Delete account", "/signin?delete=account");
  await signInControls(page, shot);
  await linkControls(page, shot);
}

/** Without a signal the phone's saved copy shows the trip and leaves the phone app its whole plan. */
async function savedCopy(options) {
  const t = await open(options, 390, "iOS");
  const { page, context, agenda, origin, url } = t;
  const syncs = () =>
    page.evaluate(() =>
      window.phoneCalls
        .filter((c) => c.action === "sync")
        .map((c) => c.snapshot),
    );
  const whole = (snapshot) => {
    assert.equal(snapshot.subAvailableUntil, agenda.subAvailableUntil);
    assert.ok(snapshot.refresh);
  };
  const quiet = async (name) => {
    await settle(page);
    // Longer than any read or bridge reply takes.
    await page.clock.fastForward(21_000);
    await settle(page);
    assert.deepEqual(await syncs(), [], name);
    assert.equal(
      await page.locator('[aria-busy="true"], .pending, .skeleton').count(),
      0,
      name,
    );
  };
  try {
    // Only the server sends this, never the saved copy.
    agenda.subAvailableUntil = now + 86400;
    // Only a signed-in page keeps what it reads.
    await context.addCookies([
      { name: "sharpen_marker", value: "a".repeat(22), url: origin },
    ]);
    await openTrip(page);
    await time(page, "Leave", "6:15 PM");
    await command(page, "sync");
    await settle(page);
    // The shop's sharpenings arrive after the plan and hand it over once more.
    const first = await syncs();
    assert.ok(first.length > 0);
    first.forEach(whole);
    for (let i = 0; ; i++) {
      const answers = (await kept(page)).answers;
      if (answers.some(({ key }) => JSON.parse(key).includes("device"))) break;
      assert.ok(i < 100, "The trip is kept");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const down = (route) => route.abort("internetdisconnected");
    await page.route(`${origin}/api/**`, down);
    await openTrip(page);
    await time(page, "Leave", "6:15 PM");
    await quiet("trip");
    await button(page, "Drive time").click();
    const apply = button(page, "Use for this trip");
    await apply.waitFor();
    assert.ok(await apply.isEnabled(), "Minutes can be saved without a signal");
    await page.keyboard.press("Escape");
    await apply.waitFor({ state: "detached" });
    await snap(t, "offline-trip");
    await page.goto(`${url("/schedule")}&kit=bag`);
    await page.getByRole("group", { name: "In the bag" }).waitFor();
    await quiet("bag");
    await snap(t, "offline-bag");
    // A game that was never read has its way on the trip's own page too.
    await page.goto(`${url("/settings")}&preference=trips&trip=game-g2`);
    await page.getByRole("region", { name: "Trip", exact: true }).waitFor();
    await pane(page, () => button(page, "Arrive").click());
    const unread = page
      .getByRole("main")
      .getByRole("link", { name: "Open game" });
    await unread.waitFor();
    assert.ok((await unread.getAttribute("href")).includes("/games/g2"));
    // The way to a game needs no read of it.
    await page.goto(`${url("/settings")}&preference=trips&trip=game-removed`);
    await page
      .getByRole("main")
      .getByRole("link", { name: "Open game" })
      .waitFor();
    await page.goto(`${url("/settings")}&preference=device`);
    // An address of a removed part leads to the settings that hold it now.
    await page
      .getByRole("heading", { name: "Trip settings", exact: true })
      .waitFor({ timeout: 8000 });
    // The phone has said nothing about itself, so no control of its own shows.
    assert.equal(await toggle(page, "Update in the background").count(), 0);
    await quiet("phone features");
    await snap(t, "offline-features");
    await openTrip(page);
    await time(page, "Leave", "6:15 PM");
    await quiet("trip again");
    await context.setOffline(true);
    await page.unroute(`${origin}/api/**`, down);
    await context.setOffline(false);
    await command(page, "sync");
    await settle(page);
    const back = await syncs();
    // The shop's sharpenings may hand the same plan over a second time.
    assert.equal(new Set(back.map((plan) => JSON.stringify(plan))).size, 1);
    whole(back[0]);
  } finally {
    await context.close();
    assert.deepEqual(t.errors, []);
  }
}

/** The settings' trips open as a list, and the usual times are one of its rows. */
async function travelTimes(page) {
  await page.getByRole("link", { name: "Trips and alarms" }).click();
  await page.getByRole("link", { name: /^Trip settings/ }).click();
  await page.getByRole("heading", { name: "Travel times" }).waitFor();
}

export default async function run(options) {
  await savedCopy(options);
  await calendarSearch(options);
  for (const [width, platform] of [
    [390, "iOS"],
    [820, "Android"],
    [1440, "Android"],
    [390, null],
  ]) {
    const t = await open(options, width, platform);
    try {
      assert.equal(await button(t.page, "Phone").count(), 0);
      if (platform) await gameDay(t);
      await toPlace(t.page, "All settings");
      // The browser reads no trips until a player opens them.
      if (!platform) assert.equal(t.state.tripReads ?? 0, 0);
      await travelTimes(t.page);
      await snap(t, platform ? "settings" : "web-settings");
      if (platform) {
        await playerControls(t, (name) => snap(t, name));
        // The controls end in the account view; the trips stand beside it.
        await t.page.getByRole("button", { name: "Back to Settings" }).click();
        await travelTimes(t.page);
      }
      if (!platform) {
        assert.equal(await button(t.page, "Phone features").count(), 0);
        const trips = t.page.url();
        // Trips stand over the calendar; the account is a view of settings.
        const account = new URL(t.url("/settings"));
        account.searchParams.set("tab", "account");
        await t.page.goto(account.href);
        await button(t.page, "Add email").waitFor();
        await button(t.page, "Add Google").waitFor();
        await t.page.goto(trips);
        // The address of the times opens them again.
        await t.page.getByRole("heading", { name: "Travel times" }).waitFor();
        const reads = t.state.tripReads ?? 0;
        await openTrip(t.page);
        await time(t.page, "Leave", "6:15 PM");
        assert.equal(t.state.tripReads, reads + 1);
        await pane(t.page, async () =>
          assert.equal(await button(t.page, "Add to calendar").count(), 0),
        );
        await button(t.page, "Drive time").click();
        const minutes = sheet(t.page).getByRole("spinbutton", {
          name: "Drive in minutes",
        });
        await minutes.waitFor();
        const link = t.page.url();
        assert.equal(
          new URL(link).searchParams.get("preference"),
          "trips.drive",
        );
        await t.page.goBack();
        await minutes.waitFor({ state: "detached" });
        await t.page.goForward();
        await minutes.waitFor();
        assert.equal(t.page.url(), link);
        await t.page.reload();
        await minutes.waitFor();
        await minutes.fill("42");
        await sheet(t.page).getByText("5:58 PM").first().waitFor();
        await button(sheet(t.page), "Use for this trip").click();
        await sheet(t.page).waitFor({ state: "detached" });
        await time(t.page, "Leave", "5:58 PM");
        await throughSettings(t.page);
        await findIce(t.page);
        await openIce(t.page, /Drop-in/);
        await roles(t.page).filter({ hasText: "Skater" }).first().waitFor();
        continue;
      }
      await trip(t, platform);
      if (width === 390) {
        await calendars(t);
        await recovery(t);
      }
      await bagAndRink(t);
      assert.deepEqual(t.state.actions, []);
      if (width === 390) await privateReplies(t);
      if (width === 1440) await links(t);
    } finally {
      await t.context.close();
      assert.deepEqual(t.errors, []);
    }
  }
}
