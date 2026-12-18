import assert from "node:assert/strict";
import { Resvg } from "@resvg/resvg-js";
import jsQR from "jsqr";
import { publicUrl } from "../../src/hosts.ts";
import { fixtureMedia } from "../browser-media.mjs";
import {
  accountControls,
  button,
  command,
  digest,
  installPhone,
  phoneAgenda,
  userAgent,
} from "../mobile-browser-fixture.mjs";
import {
  actionDone,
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

const sheet = (page) => page.getByRole("dialog");
const time = (page, label, value) =>
  page
    .locator(".trip-timeline dt")
    .filter({ hasText: label })
    .locator("+ dd")
    .filter({ hasText: value })
    .waitFor();
const toggle = (page, name) =>
  sheet(page).getByRole("switch", { name, exact: true });

async function snap({ page, output }, name) {
  const { width } = page.viewportSize();
  await page.evaluate(() => document.fonts.ready);
  const wide = await page.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(".phone-sheet, .trip-stack, .trip-timeline"),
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
  page.on("pageerror", (err) => errors.push(err.message));
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, { openSkaters: true });
  const agenda = sample();
  if (platform) await installPhone(page, origin, platform, agenda);
  else
    await page.route(`${origin}/api/player/device**`, (route) => {
      state.tripReads = (state.tripReads ?? 0) + 1;
      return route.fulfill({ json: agenda });
    });
  const url = (path) => playerUrl(origin, path);
  await page.goto(url("/schedule"));
  await page.locator(".calendar-events[aria-busy=false]").waitFor();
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
  await sheet(page).getByLabel("Home by date").fill("2026-12-13");
  await sheet(page).getByLabel("Home by time").fill("00:00");
}
async function trip(t, platform) {
  const { page } = t;
  await openSetting(page, "Upcoming trips");
  await button(sheet(page), "Save once").waitFor();
  await sheet(page).getByText("Locker room 3 · Dark jersey").waitFor();
  await sheet(page).getByText("Duty · Pucks", { exact: true }).waitFor();
  await time(page, "Leave", "6:15 PM");
  await time(page, "Dressed by", "7:05 PM");
  await time(page, "Puck drop", "7:15 PM");
  await snap(t, "phone");
  const { snapshot } = await command(page, "sync");
  assert.equal(snapshot.plans[0].leave, base.start - 60 * 60000);
  assert.ok(
    await page.evaluate(() =>
      window.phoneCalls.every((c) => c.action === "sync"),
    ),
  );
  await button(sheet(page), "Save once").click();
  assert.equal((await command(page, "save")).plan, base.id);
  const drive = button(sheet(page), "Estimate drive from here");
  if (platform === "Android") {
    assert.equal(await drive.count(), 0);
    assert.equal(await toggle(page, "Add my duties to Reminders").count(), 0);
    await button(sheet(page), "Review alarms in Clock").click();
    assert.equal((await command(page, "clock")).scope, t.agenda.scope);
    return;
  }
  await openSetting(page, "Notifications");
  await toggle(page, "Add my duties to Reminders").click();
  assert.equal((await command(page, "reminders")).enabled, true);
  await openSetting(page, "Upcoming trips");
  await button(sheet(page), /^Alarm/).click();
  await button(sheet(page), "Cancel alarm").waitFor();
  assert.equal((await command(page, "wake")).time, base.start - 105 * 60000);
  await button(sheet(page), "Cancel alarm").click();
  await button(sheet(page), /^Alarm/).waitFor();
  await button(sheet(page), "Travel times").click();
  await drive.waitFor();
  await snap(t, "travel");
  for (const [name, minutes] of [
    ["Drive to rink", "30"],
    ["Change as skater", "25"],
    ["Dressed before start", "15"],
  ])
    await sheet(page).getByRole("spinbutton", { name }).fill(minutes);
  await button(sheet(page), "Save times").click();
  await time(page, "Leave", "6:00 PM");
  await time(page, "Dressed by", "7:00 PM");
  await drive.click();
  const apply = button(sheet(page), "Use for this trip");
  await apply.waitFor();
  await time(page, "Leave", "6:00 PM");
  await apply.click();
  await time(page, "Leave", "5:55 PM");
  await button(sheet(page), "Use saved times").click();
  await time(page, "Leave", "6:00 PM");
}

