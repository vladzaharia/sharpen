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
  phoneFeatures,
  signInControls,
  userAgent,
  watchTripRendering,
} from "../mobile-browser-fixture.mjs";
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
  teams,
  zone,
} from "./fixture.mjs";
import { payload } from "./game.mjs";

const startsAt = now + 7 * 3600 + 15 * 60;
const row = game("g1", now, {
  startsAt,
  endsAt: startsAt + 75 * 60,
  duties: ["pucks"],
});
const base = {
  id: "game-g1",
  team: row.teamName,
  kind: "game",
  title: "Blue Team vs Ice Hogs",
  place: row.place,
  start: row.startsAt * 1000,
  end: row.endsAt * 1000,
  zone,
  confirmed: true,
  cancelled: false,
};
const rule = RULES[0];
const ruleId = digest(rule.rule_set_id, rule.key, rule.title, rule.url);
function sample() {
  const agenda = phoneAgenda("player", guildId, now, teams, []);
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

/** A dialog over the settings sheet, which is one itself. */
const sheet = (page) =>
  page.getByRole("dialog").filter({ hasNot: page.locator(".stride-settings") });
/** The calendar has read its days. */
const days = (page) => page.getByRole("region", { name: "Days" }).waitFor();
async function time(page, label, value) {
  if (["Dressed by", "Puck drop"].includes(label)) {
    await disclosure(page, "Full schedule");
    await sheet(page)
      .locator(".ui-timeline li")
      .filter({ hasText: label })
      .locator("time")
      .filter({ hasText: value })
      .waitFor();
    return;
  }
  await page
    .locator(".trip-timeline dt, .trip-summary dt")
    .filter({ hasText: label })
    .locator("+ dd")
    .filter({ hasText: value })
    .waitFor();
}

async function disclosure(page, name) {
  const summary = sheet(page).locator("summary").filter({ hasText: name });
  await summary.waitFor();
  if (!(await summary.evaluate((node) => node.parentElement.open)))
    await summary.click();
}

const toggle = (page, name) =>
  sheet(page).getByRole("switch", { name, exact: true });

async function snap({ page, output }, name) {
  const { width } = page.viewportSize();
  await page.evaluate(() => document.fonts.ready);
  const wide = await page.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        ".phone-sheet, .trip-stack, .trip-timeline, .trip-summary, .trip-window, .trip-fit, .trip-event, .preference-links",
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
  const state = await mockPlayer(page, origin, { openSkaters: true });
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

async function openSetting(page, name) {
  if (await sheet(page).count()) {
    await page.keyboard.press("Escape");
    await sheet(page).waitFor({ state: "detached" });
  }
  await button(page, name).click();
  await page.getByRole("dialog", { name, exact: true }).waitFor();
}
async function findIce(page) {
  await openSetting(page, "Find ice");
  await button(sheet(page), "Set hours").click();
  await sheet(page).getByLabel("Return another day").check();
  await sheet(page).getByLabel("Return date").fill("2026-12-13");
  await sheet(page).getByLabel("Home by").fill("00:00");
  // Desktop WebKit keeps border-box even with the native appearance.
  // On iPhone that appearance forces content-box and overlaps the next time.
  const fields = await sheet(page)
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
}
async function trip(t, platform) {
  const { page } = t;
  await openSetting(page, "Upcoming trips");
  await time(page, "Leave", "6:15 PM");
  await snap(t, "summary");
  await disclosure(page, "Calendar and alerts");
  await button(sheet(page), "Add to calendar").waitFor();
  await sheet(page).getByText("Locker room 3 · Dark jersey").waitFor();
  await sheet(page).getByText("Duty · Pucks", { exact: true }).waitFor();
  await time(page, "Dressed by", "7:05 PM");
  await time(page, "Puck drop", "7:15 PM");
  await snap(t, "phone");
  const { snapshot } = await command(page, "sync");
  assert.equal(snapshot.plans[0].leave, base.start - 60 * 60000);
  // Settings explicitly requested each pin on Android. Opening a trip
  // must not send any other actions until the player taps a control.
  assert.deepEqual(
    await page.evaluate(() =>
      window.phoneCalls
        .map(({ action }) => action)
        .filter((name) => name !== "sync"),
    ),
    platform === "Android"
      ? ["widget", "widgetSchedule", "widgetTraining", "widgetKit"]
      : [],
  );
  await button(sheet(page), "Add to calendar").click();
  assert.equal((await command(page, "save")).plan, base.id);
  const drive = button(sheet(page), "Estimate drive from here");
  if (platform === "Android") {
    assert.equal(await drive.count(), 0);
    assert.equal(await toggle(page, "Add my duties to Reminders").count(), 0);
    await button(sheet(page), "Review alarms in Clock").click();
    assert.equal((await command(page, "clock")).scope, t.agenda.scope);
    return;
  }
  // A new trip starts with its own schedule and alerts collapsed.
  await sheet(page).getByRole("combobox").click();
  await page.getByRole("option", { name: /Purple Team practice/ }).click();
  await time(page, "Leave", "6:00 PM");
  assert.equal(await sheet(page).locator("details[open]").count(), 0);
  await openSetting(page, "Notifications");
  await page.evaluate(() => {
    window.deniedFeature = "reminders";
  });
  const reminders = toggle(page, "Add my duties to Reminders");
  await reminders.click();
  const denied = "Allow access to Reminders in your device’s settings.";
  await sheet(page).getByText(denied).waitFor();
  assert.equal(await reminders.isChecked(), false);
  assert.ok(
    await reminders.evaluate(
      (input, text) =>
        document
          .getElementById(input.getAttribute("aria-describedby"))
          ?.textContent.includes(text),
      denied,
    ),
  );
  await page.evaluate(() => {
    delete window.deniedFeature;
  });
  await page.keyboard.press("Escape");
  await sheet(page).waitFor({ state: "detached" });
  assert.equal(await page.getByText("Couldn’t refresh trips.").count(), 0);
  await openSetting(page, "Notifications");
  await reminders.click();
  assert.equal((await command(page, "reminders")).enabled, true);
  await openSetting(page, "Upcoming trips");
  await disclosure(page, "Calendar and alerts");
  await button(sheet(page), /^Alarm/).click();
  await button(sheet(page), "Cancel alarm").waitFor();
  assert.equal((await command(page, "wake")).time, base.start - 105 * 60000);
  await button(sheet(page), "Cancel alarm").click();
  await button(sheet(page), /^Alarm/).waitFor();
  await button(sheet(page), "Travel times").click();
  const field = (name) =>
    sheet(page).getByRole("spinbutton", { name, exact: true });
  await field("Drive to rink").waitFor();
  assert.equal(await drive.count(), 0);
  const viewport = page.viewportSize();
  const modal = viewport.width >= 768;
  assert.equal(
    await sheet(page).evaluate((el) => el.classList.contains("modal")),
    modal,
  );
  if (modal) {
    const box = await sheet(page).boundingBox();
    assert.ok(Math.abs(box.x + box.width / 2 - viewport.width / 2) <= 1);
  }
  await snap(t, "travel");
  await field("Drive to rink").fill("361");
  await disclosure(page, "At the rink");
  await button(sheet(page), "Save times").click();
  await field("Drive to rink").waitFor();
  assert.ok(
    await field("Drive to rink").evaluate(
      (node) => node === document.activeElement,
    ),
  );
  await field("Drive to rink").fill("25");
  await button(sheet(page), "Increase Drive to rink by 5 min").click();
  assert.equal(await field("Drive to rink").inputValue(), "30");
  if (viewport.width === 820) {
    await page.setViewportSize({ width: 540, height: 780 });
    assert.equal(await field("Drive to rink").inputValue(), "30");
    await page.setViewportSize(viewport);
    assert.equal(await field("Drive to rink").inputValue(), "30");
  }
  await time(page, "Leave", "6:10 PM");
  await disclosure(page, "At the rink");
  await field("Change as skater").fill("25");
  await field("Dressed before start").fill("15");
  await time(page, "Leave", "6:00 PM");
  await time(page, "Home", "9:25 PM");
  await button(sheet(page), "Save times").click();
  await time(page, "Leave", "6:00 PM");
  await time(page, "Dressed by", "7:00 PM");
  await button(sheet(page), "Drive estimate").click();
  await drive.waitFor();
  const calls = () =>
    page.evaluate(() =>
      window.phoneCalls.filter((c) => c.action === "drive").map((c) => c.plan),
    );
  assert.deepEqual(await calls(), []);
  await drive.click();
  const apply = button(sheet(page), "Use for this trip");
  await apply.waitFor();
  await time(page, "Leave", "5:55 PM");
  await sheet(page).getByText("Leave 5 min earlier").waitFor();
  assert.deepEqual(await calls(), [base.id]);
  const syncedLeave = async () =>
    (await command(page, "sync")).snapshot.plans.find((p) => p.id === base.id)
      .leave;
  assert.equal(await syncedLeave(), base.start - 75 * 60000);
  await snap(t, "drive-preview");
  await button(sheet(page), "Cancel").click();
  await time(page, "Leave", "6:00 PM");
  await drive.click();
  await apply.click();
  await sheet(page).getByText("Full schedule").waitFor();
  await time(page, "Leave", "5:55 PM");
  await page.waitForFunction(
    ({ id, leave }) =>
      window.phoneCalls.some((c) =>
        c.snapshot?.plans.some((p) => p.id === id && p.leave === leave),
      ),
    { id: base.id, leave: base.start - 80 * 60000 },
  );
  await button(sheet(page), "Drive estimate").click();
  await button(sheet(page), /^Use usual drive · 30 min/).click();
  await time(page, "Leave", "6:00 PM");
  // Location is explicitly requested and optional. Failure leaves manual entry usable.
  await openSetting(page, "Drive estimate");
  await page.evaluate(() => {
    window.driveError = "denied";
  });
  await drive.click();
  await sheet(page)
    .getByText(/Location access is off/)
    .waitFor();
  await button(sheet(page), "Enter minutes").click();
  await field("Drive in minutes").fill("37");
  await time(page, "Leave", "5:53 PM");
  await snap(t, "manual");
  await sheet(page).getByRole("combobox").click();
  await page.getByRole("option", { name: /Purple Team practice/ }).click();
  await drive.waitFor();
  assert.equal(await apply.count(), 0);
  assert.equal(await syncedLeave(), base.start - 75 * 60000);
  await page.evaluate(() => {
    delete window.driveError;
  });
}

async function calendars(t) {
  const { page } = t;
  await openSetting(page, "Calendar sync");
  await button(sheet(page), "Calendar choices").click();
  const filters = sheet(page);
  await filters.getByRole("checkbox", { name: "Purple Team" }).click();
  const all = filters.getByRole("checkbox", { name: "All teams" });
  assert.ok(await all.evaluate((node) => node.indeterminate));
  await filters.getByRole("checkbox", { name: "Purple Team" }).click();
  assert.ok(await all.isChecked());
  await filters.getByRole("checkbox", { name: "Purple Team" }).click();
  await filters.getByRole("checkbox", { name: "Team events" }).click();
  await toggle(page, "Block travel and changing as busy").click();
  const preview = filters.locator('dl[aria-label="Busy blocks"]');
  await preview.waitFor();
  const intervals = await preview
    .locator("time")
    .evaluateAll((nodes) => nodes.map((node) => Date.parse(node.dateTime)));
  await button(filters, "Save calendar choices").scrollIntoViewIfNeeded();
  await snap(t, "filters");
  await button(sheet(page), "Save calendar choices").click();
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
  await toggle(page, "Keep my calendar updated").click();
  await button(sheet(page), "Add to calendar").waitFor({ state: "detached" });
  assert.equal((await command(page, "calendar")).enabled, true);
  await toggle(page, "Check private calendar conflicts").click();
  await button(sheet(page), "Choose calendars").waitFor();
  await sheet(page)
    .getByRole("status")
    .filter({
      hasText: /Calendar conflict · .* · Blue Team vs Ice Hogs/,
    })
    .waitFor();
  const conflict = await command(page, "conflicts");
  assert.equal(conflict.enabled, true);
  assert.deepEqual(conflict.ranges, [
    { id: base.id, start: base.start - 75 * 60000, end: base.end + 55 * 60000 },
  ]);
  // Friday fits a skater but not a goalie. Saturday still fits.
  await findIce(page);
  await page.evaluate(() => {
    window.conflictError = "failed";
  });
  await button(sheet(page), "Check calendar and ice").click();
  await sheet(page).getByText("Couldn’t check your calendars.").waitFor();
  assert.equal(await sheet(page).locator(".trip-fit").count(), 0);
  await page.evaluate(() => {
    delete window.conflictError;
  });
  await button(sheet(page), "Try again").click();
  await sheet(page).locator(".trip-fit").first().waitFor();
  const checked = await command(page, "conflicts");
  assert.equal(checked.enabled, false);
  assert.equal(checked.ranges.length, 3);
  const [skater, goalie] = checked.ranges;
  assert.notEqual(skater.id, goalie.id);
  assert.equal(skater.start - goalie.start, 10 * 60000);
  assert.equal(goalie.end - skater.end, 10 * 60000);
  assert.deepEqual(Object.keys(goalie).sort(), ["end", "id", "start"]);
  await sheet(page)
    .locator(".trip-fit strong")
    .filter({ hasText: "Skater" })
    .waitFor();
  assert.equal(
    await sheet(page)
      .locator(".trip-fit strong")
      .filter({ hasText: "Goalie" })
      .count(),
    0,
  );
  await sheet(page).getByText("Stick and Puck", { exact: true }).waitFor();
  assert.equal(
    await sheet(page).locator(".trip-fit > div:not(:has(strong))").count(),
    1,
  );
  await snap(t, "ice");
  await sheet(page)
    .getByRole("button", { name: /^Choose · Drop/i })
    .click();
  const pick = page.locator(".ice-sheet");
  await button(pick, "Skater").waitFor();
  await pick
    .locator(".trip-fit")
    .getByText("Skater", { exact: true })
    .waitFor();
  assert.equal(await button(pick, "Goalie").count(), 0);
  await page.keyboard.press("Escape");
  await pick.waitFor({ state: "detached" });
  await openSetting(page, "Upcoming trips");
}

async function recovery(t) {
  const { page, agenda } = t;
  const label = "Check private calendar conflicts";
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
    await button(sheet(page), "Refresh").click();
    await sheet(page)
      .getByText(
        accepted
          ? "Another app or device updates this calendar."
          : "Plans changed. Refresh and try again.",
        { exact: true },
      )
      .waitFor();
  };
  await refresh(false);
  await openSetting(page, "Calendar sync");
  assert.ok(await toggle(page, label).isDisabled());
  await findIce(page);
  await button(sheet(page), "Check calendar and ice").click();
  await sheet(page)
    .getByText("Couldn’t check your calendars.", { exact: true })
    .waitFor();
  await openSetting(page, "Upcoming trips");
  await refresh(true);
  const other = button(sheet(page), /^Cancel reminder ·/);
  await other.scrollIntoViewIfNeeded();
  await snap(t, "alarms");
  await other.click();
  await other.waitFor({ state: "detached" });
  const wake = await command(page, "wake");
  assert.equal(wake.plan, "game-retained");
  assert.equal(wake.enabled, false);
  await disclosure(page, "Alerts");
  await button(sheet(page), "Cancel alarm").waitFor();
  await openSetting(page, "Notifications");
  await toggle(page, "Trip alerts").click();
  assert.equal((await command(page, "alerts")).enabled, false);
  await openSetting(page, "Calendar sync");
  await toggle(page, label).click();
  await button(sheet(page), "Choose calendars").waitFor({ state: "detached" });
  const stop = await command(page, "conflicts");
  assert.equal(stop.enabled, false);
  assert.deepEqual(stop.ranges, []);
  await page.evaluate(() => {
    window.syncResult = undefined;
  });
}

async function tags(t) {
  const { page, origin } = t;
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
  await openSetting(page, "Bag and rink tags");
  const sheetHref = await sheet(page)
    .getByRole("link", { name: "Printable tags" })
    .getAttribute("href");
  assert.equal(sheetHref, publicUrl("/docs/player/stride-tags.pdf", origin));
  for (const [kind, label] of [
    ["bag", "Pack my bag"],
    ["rink", "At the rink"],
  ]) {
    if (kind === "rink") {
      await sheet(page).getByRole("radio", { name: label }).click();
      await page.waitForURL(
        (url) => url.searchParams.get("preference") === "kit.rink",
      );
      await page.goBack();
      await sheet(page).getByRole("img", { name: "Pack my bag" }).waitFor();
      await page.goForward();
      await sheet(page).getByRole("img", { name: label }).waitFor();
    }
    const code = sheet(page).getByRole("img", { name: label });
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
    await button(sheet(page), "Copy NFC link").click();
    assert.equal(await page.evaluate(() => window.tagText), link);
  }
}

async function bagAndRink(t) {
  const { page, url, agenda } = t;
  await tags(t);
  await sheet(page).getByRole("link", { name: "View rink details" }).click();
  await page.getByText("Line 2, left wing", { exact: true }).waitFor();
  await page.getByText("Pucks", { exact: true }).waitFor();
  await time(page, "Locker room", "3");
  await time(page, "Jersey", "Dark");
  await time(page, "Duty", "Pucks");
  await snap(t, "rink");
  await button(page, "Directions").click();
  assert.equal((await command(page, "directions")).plan, base.id);
  await page
    .getByRole("main")
    .getByRole("link", { name: "Pack my bag" })
    .click();
  const packed = page.getByRole("checkbox", { name: "Dark jersey" });
  await packed.click();
  await snap(t, "bag");
  if (page.viewportSize().width !== 820) return;
  await page.reload();
  await packed.waitFor();
  assert.ok(await packed.isChecked());
  const saved = await page.evaluate(
    (scope) => localStorage.getItem(`packed.1.${scope}`),
    agenda.scope,
  );
  assert.deepEqual(Object.keys(JSON.parse(saved)), [
    digest(base.id, base.start, "Jersey · dark"),
  ]);
  const puck = page.getByRole("checkbox", { name: "Pucks", exact: true });
  await puck.click();
  await page.reload();
  await puck.waitFor();
  assert.ok(await puck.isChecked());
  agenda.entries[0].plan.dutyIds = [digest(agenda.scope, row.id, "pucks", 2)];
  await page.reload();
  await puck.waitFor();
  assert.ok(!(await puck.isChecked()));
  assert.ok(await packed.isChecked());
  agenda.entries[0].plan.jersey = "light";
  await page.goto(`${url("/schedule")}&kit=bag`);
  const light = page.getByRole("checkbox", { name: "Light jersey" });
  await light.waitFor();
  assert.ok(!(await light.isChecked()));

  // A pinned second game should survive the change between bag and rink.
  await page.waitForURL((url) => url.searchParams.get("trip") === base.id);
  const first = page.url();
  await page.getByRole("combobox", { name: "Game or practice" }).click();
  await page.getByRole("option", { name: /Purple Team practice/ }).click();
  const goalie = page.getByRole("checkbox", { name: "Mask and throat guard" });
  await goalie.waitFor();
  const second = page.url();
  assert.equal(new URL(second).searchParams.get("trip"), "game-g2");
  await page.goBack();
  await light.waitFor();
  assert.equal(page.url(), first);
  await page.goForward();
  await goalie.waitFor();
  assert.equal(page.url(), second);
  await page.reload();
  await goalie.waitFor();
  await page
    .getByRole("main")
    .getByRole("link", { name: "At the rink" })
    .click();
  await page
    .getByRole("main")
    .getByRole("link", { name: "Pack my bag" })
    .waitFor();
  assert.equal(new URL(page.url()).searchParams.get("trip"), "game-g2");
  assert.ok(
    (
      await page
        .getByRole("main")
        .getByRole("link", { name: "Open game" })
        .getAttribute("href")
    ).includes("/games/g2"),
  );
  await page.goto(`${url("/schedule")}&kit=bag&trip=game-removed`);
  await page.getByText("That game changed. Choose another.").waitFor();
  assert.equal(await page.getByRole("checkbox").count(), 0);
  await page.getByRole("combobox", { name: "Game or practice" }).click();
  await page.getByRole("option", { name: /Purple Team practice/ }).click();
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
  // The trip is followed and opened from the game's details.
  await button(page, "Details").click();
  const details = page.getByRole("dialog", { name: "Details", exact: true });
  const trips = page.getByRole("dialog", { name: "Upcoming trips" });
  const closeTrip = async () => {
    await page.keyboard.press("Escape");
    await trips.waitFor({ state: "detached" });
    await details.waitFor();
  };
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
  await disclosure(page, "Full schedule");
  assert.equal(new URL(page.url()).searchParams.get("preference"), "trips");
  await sheet(page).getByText("Head home", { exact: true }).waitFor();
  await button(sheet(page), "Stop following").click();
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
      [45, "driving", ["Arrive", "Dressed by", "Puck drop"]],
      [20, "dressing", ["Dressed by", "Puck drop", "Finish"]],
      [-5, "playing", ["Finish", "Head home", "Home"]],
    ]) {
      await stage(minutes);
      await trips.waitFor();
      await button(sheet(page), "Follow trip").waitFor();
      assert.deepEqual(
        await sheet(page).locator(".trip-summary dt").allTextContents(),
        times,
      );
      await snap(t, label);
    }
  }
  // The game has finished, with five minutes left before the drive home.
  await closeTrip();
  await stage(-95);
  await follow.click();
  await stop.waitFor();
  await snap(t, "return");
  await button(page, "Trip").click();
  await button(sheet(page), "Stop following").waitFor();
  await time(page, "Head home", "12:05 PM");
  await time(page, "Home", "12:30 PM");
  assert.equal(
    await sheet(page).locator(".trip-summary").getByText("Leave").count(),
    0,
  );
  assert.equal(await button(sheet(page), "Directions").count(), 0);
  await snap(t, "return-times");
  await closeTrip();
  await stop.click();
  await follow.waitFor();
  assert.equal((await command(page, "follow")).enabled, false);
  await page.unroute(route);
  agenda.entries[0] = sample().entries[0];
  await page.goto(url("/schedule"));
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
  assert.ok((await busy.textContent()).includes("Ice Hogs"));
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
    .getByRole("button", { name: /^Ice Hogs/ })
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
    .locator(".player-rule")
    .getByText(rule.title, { exact: true })
    .waitFor();
  assert.equal(await page.locator(".player-rule").count(), 1);
  await button(page, "All rules").click();
  await page.locator(".player-rule").nth(2).waitFor();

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
  const dialog = sheet(page);
  const type = dialog.getByRole("combobox", { name: "Session type" });
  const rink = dialog.getByRole("combobox", { name: "Rink" });
  try {
    await page.goto(
      `${url("/schedule")}&view=agenda&mode=all&types=drop-in&rinks=r2&day=2026-12-11`,
    );
    await days(page);
    const original = page.url();
    assert.equal(state.tripReads ?? 0, 0);
    await openSetting(page, "Find ice");
    await dialog.locator(".trip-fit").waitFor();
    assert.ok(
      await dialog.getByRole("radio", { name: "Tomorrow" }).isChecked(),
    );
    assert.equal(await type.textContent(), "Drop-In");
    assert.equal(await rink.textContent(), "Iceplex");
    await type.click();
    await page.getByRole("option", { name: "Drop-In · Goalie" }).click();
    const roles = dialog.locator(".trip-fit strong");
    assert.deepEqual(await roles.allTextContents(), ["Goalie"]);
    await snap(t, "narrow");
    await button(dialog, "Travel times").click();
    await button(dialog, "Increase Drive to rink by 5 min").click();
    await button(dialog, "Save times").click();
    await dialog.locator(".trip-fit").getByText("7:50 PM").waitFor();
    assert.deepEqual(await roles.allTextContents(), ["Goalie"]);
    await rink.click();
    await page.getByRole("option", { name: "Kraken" }).click();
    await button(dialog, "Clear filters").click();
    await dialog.locator(".trip-fit").waitFor();
    assert.equal(await rink.count(), 0);
    await button(dialog, "Set hours").click();
    await dialog.getByLabel("Leave after").fill("20:00");
    assert.equal(
      await dialog.getByLabel("Day", { exact: true }).inputValue(),
      "2026-12-11",
    );
    assert.equal(await dialog.getByLabel("Return date").count(), 0);
    await dialog.getByLabel("Home by").fill("19:59");
    await button(dialog, "Check ice times").click();
    await dialog.getByText("Choose a later return time.").waitFor();
    await dialog.getByLabel("Home by").fill("23:30");
    await button(dialog, "Check ice times").click();
    await dialog.locator(".trip-fit").waitFor();
    assert.deepEqual(await roles.allTextContents(), ["Skater"]);
    await snap(t, "hours");
    state.iceSessions = calendarIcePayload({
      openSkaters: true,
      from: "2026-12-10",
      to: "2026-12-16",
    }).sessions.sort((a, b) => b.startsAt - a.startsAt);
    await dialog.getByRole("radio", { name: "7 days" }).click();
    await dialog.locator(".calendar-row").nth(2).waitFor();
    const dates = await dialog
      .locator(".calendar-row > time")
      .evaluateAll((rows) => rows.map((r) => r.dateTime));
    assert.deepEqual(dates, [...dates].sort());
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(page.url(), original);
    assert.deepEqual(state.actions, []);
  } finally {
    await t.context.close();
    assert.deepEqual(t.errors, []);
  }
}

