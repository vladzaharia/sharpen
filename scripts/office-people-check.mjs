import assert from "node:assert/strict";
import {
  assertStyleOrder,
  avatarHash,
  fixtureMedia,
} from "./browser-media.mjs";
import { playersFixture } from "./office-fixture.mjs";
import { officeRead } from "./office-home-fixture.mjs";
import { openStaffActions, refreshOffice } from "./office-navigation.mjs";
import { administrator } from "./staff-fixture.mjs";

const guildId = "100000000000000002";
const manager = {
  administrator: false,
  manager: true,
  operator: false,
  scheduler: false,
};
const clubs = [
  {
    id: "5c4533ae-612f-4a56-9e89-249a55dac16c",
    name: "Ice Owls",
    logo_emoji_id: "100000000000000007",
  },
  {
    id: "5c4533ae-612f-4a56-9e89-249a55dac16d",
    name: "Ice Dogs",
    logo_emoji_id: null,
  },
];

function member(i, operator) {
  const name =
    [
      "Alex Skater",
      "Bo Lewis",
      "Cameron",
      "Dee Martin",
      "Grace Liu",
      "Jo Park",
      "Kim Lee",
      "Lu Chen",
      "María-José Gunnarsson-Schönberger García",
    ][i] ?? `Taylor ${i}`;
  const team = clubs[i % 2];
  return {
    discord_id: String(100000000000000101n + BigInt(i)),
    discord_name: name.split(" ")[0],
    name,
    avatar: i === 0 ? avatarHash : null,
    person: {
      id: `431ea52a-0001-4000-8000-0000000${String(i).padStart(5, "0")}`,
      name,
      number: i === 2 ? "" : String(i === 1 ? "00" : i % 100),
      team_id: team.id,
      team_override: "",
    },
    team,
    team_name: team.name,
    registered_at: i === 2 ? null : Date.UTC(2030, 0, 1, 2),
    preferred_hollow: operator ? "fire-5_8" : null,
    current_hollow: null,
    used_hollows: [],
    history: [],
    reservations: [],
    codes: [],
  };
}