async function calendars(t) {
  const { page } = t;
  await openSetting(page, "Calendar sync");
  await button(sheet(page), "Calendar choices").click();
  const filters = sheet(page);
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
  await button(sheet(page), "Save once").waitFor({ state: "detached" });
  assert.equal((await command(page, "calendar")).enabled, true);
  await toggle(page, "Check private calendar conflicts").click();
  await button(sheet(page), "Choose calendars").waitFor();
  const busy = page.locator(".toast--neutral").filter({
    hasText: "Your calendar is busy during this trip.",
  });
  await busy.locator('button[aria-label="Dismiss"]').click();
  const conflict = await command(page, "conflicts");
  assert.equal(conflict.enabled, true);
  assert.deepEqual(conflict.ranges, [
    { id: base.id, start: base.start - 75 * 60000, end: base.end + 55 * 60000 },
  ]);
  // Friday fits a skater but not a goalie. Saturday still fits.
  await findIce(page);
  await button(sheet(page), "Check calendar and ice").click();
  await sheet(page)
    .getByText(/^Leave .* · Home/)
    .waitFor();
  const checked = await command(page, "conflicts");
  assert.equal(checked.enabled, false);
  assert.equal(checked.ranges.length, 3);
  const [skater, goalie] = checked.ranges;
  assert.notEqual(skater.id, goalie.id);
  assert.equal(skater.start - goalie.start, 10 * 60000);
  assert.equal(goalie.end - skater.end, 10 * 60000);
  assert.deepEqual(Object.keys(goalie).sort(), ["end", "id", "start"]);
  await sheet(page)
    .getByText(/^Skater · Leave/)
    .waitFor();
  assert.equal(
    await sheet(page)
      .getByText(/^Goalie · Leave/)
      .count(),
    0,
  );
  await sheet(page).getByText("Stick and Puck", { exact: true }).waitFor();
  assert.equal(
    await sheet(page)
      .getByText(/^Leave .* · Home/)
      .count(),
    1,
  );
  await snap(t, "ice");
  await sheet(page)
    .getByRole("button", { name: /^Choose · Drop/i })
    .click();
  const pick = page.locator(".ice-sheet");
  await button(pick, "Skater").waitFor();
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
      await sheet(page).getByRole("combobox").click();
      await page.getByRole("option", { name: label }).click();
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
  await sheet(page).getByRole("link", { name: "At the rink" }).click();
  await page.getByText("Line 2, left wing", { exact: true }).waitFor();
  await page.getByText("Pucks", { exact: true }).waitFor();
  await time(page, "Locker room", "3");
  await time(page, "Jersey", "Dark");
  await time(page, "Duty", "Pucks");
  await snap(t, "rink");
  await button(page, "Directions").click();
  assert.equal((await command(page, "directions")).plan, base.id);
  await page.getByRole("link", { name: "Pack my bag" }).click();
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
  await page.locator(".player-ice").getByText("In", { exact: true }).click();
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
    .locator(".calendar-row", { hasText: "Ice Hogs" })
    .locator(".calendar-action button")
    .click();
  await button(sheet(page), "In").click();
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

export default async function run(options) {
  for (const [width, platform] of [
    [390, "iOS"],
    [820, "Android"],
    [1440, "Android"],
    [390, null],
  ]) {
    const t = await open(options, width, platform);
    try {
      assert.equal(await button(t.page, "Phone").count(), 0);
      await t.page
        .locator(".app-nav")
        .getByRole("link", { name: "Settings" })
        .click();
      await button(t.page, "Travel times").waitFor();
      await snap(t, platform ? "settings" : "web-settings");
      if (platform) await accountControls(t.page, (name) => snap(t, name));
      if (!platform) {
        assert.equal(await button(t.page, "Phone features").count(), 0);
        assert.equal(await button(t.page, "Add email").count(), 0);
        await openSetting(t.page, "Travel times");
        await button(sheet(t.page), "Save times").waitFor();
        assert.equal(t.state.tripReads ?? 0, 0);
        await openSetting(t.page, "Upcoming trips");
        await time(t.page, "Leave", "6:15 PM");
        assert.equal(t.state.tripReads, 1);
        assert.equal(await button(t.page, "Save once").count(), 0);
        await findIce(t.page);
        await button(sheet(t.page), "Check ice times").click();
        await sheet(t.page)
          .getByText(/^Skater · Leave/)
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
