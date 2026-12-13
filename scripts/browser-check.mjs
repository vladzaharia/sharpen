import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";
import { APP_NAMES } from "../src/core/app-names.ts";
import { cleanServerName } from "../src/server-name.ts";
import { signedInPage, signInPage } from "../src/web-routes.ts";
import {
  assertAppHeader,
  assertLayerFits,
  assertToastClear,
  fixtureMedia,
  headerTeam,
  serverIcon,
} from "./browser-media.mjs";
import { checkActivity } from "./check-activity.mjs";
import {
  assertTapTargets,
  moreSheet,
  officeBar,
  officeLink,
  openMore,
} from "./office-navigation.mjs";
import { administrator, staffProfile } from "./staff-fixture.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-review";
const fixture = JSON.parse(
  await fs.readFile(
    new URL("../test/fixtures/dashboard.json", import.meta.url),
    "utf8",
  ),
);
const settingsFixture = JSON.parse(
  await fs.readFile(
    new URL("../test/fixtures/settings.json", import.meta.url),
    "utf8",
  ),
);
fixture.panels ??= [];
fixture.equipment ??= {
  id: "fixture-pool",
  epoch: 0,
  members: ["100000000000000009"],
  shared: false,
  exclusive: false,
};
fixture.sessions.push({
  ...fixture.sessions[0],
  id: "100000000000000083",
  description: "Tuesday game",
  cancelled: false,
  startsAt: Math.floor(Date.now() / 1000) - 7200,
  reservations: fixture.sessions[0].reservations.slice(0, 1),
});
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  for (const [name, width, height] of [
    ["phone", 390, 844],
    ["tablet", 768, 1024],
    ["desktop", 1440, 1000],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      reducedMotion: "reduce",
      hasTouch: width <= 850,
    });
    const page = await context.newPage();
    await fixtureMedia(page);
    const writes = [];
    const writeWaiters = [];
    // Resolves with the write the trigger causes, once the route handler has recorded it.
    const written = async (trigger) => {
      const landed = new Promise((resolve) => writeWaiters.push(resolve));
      await trigger();
      return landed;
    };
    page.on("pageerror", (error) => failures.push(error.message));
    await page.route(`${origin}/api/apps`, (route) =>
      route.fulfill({
        json: {
          apps: ["player", "dashboard"].map((id) => ({
            id,
            name: APP_NAMES[id],
            route: id === "player" ? "/apps/player" : "/dashboard",
            embedded: "browser",
            servers: ["100000000000000002", "100000000000000009"].map(
              (guildId, i) => ({
                guildId,
                name: i === 0 ? "North Shore" : "Harbor Hockey",
                icon: i === 0 ? null : serverIcon,
                context: "",
                teams: [headerTeam],
                today: false,
              }),
            ),
          })),
        },
      }),
    );
    await page.route(`${origin}/api/servers`, (route) =>
      route.fulfill({
        json: {
          servers: [
            { id: "100000000000000002", name: "North Shore", ...administrator },
            {
              id: "100000000000000009",
              name: "Harbor Hockey",
              ...administrator,
              icon: serverIcon,
            },
          ],
        },
      }),
    );
    let equipment = { ...fixture.equipment, epoch: 3 };
    const hollows = structuredClone(fixture.hollows);
    const requests = structuredClone(fixture.requests);
    const sessions = structuredClone(fixture.sessions);
    const failedPost = sessions.find(
      (item) => item.description === "Friday skills class",
    );
    Object.assign(failedPost, {
      deliveryError: "No permission to post.",
      deliveryActive: 0,
    });
    let holdUsage = true;
    const ring = hollows.find((h) => h.id === "radius-5_8");
    let holdAdjustment = true;
    let enabledModules = [...fixture.enabledModules];
    let sessionRunning = true;
    await page.route(`${origin}/api/dashboard**`, (route) =>
      route.fulfill({
        json: {
          ...fixture,
          equipment,
          hollows,
          requests,
          sessions,
          enabledModules,
        },
      }),
    );
    // The menu reads whether Teams is on from the team overview.
    await page.route(`${origin}/api/team/overview**`, (route) =>
      enabledModules.includes("team")
        ? route.fulfill({
            json: {
              manager: true,
              players: true,
              games: true,
              // A team linked to a league source that offers a schedule: the menu shows League.
              league: true,
              teams: [
                { id: "t1", name: "Ice Owls", rank: "1" },
                { id: "t2", name: "Night Owls", rank: "2" },
                { id: "t3", name: "Snow Owls", rank: "3" },
              ],
              likelySuspensions: 3,
            },
          })
        : route.fulfill({
            status: 400,
            json: { error: "Teams are off." },
          }),
    );
    // Pacific time, with a known 45 minutes to go in the single-game case.
    const overviewGame = (id, teamId, opponent, date, time, extra = {}) => ({
      id,
      teamId,
      startsAt: Date.parse(`${date}T${time}:00-08:00`) / 1000,
      date,
      time,
      opponent,
      rink: "Kirkland · Rink 2",
      lockerRoom: "3",
      jersey: "dark",
      kind: "game",
      counts: { in: 12, maybe: 1, out: 3, noReply: 4 },
      lineup: null,
      postFailed: false,
      ...extra,
    });
    const overviewTeams = [
      { id: "t1", name: "Ice Owls", logo: null },
      { id: "t2", name: "Night Owls", logo: null },
    ];
    let overviewGames = {
      today: "2030-01-01",
      teams: overviewTeams,
      games: [overviewGame("g1", "t1", "Northshore", "2030-01-07", "21:30")],
    };
    await page.route(`${origin}/api/team/overview-games**`, (route) =>
      route.fulfill({ json: overviewGames }),
    );
    // Settings and the menu read the modules from /api/settings; the switch posts there too.
    const act = async (route) => {
      if (new URL(route.request().url()).searchParams.has("sync"))
        return route.fulfill({
          json: [
            {
              id: "1",
              name: "Ice Owls",
              task: "Roster",
              attempts: [
                { id: "2", at: 1893571200000, outcome: "Updated" },
                {
                  id: "1",
                  at: 1893567600000,
                  outcome: "Retrying",
                  reason: "Missing or unrecognized player position",
                },
              ],
            },
            {
              id: "2",
              name: "Harbor Ice",
              task: "Drop in",
              attempts: [{ id: "3", at: 1893571200000, outcome: "Failed" }],
            },
          ],
        });
      if (route.request().method() === "GET") {
        await route.fulfill({
          json: { ...settingsFixture, equipment, enabledModules },
        });
        return;
      }
      const payload = route.request().postDataJSON();
      writes.push(payload);
      for (const resolve of writeWaiters.splice(0)) resolve(payload);
      if (payload.action === "post-repost") {
        Object.assign(failedPost, { deliveryActive: 1, deliveryAttempts: 2 });
        return route.fulfill({
          status: 400,
          json: { error: "This announcement is still retrying." },
        });
      }
      if (payload.action === "usage") {
        if (holdUsage) {
          holdUsage = false;
          return route.fulfill({
            status: 503,
            json: { error: "Usage is still saving." },
          });
        }
        const selected = hollows.find((item) => item.id === payload.hollow);
        selected.cycles_used += 2 * payload.cyclesPerBlade * payload.uses;
      }
      if (payload.action === "request-resolve") {
        const index = requests.findIndex(
          (request) =>
            request.user_id === payload.userId &&
            request.hollow_id === payload.hollow,
        );
        assert.notEqual(index, -1);
        requests.splice(index, 1);
      }
      if (payload.action === "ring-remaining") {
        if (payload.generation !== ring.generation)
          return route.fulfill({
            status: 400,
            json: { error: "This ring was replaced.", field: "generation" },
          });
        if (holdAdjustment) {
          holdAdjustment = false;
          return route.fulfill({
            status: 503,
            json: {
              error: "The ring change is still saving. Refresh in a moment.",
            },
          });
        }
        ring.cycles_used = ring.cycle_capacity - payload.remaining;
      }
      // The first Sharpening turn-off meets a session in progress.
      if (
        payload.action === "module-state" &&
        payload.module === "sharpening" &&
        !payload.on &&
        sessionRunning
      ) {
        sessionRunning = false;
        await route.fulfill({
          status: 400,
          json: { error: "A session is in progress. Turn off after it ends." },
        });
        return;
      }
      if (payload.action === "module-state")
        enabledModules = payload.on
          ? [...new Set([...enabledModules, payload.module])]
          : enabledModules.filter((id) => id !== payload.module);
      if (payload.action === "equipment-pool")
        equipment =
          payload.sourceGuildId === "own"
            ? {
                ...equipment,
                shared: false,
                exclusive: true,
                members: ["100000000000000009"],
              }
            : {
                ...equipment,
                shared: true,
                members: ["100000000000000002", "100000000000000009"],
              };
      await route.fulfill({ json: { saved: true } });
    };
    await page.route(`${origin}/api/action**`, act);
    await page.route(`${origin}/api/settings**`, act);
    await page.route(`${origin}/api/profile?*`, (route) =>
      staffProfile(route, enabledModules),
    );
    await page.route(`${origin}/api/setup**`, (route) =>
      route.fulfill({ json: { offered: false } }),
    );
    await page.route(`${origin}/api/tours**`, (route) =>
      route.fulfill({ json: { available: [], progress: {} } }),
    );
    await page.goto(`${origin}/dashboard`);
    await page
      .getByRole("heading", { name: "Overview", exact: true })
      .waitFor()
      .catch(async (error) => {
        console.error(await page.locator("body").textContent());
        throw error;
      });
    await page.locator(".metric").nth(2).waitFor();
    await assertAppHeader(page, { name: "North Shore" });
    assert.deepEqual(await page.locator(".metric dt").allTextContents(), [
      "Teams",
      "Sharpening",
      "Ice times",
    ]);
    await page
      .locator(".metric")
      .getByText(/reservations?/)
      .waitFor();
    await page
      .getByText(/hollow requests?/)
      .first()
      .waitFor();
    // Overview follows the date: next game, game today (two teams) and no game.
    if (enabledModules.includes("team")) {
      const phoneTablet = name === "tablet";
      if (phoneTablet) await page.setViewportSize({ width: 820, height: 1024 });
      await page.clock.setFixedTime(new Date("2030-01-01T20:45:00-08:00"));
      const days = [
        [
          "next",
          overviewGames,
          async () => {
            await page
              .getByRole("heading", { name: "Ice Owls vs Northshore" })
              .waitFor();
            await page.getByText("In 6 days").waitFor();
            await page.getByRole("img", { name: "9:30 PM" }).waitFor();
            assert.equal(await page.locator(".sport-dial").count(), 0);
          },
        ],
        [
          "today",
          {
            ...overviewGames,
            games: [
              overviewGame("g1", "t1", "Northshore", "2030-01-01", "21:30"),
              overviewGame("g2", "t2", "Wolves", "2030-01-01", "22:15", {
                lineup: "published",
                postFailed: true,
              }),
              overviewGame("g3", "t2", "Titans", "2030-01-01", "23:30"),
            ],
          },
          async () => {
            await page
              .locator("strong", { hasText: "Night Owls vs Wolves" })
              .waitFor();
            await page
              .getByRole("heading", { name: "Ice Owls vs Northshore" })
              .waitFor();
            assert.equal(await page.locator(".overview-list > li").count(), 2);
            await page
              .getByRole("link", { name: /Post failed.+Night Owls vs Wolves/ })
              .waitFor();
            assert.ok(
              await page
                .locator(".overview-list :is(.nr-headcount, .facts-row) > li")
                .evaluateAll(
                  (items) =>
                    items.length > 0 &&
                    items.every(
                      (item) => getComputedStyle(item).display === "flex",
                    ),
                ),
              "Nested totals and facts retain their inline labels",
            );
            // Wide: facts and headcount columns line up from game to game.
            if ((page.viewportSize()?.width ?? 0) >= 1000) {
              for (const column of [".facts-row", ".nr-headcount"]) {
                const lefts = await page
                  .locator(`.overview-list > li ${column}`)
                  .evaluateAll((nodes) =>
                    nodes.map((node) => node.getBoundingClientRect().left),
                  );
                assert.equal(new Set(lefts).size, 1, `${column} ${lefts}`);
              }
            }
          },
        ],
        [
          "single",
          {
            ...overviewGames,
            games: [
              overviewGame("g1", "t1", "Northshore", "2030-01-01", "21:30"),
            ],
          },
          async () => {
            await page.locator(".nr-seg").waitFor();
            await page.getByText("Locker room 3").waitFor();
            await page.getByText("In 45 min").waitFor();
            assert.equal(
              await page.locator(".game-hero .sport-detail").textContent(),
              "In 45 min",
            );
            const open = page.getByRole("link", { name: "Open session" });
            assert.match(
              await open.getAttribute("href"),
              new RegExp(`/events/${fixture.sessions[0].id}`),
            );
            for (const link of await page.locator(".metric a").all()) {
              assert.ok(
                (await link.boundingBox()).height >= 44,
                "full-height module link",
              );
            }
          },
        ],
        [
          "empty",
          { ...overviewGames, games: [] },
          async () => {
            await page.getByText("No game scheduled.").waitFor();
          },
        ],
      ];
      for (const [state, data, assertState] of days) {
        overviewGames = data;
        await page.reload();
        await page
          .getByRole("heading", { name: "Overview", exact: true })
          .waitFor();
        await assertState();
        if (state !== "empty")
          await page
            .getByText("No lineup published", { exact: false })
            .first()
            .waitFor();
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          true,
          `${name}: overview ${state} overflow`,
        );
        await page.screenshot({
          path: `${output}/overview-${state}-${name}.png`,
          fullPage: true,
        });
      }
      await page.clock.setFixedTime(new Date());
      overviewGames = {
        today: "2030-01-01",
        teams: overviewTeams,
        games: [overviewGame("g1", "t1", "Northshore", "2030-01-07", "21:30")],
      };
      await page.reload();
      await page.locator(".metric").nth(1).waitFor();
      if (phoneTablet) await page.setViewportSize({ width: 768, height: 1024 });
    }
    // The brand faces are served by the app itself, never by a third party.
    const faces = await page.evaluate(async () => {
      await document.fonts.ready;
      const loaded = [...document.fonts]
        .filter((face) => face.status === "loaded")
        .map((face) => face.family.replaceAll('"', ""));
      return ["Inter", "Archivo"].map((family) => loaded.includes(family));
    });
    assert.deepEqual(faces, [true, true], `${name}: brand fonts loaded`);
    const more = page.getByRole("button", { name: "More", exact: true });
    const sheet = moreSheet(page);
    const tabBar = officeBar(page);
    const navigation = async (label) => (await officeLink(page, label)).click();
    async function screenshot(label, fullPage = false) {
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `${name}: ${label} overflow`,
      );
      await page.screenshot({
        path: `${output}/${name}-${label}.png`,
        fullPage,
      });
    }
    const teamControl = page.getByRole("combobox", {
      name: "Team",
      exact: true,
    });
    await teamControl.waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Menu", exact: true }).count(),
      0,
      `${name}: no Menu button on the dashboard shell`,
    );
    assert.match(await teamControl.textContent(), /All teams/);
    const bar = await tabBar.boundingBox();
    if (width <= 820) {
      assert.equal(bar.x + bar.width, width, "tab bar spans the width");
      assert.equal(bar.y + bar.height, height, "tab bar sits at the bottom");
    } else {
      const header = await page.locator(".app-header").boundingBox();
      assert.ok(
        bar.y >= 0 && bar.y + bar.height <= header.height,
        "every tab sits inside the header",
      );
      for (const next of [1100, 820, width]) {
        await page.setViewportSize({ width: next, height });
        await tabBar.getByRole("link", { name: "Settings" }).waitFor({
          state: next === 820 ? "hidden" : "visible",
        });
        await screenshot(next === 820 ? "tablet-dock" : `header-${next}`);
      }
    }
    const tabs = await tabBar.locator("a,button").all();
    assert.deepEqual(await tabBar.locator("a, button").allTextContents(), [
      "Overview",
      "Games",
      "Sessions",
      ...(width > 820 ? ["Teams", "People", "Settings"] : []),
      "Scan",
      "More",
    ]);
    for (const tab of tabs) {
      const box = await tab.boundingBox();
      assert.ok(box.height >= 44 && box.width >= 44, "tab tap target");
    }
    assert.equal(
      await tabBar.locator("[aria-current='page']").count(),
      1,
      "one current tab",
    );
    assert.equal(
      await page
        .getByRole("link", { name: "Front Office, Switch apps", exact: true })
        .count(),
      1,
    );
    const account = page.getByRole("link", { name: "Account", exact: true });
    const url = new URL(await account.getAttribute("href"), origin);
    assert.equal(url.pathname, "/account");
    assert.equal(url.searchParams.get("guild"), "100000000000000002");
    // Team-aware pages retain the selection when resuming work or opening Overview.
    await teamControl.click();
    for (const team of ["All teams", "Ice Owls", "Night Owls"])
      await page.getByRole("option", { name: team, exact: true }).waitFor();
    await page.getByRole("option", { name: "Night Owls", exact: true }).click();
    await page.waitForURL((url) => url.searchParams.get("team") === "t2");
    await page.getByRole("link", { name: "Front Office, Switch apps" }).click();
    const chooser = page.getByRole("dialog", { name: "Switch apps" });
    await chooser
      .getByRole("link", { name: "Front Office", exact: true })
      .click();
    await chooser.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).searchParams.get("team"), "t2");
    await navigation("Overview");
    await page.waitForURL((url) => url.searchParams.get("team") === "t2");
    await navigation("Sessions");
    await page.waitForURL(
      (url) => url.pathname === "/sessions" && !url.searchParams.has("team"),
    );
    assert.equal(await teamControl.count(), 0, "Sessions is server-wide");
    await navigation("Overview");
    await page.waitForURL((url) => url.pathname === "/dashboard");
    await teamControl.click();
    await page.getByRole("option", { name: "Night Owls", exact: true }).click();
    await page.waitForURL((url) => url.searchParams.get("team") === "t2");
    await teamControl.click();
    await page.getByRole("option", { name: "All teams", exact: true }).click();
    await page.waitForURL((url) => !url.searchParams.has("team"));
    await openMore(page);
    await assertTapTargets(
      sheet.getByRole("navigation", { name: "Resources" }).getByRole("link"),
    );
    if (name === "phone") {
      await page.setViewportSize({ width: 320, height: 568 });
      const privacy = sheet.getByRole("link", { name: "Privacy" });
      await privacy.scrollIntoViewIfNeeded();
      const end = await privacy.boundingBox();
      assert.ok(end.y >= 0 && end.y + end.height <= 569);
      await page.setViewportSize({ width, height });
    }
    await screenshot("menu");
    await page.goBack();
    await sheet.waitFor({ state: "hidden" });
    await more.focus();
    await page.keyboard.press("Enter");
    await sheet.waitFor();
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await page.waitForFunction(
      () => document.activeElement?.textContent === "More",
    );
    await openMore(page);
    await sheet.getByRole("button", { name: "Close", exact: true }).click();
    await sheet.waitFor({ state: "hidden" });
    const serverPicker = page.getByRole("button", {
      name: "Switch server, North Shore",
    });
    await serverPicker.click();
    const servers = page.getByRole("dialog", { name: "Switch server" });
    await servers
      .getByRole("button", { name: "North Shore", pressed: true })
      .waitFor();
    await servers
      .getByRole("button", { name: "Harbor Hockey", exact: true })
      .click();
    await page.waitForURL(
      (url) => url.searchParams.get("guild") === "100000000000000009",
    );
    await page
      .getByRole("heading", { name: "Overview", exact: true })
      .waitFor();
    if (enabledModules.includes("team"))
      assert.match(
        (await page
          .getByRole("link", { name: /likely suspensions/ })
          .getAttribute("href")) ?? "",
        /\/players\?.*status=likely/,
      );
    await page.getByText("Sharpening reports").click();
    const reports = page
      .locator("details")
      .filter({ hasText: "Sharpening reports" });
    for (const [group, label, file] of [
      ["By hollow", "Usage by hollow", "sharpen-hollows.csv"],
      ["By person", "Reservations by person", "sharpen-people.csv"],
    ]) {
      await reports.getByRole("button", { name: group }).click();
      await reports.getByRole("region", { name: label }).waitFor();
      assert.equal(await reports.locator("table").count(), 1);
      if (group === "By person")
        await assertTapTargets(reports.getByRole("link"));
      const pending = page.waitForEvent("download");
      await reports.getByRole("button", { name: "Export CSV" }).click();
      const csv = await pending;
      assert.equal(csv.suggestedFilename(), file);
      const contents = await fs.readFile(await csv.path(), "utf8");
      assert.ok(
        contents.startsWith(
          group === "By hollow"
            ? '"Hollow","Reserved"'
            : '"Person","Discord ID"',
        ),
      );
      await reports.screenshot({ path: `${output}/${name}-${file}.png` });
    }
    await page.getByText("Sharpening reports").click();
    await screenshot("overview");

    await navigation("Sync history");
    await page.getByRole("heading", { name: "Sync history" }).waitFor();
    await page.getByText("Ice Owls · Roster").click();
    await page.getByText(/Retrying/).waitFor();
    await page.getByText("Missing or unrecognized player position").waitFor();
    await page.getByText("Harbor Ice · Drop in").waitFor();
    await screenshot("sync");
    await navigation("Hollows");
    await page.getByRole("heading", { name: "Hollows", exact: true }).waitFor();
    assert.equal(
      await page
        .getByRole("list", { name: "Rings" })
        .getByRole("listitem")
        .count(),
      4,
    );
    await screenshot("hollows");
    await assertTapTargets(
      page
        .getByRole("list", { name: "Rings" })
        .getByRole("button", { name: /actions$/ }),
    );
    async function assertSubmittedError(dialog, sticky) {
      const state = await dialog.getByRole("alert").evaluate((error) => {
        const footer = error
          .closest('[role="dialog"]')
          .querySelector(".layer-footer");
        const { top, bottom, left, width } = error.getBoundingClientRect();
        return {
          sticky: getComputedStyle(footer).position === "sticky",
          focused: document.activeElement === error,
          visible: [top + 3, (top + bottom) / 2, bottom - 3].every((y) =>
            error.contains(document.elementFromPoint(left + width / 2, y)),
          ),
        };
      });
      assert.deepEqual(state, { sticky, focused: true, visible: true });
    }

    if (name === "phone")
      await page.setViewportSize({ width: 320, height: 568 });
    const usage = page.getByRole("dialog", { name: "Record usage" });
    await page
      .getByRole("button", { name: "Record usage", exact: true })
      .click();
    await usage.locator('[name="uses"]').fill("2");
    const passes = usage.locator('[name="cyclesPerBlade"]');
    await passes.fill("1");
    // The lower limit disables the minus button, but the field label is still actionable.
    assert.equal(
      await passes.evaluate(
        (input) => getComputedStyle(input.labels[0]).cursor,
      ),
      "pointer",
    );
    await passes.fill("6");
    await usage.getByText("24 cycles", { exact: true }).waitFor();
    const record = () =>
      usage.getByRole("button", { name: "Record usage", exact: true }).click();
    const attempt = await written(record);
    await usage.getByText("Usage is still saving.").waitFor();
    await assertSubmittedError(usage, true);
    assert.equal(attempt.uses, 2);
    assert.equal(attempt.cyclesPerBlade, 6);
    await assertLayerFits(usage, "Record usage");
    await screenshot("usage-retry");
    assert.deepEqual(await written(record), attempt);
    await usage.waitFor({ state: "hidden" });
    const changed = hollows.find((item) => item.id === attempt.hollow);
    await page
      .getByText(
        `${changed.cycle_capacity - changed.cycles_used} / ${changed.cycle_capacity} cycles left`,
      )
      .waitFor();
    if (name === "phone") {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
    }
    const remaining = page.getByRole("dialog", { name: "Set remaining" });
    async function openAdjustment() {
      await page
        .getByRole("button", { name: `${ring.label} actions`, exact: true })
        .click();
      await page.getByRole("menuitem", { name: "Set remaining" }).click();
      await remaining.locator('[name="remaining"]').fill("80");
    }
    const adjust = () =>
      remaining.getByRole("button", { name: "Set remaining" }).click();
    await openAdjustment();
    ring.generation++;
    ring.cycles_used = 0;
    const stale = await written(adjust);
    await remaining.getByText(/was replaced/).waitFor();
    assert.equal(
      await remaining.getByRole("button", { name: "Set remaining" }).count(),
      0,
    );
    await screenshot("remaining-stale");
    assert.equal(stale.generation, ring.generation - 1);
    assert.equal(await page.getByText("Ring life updated.").count(), 0);
    const beforeRefresh = writes.length;
    const refreshed = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/dashboard",
    );
    if (name === "tablet") await page.keyboard.press("Escape");
    else
      await remaining.getByRole("button", { name: "Refresh Hollows" }).click();
    await refreshed;
    await remaining.waitFor({ state: "hidden" });
    await page.locator("main:focus").waitFor();
    assert.equal(writes.length, beforeRefresh);
    await openAdjustment();
    const first = await written(adjust);
    await remaining.getByText(/still saving/).waitFor();
    await assertSubmittedError(remaining, true);
    assert.equal(await page.getByText("Ring life updated.").count(), 0);
    assert.equal(first.generation, ring.generation);
    assert.equal(first.equipmentEpoch, equipment.epoch);
    assert.equal(first.remaining, 80);
    assert.notEqual(first.requestId, stale.requestId);
    await screenshot("remaining-retry");
    assert.deepEqual(await written(adjust), first);
    await remaining.waitFor({ state: "hidden" });
    if (name === "phone")
      await page.evaluate(() => {
        document.documentElement.style.removeProperty("font-size");
      });
    await page.getByText("Ring life updated.").waitFor();
    await page.getByText(/80 \/ 320 cycles/).waitFor();
    await page
      .getByRole("button", { name: "Manage availability", exact: true })
      .click();
    const availability = page.getByRole("dialog", {
      name: "Manage availability",
    });
    assert.equal(await availability.locator("input:checked").count(), 4);
    await availability
      .locator('input[type="checkbox"]:checked:focus')
      .waitFor();
    assert.equal(
      await availability.evaluate((layer) => layer.scrollTop),
      0,
      "Opening a checkbox group keeps the title in view",
    );
    await assertTapTargets(availability.getByRole("checkbox"));
    await screenshot("availability");
    const inventorySaved = await written(() =>
      availability.getByRole("button", { name: "Save", exact: true }).click(),
    );
    await page
      .getByRole("status")
      .filter({ hasText: "Availability saved." })
      .waitFor();
    assert.equal(inventorySaved.action, "inventory");
    assert.equal(inventorySaved.ids.length, 4);

    await navigation("Sessions");
    await page.locator(".session summary").first().waitFor();
    // Badge only exceptions: a default state is plain text in the row.
    const sessionBadges = await page
      .locator(".session summary .badge")
      .allTextContents();
    for (const text of sessionBadges)
      assert.match(text, /^(Full|Cancelled|Post failed|Retrying)$/);
    assert.equal(
      (await page.locator(".session summary").allTextContents()).some((text) =>
        /\d+ of \d+ booked/.test(text),
      ),
      true,
    );
    const failedRow = page
      .locator(".session")
      .filter({ hasText: failedPost.description });
    await failedRow.locator("summary").click();
    const repost = await written(() =>
      failedRow.getByRole("button", { name: "Repost" }).click(),
    );
    assert.equal(repost.sessionId, failedPost.id);
    await failedRow.getByText("This announcement is still retrying.").waitFor();
    await failedRow
      .locator("summary")
      .getByText("Retrying", { exact: true })
      .waitFor();
    assert.equal(
      await failedRow.getByRole("button", { name: "Repost" }).count(),
      0,
    );
    await screenshot("repost-refused");
    // Re-read the same open row as the post fails again, then succeeds.
    const refreshPost = async () => {
      await openMore(page);
      await sheet.getByRole("button", { name: "Refresh", exact: true }).click();
      await sheet.waitFor({ state: "hidden" });
    };
    Object.assign(failedPost, { deliveryActive: 0, deliveryAttempts: 3 });
    await refreshPost();
    await failedRow.getByRole("button", { name: "Repost" }).waitFor();
    await failedRow.getByText("Post failed", { exact: true }).waitFor();
    assert.equal(await failedRow.getByText(/still retrying/).count(), 0);
    Object.assign(failedPost, {
      messageId: "100000000000000019",
      deliveryActive: 1,
      deliveryAttempts: 0,
      deliveryError: null,
    });
    await refreshPost();
    await failedRow
      .getByRole("button", { name: "Repost" })
      .waitFor({ state: "hidden" });
    assert.equal(
      await failedRow
        .getByText(/still retrying|Post failed|Retrying the post/)
        .count(),
      0,
    );
    await failedRow.locator("summary").click();
    const closed = page
      .locator(".session")
      .filter({ has: page.getByText("Tuesday game", { exact: true }) });
    await closed.locator("summary").click();
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll("details.session")].find((session) =>
          session.textContent.includes("Tuesday game"),
        )?.open,
    );
    assert.equal(
      await closed
        .locator("summary")
        .getByText("Ended", { exact: true })
        .count(),
      0,
    );
    await closed.getByRole("button", { name: /^More for / }).click();
    await page.getByRole("menuitem", { name: "Event view" }).waitFor();
    assert.equal(
      await page.getByRole("menuitem", { name: "Cancel session" }).count(),
      0,
    );
    await page.keyboard.press("Escape");
    await screenshot("session-complete");
    await closed.locator("summary").click();
    await screenshot("sessions");
    await page
      .locator(".session")
      .filter({ has: page.getByText("Sunday team game", { exact: true }) })
      .locator("summary")
      .click();
    await screenshot("roster");
    await page
      .getByRole("button", { name: "Complete", exact: true })
      .first()
      .click();
    const completion = page.getByRole("dialog", {
      name: "Complete sharpening",
      exact: true,
    });
    await completion.getByRole("combobox", { name: "Actual hollow" }).click();
    const targetHollow = fixture.hollows.find(
      (hollow) => hollow.id === "radius-5_8",
    ).label;
    await page.getByRole("option", { name: targetHollow, exact: true }).click();
    assert.equal(await completion.getByLabel("Result").inputValue(), "1");
    const entered = name === "phone" ? 5 : 13;
    const expectedPasses = entered === 5 ? 10 : entered;
    await completion.locator('[name="cyclesPerBlade"]').fill(String(entered));
    await screenshot("completion");
    const complete = completion.getByRole("button", {
      name: "Complete",
      exact: true,
    });
    await complete.click();
    const hollowChange = page.getByRole("dialog", { name: "Hollow changed" });
    await hollowChange.getByText(targetHollow, { exact: true }).waitFor();
    const confirm = hollowChange.getByRole("button", {
      name: `Confirm ${expectedPasses} passes`,
      exact: true,
    });
    await confirm.waitFor();
    // The confirmation must cover the still-mounted form, even where the two
    // dialogs don't overlap. A second backdrop behind both isn't enough.
    assert.ok(
      await hollowChange.evaluate((active) => {
        const parent = document
          .querySelector("#completion-form")
          .closest('[role="dialog"]');
        const box = parent.getBoundingClientRect();
        const below = document
          .elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2)
          .find((node) => !active.contains(node));
        return below?.classList.contains("scrim");
      }),
      "The confirmation backdrop blocks the previous form",
    );
    await screenshot("completion-confirm");
    await hollowChange.getByRole("button", { name: "Back" }).click();
    await complete.and(page.locator(":focus")).waitFor();
    assert.equal(
      await completion.locator('[name="cyclesPerBlade"]').inputValue(),
      String(expectedPasses),
    );
    await complete.press("Enter");
    const sharpened = await written(() => confirm.click());
    await page
      .getByRole("status")
      .filter({ hasText: "Sharpening saved." })
      .waitFor();
    assert.equal(sharpened.actualHollow, "radius-5_8");
    assert.equal(sharpened.pairs, 1);
    assert.equal(sharpened.cyclesPerBlade, expectedPasses);
    assert.equal(
      sharpened.profileId,
      fixture.sessions[0].reservations[0].user_id,
    );
    assert.equal(sharpened.hollowChangeConfirmed, true);

    await page.getByRole("button", { name: "Schedule", exact: true }).click();
    const form = page.getByRole("dialog", {
      name: "Schedule session",
      exact: true,
    });
    const count = writes.length;
    await form.getByRole("button", { name: "Schedule", exact: true }).click();
    assert.equal(writes.length, count);
    await form.locator('[name="description"]').fill("Sunday games");
    await form.locator('[name="date"]').fill("2030-02-03");
    await form.locator('[name="time"]').fill("18:00");
    await form.getByLabel("Repeat", { exact: true }).selectOption("weekly");
    if (name === "phone") await page.setViewportSize({ width: 360, height });
    await assertTapTargets(form.getByRole("checkbox"));
    if (name === "phone") await page.setViewportSize({ width, height });
    await form.getByLabel("Ends", { exact: true }).selectOption("count");
    await form.getByLabel("Total", { exact: true }).fill("3");
    await form.getByText("Priority booking", { exact: true }).click();
    await form
      .locator('[name="priorityRoleId"]')
      .selectOption(fixture.roles[0].id);
    await form.locator('[name="publicAt"]').fill("2030-02-01T09:00");
    await form.locator('[name="publicAt"]').blur();
    await form.evaluate((dialog) => {
      dialog.scrollTop = 0;
    });
    await assertLayerFits(form, "Schedule session");
    await screenshot("schedule");
    const scheduled = await written(() =>
      form.getByRole("button", { name: "Schedule", exact: true }).click(),
    );
    await page
      .getByRole("status")
      .filter({ hasText: "Sessions scheduled." })
      .waitFor();
    assert.equal(scheduled.sessions.length, 1);
    assert.equal(scheduled.daysBefore, 3);
    assert.equal(scheduled.sessions[0].publicAt, "2030-02-01 09:00");
    assert.deepEqual(scheduled.repeat.end, { kind: "count", count: 3 });
    assert.deepEqual(scheduled.repeat.weekdays, [7]);

    await navigation("Requests");
    await page
      .getByRole("heading", { name: "Requests", exact: true })
      .waitFor();
    await screenshot("requests");
    const yuki = page.getByRole("listitem").filter({ hasText: "Yuki" });
    const stockBefore = structuredClone(hollows);
    const fulfilled = yuki.getByRole("button", { name: "Mark fulfilled" });
    await fulfilled.click();
    const decision = page.getByRole("dialog", { name: "Mark fulfilled?" });
    await decision
      .getByText("This hollow stays unavailable for booking.")
      .waitFor();
    await screenshot("requests-resolve");
    const beforeCancel = writes.length;
    await decision.getByRole("button", { name: "Cancel" }).click();
    assert.equal(writes.length, beforeCancel);
    await fulfilled.click();
    const resolved = await written(() =>
      decision.getByRole("button", { name: "Mark fulfilled" }).click(),
    );
    assert.equal(resolved.action, "request-resolve");
    assert.equal(resolved.outcome, "resolved");
    await yuki.waitFor({ state: "detached" });
    assert.deepEqual(hollows, stockBefore);
    const alex = page.getByRole("listitem").filter({ hasText: "Alex" });
    await alex.getByRole("button", { name: "Alex request actions" }).click();
    await page.getByRole("menuitem", { name: "Dismiss" }).click();
    const dismissing = page.getByRole("dialog", { name: "Dismiss request?" });
    const dismissed = await written(() =>
      dismissing.getByRole("button", { name: "Dismiss" }).click(),
    );
    assert.equal(dismissed.outcome, "dismissed");
    await alex.waitFor({ state: "detached" });
    assert.deepEqual(hollows, stockBefore);
    // Inventory is a separate operation. Enabled but empty is still unavailable.
    const requested = hollows.find((item) => item.id === resolved.hollow);
    requested.enabled = 1;
    requested.cycles_used = requested.cycle_capacity;
    await page.reload();
    const sam = page.getByRole("listitem").filter({ hasText: "Sam" });
    await sam.waitFor();
    assert.equal(await sam.getByText(/Available now/).count(), 0);
    requested.cycles_used = 0;
    await page.reload();
    await sam.getByText(/Available now/).waitFor();
    // The menu reads the same module list as Settings.
    async function gamesInMenu() {
      return page.getByRole("link", { name: "Games", exact: true }).count();
    }
    assert.equal(await gamesInMenu(), 1);
    await navigation("Settings");
    await page
      .getByRole("heading", { name: "Modules", exact: true })
      .first()
      .waitFor();
    // Both modules ship on: each switch says what stops before it turns off.
    // One row per registered module, in registry order, from the settings read.
    const moduleRows = page.locator(".record-list .record strong");
    assert.deepEqual(await moduleRows.allTextContents(), [
      "Teams",
      "Sharpening",
      "Ice times",
    ]);
    const switchButton = (state, module) =>
      page.getByRole("button", {
        name: `Turn ${state} ${module}`,
        exact: true,
      });
    const teamsOff = switchButton("off", "Teams");
    const teamsOn = switchButton("on", "Teams");
    const sharpeningOff = switchButton("off", "Sharpening");
    const sharpeningOn = switchButton("on", "Sharpening");
    async function flip(state, module) {
      await switchButton(state, module).click();
      const dialog = page.getByRole("dialog", {
        name: `Turn ${state} ${module.toLowerCase()}?`,
      });
      const payload = await written(() =>
        dialog
          .getByRole("button", { name: `Turn ${state}`, exact: true })
          .click(),
      );
      await page
        .getByRole("status")
        .filter({ hasText: `${module} turned ${state}.` })
        .waitFor();
      return payload;
    }
    // The menu as it stands: shown links checked, then a screenshot of it and of Settings.
    async function modulesShot(label, shown, hidden) {
      await tabBar.waitFor();
      // Every granted destination is in the primary navigation or the More sheet, never both.
      const found = {};
      for (const link of [...shown, ...hidden, "Settings"])
        found[link] = await tabBar
          .getByRole("link", { name: link, exact: true })
          .count();
      await openMore(page);
      for (const link of [...shown, ...hidden, "Settings"])
        found[link] += await sheet
          .getByRole("link", { name: link, exact: true })
          .count();
      assert.equal(found.Settings, 1);
      for (const link of shown)
        assert.equal(found[link], 1, `${name}: ${link} missing with ${label}`);
      for (const link of hidden)
        assert.equal(found[link], 0, `${name}: ${link} shown with ${label}`);
      await screenshot(`${label}-menu`);
      await sheet.getByRole("button", { name: "Close", exact: true }).click();
      await sheet.waitFor({ state: "hidden" });
      await screenshot(`${label}-settings`, true);
    }
    const sharpeningLinks = [
      "Scan",
      "Sessions",
      "Hollows",
      "Requests",
      "Labels",
    ];
    const teamLinks = ["Games", "Players", "Teams", "League"];
    await teamsOff.waitFor();
    await screenshot("settings", true);
    await teamsOff.click();
    const offDialog = page.getByRole("dialog", {
      name: "Turn off Teams?",
    });
    await offDialog
      .getByText("Cards, reminders and alerts stop. Posted messages stay.")
      .waitFor();
    await screenshot("teams-off-confirm");
    const switched = await written(() =>
      offDialog.getByRole("button", { name: "Turn off", exact: true }).click(),
    );
    assert.equal(switched.action, "module-state");
    assert.equal(switched.module, "team");
    assert.equal(switched.on, false);
    await page
      .getByRole("status")
      .filter({ hasText: "Teams turned off." })
      .waitFor();
    await teamsOn.waitFor();
    await modulesShot(
      "team-off",
      ["Overview", "People", ...sharpeningLinks],
      teamLinks,
    );
    assert.equal(
      await page.getByText("Captain role", { exact: true }).count(),
      0,
      `${name}: Captain role shown with Teams off`,
    );
    assert.equal(
      await page.getByText("Alternate role", { exact: true }).count(),
      0,
      `${name}: Alternate role shown with Teams off`,
    );
    assert.equal((await flip("on", "Teams")).on, true);
    await teamsOff.waitFor();
    // Sharpening is refused while a session runs, then turns off and leaves the nav.
    await sharpeningOff.click();
    const sharpeningDialog = page.getByRole("dialog", {
      name: "Turn off sharpening?",
    });
    await sharpeningDialog
      .getByText("Session posts, requests and DMs stop. Bookings stay.")
      .waitFor();
    const refusedOff = await written(() =>
      sharpeningDialog
        .getByRole("button", { name: "Turn off", exact: true })
        .click(),
    );
    assert.equal(refusedOff.module, "sharpening");
    await sharpeningDialog
      .getByText("A session is in progress. Turn off after it ends.")
      .waitFor();
    await screenshot("sharpening-off-refused");
    await written(() =>
      sharpeningDialog
        .getByRole("button", { name: "Turn off", exact: true })
        .click(),
    );
    await page
      .getByRole("status")
      .filter({ hasText: "Sharpening turned off." })
      .waitFor();
    await sharpeningOn.waitFor();
    await modulesShot(
      "sharpening-off",
      ["Overview", "People", ...teamLinks],
      [...sharpeningLinks],
    );
    // The Sharpening pages of Settings follow the module: they leave the settings menu.
    const settingsLink = (title) =>
      page.locator("nav.settings-menu a", {
        hasText: new RegExp(`^${title}$`),
      });
    for (const title of ["Sharpening", "Offers"])
      assert.equal(
        await settingsLink(title).count(),
        0,
        `${name}: ${title} shown with Sharpening off`,
      );
    await flip("off", "Teams");
    await modulesShot(
      "both-off",
      ["Overview"],
      ["People", ...sharpeningLinks, ...teamLinks],
    );
    assert.equal((await flip("on", "Teams")).on, true);
    assert.equal((await flip("on", "Sharpening")).on, true);
    await sharpeningOff.waitFor();
    for (const title of ["Sharpening", "Offers"])
      assert.equal(
        await settingsLink(title).count(),
        1,
        `${name}: ${title} missing with Sharpening on`,
      );
    await page.goto(`${origin}/settings/sharpening`);
    for (const title of ["Bookings", "Rings"])
      await page.getByRole("heading", { name: title, exact: true }).waitFor();
    const save = page
      .locator("main")
      .getByRole("button", { name: "Save", exact: true });
    assert.equal(await save.count(), 1);
    assert.equal(await save.isDisabled(), true);
    await page.getByLabel("Slot length").fill("6");
    const slotsSaved = await written(() => save.click());
    await page
      .getByRole("status")
      .filter({ hasText: "Sharpening saved." })
      .waitFor();
    await assertToastClear(page, `${name} settings toast`);
    await screenshot("settings-toast");
    assert.equal(slotsSaved.section, "sharpening");
    assert.equal(slotsSaved.values.slotMinutes, 6);
    await page.goto(`${origin}/settings/time`);
    await page
      .getByLabel("Time zone", { exact: true })
      .selectOption("America/Toronto");
    await screenshot("booking-time-zone");
    const zoneSaved = await written(() => save.click());
    assert.equal(zoneSaved.section, "time");
    assert.equal(zoneSaved.values.timeZone, "America/Toronto");
    // A league source with nothing to show: League is left in the router, before its page loads.
    const noLeague = (route) =>
      route.fulfill({
        json: {
          manager: true,
          players: true,
          games: true,
          league: false,
          teams: [{ id: "t1", name: "Ice Owls", rank: "1" }],
          likelySuspensions: 0,
        },
      });
    const leagueReads = [];
    const noteLeague = (request) => {
      if (request.url().includes("/api/team/league")) leagueReads.push(request);
    };
    await page.route(`${origin}/api/team/overview**`, noLeague);
    page.on("request", noteLeague);
    await page.goto(`${origin}/league?guild=100000000000000009`);
    await page.waitForURL(/\/teams(\?|$)/);
    assert.equal(leagueReads.length, 0, `${name}: League page was read`);
    page.off("request", noteLeague);
    await page.unroute(`${origin}/api/team/overview**`, noLeague);
    await page.goto(`${origin}/settings/sharpening`);
    await page.getByRole("combobox", { name: "Source" }).click();
    await page
      .getByRole("option", { name: "North Shore", exact: true })
      .click();
    await save.click();
    await page
      .getByRole("status")
      .filter({ hasText: "Sharpening saved." })
      .waitFor();
    const poolSaved = writes.findLast((w) => w.action === "equipment-pool");
    assert.equal(poolSaved.sourceGuildId, "100000000000000002");
    // The pool is a field of the page, not a panel of its own.
    assert.equal(
      await page.getByRole("button", { name: "Save pool" }).count(),
      0,
    );

    await page.getByRole("combobox", { name: "Source" }).click();
    await page
      .getByRole("option", { name: "Own equipment", exact: true })
      .click();
    const poolWrites = () =>
      writes.filter((w) => w.action === "equipment-pool").length;
    const beforeLeave = poolWrites();
    await save.click();
    const leave = page.getByRole("dialog", {
      name: "Permanently leave shared equipment?",
    });
    await leave.getByRole("button", { name: "Leave permanently" }).waitFor();
    await screenshot("equipment-leave");
    await leave.getByRole("button", { name: "Cancel" }).click();
    assert.equal(poolWrites(), beforeLeave);
    await save.click();
    await leave.getByRole("button", { name: "Leave permanently" }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "Sharpening saved." })
      .last()
      .waitFor();
    assert.equal(
      writes.findLast((w) => w.action === "equipment-pool").confirmLeavePool,
      equipment.id,
    );
    await page.goto(`${origin}/emojis`, { waitUntil: "networkidle" });
    await page.locator("#emoji-grid li").first().waitFor();
    assert.ok((await page.locator("#emoji-grid li").count()) >= 41);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
      `${name}: emoji gallery overflow`,
    );
    await page.locator("#emoji-grid img").evaluateAll(async (images) => {
      for (const image of images) image.loading = "eager";
      await Promise.all(images.map((image) => image.decode()));
    });
    await page.screenshot({
      path: `${output}/${name}-emojis.png`,
      fullPage: true,
    });
    await page
      .getByRole("combobox", { name: "Group", exact: true })
      .selectOption("hollows");
    assert.equal(await page.locator("#emoji-grid li").count(), 17);
    await page.getByLabel("Search", { exact: true }).fill("hollow_1_2");
    assert.equal(await page.locator("#emoji-grid li").count(), 1);
    const downloadPromise = page.waitForEvent("download");
    await page
      .getByRole("link", {
        name: "Download hollow_1_2 PNG",
        exact: true,
      })
      .click();
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), "hollow_1_2.png");
    assert.equal(await download.failure(), null);

    await page.route(
      "**/api/emojis",
      (route) => route.fulfill({ status: 503 }),
      {
        times: 1,
      },
    );
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    await refresh.click();
    const failure = page.getByRole("alert");
    await failure.waitFor();
    await page.getByLabel("Search", { exact: true }).fill("hollow");
    assert.equal(await failure.textContent(), "Unable to load emojis.");
    assert.equal(await page.locator("#emoji-grid li").count(), 0);
    await refresh.click();
    await page.locator("#emoji-grid li").first().waitFor();
    assert.equal(await page.locator("#emoji-grid li").count(), 17);
    for (const policy of ["terms", "privacy"]) {
      await page.goto(`${origin}/${policy}`);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `${name}: ${policy} overflow`,
      );
      await page.screenshot({
        path: `${output}/${name}-${policy}.png`,
        fullPage: true,
      });
    }
    await context.close();
    console.log(
      `${name}: layout, availability, scheduling, validation, and settings passed`,
    );
  }
  for (const [name, width, height] of [
    ["phone", 390, 844],
    ["tablet", 820, 1180],
    ["desktop", 1440, 1000],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => failures.push(error.message));
    // Each entry point lands on the same screen; the primary action carries the destination.
    for (const [entry, primary] of [
      ["/signin", "/go"],
      ["/signin?next=%2Fdashboard", "/dashboard"],
      ["/dashboard", "/dashboard"],
      ["/signin?next=%2F%2Fevil.example", "/go"],
    ]) {
      await page.goto(origin + entry);
      if (entry === "/dashboard") {
        // The dashboard is a client route: signed out, its first request sends the person here.
        await page.waitForURL((url) => url.pathname === "/signin");
        assert.equal(new URL(page.url()).searchParams.get("next"), primary);
      }
      await page
        .getByRole("heading", {
          name:
            primary === "/dashboard"
              ? `Sign in to ${APP_NAMES.dashboard}`
              : "Sign in",
          exact: true,
        })
        .waitFor();
      const links = page.locator("main a");
      assert.deepEqual(await links.allInnerTexts(), ["Continue with Discord"]);
      assert.equal(
        await links.nth(0).getAttribute("href"),
        `/auth/discord?next=${encodeURIComponent(primary)}`,
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert.equal(
        await links.nth(0).evaluate((node) => getComputedStyle(node).cursor),
        "pointer",
      );
    }
    await page.goto(`${origin}/signin`);
    await page.screenshot({ path: `${output}/sign-in-${name}.png` });
    // The header theme trigger follows the lockup and precedes sign-in.
    const order = [];
    for (let index = 0; index < 8; index += 1) {
      await page.keyboard.press("Tab");
      order.push(await page.evaluate(() => document.activeElement.textContent));
    }
    assert.deepEqual(order, [
      "Skip to content",
      "Sharpen",
      "Theme",
      "Continue with Discord",
      "Guides",
      "Terms",
      "Privacy",
      "support@sharpen.here",
    ]);
    const surface = page.locator(".access-surface");
    assert.equal(await surface.locator("header, main, footer").count(), 3);
    assert.ok(
      await surface.evaluate(
        (el) => el.getBoundingClientRect().height <= innerHeight,
      ),
    );
    assert.equal(await page.locator(".site-lockup").count(), 1);
    const primaryHref = await page
      .getByRole("link", { name: "Continue with Discord", exact: true })
      .getAttribute("href");
    const response = await context.request.get(origin + primaryHref, {
      maxRedirects: 0,
    });
    if (response.status() === 302)
      assert.ok(response.headers().location.startsWith("https://discord.com/"));
    assert.ok(primaryHref.endsWith("%2Fgo"));
    // A server named by the link goes through sign-in and is shown nowhere before it.
    const server = "100000000000000555";
    const requests = [];
    page.on("request", (request) => requests.push(request.url()));
    await page.goto(`${origin}/signin?guild=${server}`);
    await page.getByRole("link", { name: "Continue with Discord" }).waitFor();
    assert.equal(
      await page
        .getByRole("link", { name: "Continue with Discord", exact: true })
        .getAttribute("href"),
      `/auth/discord?next=${encodeURIComponent(`/go?guild=${server}`)}`,
    );
    assert.equal(await page.locator("main img").count(), 0);
    assert.ok(!requests.some((url) => url.includes("guild-icons")));
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({ path: `${output}/sign-in-server-${name}.png` });
    await fixtureMedia(page);
    const account = await signedInPage(
      { id: server, name: "Morgan", csrf: "fixture" },
      origin,
      { guild: server, identity: { name: "Morgan Lee", number: "00" } },
    ).text();
    await page.route(`${origin}/signin`, (route) =>
      route.fulfill({ contentType: "text/html", body: account }),
    );
    await page.goto(`${origin}/signin`);
    await page.getByRole("heading", { name: "Morgan Lee #00" }).waitFor();
    await page.getByRole("button", { name: "Sign out" }).waitFor();
    const apps = await page
      .getByRole("link", { name: "Open my apps" })
      .getAttribute("href");
    assert.equal(new URL(apps, origin).searchParams.get("guild"), server);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({ path: `${output}/account-${name}.png` });
    await context.close();
  }
  // A signed link shows the server under the heading. The local preview stores no server, so the document is the one signInPage builds, served at the signed address.
  const named = "100000000000000555";
  const proof = "A".repeat(22);
  const signed = `${origin}/signin?guild=${named}&sig=${proof}`;
  const longName =
    `${"Harbor".repeat(12)} Skate Club of the Western Shore`.slice(0, 100);
  for (const [width, height] of [
    [390, 844],
    [820, 1180],
    [1440, 900],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await fixtureMedia(page);
    page.on("pageerror", (error) => failures.push(error.message));
    for (const [label, brand] of [
      ["", { name: longName, icon: serverIcon }],
      ["-no-icon", { name: "Harbor Skate Club", icon: null }],
    ]) {
      const body = await signInPage(
        `/profile?guild=${named}&sig=${proof}`,
        brand,
      ).text();
      await page.route(signed, (route) =>
        route.fulfill({
          status: 200,
          contentType: "text/html; charset=utf-8",
          body,
        }),
      );
      await page.goto(signed);
      await page.getByRole("link", { name: "Continue with Discord" }).waitFor();
      assert.equal(
        await page.locator(".entry-server span").textContent(),
        cleanServerName(brand.name),
      );
      assert.equal(await page.locator(".entry-server [title]").count(), 0);
      assert.equal(
        await page.locator(".entry-server img").count(),
        brand.icon ? 1 : 0,
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await page.screenshot({
        path: `${output}/sign-in-server-named${label}-${width}.png`,
      });
      await page.unroute(signed);
    }
    await context.close();
  }
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on("pageerror", (error) => failures.push(error.message));
  await page.goto(`${origin}/signin`);
  await page.getByRole("link", { name: "Continue with Discord" }).waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Menu", exact: true }).count(),
    0,
  );
  await page.screenshot({ path: `${output}/sign-in.png` });
  const missing = await page.goto(`${origin}/missing-dashboard-page`);
  assert.equal(missing.status(), 404);
  await page
    .getByRole("heading", { name: "Page not found", exact: true })
    .waitFor();
  await page.screenshot({ path: `${output}/error-missing.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/signin`);
  await page.getByRole("link", { name: "Continue with Discord" }).waitFor();
  await page.screenshot({ path: `${output}/phone-sign-in.png` });
  const callback = await page.goto(`${origin}/auth/callback`);
  const configured = callback.status() === 400;
  await page
    .getByRole("heading", {
      name: configured ? "Sign in again" : "Sign-in unavailable",
      exact: true,
    })
    .waitFor();
  await page.screenshot({ path: `${output}/phone-auth-recovery.png` });
  for (const width of [820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({ path: `${output}/auth-recovery-${width}.png` });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  if (configured) {
    const oauth = await context.request.get(
      `${origin}/auth/discord?interactive=1`,
      { maxRedirects: 0 },
    );
    assert.equal(oauth.status(), 302);
    const state = new URL(oauth.headers().location).searchParams.get("state");
    await page.goto(
      `${origin}/auth/callback?${new URLSearchParams({ error: "access_denied", state })}`,
    );
    await page
      .getByRole("heading", { name: "Discord sign-in cancelled" })
      .waitFor();
    assert.deepEqual(await page.locator("main a").allInnerTexts(), [
      "Try again",
    ]);
    await page.screenshot({ path: `${output}/phone-auth-cancelled.png` });
    for (const width of [820, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({
        path: `${output}/auth-cancelled-${width}.png`,
      });
    }
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await page.route(`${origin}/api/profile-servers`, (route) =>
    route.fulfill({ json: { servers: [] } }),
  );
  await page.route(`${origin}/api/servers`, (route) =>
    route.fulfill({
      json: { servers: [], installUrl: "https://discord.com/oauth2/authorize" },
    }),
  );
  await page.goto(`${origin}/dashboard`);
  await page.getByRole("heading", { name: "No Sharpen servers" }).waitFor();
  await page.screenshot({ path: `${output}/phone-no-servers.png` });
  await page.route(`${origin}/api/servers`, (route) =>
    route.fulfill({
      status: 503,
      json: {
        error: "We couldn’t load your Discord servers. Try again in a moment.",
      },
    }),
  );
  await page.reload();
  await page
    .getByRole("heading", { name: "Couldn’t open this page" })
    .waitFor();
  await page.screenshot({ path: `${output}/phone-unavailable.png` });
  await context.close();
  await checkActivity(browser, origin, fixture, output);
  assert.deepEqual(failures, []);
  console.log(`Screenshots: ${output}`);
} finally {
  await browser.close();
}