/** What the phone and the account offer, each in its view of the settings sheet. */
async function playerControls(page, shot) {
  await phoneFeatures(page, shot);
  const origin = new URL(page.url()).origin;
  const external = async (name, path) =>
    assert.equal(
      await page
        .getByRole("link", { name, exact: true })
        .evaluate((node) => node.href),
      new URL(publicUrl(path, origin), origin).href,
    );
  await page.locator(".stride-settings__back").click();
  await external("Report", "/signin?report=abuse");
  await button(page, "Blocked people").waitFor();
  await page.getByRole("link", { name: "Sign-in and account" }).click();
  await external("Delete account", "/signin?delete=account");
  await signInControls(page, shot);
  await linkControls(page, shot);
}

export default async function run(options) {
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
      await t.page.getByRole("link", { name: "Trips and alarms" }).click();
      await button(t.page, "Travel times").waitFor();
      await snap(t, platform ? "settings" : "web-settings");
      if (platform) {
        await playerControls(t.page, (name) => snap(t, name));
        // The controls end in the account view; the trips stand beside it.
        await t.page.locator(".stride-settings__back").click();
        await t.page.getByRole("link", { name: "Trips and alarms" }).click();
        await button(t.page, "Travel times").waitFor();
      }
      if (!platform) {
        assert.equal(await button(t.page, "Phone features").count(), 0);
        const trips = t.page.url();
        await t.page.goto(`${trips.split("tab=trips")[0]}tab=account`);
        await button(t.page, "Add email").waitFor();
        await button(t.page, "Link Google").waitFor();
        await t.page.goto(trips);
        await openSetting(t.page, "Travel times");
        await button(sheet(t.page), "Save times").waitFor();
        assert.equal(t.state.tripReads ?? 0, 0);
        await openSetting(t.page, "Upcoming trips");
        await time(t.page, "Leave", "6:15 PM");
        assert.equal(t.state.tripReads, 1);
        assert.equal(await button(t.page, "Add to calendar").count(), 0);
        await button(sheet(t.page), "Drive estimate").click();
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
        await button(sheet(t.page), "Drive estimate").waitFor();
        await t.page.goForward();
        await minutes.waitFor();
        assert.equal(t.page.url(), link);
        await t.page.reload();
        await minutes.waitFor();
        await minutes.fill("42");
        await time(t.page, "Leave", "5:58 PM");
        await button(sheet(t.page), "Use for this trip").click();
        await time(t.page, "Leave", "5:58 PM");
        await sheet(t.page).getByText("Full schedule").waitFor();
        await findIce(t.page);
        await button(sheet(t.page), "Check ice times").click();
        await sheet(t.page)
          .locator(".trip-fit strong")
          .filter({ hasText: "Skater" })
          .waitFor();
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
