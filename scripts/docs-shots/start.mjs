import fs from "node:fs/promises";
import { APP_NAMES } from "../../src/core/app-names.ts";
import { signedInPage } from "../../src/web-routes.ts";
import { accountPanel } from "../account-controls.mjs";
import { fixtureMedia } from "../browser-media.mjs";
import { administrator } from "../staff-fixture.mjs";
import {
  capture,
  contextOptions,
  guildId,
  origin,
  pinnedMs,
  wanted,
} from "./common.mjs";
import { LEAGUE_SOURCES, ONBOARDING } from "./office-data.mjs";
import { accountShots } from "./start-account.mjs";

const sources = Object.values(LEAGUE_SOURCES).filter(
  (source) => source.link === "team-url",
);
const league = sources.find(({ scopes }) => scopes.full && scopes.schedule);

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
  { id: "100000000000000006", name: "sharpening" },
  { id: "100000000000000007", name: "ice-times" },
  { id: "100000000000000008", name: "team-leads" },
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
  timeZone: "America/Los_Angeles",
  managerRoleIds: [ROLES[0].id],
  announcementsChannelId: CHANNELS[1].id,
  gamesChannelId: CHANNELS[0].id,
  captainsChannelId: CHANNELS[2].id,
  captainRoleId: ROLES[1].id,
  operatorRoleId: ROLES[2].id,
  announcementChannelId: CHANNELS[3].id,
  panelChannelId: CHANNELS[3].id,
  channelId: CHANNELS[4].id,
  dropInChannelId: CHANNELS[4].id,
};
const identity = { name: "Hollander", number: "24" };
const otherClub = {
  guildId: "100000000000000003",
  name: "Harbor Hockey",
  icon: null,
  identity: { name: "Hollander", number: "24" },
  context: "",
  today: false,
};

// A Captain who also administers the club. Her other server only grants Stride.
const club = { guildId, name: server.name, icon: null };
const teams = [{ id: "t1", name: "Ice Owls", logo: null, color: "#2f6fed" }];
const game = {
  context: "Ice Owls vs Northshore · Tonight 9:30 PM",
  today: true,
};
const grants = {
  player: { ...game, identity },
  gameday: { ...game, teams },
  sharpening: { context: "Walk-in", today: false, teams },
  dashboard: { context: "Administrator", today: false, teams },
};
const apps = Object.entries(grants).map(([id, grant]) => ({
  id,
  name: APP_NAMES[id],
  route: id === "dashboard" ? "/dashboard" : `/apps/${id}`,
  embedded: id === "gameday" ? "frame" : "browser",
  ...(id === "player" ? { fallback: true } : {}),
  servers: [{ ...club, ...grant }, ...(id === "player" ? [otherClub] : [])],
}));

