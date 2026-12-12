import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";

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
const server = { id: guild, name: "North Shore" };
const ALL = ["team", "sharpening", "stick-puck"];
await fs.mkdir(output, { recursive: true });

// Who is asking: an administrator is an operator; a manager or sharpener without
// the Sharpener role reaches Settings through their own profile.
const roles = {
  administrator: { member: false, admin: true, manager: true, switch: true },
  manager: { member: true, admin: false, manager: true, switch: false },
  sharpener: { member: true, admin: false, manager: false, switch: false },
  player: {
    member: true,
    admin: false,
    manager: false,
    switch: false,
    settings: false,
  },
  captain: {
    member: true,
    admin: false,
    manager: false,
    switch: false,
    settings: false,
    captain: true,
  },
};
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
    async function scenario(label, role, enabledModules, body) {
      const who = roles[role];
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
      const listed = {
        servers: [who.member ? { ...server, member: true } : server],
      };
      const actor = {
        id: "100000000000000010",
        name: "Vlad",
        admin: who.admin,
        manager: who.manager,
        canSwitchModules: who.switch,
      };
      await page.route(`${origin}/api/servers`, (r) =>
        r.fulfill({ json: listed }),
      );
      await page.route(`${origin}/api/profile-servers`, (r) =>
        r.fulfill({ json: listed }),
      );
      await page.route(`${origin}/api/dashboard**`, (r) =>
        who.member
          ? r.fulfill({
              status: 403,
              json: { error: "Operator access required." },
            })
          : r.fulfill({ json: { ...fixture, enabledModules } }),
      );
      const access = {
        tier: who.admin
          ? "administrator"
          : who.manager
            ? "manager"
            : "sharpener",
        administrator: who.admin,
        manager: who.manager,
        sharpener: true,
        organizer: false,
        captain: false,
        alternate: false,
      };
      await page.route(`${origin}/api/setup?*`, (r) =>
        r.fulfill({ json: { offered: false } }),
      );
      await page.route(`${origin}/api/settings**`, (r) =>
        r.fulfill({
          json: who.manager
            ? { ...fixture, scope: "manager", access, actor, enabledModules }
            : {
                scope: "posts",
                access,
                settings: {
                  timeZone: fixture.settings.timeZone,
                  announcementChannelId: null,
                  announcementDaysBefore: 1,
                },
                enabledModules,
                actor,
                panels: [],
                channels: fixture.channels,
                csrf: fixture.csrf,
              },
        }),
      );
      await page.route(`${origin}/api/profile?*`, (r) =>
        who.member
          ? r.fulfill({
              json: {
                enabledModules,
                settings: who.settings !== false,
                operator: false,
                manager: who.manager,
                guildId: guild,
                server,
                csrf: fixture.csrf,
                teams: [],
                hollows: [],
                profile: {
                  id: actor.id,
                  name: "Vlad",
                  discord_id: actor.id,
                  discord_name: "Vlad",
                  person: {
                    id: "431ea52a-0001-4000-8000-000000000001",
                    name: "Vlad",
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
            })
          : r.fulfill({ status: 403, json: { error: "Profile unavailable." } }),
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
      // The games read shares the overview's prefix, so it has its own answer.
      await page.route(`${origin}/api/team/overview-games**`, (r) =>
        who.manager && enabledModules.includes("team")
          ? r.fulfill({ json: { today: "2026-01-01", teams: [], games: [] } })
          : r.fulfill({
              status: 403,
              json: { error: "Only a manager can see this." },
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
      const menuLinks = async () => {
        const menu = page.getByRole("button", { name: "Menu", exact: true });
        const more = page.getByRole("button", { name: "More", exact: true });
        // The operator's phone shell: tab bar links, then the More sheet.
        if (width <= 720 && (await more.count())) {
          const tabs = await page
            .getByRole("navigation", { name: "Dashboard", exact: true })
            .getByRole("link")
            .allTextContents();
          await more.click();
          const rest = await page
            .getByRole("dialog", { name: "More", exact: true })
            .getByRole("link")
            .allTextContents();
          await page.keyboard.press("Escape");
          return [...tabs, ...rest].map((text) => text.trim());
        }
        if (compact && (await menu.count())) await menu.click();
        const links = await page.getByRole("link").allTextContents();
        if (compact && (await menu.count()))
          await page.keyboard.press("Escape");
        return links.map((text) => text.trim());
      };
      const openHome = async (path) => {
        const brand = page.locator(".brand:visible, .utility-brand:visible");
        await brand.and(page.locator(`[href^="${path}?"]`)).click();
        await page.waitForURL(
          (url) =>
            url.pathname === path && url.searchParams.get("guild") === guild,
        );
      };
      await body({ page, shot, menuLinks, who, openHome });
      assert.deepEqual(failures, [], `${size} ${label}: page errors`);
      await context.close();
    }

    if (size === "desktop")
      await scenario("cold-routes", "administrator", ALL, async ({ page }) => {
        for (const [path, heading] of [
          ["dashboard", "Overview"],
          ["hollows", "Hollows"],
          ["sessions", "Sessions"],
        ]) {
          await page.goto(`${origin}/${path}?guild=${guild}`);
          await page
            .getByRole("heading", { name: heading, exact: true })
            .waitFor();
        }
      });

    await scenario("manager", "manager", ALL, async ({ page, shot }) => {
      // From the profile page the manager has no URL to type: the menu leads to Settings.
      await page.goto(`${origin}/profile?guild=${guild}`);
      await page.getByRole("link", { name: "Front Office" }).first().waitFor();
      // A phone opens More or Menu, by shell.
      for (const label of ["More", "Menu"]) {
        const trigger = page.getByRole("button", { name: label, exact: true });
        if (compact && (await trigger.count())) await trigger.click();
      }
      const link = page.getByRole("link", { name: "Settings", exact: true });
      await (compact ? link.last() : link.first()).click();
      await page.waitForURL((url) => url.pathname === "/settings");
      await page.getByRole("button", { name: "Turn off Sharpening" }).waitFor();
      assert.deepEqual(
        await page.locator(".record-list .record strong").allTextContents(),
        ["Teams", "Sharpening", "Ice times"],
      );
      for (const button of await page
        .getByRole("button", { name: /^Turn (on|off) / })
        .all())
        assert.equal(
          await button.isDisabled(),
          true,
          `${size}: manager can switch`,
        );
      await shot("settings");
    });

    await scenario("sharpener", "sharpener", ALL, async ({ page, shot }) => {
      await page.goto(`${origin}/settings/sharpening?guild=${guild}`);
      await page
        .getByRole("heading", { name: "Sharpening", exact: true })
        .waitFor();
      assert.equal(await page.getByText("Teams", { exact: true }).count(), 0);
      assert.equal(
        await page.getByRole("button", { name: /^Turn (on|off) / }).count(),
        0,
      );
      assert.equal(
        await page.getByText("Ring defaults", { exact: true }).count(),
        0,
      );
      await shot("settings");
    });

    // The brand link goes to the first page this manager may use.
    await scenario(
      "manager-home",
      "manager",
      ALL,
      async ({ page, openHome }) => {
        await page.goto(`${origin}/profile?guild=${guild}`);
        await openHome("/dashboard");
        await page
          .getByRole("heading", { name: "Overview", exact: true })
          .waitFor();
      },
    );
    await scenario(
      "manager-home-teams-off",
      "manager",
      ["sharpening"],
      async ({ page, openHome }) => {
        await page.goto(`${origin}/profile?guild=${guild}`);
        await openHome("/settings");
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
          await page.route(`${origin}/api/team/game**`, (r) =>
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
                rink: "Kirkland Rink 2",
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
          await page.locator(".game-hero").waitFor();
          assert.equal(
            await page.locator(".game-hero .crest").count(),
            2,
            `${size} ${state}: crests`,
          );
          assert.equal(
            await page
              .locator(score ? '.game-hero [aria-label="5 to 3"]' : ".nr-seg")
              .count(),
            1,
            `${size} ${state}: time or score`,
          );
          await page.getByText("Locker room 3").waitFor();
          await shot("page");
          if (enter) {
            // The shared result form: both score fields, how it ended, Save in the footer, nothing wider than the screen.
            await page.getByRole("button", { name: "Enter result" }).click();
            const dialog = page.getByRole("dialog", { name: "Enter result" });
            await dialog.waitFor();
            assert.equal(await dialog.locator("input[type=number]").count(), 2);
            await dialog.getByRole("button", { name: "Save" }).waitFor();
            await dialog.getByRole("button", { name: "Save" }).click();
            await dialog.getByText("Required.").first().waitFor();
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
          await page
            .locator("#main")
            .getByRole("link", { name: "My profile" })
            .waitFor();
          assert.equal(
            await page.getByRole("link", { name: "Open settings" }).count(),
            role === "manager" ? 1 : 0,
            `${size} ${role}: Open settings`,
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
          await page.getByText("No game scheduled.").waitFor();
          assert.deepEqual(await page.locator(".metric dt").allTextContents(), [
            "Teams",
            "Ice times",
          ]);
          await shot("off");
          const links = await menuLinks();
          for (const name of [
            "Scan",
            "Sessions",
            "Hollows",
            "Requests",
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
      "administrator-all-off",
      "administrator",
      [],
      async ({ page, shot, openHome }) => {
        await page.goto(`${origin}/dashboard?guild=${guild}`);
        await openHome("/settings");
        await shot("home");
      },
    );

    await scenario(
      "administrator-teams-off",
      "administrator",
      ["sharpening", "stick-puck"],
      async ({ page, menuLinks, shot }) => {
        await page.goto(`${origin}/dashboard?guild=${guild}`);
        await page
          .getByRole("heading", { name: "Overview", exact: true })
          .waitFor();
        const links = await menuLinks();
        for (const name of ["Games", "Players", "Teams", "League"])
          assert.equal(
            links.includes(name),
            false,
            `${size}: ${name} shown with Teams off`,
          );
        await shot("menu");
      },
    );
  }
  console.log("modules browser check passed");
} finally {
  await browser.close();
}
