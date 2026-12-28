// Drives the server setup pages in a browser against a fake setup API: the whole flow from the
// module switches to the finish, a reload partway through, and an initialise step that fails and is retried.
// Layout checks run at phone, tablet and desktop widths.
// Usage: SHARPEN_PREVIEW_URL=http://127.0.0.1:<port> node scripts/setup-browser-check.mjs
// SETUP_SIZE=<phone|tablet|desktop> narrows a run.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { registerHooks } from "node:module";
import { publicUrl } from "../src/hosts.ts";
import { chromium, webkit } from "./browsers.mjs";
import { officeRead } from "./office-home-fixture.mjs";
import {
  assertTapTargets,
  closeOfficeMenu,
  officeLink,
  openOfficeGroup,
} from "./office-navigation.mjs";
import { asSaid } from "./said.mjs";
import { administrator } from "./staff-fixture.mjs";

// The app's own imports leave off ".ts" (the bundler resolves them); plain node needs it.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      // A file and a folder may share a name ("sources.ts" beside "sources/"): the file is meant.
      const missing =
        error?.code === "ERR_MODULE_NOT_FOUND" ||
        error?.code === "ERR_UNSUPPORTED_DIR_IMPORT";
      if (!missing || !specifier.startsWith(".")) throw error;
      return next(`${specifier}.ts`, context);
    }
  },
});
const { ONBOARDING } = await import("../src/core/module-registry.ts");

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-setup-review";
await fs.mkdir(output, { recursive: true });
const fixture = JSON.parse(
  await fs.readFile(
    new URL("../test/fixtures/dashboard.json", import.meta.url),
    "utf8",
  ),
);
const guild = "100000000000000002";
const OTHER = "100000000000000777";
const server = { id: guild, name: "North Shore" };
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
const OWLS = { id: "100000000000000504", name: "Ice Owls" };
const PLACES = [
  {
    teamId: "ice-owls",
    name: "Ice Owls",
    channelId: CHANNELS[0].id,
    roleIds: [OWLS.id],
    rings: true,
    first: { days: 7, at: "9:00 AM" },
  },
];
const MODULES = [
  { id: "team", name: "Teams" },
  { id: "sharpening", name: "Sharpening" },
  { id: "stick-puck", name: "Ice Times" },
];

// What the server keeps for fields the form requires.
const FILLED = {
  fetchScope: "schedule",
  cyclesPerBlade: 10,
  lowRingPercent: 20,
  postDay: 4,
  postHour: 18,
  groups: [],
  panelChannelId: CHANNELS[0].id,
};