export async function run(kinds) {
  const { chromium } = await import("../browsers.mjs");
  const browser = await chromium.launch({ headless: true });
  for (const kind of kinds) {
    const fresh = async () => {
      const context = await browser.newContext(contextOptions(kind));
      await context.clock.install({ time: pinnedMs });
      const page = await context.newPage();
      await fixtureMedia(page);
      await page.route(`${origin}/api/**`, (route) =>
        route.fulfill({ status: 503, json: { error: "Offline." } }),
      );
      await page.route(`${origin}/api/apps`, (route) =>
        route.fulfill({ json: { apps } }),
      );
      return { context, page };
    };
    if (kind === "phone") await accountShots(browser, fresh);
    if (wanted(`start-sign-in-${kind}`)) {
      const { context, page } = await fresh();
      await page.goto(`${origin}/signin?next=%2Fdashboard`);
      await page
        .getByRole("heading", { name: "Sign in to Front Office" })
        .waitFor();
      await capture(page, `start-sign-in-${kind}`);
      await context.close();
    }
    if (
      wanted(`start-launcher-${kind}`) ||
      (kind === "phone" &&
        ["server", "account"].some((name) => wanted(`start-${name}-phone`)))
    ) {
      const { context, page } = await fresh();
      await page.goto(`${origin}/apps?from=app`);
      await page
        .getByRole("heading", { name: "My apps", exact: true })
        .waitFor();
      await page
        .locator(".app-row")
        .nth(apps.length - 1)
        .waitFor();
      await capture(page, `start-launcher-${kind}`);
      if (kind === "phone") {
        await page.getByRole("button", { name: /Switch server/ }).click();
        await page.getByRole("dialog", { name: "Switch server" }).waitFor();
        await capture(page, "start-server-phone", {
          selector: "dialog[open]",
          pad: 0,
        });
        await page.keyboard.press("Escape");
        await page.getByRole("dialog").waitFor({ state: "hidden" });

        // Keep the preview's account policy. Supply the signed-in body from the same renderer.
        const accountUrl = `${origin}/account?guild=${guildId}`;
        await page.route(accountUrl, async (route) => {
          const account = signedInPage(
            {
              id: "100000000000000010",
              name: "Hollander",
              csrf: "fixture-csrf",
            },
            origin,
            { guild: guildId, identity, server: club },
          );
          await route.fulfill({
            response: await route.fetch(),
            body: await account.text(),
          });
        });
        // On a phone My apps keeps the account under More.
        await page.getByRole("button", { name: "More", exact: true }).click();
        await page.getByRole("button", { name: /^My account/ }).click();
        const own = accountPanel(page);
        await own.getByRole("link", { name: "Account", exact: true }).click();
        await page.getByRole("button", { name: "Sign out" }).waitFor();
        await capture(page, "start-account-phone");
      }
      await context.close();
    }
    if (
      !(
        kind === "phone" &&
        ["switch", "theme"].some((key) => wanted(`start-${key}-phone`))
      ) &&
      ![
        "modules",
        "basics",
        "teams",
        "league",
        "sharpening",
        "ice-times",
        "final-steps",
        "results",
        "complete",
      ].some((slug) => wanted(`start-setup-${slug}-${kind}`))
    )
      continue;
    // Setup
    const kept = {
      values: { ...FILLED },
      marks: new Map(),
      on: { team: true, sharpening: true, "stick-puck": true },
      init: new Map(),
      finishedAt: null,
    };
    const view = () => ({
      paused: false,
      panelChannelId: kept.on.sharpening ? FILLED.panelChannelId : null,
      equipment: { id: guildId, members: [], exclusive: false, shared: false },
      offered: !kept.finishedAt,
      finishedAt: kept.finishedAt,
      modules: MODULES.map((item) => ({
        ...item,
        on: kept.on[item.id],
        offered: kept.on[item.id] && !kept.finishedAt,
        finishedAt: null,
      })),
      steps: kept.finishedAt
        ? []
        : ONBOARDING.filter(
            (entry) => entry.module === "core" || kept.on[entry.module],
          ).map((entry) => ({
            module: entry.module,
            id: entry.id,
            status: kept.marks.get(`${entry.module}/${entry.id}`) ?? "todo",
            values: Object.fromEntries(
              entry.fields.map((id) => [id, kept.values[id] ?? null]),
            ),
            ...(entry.needs === "teams"
              ? { progress: { done: 2, total: 2 } }
              : {}),
          })),
      init: [...kept.init].map(([step, state]) => ({ step, at: 1, ...state })),
    });
    const { context, page } = await fresh();
    await page.route(`${origin}/api/servers`, (r) =>
      r.fulfill({
        json: {
          servers: [{ ...server, ...administrator }],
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
          ...administrator,
          player: true,
          gameday: true,
          guildId,
          server,
          csrf: "fixture-csrf",
          teams: [],
          hollows: [],
          profile: {
            id: "100000000000000010",
            name: "Hollander",
            discord_id: "100000000000000010",
            discord_name: "Hollander",
            person: {
              id: "431ea52a-0001-4000-8000-000000000001",
              name: "Hollander",
              number: "24",
              team_id: null,
              team_override: "",
            },
            registered_at: pinnedMs - 86_400_000,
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
          sources: sources.map(({ id, name }) => ({ id, name })),
          serverDefault: { choice: league.id, version: 1 },
          linkSource: null,
          links: null,
          teams: [
            {
              id: "5c4533ae-612f-4a56-9e89-249a55dac16c",
              name: "Barn Owls",
              source: "none",
              inherited: false,
              linked: null,
            },
            {
              id: "5c4533ae-612f-4a56-9e89-249a55dac16d",
              name: "Ice Owls",
              source: league.id,
              inherited: true,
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
        else if (payload.values) Object.assign(kept.values, payload.values);
        kept.marks.set(
          `${payload.module}/${payload.step}`,
          payload.skip ? "skipped" : "done",
        );
      }
      if (payload.action === "setup-init") {
        for (const step of [
          "members",
          "league",
          ...(payload.panel ? ["panel"] : []),
        ]) {
          kept.init.set(step, { status: "done" });
        }
        const channel = kept.values.captainsChannelId;
        kept.init.set("check", {
          status: "done",
          slots:
            channel === FILLED.captainsChannelId
              ? { "team.captains": "cant-post" }
              : {},
          roles: {},
          destinations: { "team.captains": channel },
        });
      }
      if (payload.action === "setup-finish") kept.finishedAt = pinnedMs;
      return route.fulfill({ json: { saved: true, setup: view() } });
    });
    const heading = (name) =>
      page.getByRole("heading", { name, level: 1, exact: true }).waitFor();
    const next = (name) =>
      page.locator("main").getByRole("button", { name, exact: true });
    const step = async (name, slug) => {
      await heading(name);
      if (slug === "teams")
        await page
          .getByRole("button", { name: "League for Ice Owls" })
          .waitFor();
      // Crop long phone forms after the last complete group above the dock.
      const groups = { teams: 2, sharpening: 1, "ice-times": 2 };
      const boundary = groups[slug];
      let options = { selector: ".setup", pad: kind === "desktop" ? 24 : 18 };
      if (kind === "phone" && boundary) {
        const top = await page.locator(".setup").boundingBox();
        const last = await page
          .locator(".setup .setup-section")
          .nth(boundary - 1)
          .boundingBox();
        const y = Math.floor(top.y) - 16;
        options = {
          clip: {
            x: 0,
            y,
            width: page.viewportSize().width,
            height: Math.ceil(last.y + last.height) + 12 - y,
          },
        };
      }
      await capture(page, `start-setup-${slug}-${kind}`, options);
    };
    if (kind === "desktop")
      await page.setViewportSize({ width: 1440, height: 1220 });
    await page.goto(`${origin}/setup?guild=${guildId}`);
    await step("Choose modules", "modules");
    if (
      kind === "phone" &&
      (wanted("start-switch-phone") || wanted("start-theme-phone"))
    ) {
      await page
        .getByRole("link", { name: "Front Office, Switch apps" })
        .click();
      const chooser = page.getByRole("dialog", { name: "Switch apps" });
      await chooser.getByText("Stride", { exact: true }).waitFor();
      await capture(page, "start-switch-phone", {
        selector: "dialog[open]",
        pad: 0,
      });
      await chooser.getByRole("button", { name: "Theme picker" }).click();
      const picker = page.getByRole("dialog", { name: "Theme picker" });
      await picker.getByText("Pride", { exact: true }).click();
      await capture(page, "start-theme-phone", {
        selector: "dialog[aria-label='Theme picker']",
        pad: 0,
      });
      // A press is kept: undo it so the later shots wear the default.
      await picker.getByRole("button", { name: "Undo" }).click();
      await picker.getByRole("button", { name: "Close" }).click();
      await chooser.getByRole("button", { name: "Close" }).click();
      await chooser.waitFor({ state: "hidden" });
    }
    await next("Continue").click();
    await step("Server basics", "basics");
    await next("Continue").click();
    await step("Teams", "teams");
    await page.getByRole("button", { name: "League for Ice Owls" }).click();
    await page.getByRole("dialog").waitFor();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Look up/ })
      .waitFor();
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
    await step("Final checks", "final-steps");
    await next("Set up").click();
    await step("Check results", "results");
    await page
      .locator(".setup-checks")
      .getByRole("button", { name: /Captains channel/ })
      .click();
    const repair = page.getByRole("dialog");
    await repair.getByRole("radio", { name: "#team-leads" }).check();
    await repair.getByRole("button", { name: "Save", exact: true }).click();
    await next("Recheck").click();
    await next("Finish").click();
    await page.getByRole("link", { name: "Open Home" }).waitFor();
    await step("Setup complete", "complete");
    await context.close();
  }
  await browser.close();
}
