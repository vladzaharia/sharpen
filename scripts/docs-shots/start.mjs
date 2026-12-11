import fs from "node:fs/promises";
import { registerHooks } from "node:module";
import { APP_NAMES } from "../../src/core/app-names.ts";
import { fixtureMedia } from "../browser-media.mjs";
import {
  capture,
  contextOptions,
  guildId,
  origin,
  pinnedMs,
} from "./common.mjs";

// The app's own imports leave off ".ts"; plain node needs it.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (error?.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith("."))
        throw error;
      return next(`${specifier}.ts`, context);
    }
  },
});
const { ONBOARDING } = await import("../../src/core/module-registry.ts");

const dashboard = JSON.parse(
  await fs.readFile(
    new URL("../../test/fixtures/dashboard.json", import.meta.url),
    "utf8",
  ),
);
const server = { id: guildId, name: "Owls Hockey" };
const CHANNELS = [
  { id: "100000000000000003", name: "team-games" },
  { id: "100000000000000004", name: "rink-alerts" },
  { id: "100000000000000005", name: "captains" },
];
const ROLES = [
  { id: "100000000000000501", name: "Managers" },
  { id: "100000000000000502", name: "Captains" },
  { id: "100000000000000503", name: "Sharpeners" },
];
const MODULES = [
  { id: "team", name: "Teams" },
  { id: "sharpening", name: "Sharpening" },
  { id: "stick-puck", name: "Ice times" },
];
const FILLED = {
  fetchScope: "full",
  cyclesPerBlade: 4,
  lowRingPercent: 20,
  postDay: 7,
  postHour: 18,
  groups: [],
  panelChannelId: CHANNELS[0].id,
};
const apps = [
  {
    id: "player",
    name: APP_NAMES.player,
    route: "/apps/player",
    embedded: "browser",
    servers: [
      {
        guildId,
        name: "Owls Hockey",
        icon: null,
        identity: { name: "Morgan Lee", number: "17" },
        context: "Ice Owls vs Northshore · Tonight 9:30 PM",
        today: true,
      },
    ],
  },
  {
    id: "gameday",
    name: APP_NAMES.gameday,
    route: "/apps/gameday",
    embedded: "frame",
    servers: [
      {
        guildId,
        name: "Owls Hockey",
        icon: null,
        context: "Ice Owls vs Northshore · Tonight 9:30 PM",
        today: true,
      },
    ],
  },
  {
    id: "sharpening",
    name: APP_NAMES.sharpening,
    route: "/apps/sharpening",
    embedded: "browser",
    servers: [
      {
        guildId,
        name: "Owls Hockey",
        icon: null,
        context: "Walk-in",
        today: false,
      },
    ],
  },
  {
    id: "dashboard",
    name: APP_NAMES.dashboard,
    route: "/dashboard",
    embedded: "browser",
    servers: [
      {
        guildId,
        name: "Owls Hockey",
        icon: null,
        context: "Manager",
        today: false,
      },
    ],
  },
];

