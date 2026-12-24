import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { APP_NAMES } from "../src/core/app-names.ts";
import { cleanServerName } from "../src/server-name.ts";
import { signedInPage, signInPage } from "../src/web-routes.ts";
import { accountTrigger, openAccount, openClubs } from "./account-controls.mjs";
import {
  assertLayerFits,
  assertOfficeHeader,
  assertToastClear,
  fixtureMedia,
  headerTeam,
  serverIcon,
} from "./browser-media.mjs";
import { chromium } from "./browsers.mjs";
import { checkActivity } from "./check-activity.mjs";
import { applyLocal } from "./local-accounts.mjs";
import { checkOfficeHome } from "./office-home-check.mjs";
import { officeRead } from "./office-home-fixture.mjs";
import {
  assertTapTargets,
  closeOfficeMenu,
  officeBar,
  officeDestinations,
  officeLink,
  officeMenu,
  openOffice,
  openOfficeGroup,
  openStaffActions,
  targetSize,
} from "./office-navigation.mjs";
import { checkOfficeService } from "./office-service-check.mjs";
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
  ].filter(([name]) => !process.env.ONLY || name === process.env.ONLY)) {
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
    // The Teams page's own read answers with Teams off too.
    await page.route(`${origin}/api/teams?*`, (route) =>
      route.fulfill({
        json: {
          manager: true,
          csrf: "csrf",
          teams: [],
          links: [],
          roles: [],
          channels: [],
          logos: [],
          leagueLogos: [],
          leagueOptions: [],
          suggestions: [],
        },
      }),
    );
    await page.route(`${origin}/api/team/overview-games**`, (route) =>
      route.fulfill({ json: { teams: [], games: [], likely: [] } }),
    );
    await page.route(`${origin}/api/team/league**`, (route) =>
      route.fulfill({
        json: { csrf: "", teams: [], held: [], features: {} },
      }),
    );
    await page.route(`${origin}/api/team/players**`, (route) =>
      route.fulfill({
        json: {
          guildId: new URL(route.request().url()).searchParams.get("guild"),
          manager: true,
          csrf: "",
          timeZone: "America/Los_Angeles",
          league: { roster: false },
          teams: [],
          players: [],
        },
      }),
    );
    const officeReads = [];
    page.on("request", (request) => {
      const { pathname, searchParams } = new URL(request.url());
      if (pathname.startsWith("/api/"))
        officeReads.push(
          pathname === "/api/settings"
            ? searchParams.has("home")
              ? "home"
              : searchParams.has("sync")
                ? "history"
                : "settings"
            : pathname,
        );
    });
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
              task: "Drop-in",
              attempts: [{ id: "3", at: 1893571200000, outcome: "Failed" }],
            },
          ],
        });
      if (route.request().method() === "GET") {
        await route.fulfill({
          json: officeRead(
            new URL(route.request().url()).searchParams,
            fixture,
            enabledModules,
          ) ?? { ...settingsFixture, equipment, enabledModules },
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
      .getByRole("heading", { name: "This week", exact: true })
      .waitFor()
      .catch(async (error) => {
        console.error(await page.locator("body").textContent());
        throw error;
      });
    // A failed sync is a row to fix, with its way to the attempts.
    const failedSync = page
      .getByRole("main")
      .getByRole("listitem")
      .filter({ hasText: "Harbor Ice drop-in failed" });
    await failedSync.getByRole("link", { name: "Details" }).waitFor();
    // The held league changes and the low rings are read after the first answer.
    await page.getByText("2 league changes", { exact: true }).waitFor();
    await page.getByRole("link", { name: "All games", exact: true }).waitFor();
    await assertOfficeHeader(page, { name: "North Shore" });
    // The list at the side names each team, so a wide screen reads them once.
    // A phone does not until its list is opened.
    const listed =
      width >= 768 ? ["/api/team/overview", "/api/team/suspensions"] : [];
    // Only the group of the page stands open, so its rows wait closed.
    if (listed.length)
      await page
        .locator(".shell-everything__row[href*='/teams/']")
        .first()
        .waitFor({ state: "attached" });
    assert.deepEqual(
      officeReads
        .filter(
          (r) =>
            [
              "home",
              "history",
              "settings",
              "/api/dashboard",
              "/api/profiles",
            ].includes(r) || r.startsWith("/api/team/"),
        )
        .sort(),
      [
        ...listed,
        "/api/dashboard",
        "/api/team/league",
        "/api/team/overview-games",
        "/api/team/players",
        "history",
        "home",
        "settings",
      ].sort(),
    );
    await assertTapTargets(failedSync.getByRole("link"));
    assert.equal(
      await page
        .locator("main .game-hero, main .team-control, main .sport-session")
        .count(),
      0,
    );
    assert.equal(await page.getByRole("link", { name: /Scan/ }).count(), 0);
    for (const [name, section, param, value] of [
      [/^Review$/, "/league", "part", "review"],
      [/^Open posts$/, "/settings/sharpening", "part", "posts"],
      [/^Choose rinks$/, "/settings/ice-times", "part", "rinks"],
      [/^Details$/, "/sync-history", "source", "2"],
    ]) {
      const address = new URL(
        await page
          .locator("main")
          .getByRole("link", { name })
          .getAttribute("href"),
        origin,
      );
      assert.equal(address.pathname, section);
      assert.equal(address.searchParams.get(param), value);
      assert.equal(address.searchParams.get("guild"), "100000000000000002");
      assert.equal(address.searchParams.has("team"), false);
    }
    await page.screenshot({
      path: `${output}/overview-${name}.png`,
      fullPage: true,
    });
    // The brand faces are served by the app itself, never by a third party.
    const faces = await page.evaluate(async () => {
      await document.fonts.ready;
      const loaded = [...document.fonts]
        .filter((face) => face.status === "loaded")
        .map((face) => face.family.replaceAll('"', ""));
      return ["Inter", "Archivo"].map((family) => loaded.includes(family));
    });
    assert.deepEqual(faces, [true, true], `${name}: brand fonts loaded`);
    const sheet = officeMenu(page, "Staff actions");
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
    const banner = page.getByRole("banner");
    assert.equal(
      await banner.getByRole("combobox").count(),
      0,
      "Server navigation is never scoped to a team",
    );
    assert.equal(
      await page.getByRole("button", { name: "Menu", exact: true }).count(),
      0,
      `${name}: no Menu button on the dashboard shell`,
    );

    // A phone has the four places at its foot. Wider, they stand at the side.
    const head = await banner.boundingBox();
    const stand = async (at, tall) => {
      const places = page.getByRole("navigation", {
        name: "Places",
        exact: true,
      });
      await places.filter({ visible: true }).waitFor();
      const box = await places.filter({ visible: true }).boundingBox();
      if (at < 768) {
        assert.equal(box.x + box.width, at, "the bar spans the width");
        assert.equal(box.y + box.height, tall, "the bar sits at the bottom");
      } else {
        assert.equal(box.x, 0, "the places stand at the left edge");
        assert.ok(box.width < at / 2, "the page stands beside the places");
      }
    };
    await stand(width, height);
    const size = await targetSize(page);
    if (name === "desktop") {
      const front = tabBar.locator('a[aria-current="page"]');
      await front.focus();
      for (const next of [1100, 820, width]) {
        await page.setViewportSize({ width: next, height });
        await stand(next, height);
        assert(
          await front.evaluate((node) => node.matches(":focus")),
          `The marked place lost keyboard focus at ${next}px`,
        );
        await screenshot(`places-${next}`);
      }
    }
    const places = await openOffice(page);
    assert.equal(
      await places.locator('a[aria-current="page"]').count(),
      1,
      "one current place",
    );
    assert.deepEqual(
      await places
        .locator('a[aria-current="page"] .shell-everything__name')
        .allTextContents(),
      ["This week"],
    );
    assert.ok(head.height >= size);
    await closeOfficeMenu(places);
    assert.equal(
      await banner
        .getByRole("button", { name: "Front Office, switch app", exact: true })
        .count(),
      1,
    );
    const panel = await openAccount(page);
    const account = panel.getByRole("link", { name: "Account", exact: true });
    await panel
      .getByRole("link", { name: "Server settings", exact: true })
      .waitFor();
    await panel
      .getByRole("link", { name: "My profile", exact: true })
      .waitFor();
    await page.screenshot({ path: `${output}/office-account-${name}.png` });
    const url = new URL(await account.getAttribute("href"), origin);
    assert.equal(url.pathname, "/account");
    assert.equal(url.searchParams.get("guild"), "100000000000000002");
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    // The app chooser resumes the same page. Every place is a real address,
    // and server-wide work carries no team filter.
    await banner
      .getByRole("button", { name: "Front Office, switch app" })
      .click();
    const chooser = page.getByRole("dialog", { name: "Switch apps" });
    await chooser
      .getByRole("link", { name: "Front Office", exact: true })
      .click();
    await chooser.waitFor({ state: "hidden" });
    const everywhere = await openOffice(page);
    for (const [group, labels] of [
      ["settings", ["Time zone", "Channels"]],
      ["team", ["People", "Teams"]],
      ["sharpening", ["Sessions", "Offers"]],
      ["ice", ["Area and rinks", "Weekly posts"]],
    ]) {
      const section = everywhere.locator(`section[data-group="${group}"]`);
      const fold = section.locator('button[aria-expanded="false"]');
      if (await fold.count()) await fold.click();
      for (const label of labels) {
        const link = section
          .locator("a")
          .filter({ has: page.getByText(label, { exact: true }) });
        await link.first().waitFor();
        const address = new URL(
          await link.first().getAttribute("href"),
          origin,
        );
        assert.equal(address.searchParams.has("team"), false, label);
      }
      await assertTapTargets(section.locator("a.shell-everything__row"));
      await screenshot(`places-${group}`);
    }
    await closeOfficeMenu(everywhere);
    await navigation("Sessions");
    await page.waitForURL(
      (url) => url.pathname === "/sessions" && !url.searchParams.has("team"),
    );
    assert.equal(await teamControl.count(), 0, "Sessions is server-wide");
    await navigation("This week");
    await page.waitForURL(
      (url) => url.pathname === "/dashboard" && !url.searchParams.has("team"),
    );
    await openStaffActions(page);
    await assertTapTargets(sheet.locator("a,button"));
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
    await accountTrigger(page).focus();
    await page.keyboard.press("Enter");
    await sheet.waitFor();
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await page.waitForFunction(() =>
      document.activeElement?.matches('[data-tour="shell-account"]'),
    );
    const servers = await openClubs(page, "North Shore");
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
      .getByRole("heading", { name: "This week", exact: true })
      .waitFor();
    await navigation("Reports");
    await page.waitForURL(
      (url) =>
        url.pathname === "/sessions" &&
        url.searchParams.get("view") === "reports" &&
        url.searchParams.get("guild") === "100000000000000009",
    );
    const reports = page.locator("main");
    // The frame speaks the name until the page's own heading stands.
    await reports
      .locator("h1:not([data-spoken])")
      .getByText("Reports", { exact: true })
      .waitFor();
    await reports.locator("h1[data-spoken]").waitFor({ state: "detached" });
    assert.equal(
      await reports
        .getByRole("heading", { name: "Reports", exact: true })
        .count(),
      1,
    );
    // The server's totals stand under what was sharpened.
    const totals = reports.getByRole("list", { name: "Totals" });
    await totals.getByRole("listitem").first().waitFor();
    assert.deepEqual(
      await totals
        .getByRole("listitem")
        .evaluateAll((rows) =>
          rows.map((row) => [
            row.querySelector(".list-row__name").textContent,
            row.querySelector(".list-row__fact").textContent,
          ]),
        ),
      [
        ["Players registered", "9"],
        ["Teams", "3"],
      ],
    );
    await assertTapTargets(totals.getByRole("link"));
    const registered = new URL(
      await totals
        .getByRole("link", { name: /Players registered/ })
        .getAttribute("href"),
      origin,
    );
    assert.equal(registered.pathname, "/people");
    assert.equal(registered.searchParams.get("show"), "registered");
    assert.equal(registered.searchParams.get("guild"), "100000000000000009");
    const served = fixture.people.filter((person) => person.completed > 0);
    for (const [group, label, file] of [
      ["By hollow", "Usage by hollow", "sharpen-hollows.csv"],
      ["By person", "Reservations by person", "sharpen-people.csv"],
    ]) {
      await reports.getByRole("radio", { name: group }).check({ force: true });
      await reports.getByRole("region", { name: label }).waitFor();
      assert.equal(
        await reports.locator(".report-controls strong").textContent(),
        group === "By hollow"
          ? `${fixture.stats.completed} sharpenings`
          : `${served.length} people served`,
      );
      assert.equal(await reports.locator("table").count(), 1);
      const chart = reports.getByRole("figure", {
        name: "Sharpenings by hollow",
      });
      if (group === "By person") {
        assert.equal(await chart.count(), 0);
        await assertTapTargets(reports.getByRole("link"));
      } else {
        assert.deepEqual(await chart.locator("dd").allTextContents(), [
          "33.3%",
          "22.2%",
          "22.2%",
          "22.2%",
        ]);
      }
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
    await navigation("Settings");
    const index = page.getByRole("main");
    await index.getByRole("switch", { checked: true }).first().waitFor();
    assert.equal(await index.getByRole("switch", { checked: true }).count(), 3);
    const rinks = new URL(
      await index
        .getByRole("link", { name: /Area and rinks/ })
        .getAttribute("href"),
      origin,
    );
    assert.equal(rinks.pathname, "/settings/ice-times");
    assert.equal(rinks.searchParams.get("part"), "rinks");

    await navigation("This week");
    await failedSync.waitFor();
    await screenshot("overview");

    await navigation("League");
    await page
      .locator(".office-league__places")
      .getByRole("radio", { name: "History" })
      .click({ force: true });
    await page.waitForURL((url) => url.pathname === "/sync-history");
    const sources = page.getByRole("list", { name: "Sources" });
    await sources.getByRole("button", { name: "Ice Owls" }).click();
    await page
      .getByRole("list", { name: "Attempts" })
      .getByText("Retrying", { exact: true })
      .waitFor();
    await page.getByText("Missing or unrecognized player position").waitFor();
    await screenshot("sync");
    if (width < 820) {
      const sheet = page.getByRole("dialog", { name: "Roster" });
      await assertLayerFits(sheet, "sync attempts");
      await page.keyboard.press("Escape");
      await sheet.waitFor({ state: "hidden" });
    }
    await sources.getByRole("button", { name: "Harbor Ice" }).waitFor();
    await navigation("Hollows");
    await page.getByRole("heading", { name: "Hollows", exact: true }).waitFor();
    // A wide screen reads the rings as a table; a narrow one as rows that open.
    const wide = width >= 1100;
    const cut = ring.label.replace(/["″]$/, "″");
    const stock = wide
      ? page.getByRole("table", { name: "Rings on offer" })
      : page.getByRole("list", { name: "Rings on offer" });
    await stock.waitFor();
    assert.equal(
      wide
        ? await stock.getByRole("button", { name: /^Actions for / }).count()
        : await stock.getByRole("listitem").count(),
      4,
    );
    await screenshot("hollows");
    await assertTapTargets(
      wide
        ? stock.getByRole("button", { name: /^Actions for / })
        : stock.getByRole("button"),
    );
    async function assertSubmittedError(dialog) {
      const error = dialog.getByRole("alert");
      await error.waitFor();
      assert.ok(
        await error.evaluate((said) => {
          const { top, bottom, left, width } = said.getBoundingClientRect();
          return [top + 3, (top + bottom) / 2, bottom - 3].every((y) =>
            said.contains(document.elementFromPoint(left + width / 2, y)),
          );
        }),
        "A refused save is said where it can be seen",
      );
    }

    if (name === "phone")
      await page.setViewportSize({ width: 320, height: 568 });
    // From 1100 px a task stands in the side pane, below that in a sheet.
    const task = (title) =>
      page.getByRole(wide ? "region" : "dialog", { name: title, exact: true });
    const usage = task("Record usage");
    await page
      .getByRole("button", { name: "Record usage", exact: true })
      .click();
    await usage.getByRole("textbox", { name: "Pairs" }).fill("2");
    const passes = usage.getByRole("textbox", { name: "Passes a blade" });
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
    const record = (label = "Record usage") =>
      usage.getByRole("button", { name: label, exact: true }).click();
    const attempt = await written(record);
    await usage.getByText("Usage is still saving.").waitFor();
    await assertSubmittedError(usage);
    assert.equal(attempt.uses, 2);
    assert.equal(attempt.cyclesPerBlade, 6);
    await assertLayerFits(usage, "Record usage");
    await screenshot("usage-retry");
    assert.deepEqual(await written(() => record("Try again")), attempt);
    await usage.waitFor({ state: "hidden" });
    const changed = hollows.find((item) => item.id === attempt.hollow);
    await stock
      .getByText(
        wide
          ? `${changed.cycle_capacity - changed.cycles_used} of ${changed.cycle_capacity}`
          : `${changed.cycle_capacity - changed.cycles_used} cycles`,
      )
      .first()
      .waitFor();
    if (name === "phone") {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
    }
    const remaining = task("Set remaining");
    async function openAdjustment() {
      if (wide) {
        await stock
          .getByRole("button", { name: `Actions for ${cut}`, exact: true })
          .click();
        await page.getByRole("menuitem", { name: "Set remaining" }).click();
      } else {
        await stock
          .getByRole("button", { name: new RegExp(`${cut}.*cycles`) })
          .click();
        await page
          .getByRole("dialog", { name: cut, exact: true })
          .getByRole("button", { name: "Set remaining" })
          .click();
      }
      await remaining.getByRole("textbox", { name: "New count" }).fill("80");
    }
    const adjust = (label = "Set remaining") =>
      remaining.getByRole("button", { name: label, exact: true }).click();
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
    assert.equal(await page.getByText("Ring life updated").count(), 0);
    const beforeRefresh = writes.length;
    const refreshed = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/dashboard",
    );
    if (name === "tablet") await page.keyboard.press("Escape");
    else
      await remaining
        .getByRole("button", { name: "Refresh", exact: true })
        .click();
    await refreshed;
    await remaining.waitFor({ state: "hidden" });
    // The list stays on screen, so focus goes back to what opened the form.
    const opener = wide
      ? stock.getByRole("button", { name: `Actions for ${cut}`, exact: true })
      : stock.getByRole("button", { name: new RegExp(`${cut}.*cycles`) });
    await page.waitForFunction(
      (node) => document.activeElement === node,
      await opener.elementHandle(),
    );
    assert.equal(writes.length, beforeRefresh);
    await openAdjustment();
    const first = await written(adjust);
    await remaining.getByText(/still saving/).waitFor();
    await assertSubmittedError(remaining);
    assert.equal(await page.getByText("Ring life updated").count(), 0);
    assert.equal(first.generation, ring.generation);
    assert.equal(first.equipmentEpoch, equipment.epoch);
    assert.equal(first.remaining, 80);
    assert.notEqual(first.requestId, stale.requestId);
    await screenshot("remaining-retry");
    assert.deepEqual(await written(() => adjust("Try again")), first);
    await remaining.waitFor({ state: "hidden" });
    if (name === "phone")
      await page.evaluate(() => {
        document.documentElement.style.removeProperty("font-size");
      });
    await page.getByText("Ring life updated").waitFor();
    await stock
      .getByText(wide ? "80 of 320" : "80 cycles")
      .first()
      .waitFor();
    await page
      .getByRole("button", { name: "Hollows on offer" })
      .filter({ visible: true })
      .click();
    const availability = task("Hollows on offer");
    assert.equal(
      await availability.getByRole("button", { pressed: true }).count(),
      4,
    );
    await assertTapTargets(availability.getByRole("button", { pressed: true }));
    await screenshot("availability");
    const saveOffer = availability.getByRole("button", {
      name: "Save",
      exact: true,
    });
    assert.ok(await saveOffer.isDisabled(), "Nothing changed, nothing to save");
    await availability
      .locator('button[aria-pressed="false"]')
      .filter({ visible: true })
      .first()
      .click();
    const inventorySaved = await written(() => saveOffer.click());
    await page
      .getByRole("status")
      .filter({ hasText: "Availability saved" })
      .waitFor();
    assert.equal(inventorySaved.action, "inventory");
    assert.equal(inventorySaved.ids.length, 5);

    await navigation("Sessions");
    const sessionRows = page.locator(".session-row");
    await sessionRows.first().waitFor();
    const sessionBadges = await sessionRows.locator(".badge").allTextContents();
    for (const text of sessionBadges)
      assert.match(text, /^(Full|Cancelled|Post failed|Retrying)$/);
    assert.ok(
      (await sessionRows.allTextContents()).some((text) =>
        /\d+ of \d+ booked/.test(text),
      ),
    );
    const detail = page.locator(".office-session");
    const dismissSession = async () => {
      await page
        .getByRole("button", {
          name: width >= 1024 ? "Close session details" : "Close",
          exact: true,
        })
        .click();
      await detail.waitFor({ state: "hidden" });
      assert.equal(new URL(page.url()).searchParams.has("session"), false);
    };
    const failedRow = sessionRows.filter({ hasText: failedPost.description });
    await failedRow.getByRole("button").click();
    const resend = detail.getByRole("button", { name: "Repost" });
    const repost = await written(() => resend.click());
    assert.equal(repost.sessionId, failedPost.id);
    assert.equal(repost.expectedSession.channelId, failedPost.channelId);
    await detail.getByText("This announcement is still retrying.").waitFor();
    await failedRow.getByText("Retrying", { exact: true }).waitFor();
    assert.equal(await resend.count(), 0);
    await screenshot("repost-refused");
    // Keep the same detail open, even when it is a modal sheet.
    const refreshPost = async () => {
      const reply = page.waitForResponse(
        (response) => new URL(response.url()).pathname === "/api/dashboard",
      );
      await page.evaluate(() =>
        window.dispatchEvent(new Event("visibilitychange")),
      );
      await reply;
    };
    Object.assign(failedPost, { deliveryActive: 0, deliveryAttempts: 3 });
    await refreshPost();
    await resend.waitFor();
    await failedRow.getByText("Post failed", { exact: true }).waitFor();
    assert.equal(await detail.getByText(/still retrying/).count(), 0);
    Object.assign(failedPost, {
      messageId: "100000000000000019",
      deliveryActive: 1,
      deliveryAttempts: 0,
      deliveryError: null,
    });
    await refreshPost();
    await resend.waitFor({ state: "hidden" });
    assert.equal(
      await detail
        .getByText(/still retrying|Post failed|Retrying the post/)
        .count(),
      0,
    );
    assert.equal(await failedRow.locator(".badge").count(), 0);
    await dismissSession();
    const closed = sessionRows.filter({ hasText: "Tuesday game" });
    await closed.getByRole("button").click();
    await detail.getByRole("link", { name: "Event view" }).waitFor();
    assert.equal(await closed.getByText("Ended", { exact: true }).count(), 0);
    await detail.getByRole("button", { name: /^More for / }).click();
    await page.getByRole("menuitem", { name: "Open in Discord" }).waitFor();
    assert.equal(
      await page.getByRole("menuitem", { name: "Cancel session" }).count(),
      0,
    );
    assert.equal(
      await page.getByRole("menuitem", { name: "Edit session" }).count(),
      0,
    );
    await page.keyboard.press("Escape");
    await screenshot("session-complete");
    await dismissSession();
    await screenshot("sessions");
    await sessionRows
      .filter({ hasText: "Sunday team game" })
      .getByRole("button")
      .click();
    await detail.waitFor();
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
    const targetHollow = fixture.hollows
      .find((hollow) => hollow.id === "radius-5_8")
      .label.replace('"', "″");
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
      .filter({ hasText: "Sharpening saved" })
      .waitFor();
    assert.equal(sharpened.actualHollow, "radius-5_8");
    assert.equal(sharpened.pairs, 1);
    assert.equal(sharpened.cyclesPerBlade, expectedPasses);
    assert.equal(
      sharpened.profileId,
      fixture.sessions[0].reservations[0].user_id,
    );
    assert.equal(sharpened.hollowChangeConfirmed, true);
    assert.equal(sharpened.ringGeneration, ring.generation);
    assert.equal(sharpened.expectedCompletedAt, null);
    assert.equal(
      sharpened.expectedBookedHollow,
      fixture.sessions[0].reservations[0].hollow_id,
    );
    await completion.waitFor({ state: "hidden" });
    await dismissSession();

    await page.getByRole("button", { name: "Schedule", exact: true }).click();
    // A sheet on a narrow window, the side pane on a wide one.
    const form = page
      .locator(':is([role="dialog"], .shell-side--task)')
      .filter({
        has: page.getByRole("heading", {
          name: "Schedule session",
          exact: true,
        }),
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

    await navigation("Hollow requests");
    await page
      .getByRole("heading", { name: "Hollow requests", exact: true })
      .waitFor();
    await screenshot("requests");
    const actionsFor = (who) =>
      page.getByRole("button", { name: new RegExp(`^Actions for ${who}`) });
    const stockBefore = structuredClone(hollows);
    const fulfil = async () => {
      await actionsFor("Yuki").click();
      await page.getByRole("menuitem", { name: "Mark done" }).click();
    };
    await fulfil();
    const decision = page.getByRole("dialog", {
      name: /^Mark Yuki.* request done\?$/,
    });
    await decision.getByText(/stays unavailable for booking/).waitFor();
    await screenshot("requests-resolve");
    const beforeCancel = writes.length;
    await decision.getByRole("button", { name: "Keep it" }).click();
    await decision.waitFor({ state: "hidden" });
    assert.equal(writes.length, beforeCancel);
    await fulfil();
    const resolved = await written(() =>
      decision.getByRole("button", { name: "Mark done" }).click(),
    );
    assert.equal(resolved.action, "request-resolve");
    assert.equal(resolved.outcome, "resolved");
    await actionsFor("Yuki").waitFor({ state: "detached" });
    assert.deepEqual(hollows, stockBefore);
    await actionsFor("Alex").click();
    await page.getByRole("menuitem", { name: "Dismiss" }).click();
    const dismissing = page.getByRole("dialog", {
      name: /^Dismiss Alex.* request\?$/,
    });
    const dismissed = await written(() =>
      dismissing.getByRole("button", { name: "Dismiss", exact: true }).click(),
    );
    assert.equal(dismissed.outcome, "dismissed");
    await actionsFor("Alex").waitFor({ state: "detached" });
    // The refreshed list can arrive before Back finishes dismissing the task.
    await page.waitForFunction(
      () => !window.history.state?.workDialog && !window.history.state?.layers,
    );
    assert.deepEqual(hollows, stockBefore);
    // Inventory is a separate operation. Enabled but empty is still unavailable.
    const requested = hollows.find((item) => item.id === resolved.hollow);
    requested.enabled = 1;
    requested.cycles_used = requested.cycle_capacity;
    await page.reload();
    await actionsFor("Sam").waitFor();
    const tell = page.getByRole("button", { name: /^Tell Sam/ });
    assert.equal(await tell.count(), 0);
    requested.cycles_used = 0;
    await page.reload();
    await tell.waitFor();
    // The menu reads the same module list as Settings.
    assert.ok((await officeDestinations(page)).includes("Games"));
    await navigation("Settings");
    await page
      .locator(".office-settings__group[data-module] h2")
      .first()
      .waitFor();
    // Both modules ship on: each switch says what stops before it turns off.
    // One row per registered module, in registry order, from the settings read.
    const moduleRows = page.locator(".office-settings__group[data-module] h2");
    assert.deepEqual(await moduleRows.allTextContents(), [
      "Teams",
      "Sharpening",
      "Ice Times",
    ]);
    const switchButton = (state, module) =>
      page.getByRole("switch", {
        checked: state === "off",
        name: module,
        exact: true,
      });
    const teamsOff = switchButton("off", "Teams");
    const teamsOn = switchButton("on", "Teams");
    const sharpeningOff = switchButton("off", "Sharpening");
    const sharpeningOn = switchButton("on", "Sharpening");
    async function flip(state, module) {
      await switchButton(state, module).click();
      const dialog = page.getByRole("dialog", {
        name: `Turn ${state} ${module}?`,
        exact: true,
      });
      const payload = await written(() =>
        dialog
          .getByRole("button", { name: `Turn ${state}`, exact: true })
          .click(),
      );
      await page
        .getByRole("status")
        .filter({ hasText: `${module} turned ${state}` })
        .waitFor();
      return payload;
    }
    // The menu as it stands: shown links checked, then a screenshot of it and of Settings.
    async function modulesShot(label, shown, hidden) {
      await tabBar.waitFor();
      // On a phone the team list is read when the places are opened.
      if (shown.includes("League")) {
        const places = await openOffice(page);
        await places
          .getByText("League", { exact: true })
          .waitFor({ state: "attached" });
      }
      const found = await officeDestinations(page);
      // With a league, the history is a tab of League and has no place of its own.
      const history = shown.includes("League") ? [] : ["Sync history"];
      for (const link of [...shown, "Settings", ...history])
        assert.ok(
          found.includes(link),
          `${name}: ${link} missing with ${label}`,
        );
      for (const link of [...hidden, "Scan"])
        assert.ok(
          !found.includes(link),
          `${name}: ${link} shown with ${label}`,
        );
      const server = await openOfficeGroup(page, "Server");
      await screenshot(`${label}-menu`);
      await closeOfficeMenu(server);
      await screenshot(`${label}-settings`, true);
    }
    const sharpeningLinks = [
      "Reports",
      "Bookings",
      "Session posts",
      "Equipment",
      "Sessions",
      "Hollows",
      "Hollow requests",
      "Labels",
    ];
    const teamLinks = [
      "Games",
      "Teams",
      "League",
      "Rulebook",
      "Team defaults",
      "Rulebooks",
    ];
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
      .filter({ hasText: "Teams turned off" })
      .waitFor();
    await teamsOn.waitFor();
    // Teams keeps its place while it is off: its page holds the switch that turns it on.
    const otherTeamLinks = teamLinks.filter((link) => link !== "Teams");
    await modulesShot(
      "team-off",
      ["This week", "People", "Teams", ...sharpeningLinks],
      otherTeamLinks,
    );
    await navigation("Teams");
    await page.waitForURL(/\/teams(\?|$)/);
    await page.getByText("No teams", { exact: true }).waitFor();
    await teamsOn.waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Add team" }).count(),
      0,
      `${name}: Add team offered with Teams off`,
    );
    await screenshot("team-off-teams", true);
    await navigation("Settings");
    await teamsOn.waitFor();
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
      name: "Turn off Sharpening?",
      exact: true,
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
      .filter({ hasText: "Sharpening turned off" })
      .waitFor();
    await sharpeningOn.waitFor();
    await modulesShot(
      "sharpening-off",
      ["This week", "People", ...teamLinks],
      [...sharpeningLinks],
    );
    // The Sharpening pages of Settings follow the module: they leave the settings menu.
    const settingsLink = (title) =>
      page
        .locator(".office-settings")
        .getByRole("link", { name: new RegExp(`^${title}`) });
    for (const title of ["Bookings", "Equipment", "Session posts", "Offers"])
      assert.equal(
        await settingsLink(title).count(),
        0,
        `${name}: ${title} shown with Sharpening off`,
      );
    await flip("off", "Teams");
    await modulesShot(
      "both-off",
      ["This week", "Teams"],
      ["People", ...sharpeningLinks, ...otherTeamLinks],
    );
    assert.equal((await flip("on", "Teams")).on, true);
    assert.equal((await flip("on", "Sharpening")).on, true);
    await sharpeningOff.waitFor();
    // The menu follows its own read of the settings, after the switch itself.
    await settingsLink("Bookings").waitFor();
    for (const title of ["Bookings", "Equipment", "Session posts", "Offers"])
      assert.equal(
        await settingsLink(title).count(),
        1,
        `${name}: ${title} missing with Sharpening on`,
      );
    await page.goto(`${origin}/settings/sharpening`);
    await page
      .getByRole("heading", { name: "Bookings", exact: true })
      .waitFor();
    const save = page
      .locator("main")
      .getByRole("button", { name: "Save", exact: true });
    // The save bar stands only while something typed is not saved.
    assert.equal(await save.count(), 0);
    await page.getByRole("spinbutton", { name: "Slot length" }).fill("6");
    const slotsSaved = await written(() => save.click());
    await page
      .getByRole("status")
      .filter({ hasText: "Bookings saved" })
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
    await page.route(`${origin}/api/team/overview**`, noLeague);
    await page.goto(`${origin}/league?guild=100000000000000009`);
    await page.waitForURL(/\/teams(\?|$)/);
    assert.equal(
      await page.getByRole("heading", { name: "League", exact: true }).count(),
      0,
      `${name}: League page was shown`,
    );
    await page.unroute(`${origin}/api/team/overview**`, noLeague);
    await page.goto(`${origin}/settings/sharpening?part=equipment`);
    await page
      .getByRole("heading", { name: "Equipment", exact: true })
      .waitFor();
    await page.getByRole("combobox", { name: "Source" }).click();
    await page
      .getByRole("option", { name: "North Shore", exact: true })
      .click();
    await save.click();
    await page
      .getByRole("status")
      .filter({ hasText: "Equipment saved" })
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
      .filter({ hasText: "Equipment saved" })
      .last()
      .waitFor();
    assert.equal(
      writes.findLast((w) => w.action === "equipment-pool").confirmLeavePool,
      equipment.id,
    );
    await page.goto(`${origin}/emojis`, { waitUntil: "networkidle" });
    await page.locator("#emoji-grid li:not(.is-wait)").first().waitFor();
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
    await page.getByLabel("Search emojis", { exact: true }).fill("hollow_1_2");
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
    await page.getByLabel("Search emojis", { exact: true }).fill("hollow");
    assert.match(await failure.textContent(), /^Emojis did not load/);
    assert.equal(await page.locator("#emoji-grid li").count(), 0);
    await refresh.click();
    await page.locator("#emoji-grid li:not(.is-wait)").first().waitFor();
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
      // The closed theme picker keeps a Cancel link for readers without scripts.
      const links = page.locator("main a").filter({ visible: true });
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
    for (let index = 0; index < 10; index += 1) {
      await page.keyboard.press("Tab");
      order.push(
        await page.evaluate(
          () =>
            document.activeElement.labels?.[0]?.textContent ??
            document.activeElement.textContent,
        ),
      );
    }
    assert.deepEqual(order, [
      "Skip to content",
      "Sharpen",
      "Theme",
      "Continue with Discord",
      "Email",
      "Continue",
      "Guides",
      "Terms",
      "Privacy",
      "support@sharpen.here",
    ]);
    const surface = page.locator(".auth");
    assert.equal(
      await surface
        .locator(":scope > header, :scope > main, :scope > footer")
        .count(),
      3,
    );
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
    assert.equal(await page.locator(".entry-server").count(), 0);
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
    // The name is on the sweater; the heading says it to a screen reader.
    await page
      .getByRole("heading", {
        name: "Signed in as Morgan Lee, 00",
        exact: true,
      })
      .waitFor();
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
  const callback = await page.goto(`${origin}/auth/finish`);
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
    // Starting sign-in stores the OAuth state in the preview's accounts DB.
    if (["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname))
      await applyLocal(origin);
    const oauth = await context.request.get(
      `${origin}/auth/discord?interactive=1`,
      { maxRedirects: 0 },
    );
    assert.equal(oauth.status(), 302);
    const state = new URL(oauth.headers().location).searchParams.get("state");
    await page.goto(
      `${origin}/auth/callback/discord?${new URLSearchParams({ error: "access_denied", state })}`,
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
  await checkOfficeHome(browser, origin, fixture, output);
  await checkOfficeService(browser, origin, fixture, output);
  await checkActivity(browser, origin, fixture, output);
  assert.deepEqual(failures, []);
  console.log(`Screenshots: ${output}`);
} finally {
  await browser.close();
}