const failures = [];
const browser = await (process.env.SHARPEN_BROWSER === "webkit"
  ? webkit
  : chromium
).launch({ headless: true });
try {
  // The second pass is a server with no other server to share equipment with.
  for (const [lone, size, width, height] of [
    [false, "narrow", 320, 568],
    [false, "phone", 390, 844],
    [false, "tablet", 820, 1180],
    [false, "desktop", 1440, 900],
    [true, "phone", 390, 844],
    [true, "desktop", 1440, 900],
  ]) {
    if (process.env.SETUP_SIZE && process.env.SETUP_SIZE !== size) continue;
    const compact = width < 720;
    // What the fake server keeps: the marks of each step, the chosen modules and the initialise state.
    const kept = {
      grants: administrator,
      values: { ...FILLED },
      paused: false,
      roles: ROLES,
      channels: CHANNELS,
      marks: new Map(),
      on: { team: true, sharpening: true, "stick-puck": true },
      init: new Map(),
      finishedAt: null,
      writes: [],
      failPanel: !lone,
      pooled: false,
      queuedReads: 0,
      reads: [],
    };
    const view = () => ({
      paused: kept.paused,
      panelChannelId: kept.on.sharpening
        ? kept.values.panelChannelId ||
          kept.values.announcementsChannelId ||
          null
        : null,
      equipment: {
        id: guild,
        members: kept.pooled ? [guild, OTHER] : [],
        exclusive: false,
        shared: kept.pooled,
      },
      offered: !kept.finishedAt,
      finishedAt: kept.finishedAt,
      modules: MODULES.map((item) => ({
        ...item,
        on: kept.on[item.id],
        offered: kept.on[item.id] && !kept.finishedAt,
        finishedAt: null,
      })),
      steps:
        kept.finishedAt && !kept.late
          ? []
          : ONBOARDING.filter((entry) =>
              kept.late
                ? entry.module === kept.late
                : entry.module === "core" || kept.on[entry.module],
            ).map((entry) => ({
              module: entry.module,
              id: entry.id,
              status: kept.marks.get(`${entry.module}/${entry.id}`) ?? "todo",
              values: Object.fromEntries(
                entry.fields.map((id) => [id, kept.values[id] ?? null]),
              ),
              ...(entry.needs === "teams"
                ? { progress: { done: 1, total: 2 } }
                : {}),
            })),
      places: kept.on.team ? PLACES : [],
      init: [...kept.init].map(([step, state]) => ({
        step,
        at: 1,
        ...state,
      })),
    });
    const context = await browser.newContext({
      viewport: { width, height },
      reducedMotion: "reduce",
      hasTouch: compact,
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => failures.push(error.message));
    await page.route(`${origin}/api/tours**`, (r) =>
      r.fulfill({ json: { progress: {}, available: [], csrf: fixture.csrf } }),
    );
    await page.route(`${origin}/api/apps**`, (r) =>
      r.fulfill({ json: { apps: [] } }),
    );
    await page.route(`${origin}/api/servers**`, (r) =>
      r.fulfill({
        json: {
          servers: [
            { ...server, ...kept.grants },
            ...(lone ? [] : [{ id: OTHER, name: "Rink B", ...administrator }]),
          ],
          installUrl: "https://discord.com/oauth2/authorize?client_id=1",
        },
      }),
    );
    await page.route(`${origin}/api/profile-servers**`, (r) =>
      r.fulfill({ json: { servers: [server] } }),
    );
    await page.route(`${origin}/api/profile?*`, (r) =>
      r.fulfill({
        json: {
          enabledModules: MODULES.filter((item) => kept.on[item.id]).map(
            (item) => item.id,
          ),
          settings: true,
          ...kept.grants,
          guildId: guild,
          server,
          csrf: "fixture-csrf",
          teams: [],
          hollows: [],
          profile: {
            id: "100000000000000010",
            name: "Bombay",
            discord_id: "100000000000000010",
            discord_name: "Bombay",
            person: {
              id: "431ea52a-0001-4000-8000-000000000001",
              name: "Bombay",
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
    await page.route(`${origin}/api/dashboard**`, (r) =>
      r.fulfill({ json: fixture }),
    );
    await page.route(`${origin}/api/team/overview?**`, (r) =>
      r.fulfill({
        json: { manager: true, players: true, games: true, teams: [] },
      }),
    );
    await page.route(`${origin}/api/team/overview-games**`, (r) =>
      r.fulfill({
        json: { teams: [], games: [], last: [], today: "2030-01-01" },
      }),
    );
    await page.route(`${origin}/api/settings**`, (r) =>
      r.fulfill({
        json: officeRead(
          new URL(r.request().url()).searchParams,
          fixture,
          MODULES.map((item) => item.id),
        ) ?? {
          ...fixture,
          scope: "manager",
          access: { manager: true, admin: true, scheduler: true },
          enabledModules: MODULES.filter((item) => kept.on[item.id]).map(
            (item) => item.id,
          ),
          channels: CHANNELS,
          csrf: "fixture-csrf",
        },
      }),
    );
    await page.route(`${origin}/api/action**`, (route) => {
      const payload = route.request().postDataJSON();
      kept.writes.push(payload);
      if (payload.action === "equipment-pool") {
        kept.pooled = payload.sourceGuildId !== "own";
        kept.marks.set("sharpening/pool", "done");
      }
      return route.fulfill({ json: { saved: true } });
    });
    await page.route(`${origin}/api/teams?**`, (route) =>
      route.fulfill({
        json: {
          teams: [
            { id: "t1", name: "Rink Rats", role_ids: [] },
            { id: "t2", name: "Blue Liners", role_ids: [] },
          ],
          roles: [],
          links: [],
          csrf: "fixture-csrf",
        },
      }),
    );
    await page.route(`${origin}/api/team/league-source**`, (route) =>
      route.fulfill({
        json: {
          sources: [{ id: "khl", name: "Kraken Hockey League" }],
          teams: [
            {
              id: "t1",
              name: "Rink Rats",
              source: "khl",
              linked: "Rink Rats A",
            },
            { id: "t2", name: "Blue Liners", source: "none", linked: null },
          ],
          scoped: true,
          csrf: "fixture-csrf",
        },
      }),
    );
    await page.route(`${origin}/api/team/rink**`, (route) =>
      route.fulfill({
        json: {
          teamId: "t2",
          companies: ["rinkco"],
          names: { rinkco: "Fixture Ice Arena" },
          links: [],
          candidates: [
            {
              company: "rinkco",
              at: 1,
              candidates: [
                { id: 501, name: "Blue Liners A", season: "Winter" },
              ],
            },
          ],
          matched: [],
          unmatched: [],
          ties: [],
          csrf: "fixture-csrf",
          guildId: "g1",
        },
      }),
    );
    const landscape = size === "phone" && !lone;
    const rotate = async (short) => {
      await page.setViewportSize(
        short ? { width: 667, height: 375 } : { width, height },
      );
      await page.evaluate((short) => {
        document.documentElement.style.fontSize = short ? "200%" : "";
      }, short);
    };
    let refuseInit = landscape;
    let unavailable = !lone;
    const accessError =
      "We couldn’t check your Discord access. Try again in a moment.";
    await page.route(`${origin}/api/setup**`, (route) => {
      if (route.request().method() !== "POST") {
        // A queued member sync finishes by the second look.
        const url = new URL(route.request().url());
        if (unavailable && url.searchParams.has("lists"))
          return route.fulfill({ status: 503, json: { error: accessError } });
        kept.reads.push(url.searchParams.has("lists"));
        const members = kept.init.get("members");
        if (members?.status === "queued" && ++kept.queuedReads > 1)
          kept.init.set("members", { status: "done" });
        return route.fulfill({
          json: {
            ...view(),
            csrf: "fixture-csrf",
            ...(url.searchParams.has("lists")
              ? {
                  channels: kept.channels,
                  roles: kept.roles.length ? [...kept.roles, OWLS] : [],
                  reach: {
                    [CHANNELS[0].id]: {
                      everyone: false,
                      roleIds: [ROLES[2].id],
                    },
                  },
                  silent: [OWLS.id],
                  allow: "https://discord.com/oauth2/authorize?client_id=1",
                }
              : {}),
          },
        });
      }
      const payload = route.request().postDataJSON();
      kept.writes.push(payload);
      if (payload.action === "setup-init" && refuseInit) {
        refuseInit = false;
        return route.fulfill({
          status: 400,
          json: { error: "Couldn’t save that." },
        });
      }
      if (
        payload.action === "setup-init" &&
        payload.panel &&
        payload.panelChannelId !== view().panelChannelId
      )
        return route.fulfill({
          status: 400,
          json: { error: "The panel channel changed. Run it again." },
        });
      if (payload.action === "setup-step") {
        if (kept.conflict && payload.step === "basics") {
          kept.conflict = false;
          kept.values.announcementsChannelId = CHANNELS[1].id;
          return route.fulfill({
            status: 400,
            json: { error: "Another administrator changed this setting." },
          });
        }
        if (payload.step !== "modules" && payload.values)
          Object.assign(kept.values, payload.values);
        if (payload.module === "core" && payload.step === "modules")
          Object.assign(kept.on, payload.values);
        kept.marks.set(
          `${payload.module}/${payload.step}`,
          payload.skip ? "skipped" : "done",
        );
      } else if (payload.action === "setup-finish") {
        // The server refuses to finish while a step is still open.
        if (view().steps.some((item) => item.status === "todo"))
          return route.fulfill({
            status: 400,
            json: { error: "Steps are still open.", code: "SETUP_STEPS_OPEN" },
          });
        kept.finishedAt = 1;
        kept.late = null;
      } else {
        kept.queuedReads = 0;
        if (!kept.init.has("members"))
          kept.init.set("members", { status: "queued" });
        kept.init.set("league", { status: "done" });
        if (!payload.panel && kept.init.get("panel")?.status === "failed")
          kept.init.delete("panel");
        if (payload.panel)
          kept.init.set(
            "panel",
            kept.failPanel
              ? { status: "failed", error: "Discord did not answer." }
              : { status: "done" },
          );
        if (kept.failPanel && payload.panel) kept.failPanel = false;
        else
          kept.init.set("check", {
            status: "done",
            slots: lone
              ? {
                  "core.managers": "missing",
                  "team.alternates": "missing",
                  "team.captains": "missing",
                }
              : {
                  "sharpening.panel": "cant-post",
                  "team.captains": "cant-post",
                  "removed.channel": "missing",
                },
            ...(lone
              ? {}
              : {
                  roles: {
                    "core.managers": "missing",
                    "team.captains": "missing",
                    "team.alternates": "missing",
                  },
                  destinations: {
                    "sharpening.panel": CHANNELS[0].id,
                    "team.captains": "100000000000000888",
                  },
                  lacking: {
                    "sharpening.panel": ["Send Messages", "Pin Messages"],
                  },
                }),
          });
      }
      if (kept.discordRepaired && payload.action === "setup-init") {
        const check = kept.init.get("check");
        check.slots = { "sharpening.panel": "ok", "team.captains": "ok" };
        check.destinations = {};
        check.lacking = {};
      }
      if (kept.clearFindings && payload.action === "setup-init")
        kept.init.set("check", { status: "done", slots: {} });
      return route.fulfill({
        json: { saved: true, setup: view() },
      });
    });
    const shot = async (name) =>
      page.screenshot({
        path: `${output}/${name}${lone ? "-lone" : ""}-${size}.png`,
        fullPage: !(await page.getByRole("dialog").isVisible()),
      });
    /** Nothing is wider than the viewport, and nothing clickable lacks a pointer. */
    const layout = async (name) => {
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      assert.ok(wide <= 0, `${name} ${size}: ${wide}px too wide`);
      const cursors = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            "main a[href], main button:not([disabled])",
          ),
        ]
          .filter((node) => node.getClientRects().length)
          .filter((node) => getComputedStyle(node).cursor !== "pointer")
          .map((node) => node.textContent?.trim().slice(0, 30)),
      );
      assert.deepEqual(cursors, [], `${name} ${size}: pointer`);
    };
    const heading = (name) =>
      page.getByRole("heading", { name, level: 1, exact: true }).waitFor();
    const next = (name) =>
      page.locator("main").getByRole("button", { name, exact: true });
    /** The first decision is visible when advancing from a scrolled form, returning or resuming. */
    const step = async (name, shotName, { loaded = false } = {}) => {
      await heading(name);
      const focus = page.getByRole("heading", { name, level: 1, exact: true });
      // A page that is loaded is read from its start and takes no focus.
      if (!loaded)
        await focus.evaluate(
          (node) =>
            new Promise((resolve, reject) => {
              const look = (left) => {
                if (document.activeElement === node) resolve();
                else if (left) requestAnimationFrame(() => look(left - 1));
                else {
                  const at = document.activeElement;
                  reject(
                    new Error(`focus on ${at?.tagName} ${at?.textContent}`),
                  );
                }
              };
              look(60);
            }),
        );
      const header = await page.getByRole("banner").boundingBox();
      const top = header.y + header.height;
      // The bar stands only where the side does not, under the page.
      const bar = await page.locator(".shell-bar").boundingBox();
      const bottom = bar && bar.width > bar.height ? bar.y : height;
      const first = page
        .locator(".office-setup__body")
        .locator("label:visible, input:visible, a:visible, button:visible")
        .first();
      const bounds = await first.boundingBox();
      assert.ok(
        bounds && bounds.y >= top && bounds.y + bounds.height <= bottom,
        `${size} ${name}: first decision ${JSON.stringify(bounds)} must be within ${top}–${bottom}`,
      );
      // The step says its name, and under it what it holds.
      assert.ok(
        (await page.locator("[aria-current=step]").textContent()).startsWith(
          name,
        ),
        `${size} ${name}: current step`,
      );
      const buttons = await page
        .locator(".office-setup__deck button")
        .evaluateAll((nodes) =>
          nodes.map((button) => {
            const { height, width } = button.getBoundingClientRect();
            return {
              label: button.textContent,
              height,
              width,
              expected: parseFloat(getComputedStyle(button).minBlockSize),
            };
          }),
        );
      for (const button of buttons)
        assert.ok(
          button.width >= 44 && Math.abs(button.height - button.expected) < 1,
          `${size} ${name} control ${JSON.stringify(button)}`,
        );
      await shot(shotName);
      await layout(shotName);
    };
    try {
      const dashboard = new URL(
        publicUrl(`/dashboard?guild=${guild}`, origin),
        origin,
      ).href;
      await page.goto(dashboard);
      if (unavailable) {
        await page
          .getByRole("heading", {
            name: "We couldn’t check your Discord access",
          })
          .waitFor();
        await shot("access");
        await layout("access");
        unavailable = false;
        await page
          .getByRole("button", { name: "Try again", exact: true })
          .click();
      }
      await step("What’s on", "1-modules");
      await page.waitForURL(
        (url) => url.searchParams.get("step") === "switches",
      );
      const modules = page.url();
      assert.equal(await page.getByRole("switch").count(), 3);
      await assertTapTargets(page.getByRole("switch"));
      await next("Continue").click();
      await step("Basics", "2-basics");
      const basics = page.url();
      assert.equal(new URL(basics).searchParams.get("step"), "basics");
      const saved = kept.writes.length;
      await page.goBack();
      await heading("What’s on");
      assert.equal(page.url(), modules);
      await page.goForward();
      await heading("Basics");
      assert.equal(page.url(), basics);
      assert.equal(kept.writes.length, saved);
      await next("Continue").click();
      await step("Teams", "3-teams");
      // Teams are read here and changed on their own page, to which only the end leads.
      const teamRows = page.getByRole("list", { name: "Teams" });
      await teamRows.getByText("Rink Rats", { exact: true }).waitFor();
      await teamRows.getByText("Kraken Hockey League · Rink Rats A").waitFor();
      await teamRows.getByText("No league", { exact: true }).waitFor();
      assert.equal(await page.locator("main").getByRole("link").count(), 0);
      await shot("3-teams-league");
      await next("Continue").click();
      await step("Sharpening", "4-sharpening");
      if (landscape) {
        // At double text size, keep the first field clear of the dock on a short screen.
        await rotate(true);
        await next("Back").click();
        await heading("Teams");
        await next("Continue").click();
        await heading("Sharpening");
        const field = page.getByRole("button", {
          name: "Sharpeners",
          exact: true,
        });
        await field.waitFor();
        const rect = await field.boundingBox();
        const header = await page.getByRole("banner").boundingBox();
        const bar = await page.locator(".shell-bar").boundingBox();
        const under = header.y + header.height;
        const floor =
          // Sideways the bar is a rail beside the page, not under it.
          bar && bar.width > bar.height ? bar.y : page.viewportSize().height;
        assert.ok(
          rect.y >= under && rect.y + rect.height <= floor,
          `${size}: landscape field ${JSON.stringify({ rect, header, bar })}`,
        );
        await shot("4-landscape");
        await rotate(false);
      }
      // The equipment step is always there; it lists the other servers only when there are some.
      await page.getByRole("button", { name: "Source", exact: true }).click();
      await page.getByRole("radio", { name: "Own equipment" }).waitFor();
      assert.equal(
        await page.getByRole("radio").count(),
        lone ? 1 : 2,
        "pool sources",
      );
      // Under the page the answer is a sheet, which Done closes.
      const done = page.getByRole("dialog").getByRole("button", {
        name: "Done",
      });
      if (!lone) await page.getByRole("radio", { name: "Rink B" }).check();
      if (await done.count()) {
        await done.click();
        await page.getByRole("dialog").waitFor({ state: "hidden" });
      }
      if (!lone) {
        await next("Continue").click();
        await heading("Ice Times");
        assert.ok(
          kept.writes.some(
            (item) =>
              item.action === "equipment-pool" && item.sourceGuildId === OTHER,
          ),
        );
        // A reload partway through resumes where the data says.
        await page.reload();
        await step("Ice Times", "5-ice-times-reloaded", { loaded: true });
        await next("Back").click();
        await step("Sharpening", "4-sharpening-reloaded");
        await page.getByText("Rink B").first().waitFor();
      }
      await next("Continue").click();
      await step("Ice Times", "5-ice-times");
      await next("Continue").click();
      await step("Final checks", "6-finish");
      const postPanel = page.getByRole("switch", {
        name: "Booking panel in #team-games",
      });
      await assertTapTargets(postPanel);
      assert.equal(await postPanel.isChecked(), false);
      if (!lone) await postPanel.check();
      if (landscape) {
        await rotate(true);
        await next("Set up").click();
        const refusal = page.locator(
          '.office-setup__body [role="alert"]:focus',
        );
        await refusal.waitFor();
        assert.equal(
          await refusal.evaluate((node) => {
            const { top, bottom, left, width } = node.getBoundingClientRect();
            return (
              window.scrollY > 0 &&
              [top + 3, bottom - 3].every((y) =>
                node.contains(document.elementFromPoint(left + width / 2, y)),
              )
            );
          }),
          true,
        );
        await page.screenshot({ path: `${output}/6-refused-landscape.png` });
        await rotate(false);
      }
      await next("Set up").click();
      if (!lone) {
        // The reason once, on the step that did not work.
        await page.getByText(asSaid("Discord did not answer.", true)).waitFor();
        assert.equal(
          await page.getByText("Failed", { exact: true }).count(),
          0,
        );
        assert.equal(await postPanel.isChecked(), true);
        await shot("7-failed");
        await layout("failed");
        await next("Try again").click();
      }
      await next("Finish").waitFor();
      for (const write of kept.writes.filter(
        (item) => item.action === "setup-init",
      )) {
        assert.equal(write.panel, !lone);
        assert.equal(
          write.panelChannelId,
          lone ? undefined : FILLED.panelChannelId,
        );
      }
      const checks = page.locator(".office-setup__faults");
      for (const label of [
        "Managers role",
        ...(lone
          ? []
          : [
              "Captains channel",
              "Sharpen can’t post in its channel",
              "Booking panel channel",
              "Sharpen lacks Send Messages and Pin Messages in #team-games",
            ]),
      ])
        await checks.getByText(label, { exact: true }).waitFor();
      // Without these roles the Captain and the Alternates are set on each team.
      assert.equal(
        await checks.getByText(/^(Captains|Alternates) role$/).count(),
        0,
      );
      assert.doesNotMatch(
        await checks.textContent(),
        /\b(?:core|team|sharpening|removed)\.|\d{17,20}/,
      );
      for (const line of [
        "@Sharpeners can read #team-games too",
        "@Ice Owls can’t be rung yet",
        "#team-games, @Ice Owls, a week before, at 9:00 AM",
      ])
        await page.getByText(asSaid(line, true), { exact: true }).waitFor();
      if (!lone)
        assert.ok(
          await checks.getByRole("link", { name: "Allow in Discord" }).count(),
        );
      await shot("7-initialised");
      if (lone) {
        // A legacy check stored both values in slots. Its second, role
        // pass overwrote the Captains channel with the role result.
        assert.equal(await checks.getByText(/Captains channel/).count(), 0);
        assert.equal(await next("Recheck").count(), 0);
      } else {
        kept.discordRepaired = true;
        await next("Recheck").click();
        await checks
          .getByText(/^Sharpen (can’t|lacks)/)
          .first()
          .waitFor({ state: "hidden" });
        await next("Recheck").waitFor({ state: "hidden" });
        const repeated = kept.writes.at(-1);
        assert.equal(repeated.action, "setup-init");
        assert.equal(Object.hasOwn(repeated, "panel"), false);
        assert.equal(Object.hasOwn(repeated, "panelChannelId"), false);
        await checks.getByText("Managers role", { exact: true }).waitFor();
        await shot("7-rechecked");
        kept.discordRepaired = false;
      }
      await next("Finish").click();
      const finish = page.getByRole("link", { name: "Open Front Office" });
      await finish.waitFor();
      await heading("Setup saved");
      await page.waitForFunction(
        () => document.activeElement?.textContent === "Open Front Office",
      );
      await shot("8-done");
      await layout("done");
      assert.equal(
        kept.writes.filter((item) => item.action === "setup-init").length,
        lone ? 1 : landscape ? 4 : 3,
      );
      assert.equal(kept.writes.at(-1).action, "setup-finish");
      // The lists are read with the first look at a load and never while polling.
      assert.equal(kept.reads.filter(Boolean).length, lone ? 1 : 2);
      assert.equal(await finish.evaluate((link) => link.href), dashboard);
      await finish.click();
      await page.waitForURL(dashboard);
      // This week is the first page: its title says what waits. The server's
      // settings stand in the menu.
      const week = async () => {
        await heading("This week");
        const settings = await openOfficeGroup(page, "Server");
        for (const name of [
          "Settings",
          "Channels",
          "Time zone and quiet hours",
          "Messages",
        ])
          await settings.getByRole("link", { name, exact: true }).waitFor();
        await closeOfficeMenu(settings);
        await page.getByText("No games this week", { exact: true }).waitFor();
        assert.equal(await page.getByRole("alert").count(), 0);
      };
      await week();
      const front = await officeLink(page, "Home");
      assert.equal(await front.evaluate((link) => link.href), dashboard);
      await page.goto(`${origin}/setup?guild=${guild}`);
      await page.waitForURL(dashboard);
      await week();
      if (!lone && (size === "narrow" || size === "phone"))
        await setupRecovery({
          page,
          kept,
          heading,
          next,
          shot,
          layout,
          large: size === "narrow",
        });
    } catch (error) {
      await shot("failed-run").catch(() => {});
      throw error;
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(failures, [], "page errors");
  console.log(`setup-browser-check: screenshots in ${output}`);
} finally {
  await browser.close();
}

async function setupRecovery({
  page,
  kept,
  heading,
  next,
  shot,
  layout,
  large,
}) {
  const point = async (name) => {
    await layout(name);
    await shot(name);
  };
  const open = async () => {
    await page.goto(`${origin}/setup?guild=${guild}`);
    if (large)
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
  };
  const dialog = page.getByRole("dialog");
  const choose = (name) =>
    dialog.getByRole("button", { name, exact: true }).click();
  const check = (name) => dialog.getByRole("checkbox", { name, exact: true });
  const edit = async (name) => {
    await next(name).click();
    await dialog.waitFor();
  };
  const dismiss = async () => {
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  };
  const switchFor = (name) => page.getByRole("switch", { name, exact: true });

  // A paused server keeps its state. A new server can finish with all modules off.
  kept.paused = true;
  kept.finishedAt = null;
  kept.marks.clear();
  kept.init.clear();
  kept.writes.length = 0;
  kept.pooled = false;
  kept.values = { ...FILLED, panelChannelId: null };
  await open();
  await heading("Server paused");
  assert.equal(await page.getByRole("switch").count(), 0);
  await point("paused");
  kept.paused = false;
  await next("Try again").click();
  await heading("What’s on");
  for (const { name } of MODULES) {
    const control = switchFor(name);
    await control.focus();
    await page.keyboard.press("Space");
    assert.equal(await control.isChecked(), false);
  }
  await page.getByText("1 of 3", { exact: true }).waitFor();
  await point("all-off");
  assert.equal(kept.writes.length, 0);
  await next("Continue").click();
  await heading("Basics");
  assert.deepEqual(kept.on, {
    team: false,
    sharpening: false,
    "stick-puck": false,
  });
  await edit("Managers");
  await check("@Managers").check();
  await point("managers");
  await dismiss();
  await edit("Managers");
  assert.equal(await check("@Managers").isChecked(), false);
  await check("@Managers").check();
  await choose("Done");
  await edit("Announcements");
  const search = dialog.getByRole("searchbox");
  await search.fill("unmatched");
  await dialog.getByText("No matching channels").waitFor();
  await choose("Clear search");
  await search.fill("games");
  await dialog.getByRole("radio", { name: "#team-games" }).check();
  await point("announcements");
  await choose("Done");
  // A second editor saved a change. The draft must survive the refusal.
  kept.conflict = true;
  await next("Continue").click();
  await next("Keep #team-games").waitFor();
  await point("conflict");
  await next("Keep #team-games").click();
  await next("Continue").click();
  await heading("Final checks");
  assert.deepEqual(kept.values.managerRoleIds, [ROLES[0].id]);
  assert.equal(kept.values.announcementsChannelId, CHANNELS[0].id);
  assert.equal(kept.writes.at(-1).base.announcementsChannelId, CHANNELS[1].id);
  assert.equal(await page.getByRole("switch").count(), 0);
  await point("minimum");
  await next("Set up").click();
  await next("Finish").waitFor();
  await page
    .locator(".office-setup__faults")
    .getByRole("button", { name: /^Change role: .*Manager/ })
    .click();
  await check("@Captains").check();
  await point("repair");
  await choose("Save");
  await next("Recheck").click();
  await next("Finish").click();
  await heading("Setup saved");
  await page
    .getByRole("link", { name: "Open settings", exact: true })
    .waitFor();
  await point("minimum-done");
  assert.deepEqual(kept.values.managerRoleIds, [ROLES[0].id, ROLES[1].id]);
  assert.equal(
    kept.writes.some((item) => item.panel),
    false,
  );

  // An administrator enables only Sharpening later. No other steps are replayed.
  kept.marks.clear();
  kept.on.sharpening = true;
  kept.late = "sharpening";
  kept.channels = [];
  kept.roles = [];
  kept.pooled = true;
  await open();
  await heading("Sharpening");
  await page.getByText("1 of 2", { exact: true }).waitFor();
  await next("Refresh roles").waitFor();
  await next("Refresh channels").waitFor();
  await point("late-empty");
  kept.channels = CHANNELS;
  kept.roles = ROLES;
  await next("Refresh channels").click();
  await edit("Passes");
  const passes = dialog.getByRole("spinbutton");
  await passes.fill("-1");
  await dialog.locator(".field-error").waitFor();
  assert.equal(
    await dialog
      .getByRole("button", { name: "Done", exact: true })
      .isDisabled(),
    true,
  );
  await point("invalid");
  await passes.fill("9");
  await choose("Done");
  await edit("Source");
  await dialog.getByRole("radio", { name: "Own equipment" }).check();
  await choose("Done");
  await next("Continue").click();
  await page.getByText("Leaving cannot be undone.").waitFor();
  await point("pool-leave");
  await dismiss();
  assert.equal(kept.pooled, true);
  await next("Continue").click();
  await page.getByRole("button", { name: "Leave permanently" }).click();
  await heading("Final checks");
  assert.equal(kept.pooled, false);
  assert.equal(kept.values.cyclesPerBlade, 9);
  assert.equal(
    kept.writes.find((item) => item.action === "equipment-pool")
      .confirmLeavePool,
    guild,
  );
  const consent = page.getByRole("switch", {
    name: /^Booking panel/,
  });
  // Kept the fallback from the server basics. Reopening an editor does not opt out.
  await consent.check();
  await next("Back").click();
  await heading("Sharpening");
  await next("Continue").click();
  await heading("Final checks");
  assert.equal(await consent.isChecked(), true);
  kept.values.panelChannelId = CHANNELS[1].id;
  await next("Recheck").click();
  await page
    .getByRole("switch", { name: "Booking panel in #rink-alerts" })
    .waitFor();
  assert.equal(await consent.isChecked(), false);
  await point("channel-changed");
  kept.failPanel = true;
  await consent.check();
  await next("Recheck").click();
  await heading("Setup interrupted");
  await consent.uncheck();
  kept.clearFindings = true;
  await next("Try again").click();
  await next("Finish").click();
  await heading("Setup complete");
  assert.equal(
    kept.writes.filter((item) => item.action === "setup-init").at(-1).panel,
    false,
  );

  // A manager may set team ranks and channels, never change module switches or league sync.
  kept.grants = {
    manager: true,
    administrator: false,
    operator: false,
    scheduler: false,
  };
  kept.finishedAt = null;
  kept.on.team = true;
  kept.writes.length = 0;
  kept.marks.clear();
  await open();
  await heading("Teams");
  assert.equal(await page.getByRole("switch").count(), 0);
  assert.equal(await next("Change default league").count(), 0);
  await point("manager");
  await edit("Game posts");
  await dialog.getByRole("radio", { name: "#team-games" }).check();
  await choose("Done");
  await next("Save").click();
  await heading("Ask an administrator to finish setup");
  assert.ok(kept.writes.length);
  assert.ok(
    kept.writes.every(
      (item) => item.module === "team" && item.step !== "league",
    ),
  );
  await page.getByRole("link", { name: "My apps", exact: true }).waitFor();
  await point("handoff");
}
