import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { openClubs } from "./account-controls.mjs";
import { chromium } from "./browsers.mjs";
import { officeRead } from "./office-home-fixture.mjs";
import {
  closeOfficeMenu,
  officeBar,
  officeDestinations,
  officeLink,
  openOfficeGroup,
  openStaffActions,
  refreshOffice,
} from "./office-navigation.mjs";
import { mePayload } from "./player-checks/fixture.mjs";
import { asSaid } from "./said.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-modules-review";
const fixture = JSON.parse(
  await fs.readFile(
    new URL("../test/fixtures/dashboard.json", import.meta.url),
    "utf8",
  ),
);
fixture.panels ??= [];
fixture.equipment ??= {
  id: "fixture-pool",
  epoch: 0,
  members: ["100000000000000002"],
  shared: false,
  exclusive: false,
};
const guild = "100000000000000002";
const longClub = "International Hockey Academy of the Pacific Northwest";
const second = { id: "100000000000000009", name: "Harbor Hockey" };
const ALL = ["team", "sharpening", "stick-puck"];
await fs.mkdir(output, { recursive: true });

const member = {
  administrator: false,
  manager: false,
  operator: false,
  scheduler: false,
};
const roles = {
  administrator: {
    administrator: true,
    manager: true,
    operator: true,
    scheduler: true,
  },
  manager: { ...member, manager: true, scheduler: true },
  sharpener: { ...member, operator: true },
  organizer: { ...member, scheduler: true },
  mixed: { ...member, manager: true, operator: true, scheduler: true },
  player: member,
  // As the server answers for anybody in it: Stride is theirs.
  member: { ...member, player: true },
  organizing: { ...member, scheduler: true, player: true },
  captain: member,
};
/** My profile in Stride reads the person there. */
const ownRead = (page) =>
  page.route(`${origin}/api/player/me?*`, (route) =>
    route.fulfill({
      json: { csrf: fixture.csrf, guildId: guild, ...mePayload() },
    }),
  );
const sharpeningPages = [
  "/sessions",
  "/hollows",
  "/requests",
  "/labels",
  "/s/ABCD1234EFGH",
];