export async function run(kinds) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  for (const kind of kinds) {
    const fresh = async () => {
      const context = await browser.newContext(contextOptions(kind));
      await context.clock.install({ time: pinnedMs });
      const page = await context.newPage();
      await fixtureMedia(page);
      return { context, page };
    };
    // Sign-in
    {
      const { context, page } = await fresh();
      await page.goto(`${origin}/signin`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(2000);
      await capture(page, `start-sign-in-${kind}`, {
        selector: ".access-surface",
        pad: kind === "desktop" ? 48 : 24,
      });
      await context.close();
    }
    // Launcher
    {
      const { context, page } = await fresh();
      await page.route(`${origin}/api/apps`, (route) =>
        route.fulfill({ json: { apps } }),
      );
      await page.route(`${origin}/api/**`, (route) =>
        route.request().url().endsWith("/api/apps")
          ? route.fallback()
          : route.fulfill({ status: 503, json: { error: "Offline." } }),
      );
      await page.route(`${origin}/apps`, async (route) =>
        route.fulfill({
          response: await route.fetch({ url: `${origin}/apps?from=app` }),
        }),
      );
      await page.goto(`${origin}/apps`);
      await page
        .getByRole("heading", { name: "My apps", exact: true })
        .waitFor();
      await page
        .locator(".app-row")
        .nth(apps.length - 1)
        .waitFor();
      await capture(page, `start-launcher-${kind}`, { fit: true });
      await context.close();
    }
    // Setup
    const kept = {
      marks: new Map(),
      on: { team: true, sharpening: true, "stick-puck": true },
      init: new Map(),
      finishedAt: null,
    };
    const view = () => ({
      equipment: { id: guildId, members: [], exclusive: false, shared: false },
      offered: !kept.finishedAt,
      finishedAt: kept.finishedAt,
      modules: MODULES.map((item) => ({
        ...item,
        on: kept.on[item.id],
        offered: kept.on[item.id] && !kept.finishedAt,
        finishedAt: null,
      })),
      steps: ONBOARDING.filter(
        (entry) => entry.module === "core" || kept.on[entry.module],
      ).map((entry) => ({
        module: entry.module,
        id: entry.id,
        status: kept.marks.get(`${entry.module}/${entry.id}`) ?? "todo",
        values: Object.fromEntries(
          entry.fields.map((id) => [id, FILLED[id] ?? null]),
        ),
        ...(entry.needs === "teams" ? { progress: { done: 2, total: 2 } } : {}),
      })),
      init: [...kept.init].map(([step, state]) => ({ step, at: 1, ...state })),
    });
    const { context, page } = await fresh();
    await page.route(`${origin}/api/servers`, (r) =>
      r.fulfill({
        json: {
          servers: [{ ...server, member: true, manager: true }],
          installUrl: "https://discord.com/oauth2/authorize?client_id=1",
        },
      }),
    );
    await page.route(`${origin}/api/profile-servers`, (r) =>
      r.fulfill({ json: { servers: [{ ...server, member: true }] } }),
    );
    await page.route(`${origin}/api/profile?*`, (r) =>
      r.fulfill({
        json: {
          enabledModules: MODULES.map((item) => item.id),
          settings: true,
          operator: true,
          guildId,
          server,
          csrf: "fixture-csrf",
          teams: [],
          hollows: [],
          profile: {
            id: "100000000000000010",
            name: "Kim",
            discord_id: "100000000000000010",
            discord_name: "Kim",
            person: {
              id: "431ea52a-0001-4000-8000-000000000001",
              name: "Kim",
              number: "19",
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
      r.fulfill({
        json: { manager: true, players: true, games: true, teams: [] },
      }),
    );
    await page.route(`${origin}/api/settings**`, (r) =>
      r.fulfill({
        json: {
          ...dashboard,
          scope: "manager",
          enabledModules: MODULES.map((item) => item.id),
          channels: CHANNELS,
          csrf: "fixture-csrf",
        },
      }),
    );
    await page.route(`${origin}/api/team/league-source**`, (r) =>
      r.fulfill({
        json: {
          csrf: "fixture-csrf",
          sources: [{ id: "khl", name: "Kraken Hockey League" }],
          teams: [
            {
              id: "5c4533ae-612f-4a56-9e89-249a55dac16c",
              name: "Barn Owls",
              source: "none",
              linked: null,
            },
            {
              id: "5c4533ae-612f-4a56-9e89-249a55dac16d",
              name: "Ice Owls",
              source: "khl",
              linked: "Ice Owls",
            },
          ],
          scoped: true,
        },
      }),
    );
    await page.route(`${origin}/api/team/rink**`, (r) =>
      r.fulfill({
        json: {
          teamId: "5c4533ae-612f-4a56-9e89-249a55dac16d",
          companies: ["rinkco"],
          names: { rinkco: "Lakeside Ice Arena" },
          links: [],
          candidates: [],
          matched: [],
          unmatched: [],
          ties: [],
          csrf: "fixture-csrf",
          guildId,
        },
      }),
    );
    await page.route(`${origin}/api/action**`, (route) =>
      route.fulfill({ json: { saved: true } }),
    );
    await page.route(`${origin}/api/setup**`, (route) => {
      if (route.request().method() !== "POST") {
        const url = new URL(route.request().url());
        return route.fulfill({
          json: {
            ...view(),
            csrf: "fixture-csrf",
            ...(url.searchParams.has("lists")
              ? { channels: CHANNELS, roles: ROLES }
              : {}),
          },
        });
      }
      const payload = route.request().postDataJSON();
      if (payload.action === "setup-step") {
        if (payload.module === "core" && payload.step === "modules")
          Object.assign(kept.on, payload.values);
        kept.marks.set(
          `${payload.module}/${payload.step}`,
          payload.skip ? "skipped" : "done",
        );
      }
      return route.fulfill({ json: { saved: true, setup: view() } });
    });
    const heading = (name) =>
      page.getByRole("heading", { name, level: 1, exact: true }).waitFor();
    const next = (name) =>
      page.locator("main").getByRole("button", { name, exact: true });
    const step = async (name, slug) => {
      await heading(name);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(800);
      // The fixed bottom bar would pad a phone shot out to the full screen.
      await page.evaluate(() => {
        for (const el of document.querySelectorAll("body *"))
          if (getComputedStyle(el).position === "fixed" && el.matches("nav"))
            el.style.display = "none";
      });
      await capture(
        page,
        `start-setup-${slug}-${kind}`,
        slug === "teams" ? { full: true } : { fit: true },
      );
    };
    await page.goto(`${origin}/setup?guild=${guildId}`);
    await step("Modules", "modules");
    await next("Continue").click();
    await step("Basics", "basics");
    await next("Continue").click();
    await step("Teams", "teams");
    await page.getByRole("button", { name: "League for Ice Owls" }).click();
    await page.getByRole("dialog").waitFor();
    await page.waitForTimeout(500);
    // The phone sheet fills the screen; shrink it to its content for the shot.
    if (kind === "phone")
      await page.evaluate(() => {
        const el = document.querySelector("[role=dialog]");
        el.style.height = "auto";
        el.style.minHeight = "0";
        el.style.maxHeight = "none";
        el.style.bottom = "auto";
      });
    await capture(page, `start-setup-league-${kind}`, {
      selector: "[role=dialog]",
      pad: kind === "phone" ? 0 : 12,
    });
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await next("Continue").click();
    await step("Sharpening", "sharpening");
    await next("Continue").click();
    await step("Ice times", "ice-times");
    await next("Continue").click();
    await step("Final steps", "final-steps");
    await context.close();
  }
  await browser.close();
}
