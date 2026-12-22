import assert from "node:assert/strict";
import {
  assertStyleOrder,
  avatarHash,
  fixtureMedia,
} from "./browser-media.mjs";
import { officeRead } from "./office-home-fixture.mjs";
import { openStaffActions } from "./office-navigation.mjs";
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
  // The person's sign-in methods: signed in, not signed in, or never signed in.
  let account = "signed-in";
  const signOuts = [];
  const accountReads = [];
  let signOutGate = Promise.resolve();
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
    if (
      pathname === "/api/people/account/sign-out" &&
      req.method() === "POST" &&
      params.get("guild") === guildId
    ) {
      signOuts.push(req.postDataJSON());
      await signOutGate;
      account = "signed-out";
      return json({ signedOut: true });
    }
    if (req.method() === "GET") {
      if (pathname === "/api/people/account") {
        accountReads.push(params);
        return json({
          csrf: "fixture-csrf",
          account:
            account === "none"
              ? null
              : {
                  discordId: params.get("id"),
                  name: "alex",
                  methods: [
                    {
                      id: "discord",
                      label: "Discord",
                      identity: "alex",
                      removable: false,
                    },
                    { id: "email", label: "Email", removable: true },
                  ],
                  signedIn: account === "signed-in",
                },
        });
      }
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
      if (pathname === "/api/setup") return json({ offered: false });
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
    failures.push(`Unexpected ${req.method()} ${pathname}`);
    return route.fulfill({ status: 403, json: { error: "Denied." } });
  });
  const direct = `${origin}/profiles?guild=${guildId}&registered=1`;
  const main = page.getByRole("main");
  const rows = main.getByRole("list", { name: "People" });
  const search = main.getByRole("searchbox");
  const button = (name) => main.getByRole("button", { name, exact: true });
  const count = main.locator(".roster-count");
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
  const refresh = async () => {
    const menu = await openStaffActions(page);
    await menu.getByRole("button", { name: "Refresh" }).click();
    await menu.waitFor({ state: "hidden" });
  };
  try {
    await page.goto(`${origin}/dashboard?guild=${guildId}`);
    await main.getByRole("link", { name: /102 Registered profiles/ }).tap();
    await rows.waitFor();
    assert.equal(
      await button("Registered").getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(await count.textContent(), "102");
    assert.equal(await rows.getByRole("link").count(), 100);
    assert.equal(await rows.getByText("Cameron").count(), 0);
    assert.equal(requests.at(-1).get("registered"), "1");
    await screenshot("registered");
    await search.fill("ice");
    await page.waitForURL((url) => url.searchParams.get("q") === "ice");
    await main.getByRole("link", { name: "Next", exact: true }).click();
    await main.getByText("101–102 of 102").waitFor();
    for (const [key, value] of Object.entries({
      registered: "1",
      offset: "100",
      q: "ice",
    })) {
      assert.equal(new URL(page.url()).searchParams.get(key), value);
      assert.equal(requests.at(-1).get(key), value);
    }
    await screenshot("next");
    await main.getByRole("link", { name: "Previous", exact: true }).click();
    await main.getByText("1–100 of 102").waitFor();
    await main.getByRole("link", { name: "Next", exact: true }).click();
    await main.getByText("101–102 of 102").waitFor();
    await button("All").click();
    await main.getByText("1–100 of 103").waitFor();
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
    await assertStyleOrder(page, "office-roster");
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
    await main.getByText("101–102 of 102").waitFor();
    hold = Promise.withResolvers();
    await Promise.all([
      page.waitForRequest(
        (req) => new URL(req.url()).searchParams.get("q") === "Nobody",
      ),
      search.fill("Nobody"),
    ]);
    assert.equal(await rows.count(), 0);
    assert.equal(await count.textContent(), "");
    assert.ok(await button("Sync members").isDisabled());
    assert.equal(new URL(page.url()).searchParams.has("offset"), false);
    hold.resolve();
    hold = undefined;
    await main.getByText("No matching profiles.").waitFor();
    await screenshot("none");
    await button("Clear search").click();
    await rows.waitFor();
    assert.equal(
      await button("Registered").getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(await search.inputValue(), "");
    sync = Promise.withResolvers();
    const action = button("Sync members");
    await Promise.all([
      page.waitForRequest(`${origin}/api/profile-action**`),
      action.click(),
    ]);
    await action.and(page.locator(":disabled")).waitFor();
    progress = { count: 1, completedAt: null, error: null };
    sync.resolve();
    await page.getByText("Syncing members.").waitFor();
    assert.deepEqual(
      writes.map((w) => w.action),
      ["sync-members"],
    );
    await action.and(page.locator('[aria-busy="true"]')).waitFor();
    progress = {
      count: 1,
      completedAt: null,
      error: "Discord member sync failed.",
    };
    await refresh();
    await main.getByText(progress.error).waitFor();
    assert.ok(await action.isEnabled());
    denyWrite = true;
    await action.click();
    await page.getByText("Operator access required.").waitFor();
    await page.setViewportSize({ width: 1440, height: 900 });
    await rows.getByText("Registered Dec 31, 2029").first().waitFor();
    assert.equal(await rows.locator(".hollow-value").count(), 0);
    assert.equal(await action.count(), 0);
    for (const toast of await page
      .getByRole("button", { name: "Dismiss", exact: true })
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
    await main
      .getByRole("heading", { name: "Alex Skater", exact: true })
      .waitFor();
    assert.equal(
      new URL(page.url()).searchParams.get("id"),
      member(0, false).discord_id,
    );
    assert.deepEqual(failures, []);
    await page.goBack();
    await rows.waitFor();
    assert.equal(await search.inputValue(), "Alex");
    assert.equal(
      await button("Registered").getAttribute("aria-pressed"),
      "true",
    );
    for (const status of [400, 403]) {
      error = status;
      await refresh();
      await main.getByText("Directory unavailable.").waitFor();
      assert.equal(await rows.count(), 0);
      assert.equal(await count.textContent(), "");
      error = undefined;
      await button("Try again").click();
      await rows.waitFor();
    }
    empty = true;
    live = { ...manager, manager: false, operator: true };
    await page.goto(direct);
    await main.getByText("No registered profiles.").waitFor();
    await button("Show all").click();
    await main.getByText("No members yet.").waitFor();
    await action.waitFor();
    empty = false;
    await refresh();
    await rows.locator(".hollow-value").first().waitFor();
    await page.goto(`${direct}&offset=900`);
    await main.getByRole("link", { name: "First page" }).click();
    await rows.waitFor();
    assert.equal(new URL(page.url()).searchParams.has("offset"), false);

    // An administrator sees how a person signs in and can sign them out.
    const alex = member(0, false).discord_id;
    const person = `${origin}/profile?guild=${guildId}&id=${alex}`;
    const section = main.locator("section.staff-section", {
      has: page.getByRole("heading", { name: "Sign-in methods", exact: true }),
    });
    const signOut = section.getByRole("button", {
      name: "Sign out everywhere",
      exact: true,
    });
    const dialog = page.getByRole("dialog", {
      name: "Sign Alex Skater out everywhere?",
    });
    live = administrator;
    for (const [width, height] of [
      [390, 844],
      [820, 1180],
      [1440, 900],
    ]) {
      account = "signed-in";
      signOuts.length = 0;
      await page.setViewportSize({ width, height });
      await page.goto(person);
      await section.waitFor();
      await section.getByText("Discord", { exact: true }).waitFor();
      await section.getByText("alex", { exact: true }).waitFor();
      // The email method shows by name only, and an administrator cannot remove it.
      await section.getByText("Email", { exact: true }).waitFor();
      assert.equal(await section.locator("dl > div").count(), 2);
      assert.equal(await section.getByText("@").count(), 0);
      assert.equal(
        await section.getByRole("button", { name: "Remove" }).count(),
        0,
      );
      assert.equal(await section.locator(".badge, svg").count(), 0);
      assert.ok(await signOut.isEnabled());
      assert.equal(
        await signOut.evaluate((el) => getComputedStyle(el).cursor),
        "pointer",
      );
      const edit = main.getByRole("button", { name: "Edit profile" });
      assert.equal(
        (await signOut.boundingBox()).height,
        (await edit.boundingBox()).height,
      );
      // The button shares the heading's row when the column has room, and otherwise wraps below it.
      const [heading, button, rowBox, methods] = await Promise.all([
        section.getByRole("heading").boundingBox(),
        signOut.boundingBox(),
        section.locator(".preference-heading").boundingBox(),
        section.locator("dl").boundingBox(),
      ]);
      const sameRow =
        Math.abs(
          heading.y + heading.height / 2 - (button.y + button.height / 2),
        ) < 4;
      if (width === 1440) assert.ok(sameRow, "the button shares the row");
      assert.ok(
        sameRow
          ? button.x >= heading.x + heading.width
          : button.y >= heading.y + heading.height,
        "the button does not cover the heading",
      );
      assert.ok(button.x + button.width <= rowBox.x + rowBox.width + 1);
      // Wrapped or not, the methods keep the same gap below the row as the other sections.
      const gap = await section.evaluate((el) =>
        Number.parseFloat(getComputedStyle(el).rowGap),
      );
      assert.ok(Math.abs(methods.y - (rowBox.y + rowBox.height) - gap) < 1);
      await screenshot(`sign-in-${width}`);
      await signOut.click();
      await dialog.waitFor();
      await dialog
        .getByText("They'll need to sign in again on every device.")
        .waitFor();
      await screenshot(`sign-in-${width}-confirm`);
      const buttons = await dialog.getByRole("button").allTextContents();
      assert.deepEqual(buttons.slice(-2), ["Cancel", "Sign out everywhere"]);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.deepEqual(signOuts, []);
      await signOut.click();
      const confirmButton = dialog.getByRole("button", {
        name: "Sign out everywhere",
        exact: true,
      });
      let release = () => undefined;
      signOutGate = new Promise((resolve) => {
        release = resolve;
      });
      await confirmButton.click();
      // While the request is in flight both buttons are disabled and a second click sends nothing.
      await confirmButton.and(page.locator(":disabled")).waitFor();
      await dialog
        .getByRole("button", { name: "Cancel" })
        .and(page.locator(":disabled"))
        .waitFor();
      await confirmButton.click({ force: true });
      assert.equal(signOuts.length, 1);
      release();
      await page.getByText("Alex Skater is signed out everywhere.").waitFor();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(signOuts.length, 1);
      assert.equal(signOuts[0].id, alex);
      assert.equal(typeof signOuts[0].requestId, "string");
      await signOut.and(page.locator(":disabled")).waitFor();
      assert.equal(await signOut.textContent(), "Sign out everywhere");
      await screenshot(`sign-in-${width}-done`);
      for (const toast of await page
        .getByRole("button", { name: "Dismiss", exact: true })
        .all())
        await toast.click();
    }
    // Someone who never signed in has no section.
    account = "none";
    const answered = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/people/account",
      { timeout: 10_000 },
    );
    await page.goto(person);
    await main
      .getByRole("heading", { name: "Alex Skater", exact: true })
      .waitFor();
    await answered;
    await page.waitForLoadState("networkidle");
    assert.equal(await section.count(), 0);
    // A manager who is not an administrator never asks.
    const reads = accountReads.length;
    live = manager;
    await page.goto(person);
    await main
      .getByRole("heading", { name: "Alex Skater", exact: true })
      .waitFor();
    assert.equal(accountReads.length, reads);
    assert.equal(await section.count(), 0);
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