/** Home links to the same server-side subset the directory pages and searches. */
export async function checkOfficePeople(browser, origin, fixture, output) {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
    timezoneId: "Europe/Stockholm",
  });
  const page = await context.newPage();
  const failures = [];
  const writes = [];
  const requests = [];
  let live = administrator;
  let error;
  let empty = false;
  let hold;
  let sync;
  let progress;
  let denyWrite = false;
  page.on("pageerror", (e) => failures.push(e.message));
  await fixtureMedia(page);
  await page.route(`${origin}/api/**`, async (route) => {
    const req = route.request();
    const { pathname, searchParams: params } = new URL(req.url());
    const json = (payload) => route.fulfill({ json: payload });
    const common = {
      timeZone: "America/Los_Angeles",
      csrf: "fixture-csrf",
      guildId,
      enabledModules: fixture.enabledModules,
      hollows: fixture.hollows,
      teams: clubs,
      ...live,
    };
    if (pathname === "/api/profile-action" && req.method() === "POST" && sync) {
      writes.push(req.postDataJSON());
      await sync.promise;
      if (denyWrite) {
        live = manager;
        return route.fulfill({
          status: 403,
          json: { error: "Operator access required." },
        });
      }
      return json({ saved: true });
    }
    if (req.method() === "GET") {
      // This staff server is known. Only a mistaken trip to My profile
      // would look up member servers while opening someone from People.
      if (pathname === "/api/servers")
        return json({
          servers: [{ id: guildId, name: "Ice Owls", ...administrator }],
        });
      if (pathname === "/api/profile") {
        if (!params.has("id"))
          return json({
            ...common,
            settings: true,
            player: true,
            gameday: false,
            profile: member(14, live.operator),
          });
        const profile = member(0, live.operator);
        if (
          params.get("id") === profile.discord_id &&
          params.get("guild") === guildId
        )
          return json({ ...common, profile, events: [] });
      }
      if (pathname === "/api/apps") return json({ apps: [] });
      // The open person's place in the teams; this person is on none of them.
      if (pathname === "/api/team/players")
        return json({ ...playersFixture, players: [] });
      if (pathname === "/api/setup") return json({ offered: false });
      // What This week reads before the walk leaves it.
      if (pathname === "/api/team/overview-games")
        return json({ teams: [], games: [], likely: [] });
      if (pathname === "/api/team/league")
        return json({ csrf: "", teams: [], held: [], features: {} });
      if (pathname === "/api/dashboard") return json(fixture);
      if (
        pathname === "/api/settings" &&
        !params.has("home") &&
        !params.has("sync")
      )
        return json({ scope: "manager", paused: false });
      if (pathname === "/api/tours")
        return json({ available: [], progress: {} });
      if (pathname === "/api/settings") {
        const read = officeRead(params, fixture, fixture.enabledModules, live);
        if (read)
          return json(params.has("home") ? { ...read, registered: 102 } : read);
      }
      if (pathname === "/api/profiles" && params.get("guild") === guildId) {
        requests.push(params);
        if (error)
          return route.fulfill({
            status: error,
            json: { error: "Directory unavailable." },
          });
        const q = (params.get("q") || "").toLowerCase();
        const offset = Number(params.get("offset") || 0);
        const list = Array.from({ length: empty ? 0 : 103 }, (_, i) =>
          member(i, live.operator),
        ).filter(
          (r) =>
            (!params.has("registered") ||
              (params.get("registered") === "1" && r.registered_at)) &&
            [r.person.name, r.person.number, r.team_name]
              .join(" ")
              .toLowerCase()
              .includes(q),
        );
        if (hold) await hold.promise;
        return json({
          ...common,
          profiles: list.slice(offset, offset + 100),
          total: list.length,
          sync: live.operator ? progress : null,
        });
      }
    }
    // The list of places asks for the teams; this check has none to name.
    if (["/api/team/overview", "/api/team/suspensions"].includes(pathname))
      return route.fulfill({ status: 403, json: { error: "Denied." } });
    failures.push(`Unexpected ${req.method()} ${pathname}`);
    return route.fulfill({ status: 403, json: { error: "Denied." } });
  });
  const direct = `${origin}/profiles?guild=${guildId}&registered=1`;
  const main = page.getByRole("main");
  const rows = main.getByRole("table", { name: "People" });
  const search = main.getByRole("searchbox");
  const button = (name) => main.getByRole("button", { name, exact: true });
  const count = main.locator(".ui-band__fact");
  const screenshot = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      name,
    );
    await page.screenshot({ path: `${output}/people-${name}.png` });
  };
  const refresh = () => refreshOffice(page);
  const choice = (name) => main.getByRole("radio", { name, exact: true });
  // Member sync is the one entry of the page's More menu.
  const action = page.getByRole("menuitem", { name: /^Sync members/ });
  const openSync = async () => {
    await button("More").click();
    await action.waitFor();
  };
  const closeSync = async () => {
    await page.keyboard.press("Escape");
    await action.waitFor({ state: "hidden" });
  };
  try {
    // The server's totals stand on Reports.
    await page.goto(`${origin}/sessions?guild=${guildId}&view=reports`);
    const registered = main.getByRole("link", {
      name: "Players registered",
      exact: true,
    });
    await main
      .getByRole("listitem")
      .filter({
        has: page.getByRole("link", {
          name: "Players registered",
          exact: true,
        }),
      })
      .getByText("102", { exact: true })
      .waitFor();
    await registered.tap();
    await rows.waitFor();
    assert.ok(await choice("Registered").isChecked());
    assert.equal(await count.textContent(), "102");
    assert.equal(await rows.getByRole("link").count(), 100);
    assert.equal(await rows.getByText("Cameron").count(), 0);
    assert.equal(requests.at(-1).get("registered"), "1");
    await screenshot("registered");
    await search.fill("ice");
    await page.waitForURL((url) => url.searchParams.get("q") === "ice");
    const more = main.getByRole("button", { name: "Load more", exact: true });
    await more.click();
    // The first page stays and the next one follows it.
    await rows.getByRole("link").nth(101).waitFor();
    assert.equal(await rows.getByRole("link").count(), 102);
    assert.equal(await more.count(), 0);
    for (const [key, value] of Object.entries({
      registered: "1",
      offset: "100",
      q: "ice",
    })) {
      assert.equal(new URL(page.url()).searchParams.get(key), value);
      assert.equal(requests.at(-1).get(key), value);
    }
    await screenshot("next");
    await choice("All").check();
    await more.waitFor();
    await rows.getByRole("link").nth(99).waitFor();
    assert.equal(await rows.getByRole("link").count(), 100);
    assert.equal(await count.textContent(), "103");
    for (const key of ["registered", "offset"])
      assert.equal(new URL(page.url()).searchParams.has(key), false);
    assert.equal(await search.inputValue(), "ice");
    await rows.getByText("Unregistered").waitFor();
    await rows
      .getByText("#0", { exact: true })
      .first()
      .waitFor({ state: "attached" });
    await rows.getByText("00", { exact: true }).first().waitFor();
    await screenshot("all");
    await assertStyleOrder(page, "screens");
    for (const [width, height] of [
      [820, 1180],
      [1440, 900],
      [720, 360],
      [320, 568],
    ]) {
      await page.setViewportSize({ width, height });
      await screenshot(String(width));
    }
    await page.evaluate(
      () => (document.documentElement.style.fontSize = "200%"),
    );
    await screenshot("200");
    await page.evaluate(() =>
      document.documentElement.style.removeProperty("font-size"),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${direct}&offset=100`);
    await rows.getByRole("link").nth(101).waitFor();
    hold = Promise.withResolvers();
    await Promise.all([
      page.waitForRequest(
        (req) => new URL(req.url()).searchParams.get("q") === "Nobody",
      ),
      search.fill("Nobody"),
    ]);
    assert.equal(await rows.count(), 0);
    assert.equal(await count.count(), 0);
    await openSync();
    assert.equal(await action.getAttribute("aria-disabled"), "true");
    await closeSync();
    assert.equal(new URL(page.url()).searchParams.has("offset"), false);
    hold.resolve();
    hold = undefined;
    await main.getByText("No matching profiles", { exact: true }).waitFor();
    await screenshot("none");
    await button("Clear search").click();
    await rows.waitFor();
    assert.ok(await choice("Registered").isChecked());
    assert.equal(await search.inputValue(), "");
    sync = Promise.withResolvers();
    await openSync();
    await Promise.all([
      page.waitForRequest(`${origin}/api/profile-action**`),
      action.click(),
    ]);
    await openSync();
    await action.and(page.locator('[aria-disabled="true"]')).waitFor();
    await closeSync();
    progress = { count: 1, completedAt: null, error: null };
    sync.resolve();
    await page.getByText("Syncing members.").waitFor();
    assert.deepEqual(
      writes.map((w) => w.action),
      ["sync-members"],
    );
    await main
      .getByRole("status")
      .filter({ hasText: /^\s*Syncing members$/ })
      .waitFor();
    progress = {
      count: 1,
      completedAt: null,
      error: "Discord member sync failed.",
    };
    await refresh();
    await main.getByText(progress.error).waitFor();
    await openSync();
    assert.equal(await action.getAttribute("aria-disabled"), null);
    denyWrite = true;
    await action.click();
    await page.getByText("Operator access required.").waitFor();
    await page.setViewportSize({ width: 1440, height: 900 });
    await rows
      .getByRole("columnheader", { name: "Registered", exact: true })
      .waitFor();
    await rows.getByText("Dec 31, 2029", { exact: true }).first().waitFor();
    assert.equal(await rows.locator(".hollow-value").count(), 0);
    assert.equal(await button("More").count(), 0);
    assert.equal(await button("Sync members").count(), 0);
    for (const toast of await page
      .getByRole("button", { name: "Different people", exact: true })
      .all())
      await toast.click();
    await screenshot("manager");
    await search.fill("Alex");
    await page.waitForURL((url) => url.searchParams.get("q") === "Alex");
    const profile = rows.getByRole("link", { name: /Alex Skater/ });
    await profile.focus();
    assert.equal(await count.textContent(), "1");
    assert.ok(
      await profile.evaluate((link) => link === document.activeElement),
    );
    await page.keyboard.press("Enter");
    // Beside the list, which stays where it was.
    await page
      .getByRole("heading", { name: "Alex Skater", exact: true })
      .waitFor();
    assert.equal(
      new URL(page.url()).searchParams.get("player"),
      member(0, false).discord_id,
    );
    assert.deepEqual(failures, []);
    await page.goBack();
    await rows.waitFor();
    assert.equal(await search.inputValue(), "Alex");
    assert.ok(await choice("Registered").isChecked());
    for (const status of [400, 403]) {
      error = status;
      await refresh();
      await main.getByText("Directory unavailable.").waitFor();
      assert.equal(await rows.count(), 0);
      assert.equal(await count.count(), 0);
      error = undefined;
      await button("Try again").click();
      await rows.waitFor();
    }
    empty = true;
    live = { ...manager, manager: false, operator: true };
    await page.goto(direct);
    await main.getByText("No registered profiles", { exact: true }).waitFor();
    await button("Show all").click();
    await main.getByText("No members yet", { exact: true }).waitFor();
    await button("Sync members").waitFor();
    empty = false;
    await refresh();
    await rows.locator(".hollow-value").first().waitFor();
    // An address past the end shows what there is and offers no more.
    await page.goto(`${direct}&offset=900`);
    await rows.waitFor();
    assert.equal(await button("Load more").count(), 0);

    // An administrator's view of a person has nothing about how they sign in.
    live = administrator;
    await page.goto(
      `${origin}/profile?guild=${guildId}&id=${member(0, false).discord_id}`,
    );
    await page
      .getByRole("heading", { name: "Alex Skater", exact: true })
      .waitFor();
    await page.waitForLoadState("networkidle");
    assert.equal(
      await page.getByRole("heading", { name: "Sign-in methods" }).count(),
      0,
    );
    live = { ...manager, manager: false, operator: true };
    await page.goto(direct);
    await rows.waitFor();
    assert.deepEqual(failures, []);

    // A delayed search must not replace the menu the user just opened.
    await page.clock.install({ time: new Date("2030-01-02T00:00:00Z") });
    await page.clock.pauseAt(new Date("2030-01-02T00:01:00Z"));
    await search.fill("Alex");
    const menu = await openStaffActions(page);
    await page.clock.runFor(300);
    assert.ok(await menu.isVisible());
    assert.equal(new URL(page.url()).searchParams.has("q"), false);
    await page.clock.resume();
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await page.waitForURL((url) => url.searchParams.get("q") === "Alex");
    await rows.getByRole("link", { name: /Alex Skater/ }).waitFor();
    assert.equal(await search.inputValue(), "Alex");
    assert.deepEqual(failures, []);
  } finally {
    hold?.resolve();
    sync?.resolve();
    await context.close();
  }
}
