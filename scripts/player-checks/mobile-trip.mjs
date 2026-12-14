import assert from "node:assert/strict";
import { Resvg } from "@resvg/resvg-js";
import jsQR from "jsqr";
import { publicUrl } from "../../src/hosts.ts";
import { fixtureMedia } from "../browser-media.mjs";
import {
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
  mockPlayer,
  PINNED_NOW as now,
  playerUrl,
  RULES,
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
        room: "Locker room 3",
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
  const state = await mockPlayer(page, origin);
  const agenda = sample();
  if (platform) await installPhone(page, origin, platform, agenda);
  const url = (path) => playerUrl(origin, path);
  await page.goto(url("/schedule"));
  await page.locator(".calendar-events[aria-busy=false]").waitFor();
  return { page, context, agenda, state, url, output, origin, errors };
}

async function trip(t, platform) {
  const { page } = t;
  await button(page, "Phone").click();
  await button(sheet(page), "Save once").waitFor();
  await sheet(page).getByText("Locker room 3 · Dark jersey").waitFor();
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
    return;
  }
  await toggle(page, "Add my duties to Reminders").click();
  assert.equal((await command(page, "reminders")).enabled, true);
  await button(sheet(page), /^Alarm/).click();
  await button(sheet(page), "Cancel alarm").waitFor();
  assert.equal((await command(page, "wake")).time, base.start - 105 * 60000);
  await button(sheet(page), "Cancel alarm").click();
  await button(sheet(page), /^Alarm/).waitFor();
  await button(sheet(page), "Travel and changing").click();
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
  // The synthetic private calendar blocks Friday's drop-in but not Saturday's stick time.
  await button(sheet(page), "Find ice").click();
  await sheet(page).getByLabel("Home by").fill("2026-12-13T00:00");
  await button(sheet(page), "Check calendar and ice").click();
  await sheet(page)
    .getByText(/^Leave .* · Home/)
    .waitFor();
  const checked = await command(page, "conflicts");
  assert.equal(checked.enabled, false);
  assert.equal(checked.ranges.length, 2);
  await sheet(page).getByText("Stick and Puck", { exact: true }).waitFor();
  assert.equal(
    await sheet(page)
      .getByText(/^Leave .* · Home/)
      .count(),
    1,
  );
  await snap(t, "ice");
  await button(sheet(page), "Phone").click();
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
  await button(sheet(page), "Bag and rink tags").click();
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
  await snap(t, "rink");
  await button(page, "Directions").click();
  assert.equal((await command(page, "directions")).plan, base.id);
  await page.getByRole("link", { name: "Pack my bag" }).click();
  const packed = page.getByRole("checkbox", { name: "Jersey · dark" });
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
  agenda.entries[0].plan.jersey = "light";
  await page.goto(`${url("/schedule")}&kit=bag`);
  const light = page.getByRole("checkbox", { name: "Jersey · light" });
  await light.waitFor();
  assert.ok(!(await light.isChecked()));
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
  await page.goto(link + check);
  const confirm = button(page, "Confirm In");
  await confirm.waitFor();
  await snap(t, "confirm");
  assert.deepEqual(state.actions, []);
  const answer = actionDone(page, (action) => action.action === "answer");
  await confirm.click();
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
      if (!platform) {
        assert.equal(await button(t.page, "Phone").count(), 0);
        continue;
      }
      await trip(t, platform);
      if (width === 390) await calendars(t);
      await bagAndRink(t);
      assert.deepEqual(t.state.actions, []);
      if (width === 1440) await links(t);
    } finally {
      await t.context.close();
      assert.deepEqual(t.errors, []);
    }
  }
}
