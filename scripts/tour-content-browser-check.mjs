import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { EDITIONS, unlockAt } from "../src/core/editions.ts";
import { fixtureMedia, serverIcon } from "./browser-media.mjs";
import { chromium } from "./browsers.mjs";
import { administrator, staffProfile } from "./staff-fixture.mjs";
import { button, chooseTour } from "./tours/harness.mjs";

// Runs the Sharpening tour as an administrator: the offer on Sessions, Not now (recorded, not
// offered again), the active app’s Tours picker, every step through to the Settings menu, a version bump
// that offers it again, and a person whose settings pages are closed to them.
const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-tour-content";
const read = async (name) =>
  JSON.parse(
    await fs.readFile(
      new URL(`../test/fixtures/${name}`, import.meta.url),
      "utf8",
    ),
  );
const fixture = await read("dashboard.json");
const settings = await read("settings.json");
const players = await read("players.json");
fixture.panels ??= [];
fixture.equipment ??= {
  id: "fixture-pool",
  epoch: 0,
  members: ["100000000000000009"],
  shared: false,
  exclusive: false,
};
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  for (const [name, width, height] of [
    ["phone", 390, 844],
    ["tablet", 820, 1180],
    ["desktop", 1280, 900],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      reducedMotion: "reduce",
      hasTouch: width <= 850,
    });
    const page = await context.newPage();
    await page.clock.setFixedTime(unlockAt("new-year"));
    await fixtureMedia(page);
    page.on("pageerror", (error) => failures.push(error.message));
    const writes = [];
    let stored = {};
    await page.route(`${origin}/api/**`, (route) =>
      route.fulfill({ status: 503, json: { error: "Offline." } }),
    );
    await page.route(`${origin}/api/servers`, (route) =>
      route.fulfill({
        json: {
          servers: [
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
    await page.route(`${origin}/api/apps**`, (route) =>
      route.fulfill({
        json: {
          apps: [
            {
              id: "dashboard",
              route: "/dashboard",
              embedded: "browser",
              servers: [
                {
                  guildId: "100000000000000009",
                  name: "Harbor Hockey",
                  icon: serverIcon,
                  context: "",
                },
              ],
            },
            // One app has no menu, and the tours are asked for in the menu.
            {
              id: "player",
              route: "/apps/player",
              embedded: "browser",
              servers: [
                {
                  guildId: "100000000000000009",
                  name: "Harbor Hockey",
                  icon: serverIcon,
                  context: "",
                },
              ],
            },
          ],
        },
      }),
    );
    await page.route(`${origin}/api/dashboard**`, (route) =>
      route.fulfill({ json: fixture }),
    );
    await page.route(`${origin}/api/settings**`, (route) =>
      route.fulfill({
        // The history of league updates shares the path.
        json: new URL(route.request().url()).searchParams.has("sync")
          ? []
          : settings,
      }),
    );
    const team = {
      id: "5c4533ae-612f-4a56-9e89-249a55dac16c",
      name: "Ice Owls",
      role_ids: ["100000000000000500"],
      logo_emoji_id: null,
      logo_emoji_name: null,
      label_color: "#E6D3C3",
    };
    await page.route(`${origin}/api/teams**`, (route) =>
      route.fulfill({
        json: {
          csrf: "csrf",
          guildId: "100000000000000009",
          teams: [team],
          roles: [
            { id: team.role_ids[0], name: team.name, color: "#7AA7D9" },
            { id: "100000000000000502", name: "Captain", color: null },
          ],
          guildRoleIds: [team.role_ids[0], "100000000000000502"],
          channels: [],
          emojis: [],
          teamModule: true,
          logos: {},
          leagueLogos: {},
          manager: true,
          rankRoleIds: ["100000000000000502"],
          links: [
            {
              id: team.id,
              channelId: null,
              channelConflict: null,
              roles: [{ id: team.role_ids[0], conflict: null }],
              stamp: "s1",
              posts: 0,
              thread: null,
              unadded: [],
            },
          ],
          suggestions: [
            {
              kind: "team-role",
              teamId: team.id,
              targetRef: "100000000000000502",
              confidence: 1,
              evidence: ["name"],
              strong: true,
            },
          ],
          reinstallUrl: null,
          setup: { captainRoleId: "100000000000000502", alternateRoleId: "" },
        },
      }),
    );
    await page.route(`${origin}/api/team/games**`, (route) =>
      route.fulfill({
        json: {
          manager: true,
          now: Date.now() / 1000,
          teams: [{ id: team.id, name: team.name, logo_emoji_id: null }],
          seasons: [{ ref: "s1", name: "Fall 2026" }],
          season: "s1",
          games: [],
          timeZone: "America/Los_Angeles",
          csrf: "csrf",
          guildId: "100000000000000009",
        },
      }),
    );
    await page.route(`${origin}/api/team/overview?*`, (route) =>
      route.fulfill({
        json: {
          teams: [],
          manager: true,
          players: true,
          league: true,
          games: true,
          likelySuspensions: 0,
        },
      }),
    );
    await page.route(`${origin}/api/team/players?*`, (route) =>
      route.fulfill({
        json: {
          ...players,
          league: { roster: true },
          timeZone: "America/Los_Angeles",
          csrf: "csrf",
          guildId: "100000000000000009",
        },
      }),
    );
    await page.route(`${origin}/api/team/league?*`, (route) =>
      route.fulfill({
        json: {
          guildId: "100000000000000009",
          csrf: "csrf",
          now: Math.floor(Date.now() / 1000),
          seasons: [],
          newSeason: null,
          notices: [],
          requests: null,
          connection: {
            host: null,
            scope: "full",
            global: "full",
            effective: "full",
            admin: true,
          },
          features: {
            page: true,
            sync: true,
            roster: false,
            logos: false,
            sources: [],
          },
          paused: false,
          uploadTeams: [],
          teams: [
            {
              id: team.id,
              name: team.name,
              leagueTeam: team.name,
              season: "Fall 2026",
              lastSync: null,
              syncOpensAt: null,
              canSync: true,
              problem: null,
            },
          ],
          held: [],
          runs: [],
          timeZone: "America/Los_Angeles",
        },
      }),
    );
    await page.route(`${origin}/api/profile?*`, (route) =>
      staffProfile(route, fixture.enabledModules),
    );
    await page.route(`${origin}/api/tours**`, async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({
          json: {
            progress: stored,
            available: ["teams-manage", "sharpening-manage"],
            csrf: "csrf",
          },
        });
      const payload = route.request().postDataJSON();
      writes.push(payload);
      stored = {
        ...stored,
        [payload.tour]: {
          status: payload.status,
          step: payload.step,
          version: payload.version,
          updatedAt: 1,
        },
      };
      await route.fulfill({
        json: { tour: payload.tour, progress: { ...payload, updatedAt: 1 } },
      });
    });
    const shot = (label) =>
      page.screenshot({ path: `${output}/tour-${label}-${name}.png` });
    const offer = page.getByRole("dialog", {
      name: "Manage sharpening",
      exact: true,
    });
    const card = (title) =>
      page
        .getByRole("dialog", { name: new RegExp(title) })
        .and(page.locator(".coach"));

    const settingsTarget = async (section, part) => {
      const selector = `[data-tour="settings-${section}"]`;
      const link = page.locator(selector);
      await link.waitFor();
      assert.equal(await link.count(), 1);
      const address = new URL(await link.getAttribute("href"), origin);
      assert.equal(address.pathname, `/settings/${section}`);
      assert.equal(address.searchParams.get("part"), part);
      // The tour targets the first match. Its spotlight must frame the visible
      // index link, even at widths where the section rail would be hidden.
      await page.waitForFunction((selector) => {
        const row = document.querySelector(selector)?.getBoundingClientRect();
        const spot = document
          .querySelector(".tour-spot")
          ?.getBoundingClientRect();
        return (
          row &&
          spot &&
          row.width > 0 &&
          row.height > 0 &&
          row.top >= 0 &&
          row.bottom <= innerHeight &&
          spot.left <= row.left &&
          spot.right >= row.right &&
          spot.top <= row.top &&
          spot.bottom >= row.bottom
        );
      }, selector);
    };
    // Both jobs are new. Only the one belonging to the current page may appear.
    const teamsOffer = page.getByRole("dialog", {
      name: "Manage teams",
      exact: true,
    });
    await page.goto(`${origin}/sessions`);
    // Release-day icon offers belong only to installed mobile apps.
    const release = page.getByRole("dialog", {
      name: `${EDITIONS["new-year"].label} icon`,
      exact: true,
    });
    await offer.waitFor();
    assert.equal(await release.count(), 0);
    assert.equal(await teamsOffer.count(), 0);
    assert.equal(await offer.getAttribute("data-anchor"), "sessions-schedule");
    assert.deepEqual(writes, []);
    await page.goto(`${origin}/teams`);
    await teamsOffer.waitFor();
    assert.equal(await offer.count(), 0, "one offer at a time");
    await shot("offer-teams");
    await teamsOffer
      .getByRole("button", { name: "Start tour", exact: true })
      .click();
    await card("Add a team").waitFor();
    await shot("teams-step-1");
    await page
      .locator(".coach")
      .getByRole("button", { name: "Next", exact: true })
      .click();
    await card("Link a team").waitFor();
    await page
      .locator(".coach")
      .getByRole("button", { name: "Next", exact: true })
      .click();
    await card("Add a game").waitFor();
    assert.match(new URL(page.url()).pathname, /\/games$/);
    await shot("teams-step-3");
    for (const title of [
      "Find a player",
      "Check the league",
      "Team settings",
    ]) {
      await page
        .locator(".coach")
        .getByRole("button", { name: "Next", exact: true })
        .click();
      await card(title).waitFor();
    }
    await settingsTarget("teams", "league");
    await shot("teams-step-6");
    const done = page.waitForResponse(
      (response) =>
        response.url().includes("/api/tours") &&
        response.request().method() === "POST" &&
        response.request().postDataJSON().status === "done",
    );
    await page
      .locator(".coach")
      .getByRole("button", { name: "Done", exact: true })
      .click();
    await done;
    await page.locator(".coach").waitFor({ state: "detached" });
    // The Teams tour is taken; Sharpening is offered next.
    stored = {
      "teams-manage": { status: "done", step: 0, version: 1, updatedAt: 1 },
    };
    writes.length = 0;

    await page.goto(`${origin}/sessions`);
    await offer.waitFor();
    await page.getByText("Sunday team game").first().waitFor();
    assert.equal(
      await offer.evaluate((el) => getComputedStyle(el.parentElement).position),
      "fixed",
    );
    assert.equal(
      await offer.evaluate((el) => el.contains(document.activeElement)),
      false,
      "invitation keeps the existing focus",
    );
    await shot("offer");
    assert.equal(
      await page.locator(".tour-spot").count(),
      0,
      "the offer has no spotlight",
    );
    const dismissed = page.waitForRequest(
      (req) =>
        req.method() === "POST" &&
        req.url().includes("/api/tours") &&
        req.postDataJSON().status === "dismissed",
    );
    await offer.getByRole("button", { name: "Not now", exact: true }).click();
    await dismissed;
    await offer.waitFor({ state: "detached" });
    assert.deepEqual(
      writes.map((w) => [w.tour, w.status]),
      [["sharpening-manage", "dismissed"]],
    );
    await page.reload();
    await page.getByText("Sunday team game").first().waitFor();
    assert.equal(
      await offer.count(),
      0,
      "a dismissed tour is not offered again",
    );

    // A newer version is offered again.
    stored = {
      "teams-manage": { status: "done", step: 0, version: 1, updatedAt: 1 },
      "sharpening-manage": {
        status: "dismissed",
        step: 0,
        version: 0,
        updatedAt: 1,
      },
    };
    await page.reload();
    await offer.waitFor();
    await offer
      .getByRole("button", { name: "Start tour", exact: true })
      .click();

    const titles = [
      "Schedule a session",
      "Session slots",
      "Ring life",
      "Hollows on offer",
      "Record usage",
      "Hollow requests",
      "Sharpening settings",
    ];
    const completed = page.waitForRequest(
      (req) =>
        req.method() === "POST" &&
        req.url().includes("/api/tours") &&
        req.postDataJSON().status === "done",
    );
    for (const [index, title] of titles.entries()) {
      await card(title).waitFor();
      if (title === "Sharpening settings")
        await settingsTarget("sharpening", "booking");
      await page.waitForFunction(
        (title) => document.activeElement?.textContent === title,
        title,
      );
      if (index === 0 || index === 3 || index === 6)
        await shot(`step-${index + 1}`);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `${name} ${title}: page wider than the viewport`,
      );
      await page
        .locator(".coach")
        .getByRole("button", {
          name: index === titles.length - 1 ? "Done" : "Next",
          exact: true,
        })
        .click();
    }
    await page.locator(".coach").waitFor({ state: "detached" });
    await completed;

    // Reports has no matching anchor and never inherits a Sessions trigger.
    stored = {};
    await page.goto(`${origin}/sessions?view=reports`);
    await page
      .getByRole("heading", { name: "Reports", exact: true })
      .first()
      .waitFor();
    assert.equal(await page.locator(".coach").count(), 0);
    assert.equal(await button(page, "Tour").count(), 0);
    // The current app offers replay. More actions stays local to its page.
    stored = Object.fromEntries(
      ["teams-manage", "sharpening-manage"].map((id) => [
        id,
        { status: "done", version: 1, step: 0, updatedAt: 1 },
      ]),
    );
    for (const [path, label, heading] of [
      ["sessions", "Manage sharpening", "Schedule a session"],
      ["teams", "Manage teams", "Add a team"],
    ]) {
      await page.goto(`${origin}/${path}`);
      // Neither page keeps a menu of its own: the tour is replayed from the app's.
      await (path === "teams"
        ? page.locator('[data-tour="teams-add"]')
        : page.getByText("Sunday team game").first()
      ).waitFor();
      assert.equal(await button(page, "More actions").count(), 0);
      const picker = await chooseTour(page);
      await shot(`${path}-menu`);
      await button(picker, label).click();
      await card(heading).waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".coach").waitFor({ state: "detached" });
    }
    console.log(`${name}: sharpening tour passed`);
    await context.close();
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