const browser = await chromium.launch({ headless: true });
try {
  for (const [size, width, height] of [
    ["phone", 390, 844],
    ["tablet", 768, 1024],
    ["desktop", 1440, 1000],
  ]) {
    const compact = width <= 850;
    async function scenario(
      label,
      role,
      enabledModules,
      body,
      name = "North Shore",
    ) {
      const server = { id: guild, name };
      let who = roles[role];
      let changing = false;
      const context = await browser.newContext({
        viewport: { width, height },
        reducedMotion: "reduce",
        hasTouch: compact,
      });
      const page = await context.newPage();
      const failures = [];
      page.on("pageerror", (error) => failures.push(error.message));
      page.on("console", (message) => {
        if (
          message.type() === "error" &&
          message.text().includes("conditional-use-of-use")
        )
          failures.push(message.text());
      });
      const writes = [];
      const reads = [];
      const grants = () => ({
        ...who,
        operator:
          who.administrator ||
          (who.operator && enabledModules.includes("sharpening")),
        scheduler: who.scheduler && enabledModules.includes("sharpening"),
      });
      const staff = grants();
      const listing = label.startsWith("legacy-")
        ? [{ ...server, manager: false, scheduler: true }]
        : staff.manager || staff.operator || staff.scheduler
          ? [{ ...server, ...staff }]
          : role === "captain"
            ? [{ ...server, ...staff, member: true }]
            : [];
      if (label.endsWith("-schedule")) listing.push({ ...second, ...staff });
      const actor = { id: "100000000000000010", name: "Bombay" };
      page.on("response", (response) => {
        if (new URL(response.url()).pathname === "/api/profile")
          changing = false;
      });
      page.on("request", (request) => {
        const { pathname } = new URL(request.url());
        if (!pathname.startsWith("/api/")) return;
        reads.push(pathname);
        const { manager, operator, scheduler } = grants();
        if (
          (pathname === "/api/setup" && !manager) ||
          (pathname.startsWith("/api/team/") &&
            !changing &&
            (!manager || !enabledModules.includes("team"))) ||
          (pathname === "/api/settings" && !manager && !operator) ||
          (pathname === "/api/tours" &&
            (request.method() !== "GET" ||
              ![
                "player",
                ...(manager || operator || scheduler ? ["dashboard"] : []),
                ...(operator ? ["sharpening"] : []),
                ...(role === "captain" || manager ? ["gameday"] : []),
              ].includes(
                new URL(request.url()).searchParams.get("surface"),
              ))) ||
          (pathname === "/api/dashboard" &&
            (!enabledModules.includes("sharpening") ||
              (!operator && !scheduler))) ||
          ([
            "/api/labels",
            "/api/sharpening-events",
            "/api/event-roster",
          ].includes(pathname) &&
            !operator)
        ) {
          failures.push(`Forbidden request ${pathname}`);
        }
      });
      await page.route(`${origin}/api/servers**`, (r) =>
        r.fulfill({ json: { servers: listing } }),
      );
      await page.route(`${origin}/api/profile-servers**`, (r) =>
        r.fulfill({ json: { servers: [server] } }),
      );
      await page.route(`${origin}/api/tours**`, (r) =>
        r.fulfill({
          json: { progress: {}, available: [], csrf: fixture.csrf },
        }),
      );
      await page.route(`${origin}/api/apps**`, (r) =>
        r.fulfill({ json: { apps: [] } }),
      );
      await page.route(`${origin}/api/dashboard**`, (r) => {
        if (grants().operator)
          return r.fulfill({ json: { ...fixture, enabledModules } });
        if (!grants().scheduler)
          return r.fulfill({
            status: 403,
            json: { error: "Staff access required." },
          });
        const {
          timeZone,
          maxSlots,
          announcementChannelId,
          announcementDaysBefore,
          priorityRoleId,
        } = fixture.settings;
        return r.fulfill({
          json: {
            schedulingOnly: true,
            csrf: fixture.csrf,
            settings: {
              timeZone,
              maxSlots,
              announcementChannelId,
              announcementDaysBefore,
              priorityRoleId,
            },
            actor,
            channels: fixture.channels,
            roles: fixture.roles,
            sessions: [],
            hollows: [],
            people: [],
            panels: [],
            ringHistory: [],
            requests: [],
            stats: {
              reservations: 0,
              cancellations: 0,
              completed: 0,
              ringUses: 0,
              lowRings: 0,
            },
          },
        });
      });
      await page.route(`${origin}/api/action**`, (r) => {
        const payload = r.request().postDataJSON();
        if (!grants().scheduler || payload.action !== "schedule") {
          failures.push(`Forbidden write ${payload.action}`);
          return r.fulfill({
            status: 403,
            json: { error: "Staff access required." },
          });
        }
        writes.push(payload);
        return r.fulfill({ json: { created: payload.sessions.length } });
      });
      await page.route(`${origin}/api/setup?*`, (r) =>
        r.fulfill({ json: { offered: false } }),
      );
      await page.route(`${origin}/api/settings**`, (r) => {
        const { administrator, manager, operator, scheduler } = grants();
        if (!manager && !operator)
          return r.fulfill({
            status: 403,
            json: { error: "Settings unavailable." },
          });
        // The post beside a form: nothing to show here, in the shape the server answers.
        if (new URL(r.request().url()).searchParams.has("example"))
          return r.fulfill({
            json: {
              guildId: guild,
              timeZone: "America/Los_Angeles",
              post: null,
              out: [],
            },
          });
        const read = officeRead(
          new URL(r.request().url()).searchParams,
          fixture,
          enabledModules,
          grants(),
        );
        if (read) return r.fulfill({ json: read });
        const access = {
          tier: administrator
            ? "administrator"
            : manager
              ? "manager"
              : "sharpener",
          administrator,
          manager,
          sharpener: operator,
          organizer: scheduler,
          captain: false,
          alternate: false,
        };
        const viewer = {
          ...actor,
          admin: administrator,
          manager,
          canSwitchModules: administrator,
        };
        return r.fulfill({
          json: manager
            ? {
                ...fixture,
                scope: "manager",
                access,
                actor: viewer,
                enabledModules,
              }
            : {
                scope: "posts",
                access,
                settings: {
                  timeZone: fixture.settings.timeZone,
                  announcementChannelId: null,
                  announcementDaysBefore: 1,
                },
                enabledModules,
                actor: viewer,
                panels: [],
                channels: fixture.channels,
                csrf: fixture.csrf,
              },
        });
      });
      await page.route(`${origin}/api/profile?*`, (r) =>
        r.fulfill({
          json: {
            enabledModules,
            ...grants(),
            settings: grants().operator || grants().manager,
            guildId: new URL(r.request().url()).searchParams.get("guild"),
            server:
              new URL(r.request().url()).searchParams.get("guild") === second.id
                ? second
                : server,
            csrf: fixture.csrf,
            teams: [],
            hollows: [],
            gameday: role === "captain",
            player: !!who.player,
            profile: {
              discord_id: actor.id,
              discord_name: actor.name,
              name: actor.name,
              person: {
                id: "431ea52a-0001-4000-8000-000000000001",
                name: actor.name,
                number: "",
                team_id: null,
                team_override: "",
              },
              registered_at: 1893499200000,
              codes: [],
              reservations: [],
              history: [],
              used_hollows: [],
            },
          },
        }),
      );
      await page.route(`${origin}/api/team/overview**`, (r) =>
        !who.manager
          ? r.fulfill({
              status: 403,
              json: { error: "Only a manager can see this." },
            })
          : enabledModules.includes("team")
            ? r.fulfill({
                json: {
                  manager: who.manager,
                  players: true,
                  games: true,
                  teams: [],
                },
              })
            : r.fulfill({
                status: 400,
                json: { error: "Teams are off." },
              }),
      );
      // The menu counts who is sitting out.
      await page.route(`${origin}/api/team/suspensions**`, (r) =>
        r.fulfill(
          who.manager && enabledModules.includes("team")
            ? { json: { suspended: [] } }
            : { status: 403, json: { error: "Manager access required." } },
        ),
      );
      // The week's games and held changes. Registered later, so they win over the glob above.
      await page.route(`${origin}/api/team/overview-games**`, (r) =>
        r.fulfill({ json: { teams: [], games: [], last: [] } }),
      );
      // The menu counts the players who wait for a look.
      await page.route(`${origin}/api/team/players**`, (r) =>
        r.fulfill({
          json: {
            guildId: guild,
            manager: true,
            csrf: fixture.csrf,
            players: [],
            total: 0,
          },
        }),
      );
      await page.route(`${origin}/api/team/league**`, (r) =>
        r.fulfill({
          json: { csrf: fixture.csrf, teams: [], held: [], features: {} },
        }),
      );
      await page.route(`${origin}/api/label?*`, (r) =>
        r.fulfill({ json: { guildId: guild } }),
      );
      const shot = async (name) => {
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          true,
          `${size} ${label}: ${name} wider than the viewport`,
        );
        await page.screenshot({
          path: `${output}/${size}-${label}-${name}.png`,
          fullPage: true,
        });
      };
      const menuLinks = () => officeDestinations(page);
      const openHome = async (path) => {
        await officeBar(page).waitFor();
        const destination = await officeLink(
          page,
          path === "/settings" ? "Settings" : "This week",
        );
        assert.equal(
          new URL(await destination.getAttribute("href"), origin).pathname,
          path,
        );
        await destination.click();
        await page.waitForURL(
          (url) =>
            url.pathname === path && url.searchParams.get("guild") === guild,
        );
        // Behind Everything the sheet shuts after the press. A next look
        // while it is still going would take it for open.
        if (
          await page
            .getByRole("button", { name: "Everything", exact: true })
            .isVisible()
        )
          await page
            .getByRole("navigation", { name: "Everything", exact: true })
            .waitFor({ state: "hidden" });
      };
      await body({
        page,
        shot,
        menuLinks,
        openHome,
        writes,
        reads,
        changeRole: (next) => {
          who = roles[next];
          // What is read again with the profile is asked before the answer can say the role changed.
          changing = true;
        },
      });
      assert.deepEqual(failures, [], `${size} ${label}: page errors`);
      await context.close();
    }

    if (size === "desktop")
      await scenario("cold-routes", "administrator", ALL, async ({ page }) => {
        for (const [path, heading] of [
          ["dashboard", "This week"],
          ["hollows", "Hollows"],
          ["sessions", "Sessions"],
        ]) {
          await page.goto(`${origin}/${path}?guild=${guild}`);
          await page
            .getByRole("heading", { name: heading, exact: true })
            .waitFor();
        }
      });

    if (size === "desktop")
      await scenario(
        "rink-midnight",
        "sharpener",
        ["sharpening"],
        async ({ page, reads, shot }) => {
          const timeZone = "America/Toronto";
          const session = {
            ...fixture.sessions[0],
            startsAt: Date.parse("2030-01-07T08:00:00-05:00") / 1000,
          };
          await page.route(`${origin}/api/event-roster**`, (r) =>
            r.fulfill({
              json: {
                ...session,
                timeZone,
                status: "scheduled",
                workOpen: false,
                offers: { sent: 0, reserved: 0, open: 0 },
                reservations: [],
                walkups: [],
                walkIns: [],
              },
            }),
          );
          await page.clock.install({
            time: new Date("2030-01-06T23:58:00-05:00"),
          });
          await page.goto(`${origin}/dashboard?guild=${guild}`);
          await page
            .getByRole("link", { name: "Sessions", exact: true })
            .first()
            .waitFor();
          // The week lists the open sessions, so it reads the sharpening work.
          await page
            .getByRole("heading", { name: "This week", exact: true })
            .waitFor();
          assert.equal(reads.includes("/api/dashboard"), true);
          await page.goto(`${origin}/events/${session.id}?guild=${guild}`);
          const sessionTime = page.locator(".grind-session-page__facts");
          await sessionTime.getByText(/^Tomorrow, 8/).waitFor();
          await page.clock.fastForward(2 * 60_000);
          await sessionTime.getByText(/^Today, 8/).waitFor();
          assert.equal(
            reads.some((path) => path.startsWith("/api/team/")),
            false,
          );
          await shot("today");
        },
      );

    const scheduleButton = (page) =>
      page.getByRole("button", { name: "Schedule", exact: true });
    // On the sessions list it is a way to the form, not the form's own button.
    const scheduleLink = (page) =>
      page.getByRole("link", { name: "Schedule", exact: true });
    const organizerOnly = async (page) => {
      await scheduleButton(page).waitFor();
      // A wide screen keeps the column in the tree, with nothing in it to see.
      await page
        .getByRole("navigation", { name: "Places", exact: true })
        .getByRole("link")
        .or(page.getByRole("button", { name: "Everything", exact: true }))
        .filter({ visible: true })
        .first()
        .waitFor({ state: "hidden" });
      const places = page.locator(".office nav.shell-everything");
      assert.deepEqual(
        await places.locator("a .shell-everything__name").allTextContents(),
        ["Sessions"],
      );
      assert.equal(await places.locator("a").first().isVisible(), false);
      // One place: the frame keeps no room beside the page or under it.
      assert.equal(
        await page
          .locator(".office-frame .shell-shell")
          .evaluate((node) =>
            getComputedStyle(node).getPropertyValue("--nav").trim(),
          ),
        "0px",
      );
    };
    const noPrivateWork = async (page) => {
      assert.equal(
        await page
          .locator('main table[aria-label],main a[href*="view=reports"]')
          .count(),
        0,
      );
      assert.equal(
        await page
          .getByText(
            /No sessions scheduled|No reservations|0 reservations|0 requests/,
          )
          .count(),
        0,
      );
    };
    for (const role of ["manager", "organizer"]) {
      await scenario(
        `${role}-schedule`,
        role,
        ALL,
        async ({ page, reads, writes, shot, menuLinks }) => {
          // The dashboard should keep every tab in place while the server totals load.
          const held = Promise.withResolvers();
          if (role === "manager")
            await page.route(
              (url) =>
                url.pathname === "/api/settings" &&
                url.searchParams.has("home"),
              async (route) => {
                await held.promise;
                await route.fallback();
              },
            );
          await page.goto(`${origin}/dashboard?guild=${guild}`);
          if (role === "manager") {
            await officeBar(page).waitFor();
            // A wide screen lists the team's places once the teams are read.
            if (page.viewportSize().width >= 768)
              await officeBar(page)
                .locator("a.shell-everything__row")
                .getByText("People", { exact: true })
                .waitFor({ state: "attached" });
            const tabs = officeBar(page).locator(
              ".shell-bar__place, a.shell-everything__row",
            );
            await tabs.first().waitFor({ state: "attached" });
            // A tab's count arrives with the totals; its name and place do not change.
            const names = async () =>
              (await tabs.allTextContents()).map((text) =>
                text.replace(/\s*\d+ to fix$/, ""),
              );
            const before = await names();
            held.resolve();
            await page
              .getByRole("heading", { name: "This week", exact: true })
              .waitFor();
            await page
              .getByRole("heading", { name: "This week", exact: true })
              .waitFor();
            await page.getByText("2 league changes", { exact: true }).waitFor();
            // The list of places names the teams; the page itself reads none.
            assert.deepEqual(
              [...new Set(reads)]
                .filter((path) => path.startsWith("/api/team/"))
                // The menu reads its counts when it is on the screen, so it depends on the width.
                .filter(
                  (path) =>
                    path !== "/api/team/overview" &&
                    path !== "/api/team/suspensions",
                )
                .sort(),
              [
                "/api/team/league",
                "/api/team/overview-games",
                "/api/team/players",
              ],
            );
            assert.deepEqual(await names(), before);
            assert.equal(reads.includes("/api/dashboard"), false);
            const links = await menuLinks();
            for (const name of [
              "Games",
              "People",
              "Settings",
              "Sync history",
              "Sessions",
            ])
              assert.ok(
                links.includes(name),
                `${size} manager is missing ${name}`,
              );
            for (const name of ["Scan", "Hollows", "Labels", "Hollow requests"])
              assert.equal(
                links.includes(name),
                false,
                `${size} manager sees ${name}`,
              );
            await (await officeLink(page, "Sessions")).click();
          }
          await scheduleButton(page).waitFor();
          assert.equal(new URL(page.url()).pathname, "/sessions");
          assert.equal(new URL(page.url()).searchParams.get("guild"), guild);
          await noPrivateWork(page);
          if (role === "organizer") {
            await organizerOnly(page);
            await scheduleButton(page).scrollIntoViewIfNeeded();
            await scheduleButton(page).click({ trial: true });
            await page.evaluate(() => window.scrollTo(0, 0));
          }
          const club = page
            .getByRole("banner")
            .getByText("North Shore", { exact: true });
          assert.ok(
            await club.evaluate((label) => {
              // The name itself is inline: its line is the box that clips.
              const line = label.clientWidth ? label : label.parentElement;
              return (
                line.clientWidth > 1 &&
                line.scrollHeight <= line.clientHeight + 1
              );
            }),
            "The active server fits, even when the app name collapses",
          );
          await shot("start");
          const main = page.getByRole("main");
          const description = main.locator('[name="description"]');
          await description.waitFor();
          await main
            .getByRole("link", {
              name: "Add sessions from a file",
              exact: true,
            })
            .click();
          const importing = page.getByRole("heading", {
            name: "Add sessions from a file",
          });
          await importing.waitFor();
          await page.goBack();
          await importing.waitFor({ state: "hidden" });
          const form = main;
          const days = form.getByRole("group", { name: "Days" });
          const buttons = days.getByRole("button");
          assert.ok((await buttons.count()) >= 28);
          for (const button of await buttons.all()) {
            const box = await button.boundingBox();
            assert.ok(box.width >= 44 && box.height >= 44, JSON.stringify(box));
          }
          const date = days.locator("button:enabled").nth(2);
          await date.click();
          const input = (name) => form.locator(`[name="${name}"]`);
          assert.ok(await input("date").inputValue());
          assert.equal(await date.getAttribute("aria-pressed"), "true");
          await input("description").fill("Open skate");
          await input("date").fill("2030-02-03");
          await input("time").fill("18:00");
          await input("slots").fill("5");
          // A refused schedule must leave all fields in place for a correction.
          await page.route(
            `${origin}/api/action**`,
            (route) =>
              route.fulfill({
                status: 400,
                json: { error: "Choose a Discord channel." },
              }),
            { times: 1 },
          );
          await scheduleButton(form).click();
          await form.getByText(asSaid("Choose a Discord channel.")).waitFor();
          assert.equal(await input("description").inputValue(), "Open skate");
          assert.equal(await input("date").inputValue(), "2030-02-03");
          assert.equal(await input("time").inputValue(), "18:00");
          assert.equal(await input("slots").inputValue(), "5");
          await shot("refused");
          const refreshed = page.waitForResponse(
            (response) => new URL(response.url()).pathname === "/api/dashboard",
          );
          await scheduleButton(form).click();
          await refreshed;
          await page
            .getByRole("status")
            .filter({ hasText: "1 session scheduled" })
            .waitFor();
          assert.equal(writes.length, 1);
          assert.equal(writes[0].sessions[0].slots, 5);
          await noPrivateWork(page);
          await shot("receipt");
          await description.waitFor();
          assert.equal(await input("description").inputValue(), "");
          await input("description").fill("North Shore practice");
          await openClubs(page, "North Shore");
          await page
            .getByRole("region", { name: "Switch server" })
            .getByRole("button", { name: second.name })
            .click();
          // A schedule that was begun is asked about before the club changes.
          await page
            .getByRole("dialog", { name: "Discard changes?" })
            .or(page.getByRole("alertdialog", { name: "Discard changes?" }))
            .getByRole("button", { name: /^Discard( changes)?$/, exact: true })
            .click();
          await page.waitForURL(
            (url) => url.searchParams.get("guild") === second.id,
          );
          await page
            .getByRole("banner")
            .getByText("Harbor Hockey", { exact: true })
            .waitFor();
          await form.waitFor();
          assert.equal(await input("description").inputValue(), "");
          assert.equal(
            await page.getByText(asSaid("1 session scheduled.")).count(),
            0,
          );
          await noPrivateWork(page);
        },
      );
    }
    await scenario(
      "staff-menus",
      "administrator",
      ALL,
      async ({ page, reads, changeRole, shot }) => {
        const address = `${origin}/sessions?guild=${guild}&range=past`;
        await page.goto(address);
        const bar = officeBar(page);
        await bar.waitFor();
        const server = await openOfficeGroup(page, "Server");
        const zone = server.getByRole("link", {
          name: "Time zone and quiet hours",
          exact: true,
        });
        assert.equal(
          await zone.getAttribute("href"),
          `/settings/time?guild=${guild}`,
        );
        assert.equal(page.url(), address);
        if (compact) await closeOfficeMenu(server);
        const menu = await openOfficeGroup(page, "Sharpening");
        // Under 768 px the places open over the page; beside it they stay.
        const phone = page.viewportSize().width < 768;
        const current = menu.locator("a[aria-current] .shell-everything__name");
        assert.deepEqual(await current.allTextContents(), ["Sessions"]);
        await (await officeLink(page, "Reports")).click();
        await page.waitForURL(`${origin}/sessions?guild=${guild}&view=reports`);
        if (phone) await menu.waitFor({ state: "hidden" });
        await openOfficeGroup(page, "Sharpening");
        assert.deepEqual(await current.allTextContents(), ["Reports"]);
        if (phone) {
          await page.goBack();
          await menu.waitFor({ state: "hidden" });
        }
        await page.goBack();
        await page.waitForURL(address);
        // An open menu counts what waits; Sharpening pages read nothing else of the teams.
        assert.deepEqual(
          reads.filter(
            (path) =>
              path.startsWith("/api/team/") &&
              ![
                "/api/team/overview",
                "/api/team/overview-games",
                "/api/team/suspensions",
                "/api/team/players",
                "/api/team/league",
              ].includes(path),
          ),
          [],
        );

        if (!compact) {
          // The app switcher opens over the page; This week replaces it.
          await page
            .getByRole("button", { name: "Front Office, switch app" })
            .click();
          const chooser = page.getByRole("dialog", { name: "Switch apps" });
          await chooser.waitFor();
          await page.goBack();
          await chooser.waitFor({ state: "hidden" });
          assert.equal(page.url(), address);

          await (await officeLink(page, "This week")).click();
          await page.waitForURL(`${origin}/dashboard?guild=${guild}`);
          // The address changes before React renders the destination.
          await bar
            .locator("a[aria-current]")
            .filter({ hasText: "This week" })
            .waitFor();
          await page.goBack();
          await page.waitForURL(address);
          await page
            .getByRole("heading", { name: "Sessions", level: 1, exact: true })
            .waitFor();
        }

        // Closing and reopening the card must not submit an action twice.
        const held = Promise.withResolvers();
        const loaded = page.waitForRequest(
          (request) => new URL(request.url()).pathname === "/api/profile",
        );
        await page.route(
          `${origin}/api/profile?*`,
          async (route) => {
            await held.promise;
            await route.fallback();
          },
          { times: 1 },
        );
        const staff = await openStaffActions(page);
        const refresh = staff.getByRole("button", { name: "Refresh" });
        await refresh.click();
        await loaded;
        assert.equal(await refresh.isDisabled(), true);
        await closeOfficeMenu(staff);
        await openStaffActions(page);
        assert.equal(await refresh.isDisabled(), true);
        held.resolve();
        await page.getByText(asSaid("Updated.", true)).waitFor();
        assert.equal(await refresh.isEnabled(), true);
        await closeOfficeMenu(staff);

        // A background access refresh removes a currently open staff menu.
        const team = await openOfficeGroup(page, "Teams");
        await shot("team-menu");
        changeRole("organizer");
        await page.evaluate(() =>
          window.dispatchEvent(new Event("visibilitychange")),
        );
        await team.waitFor({ state: "hidden" });
        await organizerOnly(page);
        await noPrivateWork(page);
        changeRole("administrator");
        await page.reload();
        await bar.waitFor();
        assert.equal(
          await page
            .getByRole("navigation", { name: "Everything", exact: true })
            .isVisible(),
          false,
          "A stale history entry must not reopen an earlier menu",
        );
      },
    );
    if (size === "desktop") {
      await scenario(
        "legacy-mixed",
        "mixed",
        ALL,
        async ({ page, changeRole, reads, shot, menuLinks }) => {
          // An old scheduler-only listing must not override the mixed grants on the profile.
          await page.goto(`${origin}/sessions?guild=${guild}`);
          await scheduleLink(page).waitFor();
          await page.locator("main").getByRole("table").first().waitFor();
          const menu = page.getByRole("navigation", {
            name: "Places",
            exact: true,
          });
          const mixed = await menuLinks();
          for (const name of ["Settings", "Games", "Reports", "Labels"])
            assert.ok(mixed.includes(name));
          await shot("sessions");
          const refresh = () => refreshOffice(page);
          changeRole("sharpener");
          await refresh();
          await scheduleLink(page).waitFor({ state: "detached" });
          await page.locator("main").getByRole("table").first().waitFor();
          const operator = await menuLinks();
          assert.ok(!operator.includes("Games"));
          assert.ok(operator.includes("Session posts"));
          assert.ok(!operator.includes("Settings"));
          changeRole("organizer");
          await refresh();
          await scheduleButton(page).waitFor();
          await noPrivateWork(page);
          await shot("revoked");
          // The server gives every member Stride, so theirs is My profile there.
          await ownRead(page);
          changeRole("member");
          const before = reads.length;
          await refresh();
          await page
            .getByRole("heading", { name: "My profile", level: 1 })
            .waitFor();
          assert.equal(new URL(page.url()).pathname, "/apps/player/me");
          assert.equal(reads.slice(before).includes("/api/dashboard"), false);
          // Whatever places stand now, none of them is the office's.
          assert.equal(
            await menu
              .locator('a[href*="/dashboard"], a[href*="/sessions"]')
              .count(),
            0,
          );
        },
      );
      await scenario(
        "legacy-manager-off",
        "manager",
        ["team", "stick-puck"],
        async ({ page, reads }) => {
          await page.goto(`${origin}/dashboard?guild=${guild}`);
          await page
            .getByRole("heading", { name: "This week", exact: true })
            .waitFor();
          // The list of places names the teams; the page itself reads none.
          // The week then reads the coming games and the held changes.
          await page.getByText("2 league changes", { exact: true }).waitFor();
          assert.deepEqual(
            [...new Set(reads)]
              .filter((path) => path.startsWith("/api/team/"))
              // The menu reads its counts when it is on the screen, so it depends on the width.
              .filter(
                (path) =>
                  path !== "/api/team/overview" &&
                  path !== "/api/team/suspensions",
              )
              .sort(),
            [
              "/api/team/league",
              "/api/team/overview-games",
              "/api/team/players",
            ],
          );
          await (await officeLink(page, "Settings")).click();
          // A module that is off holds nothing here for a manager, who cannot switch it on.
          await page
            .getByRole("region", { name: "Server", exact: true })
            .waitFor();
          assert.equal(
            await page
              .getByRole("region", { name: "Sharpening", exact: true })
              .count(),
            0,
          );
          await (await officeLink(page, "This week")).click();
          await page
            .getByRole("heading", { name: "This week", exact: true })
            .waitFor();
          assert.ok(!(await officeDestinations(page)).includes("Sessions"));
          assert.equal(reads.includes("/api/dashboard"), false);
        },
      );
      await scenario(
        "restricted-links",
        "organizing",
        ALL,
        async ({ page }) => {
          await ownRead(page);
          for (const path of [
            "settings",
            "setup",
            "sync-history",
            "profiles",
            "hollows",
            "labels",
            "games",
            "events/e1",
            "apps/sharpening",
          ]) {
            await page.goto(`${origin}/${path}?guild=${guild}`);
            await page
              .getByRole("heading", { name: "My profile", level: 1 })
              .waitFor();
            assert.equal(new URL(page.url()).pathname, "/apps/player/me");
          }
        },
      );
    }

    await scenario(
      "manager-direct-home",
      "manager",
      [],
      async ({ page, reads, menuLinks, shot }) => {
        // At the Front Office host the Worker serves /dashboard at /.
        // The local single-host preview uses / for the sign-in page instead.
        await page.route(
          (url) => url.origin === origin && url.pathname === "/",
          (route) =>
            route.continue({ url: `${origin}/dashboard?guild=${guild}` }),
        );
        for (const path of ["/", "/dashboard"]) {
          await page.goto(`${origin}${path}?guild=${guild}`);
          await officeBar(page)
            .locator('a[aria-current="page"][href*="/dashboard"]')
            .waitFor();
          assert.equal(new URL(page.url()).pathname, path);
          assert.deepEqual(await menuLinks(), [
            "This week",
            "Sync history",
            // Teams keeps its place while it is off.
            "Teams",
            "Settings",
            "Roles",
            "Channels",
            "Time zone and quiet hours",
          ]);
        }
        assert.ok(!reads.includes("/api/dashboard"));
        assert.ok(!reads.some((path) => path.startsWith("/api/team/")));
        await shot("home");
      },
    );
    await scenario("organizer-profile", "organizer", ALL, async ({ page }) => {
      await page.goto(`${origin}/sessions?guild=${guild}`);
      await page
        .locator(".office nav.shell-everything a")
        .first()
        .waitFor({ state: "attached" });
      assert.deepEqual(
        await page
          .locator(".office nav.shell-everything a .shell-everything__name")
          .allTextContents(),
        ["Sessions"],
      );
      await organizerOnly(page);
      assert.equal(new URL(page.url()).pathname, "/sessions");
    });
    await scenario("manager", "manager", ALL, async ({ page, shot }) => {
      // From Home the manager has no URL to type: the menu leads to Settings.
      await page.goto(`${origin}/dashboard?guild=${guild}`);
      await page
        .getByRole("banner")
        .getByRole("button", { name: /^Front Office, / })
        .waitFor();
      await (await officeLink(page, "Settings")).click();
      await page.waitForURL((url) => url.pathname === "/settings");
      await page
        .locator('.office-settings__group[data-module="sharpening"] h2')
        .waitFor();
      assert.deepEqual(
        await page
          .locator(".office-settings__group[data-module] h2")
          .allTextContents(),
        // Ice Times has nothing here but its switch, which is not the manager's.
        ["Teams", "Sharpening"],
      );
      // Only an administrator switches a module; a manager reads its state.
      assert.equal(await page.getByRole("switch").count(), 0);
      assert.deepEqual(
        await page.locator(".office-settings__locked").allTextContents(),
        ["On", "On"],
        `${size}: manager reads each module's state`,
      );
      await shot("settings");
    });

    await scenario("sharpener", "sharpener", ALL, async ({ page, shot }) => {
      await page.goto(`${origin}/settings/sharpening?guild=${guild}`);
      await page
        .getByRole("heading", { name: "Session posts", exact: true })
        .waitFor();
      assert.equal(await page.getByText("Teams", { exact: true }).count(), 0);
      assert.equal(await page.getByRole("switch").count(), 0);
      assert.equal(
        await page.getByText("Ring defaults", { exact: true }).count(),
        0,
      );
      const group = await openOfficeGroup(page, "Sharpening");
      const names = (section) =>
        section.locator("a .shell-everything__name").allTextContents();
      assert.deepEqual(await names(group), [
        "Sessions",
        "Hollows",
        "Hollow requests",
        "Labels",
        "Reports",
        "Session posts",
      ]);
      // People stands with the team.
      assert.deepEqual(await names(await openOfficeGroup(page, "Teams")), [
        "People",
      ]);
      const settings = await openOfficeGroup(page, "Sharpening");
      const posts = settings.getByRole("link", { name: /Session posts/ });
      assert.equal(
        new URL(await posts.getAttribute("href"), origin).searchParams.get(
          "part",
        ),
        "posts",
      );
      await closeOfficeMenu(group);
      await shot("settings");
    });

    // Navigation exposes the first page this manager may use.
    await scenario(
      "manager-home",
      "manager",
      ALL,
      async ({ page, openHome }) => {
        await page.goto(`${origin}/dashboard?guild=${guild}`);
        await openHome("/dashboard");
        await page
          .getByRole("heading", { name: "This week", exact: true })
          .waitFor();
      },
    );
    await scenario(
      "manager-home-teams-off",
      "manager",
      ["sharpening"],
      async ({ page, openHome, shot }) => {
        await page.goto(`${origin}/dashboard?guild=${guild}`);
        await openHome("/dashboard");
        await openHome("/settings");
        // A manager may not switch a module: the page says who may.
        // The Teams page's own read answers with Teams off too.
        await page.route(`${origin}/api/teams?*`, (route) =>
          route.fulfill({
            json: {
              manager: true,
              csrf: "csrf",
              guildId: guild,
              teamModule: false,
              teams: [],
              links: [],
              roles: [],
              channels: [],
              emojis: [],
              logos: {},
              leagueLogos: {},
              suggestions: [],
              setup: {},
            },
          }),
        );
        await page.goto(`${origin}/teams?guild=${guild}`);
        await page
          .getByRole("switch", { name: "Teams", exact: true, disabled: true })
          .waitFor();
        await page
          .getByText("Only an administrator can change this", { exact: true })
          .waitFor();
        await shot("teams-off-manager");
      },
    );

    // The game page: the hero shows both crests and the time, or the final score.
    const nowSeconds = Math.floor(Date.now() / 1000);
    for (const [state, startsAt, score, enter] of [
      ["upcoming", nowSeconds + 5 * 86400, null],
      ["today", nowSeconds, null],
      ["final", nowSeconds - 86400, [5, 3]],
      ["enter-result", nowSeconds - 3600, null, true],
    ])
      await scenario(
        `game-${state}`,
        "manager",
        ALL,
        async ({ page, shot }) => {
          // The list stands beside the game on a wide screen and reads for itself.
          await page.route(`${origin}/api/team/games**`, (r) =>
            r.fulfill({
              json: {
                manager: true,
                now: nowSeconds,
                timeZone: "America/Los_Angeles",
                guildId: guild,
                csrf: fixture.csrf,
                teams: [{ id: "t1", name: "Ice Owls" }],
                games: [],
                seasons: [],
              },
            }),
          );
          await page.route(`${origin}/api/team/game?*`, (r) =>
            r.fulfill({
              json: {
                id: "g1",
                starts_at: startsAt,
                ends_at: startsAt + 3600,
                timeZone: "America/Los_Angeles",
                guildId: guild,
                csrf: fixture.csrf,
                kind: "game",
                status: score ? "final" : "scheduled",
                home: 1,
                rink: "Sno-King Kirkland",
                locker_room: "3",
                jersey: "dark",
                season: null,
                opponent: "Northshore",
                opponentTeam: null,
                opponentLogo: null,
                team: { id: "t1", name: "Ice Owls", logo_emoji_id: null },
                goals_for: score?.[0] ?? null,
                goals_against: score?.[1] ?? null,
                decided_in: score ? "OT" : null,
                previous_starts_at: null,
                source: "manual",
                mayEnterResult: enter === true,
                deletable: true,
                posts: [],
                changes: [],
                roster: [],
                counts: {
                  in: 0,
                  noReply: 0,
                  hasGoalie: false,
                  lineup: null,
                  skaters: { in: 0, max: null },
                  goalies: { in: 0, max: null },
                  waitlist: { skaters: 0, goalies: 0 },
                  minDressed: 8,
                  maxDressed: null,
                },
                lineup: null,
                colours: { team: null, opponent: null },
                resultInfo: {
                  score: score ? { text: score.join("-") } : null,
                  mvp: null,
                  goals: [],
                },
              },
            }),
          );
          await page.goto(`${origin}/games/g1?guild=${guild}`);
          // The game stands beside the list on a wide screen and over it otherwise.
          const pane = page
            .getByRole("region", { name: "Northshore", exact: true })
            .or(page.getByRole("dialog", { name: "Northshore", exact: true }));
          await pane.waitFor();
          for (const side of ["Ice Owls", "Northshore"])
            assert.equal(
              await pane.getByRole("img", { name: side, exact: true }).count(),
              1,
              `${size} ${state}: ${side} crest`,
            );
          assert.equal(
            await (score
              ? pane.getByText("Ice Owls 5, Northshore 3", { exact: true })
              : pane.getByRole("img", { name: /^\d{1,2}:\d\d [AP]M$/ })
            ).count(),
            1,
            `${size} ${state}: time or score`,
          );
          await pane.getByText("Locker room 3").waitFor();
          await pane.getByText("Dark jersey").waitFor();
          await pane.getByText("Home", { exact: true }).waitFor();
          assert.equal(await pane.getByText(/\b(Home|Away)\b/).count(), 1);
          const guide = pane.getByRole("link", { name: "Sno-King Kirkland" });
          await guide.waitFor();
          const href = new URL(await guide.getAttribute("href"), origin);
          assert.equal(href.pathname, "/rinks/kirkland");
          assert.equal(href.search, "");
          assert.equal(href.hash, "");
          await shot("page");
          if (enter) {
            // The shared result form: both score fields, how it ended, Save in the footer, nothing wider than the screen.
            await page.getByRole("button", { name: "Enter result" }).click();
            // The form stands where the game stood.
            const form = pane.getByRole("group", { name: /no score yet$/ });
            await form.waitFor();
            assert.equal(await pane.getByRole("textbox").count(), 2);
            await pane.getByRole("button", { name: "Save" }).click();
            await pane.getByText(asSaid("Add the score first.")).waitFor();
            await shot("result-form");
          }
        },
      );

    // A scanned code with Sharpening off says so, whoever scans it.
    for (const role of ["player", "captain", "manager"])
      await scenario(
        `${role}-scan-off`,
        role,
        ["team", "stick-puck"],
        async ({ page, shot }) => {
          await page.goto(`${origin}/s/ABCD1234EFGH?guild=${guild}`);
          await page.getByText("Sharpening is off", { exact: true }).waitFor();
          // The page has one way on: the switch for who holds it, else their own profile.
          const [way, other] =
            role === "manager"
              ? ["Open settings", "My profile"]
              : ["My profile", "Open settings"];
          await page
            .getByRole("main")
            .getByRole("link", { name: way })
            .waitFor();
          assert.equal(
            await page
              .getByRole("main")
              .getByRole("link", { name: other })
              .count(),
            0,
            `${size} ${role}: ${other}`,
          );
          assert.equal(new URL(page.url()).pathname, "/s/ABCD1234EFGH");
          await shot("scan-off");
        },
      );

    for (const role of ["administrator"])
      await scenario(
        `${role}-sharpening-off`,
        role,
        ["team", "stick-puck"],
        async ({ page, shot, menuLinks, openHome }) => {
          for (const path of sharpeningPages) {
            await page.goto(
              `${origin}${path}${path.includes("?") ? "&" : "?"}guild=${guild}`,
            );
            await page
              .getByText("Sharpening is off", { exact: true })
              .waitFor();
            assert.equal(
              await page.getByRole("link", { name: "Open settings" }).count(),
              roles[role].manager ? 1 : 0,
              `${size} ${role} ${path}: Open settings`,
            );
          }
          // The overview remains available without sharpening.
          await page.goto(`${origin}/dashboard?guild=${guild}`);
          await openHome("/dashboard");
          await page
            .getByRole("heading", { name: "This week", exact: true })
            .waitFor();
          await noPrivateWork(page);
          // Settings stand on their own page, without the ones Sharpening owns.
          await page.goto(`${origin}/settings?guild=${guild}`);
          const rows = page
            .getByRole("main")
            .locator(".office-settings__what strong");
          await rows.first().waitFor();
          const settings = await rows.allTextContents();
          assert.ok(!settings.includes("Booking"), `${size} ${role}`);
          assert.equal(
            settings.includes("Area and rinks"),
            !!roles[role].administrator,
            `${size} ${role}: Area and rinks`,
          );
          await page.goto(`${origin}/dashboard?guild=${guild}`);
          await openHome("/dashboard");
          assert.ok(
            (await menuLinks()).includes("Teams"),
            `${size} ${role}: Teams`,
          );
          await noPrivateWork(page);
          await shot("off");
          const links = await menuLinks();
          for (const name of [
            "Scan",
            "Sessions",
            "Hollows",
            "Hollow requests",
            "Labels",
          ])
            assert.equal(
              links.includes(name),
              false,
              `${size}: ${name} shown with Sharpening off`,
            );
        },
      );

    await scenario(
      "manager-all-off",
      "manager",
      [],
      async ({ page, reads, shot, menuLinks }) => {
        if (size === "phone") {
          await page.setViewportSize({ width: 320, height: 568 });
          await page.route(`${origin}/api/apps**`, (route) =>
            route.fulfill({
              json: {
                apps: [
                  {
                    id: "player",
                    servers: [{ guildId: guild, identity: { number: "00" } }],
                  },
                ],
              },
            }),
          );
        }
        await page.goto(`${origin}/dashboard?guild=${guild}`);
        // With every module off, a manager's home says so, with the way to Settings.
        const empty = page.getByRole("main");
        await empty.getByText("Nothing is on", { exact: true }).waitFor();
        await empty
          .getByRole("link", { name: "Settings", exact: true })
          .waitFor();
        assert.equal(
          await page.getByRole("link", { name: "Choose what’s on" }).count(),
          0,
        );
        if (size === "phone") {
          await page
            .locator('[data-tour="shell-account"]')
            .getByText("00", { exact: true })
            .waitFor();
          await page.evaluate(() => document.fonts.ready);
          const name = page
            .getByRole("banner")
            .getByText(longClub, { exact: true });
          assert.ok(
            await name.evaluate((node) => {
              const word = document.createRange();
              word.setStart(node.firstChild, 0);
              word.setEnd(node.firstChild, node.textContent.indexOf(" "));
              // One line, and it ends before the name is cut off.
              const lines = new Set(
                [...word.getClientRects()].map((rect) => Math.round(rect.top)),
              );
              return (
                lines.size === 1 &&
                word.getBoundingClientRect().right <=
                  node.parentElement.getBoundingClientRect().right
              );
            }),
            "The first word fits beside jersey 00",
          );
        }
        assert.deepEqual(await menuLinks(), [
          "This week",
          "Sync history",
          "Teams",
          "Settings",
          "Roles",
          "Channels",
          "Time zone and quiet hours",
        ]);
        await shot("overview");
        await page
          .getByRole("main")
          .getByRole("link", { name: "Settings", exact: true })
          .click();
        // A module that is off holds nothing here for a manager, who cannot switch it on.
        await page
          .getByRole("region", { name: "Server", exact: true })
          .waitFor();
        assert.equal(
          await page
            .getByRole("region", { name: "Sharpening", exact: true })
            .count(),
          0,
        );
        assert.equal(
          await page.getByRole("main").getByRole("switch").count(),
          0,
        );
        assert.equal(reads.includes("/api/dashboard"), false);
      },
      longClub,
    );
    await scenario(
      "administrator-all-off",
      "administrator",
      [],
      async ({ page, shot, openHome }) => {
        await page.goto(`${origin}/dashboard?guild=${guild}`);
        for (const name of ["Teams", "Sharpening", "Ice Times"])
          await page
            .getByRole("main")
            .getByRole("switch", { name, checked: false })
            .waitFor();
        await shot("home");
        await openHome("/settings");
      },
    );

    await scenario(
      "administrator-teams-off",
      "administrator",
      ["sharpening", "stick-puck"],
      async ({ page, menuLinks, shot }) => {
        await page.goto(`${origin}/dashboard?guild=${guild}`);
        await page
          .getByRole("heading", { name: "This week", exact: true })
          .waitFor();
        const links = await menuLinks();
        for (const name of ["Games", "Players", "League"])
          assert.equal(
            links.includes(name),
            false,
            `${size}: ${name} shown with Teams off`,
          );
        // Teams keeps its place: its page turns the module on.
        assert.ok(links.includes("Teams"), `${size}: no way back to Teams`);
        await shot("menu");
      },
    );
  }
  console.log("modules browser check passed");
} finally {
  await browser.close();
}
