// Drives the dashboard settings pages in a browser against a fake settings API: every section
// loads, one field per panel is edited and saved, and a failed save, a stale save and a channel
// Discord no longer has are shown. Layout checks run at phone, tablet and desktop widths.
// Usage: SHARPEN_PREVIEW_URL=http://127.0.0.1:<port> node scripts/settings-browser-check.mjs
// SETTINGS_ONLY=<scenario> and SETTINGS_SIZE=<phone|tablet|desktop> narrow a run.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { registerHooks } from "node:module";
import { chromium } from "playwright";
import { assertTapTargets } from "./office-navigation.mjs";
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
const { SECTIONS } = await import("../src/core/sections.ts");
const { SETTINGS_STALE, MODULE_NAMES, LEAGUE_SOURCE_NAMES } = await import(
  "../src/copy.ts"
);
const { SEATTLE } = await import("../src/stick-puck/packs/index.ts");

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-settings-review";
await fs.mkdir(output, { recursive: true });
const fixture = JSON.parse(
  await fs.readFile(
    new URL("../test/fixtures/dashboard.json", import.meta.url),
    "utf8",
  ),
);
const withoutId = ({ requestId, ...rest }) => rest;
const guild = "100000000000000002";
const server = { id: guild, name: "North Shore" };
const GONE = "100000000000000999";
const OTHER = "100000000000000777";
const CHANNELS = [
  { id: "100000000000000003", name: "team-games" },
  { id: "100000000000000004", name: "rink-alerts" },
  { id: "100000000000000005", name: "captains" },
];
const SEATTLE_RINKS = SEATTLE.rinks.map((r) => [`rink:${r.id}`, r.name]);
/** A larger area: regions with their rinks beneath, and one rink of no region. */
const HARBOR_RINKS = [
  ["region:north", "North shore"],
  ["rink:h1", "Harbor Ice 1", "region:north"],
  ["rink:h2", "Harbor Ice 2", "region:north"],
  ["region:east", "East side"],
  ["rink:h3", "Harbor Ice 3", "region:east"],
  ["rink:h4", "Harbor Ice 4", "region:east"],
  ["rink:h5", "Harbor Ice 5"],
];
const MODULES = ["team", "sharpening", "stick-puck"];

const at = (target, path) =>
  path.split(".").reduce((value, key) => value?.[key], target);
const put = (target, path, value) => {
  const keys = path.split(".");
  const last = keys.pop();
  const holder = keys.reduce((value, key) => {
    value[key] ??= {};
    return value[key];
  }, target);
  holder[last] = value;
};
const same = (a, b) => JSON.stringify(a ?? "") === JSON.stringify(b ?? "");

const failures = [];
const browser = await chromium.launch({ headless: true });
try {
  for (const [size, width, height] of [
    ["phone", 390, 844],
    ["tablet", 820, 1180],
    ["laptop", 1280, 900],
    ["desktop", 1440, 900],
  ]) {
    if (process.env.SETTINGS_SIZE && process.env.SETTINGS_SIZE !== size)
      continue;
    const compact = width < 720;
    /** One signed-in reader on a fake server whose settings the test can change. */
    async function scenario(label, options, body) {
      if (process.env.SETTINGS_ONLY && process.env.SETTINGS_ONLY !== label)
        return;
      const { tier = "administrator", modules = MODULES } = options;
      const admin = tier === "administrator";
      const sharpener = tier === "sharpener";
      const stored = structuredClone(fixture.settings);
      stored.managerRoleIds = ["100000000000000501"];
      stored.timeZone = "America/Los_Angeles";
      put(stored, "team.gamesChannelId", CHANNELS[0].id);
      put(stored, "team.alertsChannelId", options.alerts ?? "");
      put(stored, "team.autoRollover", false);
      // A section's own store, as the read carries it: values and the lines its store describes.
      const own = {
        "ice-times": {
          area: "seattle",
          channelId: CHANNELS[1].id,
          dropInChannelId: "",
          groups: ["stick-puck:female"],
          groupChoices: [
            ["stick-puck:youth-family", "Stick and Puck · Youth and family"],
            ["stick-puck:female", "Stick and Puck · Female only"],
            ["drop-in:45-plus", "Drop in · 45 and over"],
            ["drop-in:invite-only", "Drop in · Invite only"],
            ["drop-in:skills", "Drop in · Skills classes"],
            ["drop-in:female", "Drop in · Female only"],
            ["drop-in:youth", "Drop in · Youth"],
            ["drop-in:named:mh's chill", "Drop in · MH's Chill"],
          ].map(([value, label]) => ({ value, label })),
          follow: SEATTLE_RINKS.map(([value]) => value),
          followChoices: SEATTLE_RINKS.map(([value, label]) => ({
            value,
            label,
          })),
          postDay: 4,
          postHour: 18,
          receives: [
            `Stick and Puck posts Thursday at 6 PM in <#${CHANNELS[1].id}>`,
            "Drop in · No channel",
          ],
          postTimeLabel: "Post time (Pacific Time)",
        },
        teams: { maxSkaters: 12, maxGoalies: 2, dutiesOn: ["beer", "pucks"] },
      };
      if (options.grouped) {
        const ice = own["ice-times"];
        ice.area = "harbor";
        ice.groups = [];
        ice.groupChoices = [];
        ice.follow = ["region:north", "rink:h5"];
        ice.followChoices = HARBOR_RINKS.map(([value, label, parent]) => ({
          value,
          label,
          ...(parent ? { parent } : {}),
        }));
      }
      const enabled = [...modules];
      const writes = [];
      const behaviour = { fail: false, stale: null, delay: 0 };
      const context = await browser.newContext({
        viewport: { width, height },
        reducedMotion: "reduce",
        hasTouch: compact,
      });
      const page = await context.newPage();
      page.on("pageerror", (error) =>
        failures.push(`${label}: ${error.message}`),
      );
      const grants = {
        administrator: admin,
        manager: !sharpener,
        operator: sharpener || admin || options.operator === true,
        scheduler: enabled.includes("sharpening") && !sharpener,
      };
      const listed = { servers: [{ ...server, ...grants }] };
      await page.route(`${origin}/api/servers`, (r) =>
        r.fulfill({
          json: {
            servers: [
              ...listed.servers,
              { id: OTHER, name: "Rink B", ...administrator },
            ],
          },
        }),
      );
      await page.route(`${origin}/api/action**`, (route) => {
        writes.push(route.request().postDataJSON());
        return route.fulfill({ json: { saved: true } });
      });
      await page.route(`${origin}/api/profile-servers`, (r) =>
        r.fulfill({ json: listed }),
      );
      const actor = {
        id: "100000000000000010",
        name: "Vlad",
        admin,
        manager: !sharpener,
        canSwitchModules: admin,
      };
      await page.route(`${origin}/api/profile?*`, (r) =>
        r.fulfill({
          json: {
            enabledModules: enabled,
            settings: true,
            ...grants,
            guildId: guild,
            server,
            csrf: "fixture-csrf",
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
        }),
      );
      await page.route(`${origin}/api/team/overview**`, (r) =>
        enabled.includes("team")
          ? r.fulfill({
              json: { manager: true, players: true, games: true, teams: [] },
            })
          : r.fulfill({
              status: 400,
              json: { error: "Teams are off." },
            }),
      );
      const league = {
        serverDefault: { choice: "none", version: 0 },
        sources: [{ id: "khl", name: "Kraken Hockey League" }],
        teams: [
          { id: "t1", name: "Rink Rats", source: "khl", linked: "Rink Rats A" },
          { id: "t2", name: "Blue Liners", source: "none", linked: null },
        ],
        scoped: true,
        // The link source and its links, for an administrator on a server that may use them.
        linkSource: null,
        links: null,
        csrf: "fixture-csrf",
      };
      league.rulebooks = {
        serverDefault: { choice: "none", version: 0, selected: [] },
        books: [
          {
            id: "usah",
            name: "USA Hockey",
            edition: "2025–29",
            enabled: false,
          },
          {
            id: "khl",
            name: "Kraken Hockey League",
            parent: "usah",
            edition: "rev 9/15/2026",
            enabled: false,
          },
        ],
        teams: league.teams.map((team) => ({
          ...team,
          rulebook: "none",
          selected: [],
          inherited: false,
          version: 0,
          suspensions: 0,
        })),
      };
      await page.route(`${origin}/api/team/action**`, (route) => {
        const payload = route.request().postDataJSON();
        writes.push(payload);
        if (payload.action === "rulebooks-set")
          league.rulebooks.books.find(
            (book) => book.id === payload.rulebook,
          ).enabled = payload.enabled;
        if (payload.scope === "server") {
          league.rulebooks.serverDefault = {
            choice: payload.rulebooks[0],
            selected: payload.rulebooks,
            version: 1,
          };
          return route.fulfill({ json: { saved: true } });
        }
        if (payload.action === "team-rulebook-set") {
          const team = league.rulebooks.teams.find(
            (team) => team.id === payload.teamId,
          );
          team.selected = payload.rulebooks;
          team.rulebook = payload.rulebooks[0];
          team.version++;
        }
        return route.fulfill({ json: { saved: true } });
      });
      await page.route(`${origin}/api/team/league-link**`, (route) => {
        const payload = route.request().postDataJSON();
        writes.push({ link: payload });
        const team = league.teams.find((item) => item.id === payload.teamId);
        if (payload.zone) {
          league.links.find((item) => item.teamId === team.id).zone =
            payload.zone;
          return route.fulfill({ json: { zone: payload.zone } });
        }
        team.source = league.linkSource.id;
        league.links = league.links.filter((item) => item.teamId !== team.id);
        league.links.push({
          teamId: team.id,
          host: new URL(payload.url).hostname,
          zone: "America/Los_Angeles",
          failure: null,
        });
        return route.fulfill({ json: { host: new URL(payload.url).hostname } });
      });
      await page.route(`${origin}/api/team/league-source**`, (route) => {
        if (route.request().method() !== "POST")
          return route.fulfill({ json: league });
        const payload = route.request().postDataJSON();
        writes.push({ league: payload });
        if (payload.scope === "server") {
          league.serverDefault = { choice: payload.source, version: 1 };
          return route.fulfill({ json: { saved: true } });
        }
        const team = league.teams.find((item) => item.id === payload.teamId);
        team.source = payload.source;
        if (payload.source === "none") team.linked = null;
        else if (payload.url) team.linked = "Linked team";
        league.scoped = league.teams.some((item) => item.source !== "none");
        return route.fulfill({ json: { saved: true } });
      });
      const rink = { links: [], kept: [] };
      const rinkTeams = [
        { id: 501, name: "Blue Liners A", season: "Winter" },
        { id: 502, name: "Blue Liners B", season: "Fall" },
      ];
      await page.route(`${origin}/api/team/rink**`, (route) => {
        if (route.request().method() !== "POST")
          return route.fulfill({
            json: {
              teamId: "t2",
              companies: ["rinkco"],
              names: { rinkco: "Fixture Ice Arena" },
              links: rink.links,
              candidates: rink.kept,
              matched: [],
              unmatched: [],
              ties: [],
              csrf: "fixture-csrf",
              guildId: "g1",
            },
          });
        const payload = route.request().postDataJSON();
        writes.push({ rink: payload });
        if (payload.op === "look") {
          rink.kept = [{ company: "rinkco", at: 1, candidates: rinkTeams }];
          return route.fulfill({
            json: { status: "candidates", candidates: rinkTeams },
          });
        }
        if (payload.op === "confirm") {
          const found = rinkTeams.find(
            (item) => item.id === payload.rinkTeamId,
          );
          rink.links = [
            {
              company: "rinkco",
              rinkTeamId: found.id,
              name: found.name,
              season: found.season,
              confirmedBy: "u1",
              confirmedAt: 1,
              status: null,
            },
          ];
          rink.kept = [];
        } else rink.links = [];
        return route.fulfill({ json: { changed: true } });
      });
      const access = {
        tier,
        administrator: admin,
        manager: !sharpener,
        sharpener: grants.operator,
        organizer: grants.scheduler,
        captain: false,
        alternate: false,
      };
      const read = () =>
        sharpener
          ? {
              scope: "posts",
              access,
              actor,
              settings: {
                timeZone: stored.timeZone,
                announcementChannelId: stored.announcementChannelId ?? "",
                announcementDaysBefore: stored.announcementDaysBefore,
              },
              panels: [],
              enabledModules: enabled,
              channels: CHANNELS,
              csrf: "fixture-csrf",
            }
          : {
              ...fixture,
              scope: "manager",
              access,
              actor,
              settings: stored,
              own,
              enabledModules: enabled,
              channels: CHANNELS,
              csrf: "fixture-csrf",
            };
      await page.route(`${origin}/api/dashboard**`, (r) =>
        sharpener
          ? r.fulfill({
              status: 403,
              json: { error: "Operator access required." },
            })
          : r.fulfill({ json: read() }),
      );
      await page.route(`${origin}/api/settings**`, async (route) => {
        if (route.request().method() !== "POST")
          return route.fulfill({ json: read() });
        const payload = route.request().postDataJSON();
        writes.push(payload);
        if (payload.action === "module-state") {
          const index = enabled.indexOf(payload.module);
          if (payload.on && index < 0) enabled.push(payload.module);
          if (!payload.on && index >= 0) enabled.splice(index, 1);
          return route.fulfill({ json: { saved: true } });
        }
        if (behaviour.delay)
          await new Promise((done) => setTimeout(done, behaviour.delay));
        if (behaviour.fail) {
          behaviour.fail = false;
          return route.fulfill({
            status: 502,
            json: { error: "Discord did not answer. Try again." },
          });
        }
        if (behaviour.stale) {
          // Someone else saved first: the stored value moves under this save.
          const [path, value] = behaviour.stale;
          put(stored, path, value);
          behaviour.stale = null;
        }
        const section = SECTIONS.find((item) => item.id === payload.section);
        for (const [id, base] of Object.entries(payload.base ?? {})) {
          const field = section.fields.find((item) => item.id === id);
          if (
            field.kind !== "messages" &&
            !same(
              base,
              field.path ? at(stored, field.path) : own[section.id]?.[id],
            )
          )
            return route.fulfill({
              status: 409,
              json: { error: SETTINGS_STALE, field: id },
            });
        }
        for (const [id, value] of Object.entries(payload.values)) {
          const field = section.fields.find((item) => item.id === id);
          if (field.kind === "messages") continue;
          if (field.path) put(stored, field.path, value);
          else own[section.id][id] = value;
        }
        return route.fulfill({ json: { saved: true } });
      });
      const shot = (name) =>
        page.screenshot({
          path: `${output}/${label}-${name}-${size}.png`,
          fullPage: true,
        });
      const written = async (trigger) => {
        const before = writes.length;
        await trigger();
        await page.waitForFunction(() => true);
        const started = Date.now();
        while (writes.length === before) {
          if (Date.now() - started > 5000) throw new Error("no write landed");
          await page.waitForTimeout(25);
        }
        return writes.at(-1);
      };
      /** Nothing is wider than the viewport, and nothing clickable lacks a pointer. */
      const layout = async (name) => {
        const wide = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        assert.ok(wide <= 0, `${label} ${name} ${size}: ${wide}px too wide`);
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
        assert.deepEqual(cursors, [], `${label} ${name} ${size}: pointer`);
      };
      /** The page's one Save. */
      const save = page
        .locator("main")
        .getByRole("button", { name: "Save", exact: true });
      /** One group of the page's single panel; a page with one group has no group heading. */
      const panel = (name) =>
        name
          ? page.locator(".settings-group", {
              has: page.getByRole("heading", { name, exact: true }),
            })
          : page.locator(".settings-group").first();
      const open = async (path) => {
        await page.goto(`${origin}/settings${path}?guild=${guild}`);
        await page.locator("main").waitFor();
      };
      const pick = async (scope, name, option) => {
        await scope.getByRole("combobox", { name }).click();
        // The popup settles on its side of the trigger before an option is clicked.
        await page.getByRole("listbox").waitFor();
        await page.waitForTimeout(300);
        const item = page.getByRole("option", { name: option, exact: true });
        await item.waitFor({ timeout: 3000 }).catch(async () => {
          throw new Error(
            `no option ${option} in ${JSON.stringify(await page.getByRole("option").allInnerTexts())}`,
          );
        });
        await item.click();
      };
      try {
        await body({
          page,
          save,
          panel,
          open,
          pick,
          written,
          shot,
          layout,
          stored,
          own,
          behaviour,
          writes,
          enabled,
          league,
        });
      } catch (error) {
        await shot("failed").catch(() => {});
        throw error;
      } finally {
        await context.close();
      }
    }

    await scenario(
      "rulebooks-empty",
      { tier: "manager" },
      async ({ page, open, league, shot, layout, pick }) => {
        league.teams = [];
        league.rulebooks.teams = [];
        await page.route(`${origin}/api/teams**`, (route) =>
          route.fulfill({
            json: {
              guildId: guild,
              csrf: "fixture-csrf",
              manager: true,
              teamModule: true,
              teams: [],
              roles: [],
              channels: [],
              emojis: [],
              links: [],
              guildRoleIds: [],
              rankRoleIds: [],
              suggestions: [],
              logos: {},
              leagueLogos: {},
              leagueOptions: {
                name: "Kraken Hockey League",
                teams: [
                  {
                    key: "aa",
                    name: "Ice Owls",
                    division: "North",
                    season: "Winter",
                  },
                ],
              },
            },
          }),
        );
        await open("/teams");
        const add = page.getByRole("link", { name: "Add team", exact: true });
        await add.waitFor();
        await add.scrollIntoViewIfNeeded();
        await layout("empty");
        await shot("empty");
        await add.click();
        const dialog = page.getByRole("dialog", { name: "Add team" });
        await pick(dialog, "Name", "Ice Owls · North · Winter");
        assert.equal(new URL(page.url()).searchParams.get("guild"), guild);
        await shot("add");
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        assert.equal(new URL(page.url()).searchParams.has("action"), false);
      },
    );

    await scenario(
      "rulebooks",
      {},
      async ({ page, open, pick, shot, layout }) => {
        await open("/teams");
        const change = page.getByRole("button", {
          name: "Change rulebook for Blue Liners",
        });
        await change.waitFor();
        assert.ok(await change.isDisabled());
        await page
          .getByRole("button", { name: "Enable Kraken Hockey League" })
          .click();
        await change.click();
        const dialog = page.getByRole("dialog", { name: "Blue Liners" });
        await dialog
          .getByRole("checkbox", { name: "Kraken Hockey League" })
          .check();
        await shot("choice");
        await dialog.getByRole("button", { name: "Save" }).click();
        const teamLink = page.getByRole("link", {
          name: "Blue Liners",
          exact: true,
        });
        await teamLink.waitFor();
        await assertTapTargets(teamLink);
        assert.ok(
          await page
            .getByRole("button", { name: "Disable Kraken Hockey League" })
            .isDisabled(),
        );
        await change.scrollIntoViewIfNeeded();
        await shot("selected");
        await layout("selected");
        await page.getByRole("button", { name: "Enable USA Hockey" }).click();
        await page
          .getByRole("button", { name: "Disable USA Hockey" })
          .waitFor();
        for (const [type, field, option] of [
          ["league", "League", "Kraken Hockey League"],
          ["rulebook", "Rulebook", "USA Hockey"],
        ]) {
          await page
            .getByRole("button", { name: `Change default ${type}` })
            .click();
          const modal = page.getByRole("dialog");
          if (type === "rulebook") {
            await modal.getByRole("checkbox", { name: option }).check();
            await modal
              .getByRole("checkbox", { name: "Kraken Hockey League" })
              .check();
            await modal.getByText("Governing").waitFor();
            await shot("combined");
          } else await pick(modal, field, option);
          await modal.getByRole("button", { name: "Save" }).click();
          await modal.waitFor({ state: "hidden" });
        }
        await page
          .getByRole("button", { name: "Disable USA Hockey", disabled: true })
          .waitFor();
        await shot("defaults");
        await layout("defaults");
      },
    );

    // Every section loads, and one field per panel saves.
    await scenario("admin", {}, async (t) => {
      const {
        page,
        save,
        panel,
        open,
        pick,
        written,
        shot,
        layout,
        writes,
        league,
      } = t;
      await open("");
      await page
        .getByRole("heading", { name: "Modules", exact: true })
        .first()
        .waitFor();
      await shot("overview");
      await layout("overview");
      // Team management comes before Sharpening in the menu.
      const headings = await page
        .locator(".settings-menu ul")
        .evaluateAll((groups) =>
          groups.map((group) => group.getAttribute("aria-label")),
        );
      assert.ok(
        headings.indexOf(MODULE_NAMES.team) >= 0 &&
          headings.indexOf(MODULE_NAMES.team) <
            headings.indexOf(MODULE_NAMES.sharpening),
        `${size}: group order ${headings.join(", ")}`,
      );

      await open("/roles");
      for (const name of ["Ranks", "Sharpening roles"])
        await panel(name).waitFor();
      await shot("roles");
      await layout("roles");
      assert.equal(await save.count(), 1);
      assert.equal(await save.isDisabled(), true);
      await pick(panel("Ranks"), "Captain", "Operators");
      await pick(panel("Sharpening roles"), "Organizer", "Team");
      let saved = await written(() => save.click());
      assert.equal(saved.section, "roles");
      assert.deepEqual(saved.values, {
        captainRoleId: "100000000000000501",
        organizerRoleId: "100000000000000500",
      });
      assert.equal(writes.length, 1);

      await open("/channels");
      for (const name of ["Server channels", "Team channels"])
        await panel(name).waitFor();
      await shot("channels");
      await layout("channels");
      assert.equal(
        await page
          .getByRole("heading", { name: "Channels", exact: true })
          .count(),
        1,
      );
      assert.equal(await save.count(), 1);
      await pick(panel("Team channels"), "Captains", "captains");
      await pick(panel("Server channels"), "Announcements", "rink-alerts");
      saved = await written(() => save.click());
      assert.equal(saved.section, "channels");
      assert.equal(saved.values.captainsChannelId, "100000000000000005");
      assert.equal(saved.values.announcementsChannelId, "100000000000000004");

      await open("/time");
      const time = panel();
      await time.waitFor();
      await shot("time");
      await layout("time");
      await time.getByLabel("Quiet hours from").fill("23:00");
      saved = await written(() => save.click());
      assert.equal(saved.section, "time");
      assert.deepEqual(saved.values, { quietStart: "23:00" });
      assert.deepEqual(saved.base, { quietStart: "22:00" });

      await open("/teams");
      const teams = panel();
      await teams.waitFor();
      await page.getByRole("heading", { name: "Team defaults" }).waitFor();
      assert.equal(
        await page.getByText("Messages", { exact: true }).count(),
        1,
      );
      await shot("teams");
      await layout("teams");
      await pick(teams, "League", "Schedule only");
      saved = await written(() => save.click());
      assert.deepEqual(saved.values, { fetchScope: "schedule" });
      // Each team's league source is chosen in a dialog; stopping asks first.
      const leagues = page.locator("section.panel", {
        has: page.getByRole("heading", { name: "Leagues", exact: true }),
      });
      await leagues.waitFor();
      await shot("league-list");
      await layout("league-list");
      await leagues
        .getByRole("button", { name: "League for Blue Liners" })
        .click();
      const dialog = page.getByRole("dialog", {
        name: /^(Blue Liners|Rink Rats)$/,
      });
      await dialog.getByRole("heading", { name: "Blue Liners" }).waitFor();
      // The team's rink schedule: look it up, link one found, remove it after asking.
      await dialog.getByText("Rink schedule", { exact: true }).waitFor();
      await dialog
        .getByRole("button", {
          name: "Look up Blue Liners at Fixture Ice Arena",
        })
        .click();
      await dialog.getByText("Blue Liners B").waitFor();
      await shot("rink-candidates");
      await layout("rink-candidates");
      await written(() =>
        dialog.getByRole("button", { name: "Link" }).first().click(),
      );
      assert.deepEqual(withoutId(writes.at(-1).rink), {
        op: "confirm",
        teamId: "t2",
        company: "rinkco",
        rinkTeamId: 501,
      });
      await dialog.getByText("Blue Liners A · Winter").waitFor();
      await shot("rink-linked");
      await dialog.getByRole("button", { name: "Remove link" }).click();
      const unlink = page.getByRole("dialog", {
        name: "Remove the link to Blue Liners A?",
      });
      await unlink.waitFor();
      await shot("rink-remove");
      await written(() =>
        unlink.getByRole("button", { name: "Remove link" }).click(),
      );
      assert.deepEqual(withoutId(writes.at(-1).rink), {
        op: "unlink",
        teamId: "t2",
        company: "rinkco",
      });
      await dialog
        .getByRole("button", { name: /^Look up Blue Liners/ })
        .waitFor();
      assert.equal(await dialog.getByLabel("Team link").count(), 0);
      await pick(dialog, "League", "Kraken Hockey League");
      await dialog.getByLabel("Team link").waitFor();
      await shot("league-choose");
      await dialog
        .getByLabel("Team link")
        .fill("https://example.com/league/team/9");
      await written(() => dialog.getByRole("button", { name: "Save" }).click());
      assert.deepEqual(withoutId(writes.at(-1).league), {
        teamId: "t2",
        source: "khl",
        url: "https://example.com/league/team/9",
      });
      await dialog.waitFor({ state: "hidden" });
      await leagues
        .getByRole("button", { name: "League for Rink Rats" })
        .click();
      await pick(dialog, "League", "None");
      await dialog.getByRole("button", { name: "Save" }).click();
      const stop = page.getByRole("dialog", { name: /^Stop syncing/ });
      await stop
        .getByRole("heading", { name: "Stop syncing Rink Rats?" })
        .waitFor();
      await shot("league-stop");
      await written(() =>
        stop.getByRole("button", { name: "Stop syncing" }).click(),
      );
      assert.deepEqual(withoutId(writes.at(-1).league), {
        teamId: "t1",
        source: "none",
      });
      await leagues
        .getByRole("button", { name: "League for Rink Rats" })
        .waitFor();
      // With one team still on a league the Fetch choice stays; with none it goes.
      assert.equal(
        await teams.getByRole("combobox", { name: "League" }).count(),
        1,
      );
      await leagues
        .getByRole("button", { name: "League for Blue Liners" })
        .click();
      await pick(dialog, "League", "None");
      await dialog.getByRole("button", { name: "Save" }).click();
      await written(() =>
        stop.getByRole("button", { name: "Stop syncing" }).click(),
      );
      await page.reload();
      await leagues.waitFor();
      assert.equal(
        await teams.getByRole("combobox", { name: "League" }).count(),
        0,
      );
      // The calendar link: only an administrator on an allowed server is offered it, and only its host is shown.
      const calendarName = LEAGUE_SOURCE_NAMES.ical;
      await leagues
        .getByRole("button", { name: "League for Blue Liners" })
        .click();
      await dialog.getByRole("combobox", { name: "League" }).click();
      await page.getByRole("listbox").waitFor();
      assert.equal(
        await page.getByRole("option", { name: calendarName }).count(),
        0,
      );
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      league.linkSource = { id: "ical", name: calendarName };
      league.links = [];
      await page.reload();
      await leagues.waitFor();
      await leagues
        .getByRole("button", { name: "League for Blue Liners" })
        .click();
      await pick(dialog, "League", calendarName);
      await dialog.getByLabel("Calendar link").waitFor();
      // The note keeps its space until a host is saved, then shows.
      const seen = dialog.getByText("Only administrators see the host");
      assert.equal(await seen.isHidden(), true);
      assert.ok((await seen.boundingBox()) !== null);
      assert.equal(await dialog.getByLabel("Time zone").isDisabled(), true);
      assert.equal(
        await dialog.getByLabel("Time zone").inputValue(),
        "America/Los_Angeles",
      );
      assert.equal(
        await dialog.getByRole("button", { name: "Replace" }).isDisabled(),
        true,
      );
      await shot("calendar-link-empty");
      await layout("calendar-link-empty");
      const calendarUrl = "https://calendar.example.test/t-private-token.ics";
      await dialog.getByLabel("Calendar link").fill(calendarUrl);
      await written(() => dialog.getByRole("button", { name: "Save" }).click());
      assert.deepEqual(withoutId(writes.at(-1).link), {
        teamId: "t2",
        url: calendarUrl,
      });
      await dialog.waitFor({ state: "hidden" });
      await leagues
        .getByRole("button", { name: "League for Blue Liners" })
        .click();
      assert.equal(
        await dialog.getByLabel("Calendar link").inputValue(),
        "calendar.example.test",
      );
      assert.equal((await page.content()).includes("t-private-token"), false);
      await dialog.getByRole("button", { name: "Replace" }).waitFor();
      await dialog.getByLabel("Time zone").waitFor();
      await dialog.getByText("Only administrators see the host").waitFor();
      await shot("calendar-link-saved");
      await layout("calendar-link-saved");
      await written(() =>
        dialog.getByLabel("Time zone").selectOption("America/New_York"),
      );
      assert.deepEqual(withoutId(writes.at(-1).link), {
        teamId: "t2",
        zone: "America/New_York",
      });
      // A link that could not be read says what to do, in the note's place.
      league.links[0].failure = "type";
      await dialog.getByLabel("Time zone").waitFor();
      await dialog.getByRole("button", { name: "Close" }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await leagues.waitFor();
      await leagues
        .getByRole("button", { name: "League for Blue Liners" })
        .click();
      await dialog
        .getByText("That link is not a calendar. Replace it.")
        .waitFor();
      assert.equal(
        await dialog.getByText("Only administrators see the host").count(),
        0,
      );
      await shot("calendar-link-failed");
      await layout("calendar-link-failed");
      await dialog.getByRole("button", { name: "Replace" }).click();
      assert.equal(await dialog.getByLabel("Calendar link").inputValue(), "");
      await dialog.getByRole("button", { name: "Cancel" }).waitFor();
      await shot("calendar-link-replacing");
      await layout("calendar-link-replacing");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      // A manager who is not an administrator sees the team's choice and no link or trace of the field.
      league.linkSource = { id: "ical", name: calendarName };
      league.links = null;
      await page.reload();
      await leagues.waitFor();
      await leagues
        .getByRole("button", { name: "League for Blue Liners" })
        .click();
      await dialog.getByRole("combobox", { name: "League" }).waitFor();
      assert.equal(await dialog.getByLabel("Calendar link").count(), 0);
      assert.equal(
        await dialog.getByRole("button", { name: "Replace" }).count(),
        0,
      );
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      league.teams.find((item) => item.id === "t2").source = "none";
      league.linkSource = null;
      await page.reload();
      await leagues.waitFor();
      await leagues
        .getByRole("button", { name: "League for Blue Liners" })
        .click();
      await dialog.getByRole("combobox", { name: "League" }).click();
      await page.getByRole("listbox").waitFor();
      assert.equal(
        await page.getByRole("option", { name: calendarName }).count(),
        0,
      );
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      // The maximums and the duties that are on show and save with the page.
      assert.equal(await teams.getByLabel("Skater maximum").inputValue(), "12");
      assert.equal(await teams.getByLabel("Goalie maximum").inputValue(), "2");
      assert.equal(await teams.getByLabel("Beer").isChecked(), true);
      assert.equal(await teams.getByLabel("Laundry").isChecked(), false);
      await teams.getByLabel("Skater maximum").fill("14");
      await teams.getByLabel("Laundry").check();
      saved = await written(() => save.click());
      assert.deepEqual(saved.values, {
        maxSkaters: 14,
        dutiesOn: ["beer", "pucks", "laundry"],
      });

      await open("/sharpening");
      for (const name of ["Bookings", "Posts", "Rings", "Equipment pool"])
        await panel(name).waitFor();
      await panel("Posts")
        .getByRole("button", { name: "Post service panel" })
        .waitFor();
      await shot("sharpening");
      await layout("sharpening");
      // One panel, one Save, at the end; Save stays disabled until something changes.
      assert.equal(await page.locator("main section.panel").count(), 1);
      assert.equal(await save.count(), 1);
      assert.equal(await save.isDisabled(), true);
      const place = await save.boundingBox();
      const last = await panel("Equipment pool").boundingBox();
      assert.ok(place.y > last.y, "Save follows the last group");
      await panel("Bookings").getByLabel("Maximum slots").fill("12");
      await panel("Posts").getByLabel("Post", { exact: true }).fill("2");
      await panel("Rings").getByLabel("Passes", { exact: true }).fill("5");
      await panel("Rings").getByLabel("Low at or below").fill("25");
      assert.equal(await save.isDisabled(), false);
      const before = writes.length;
      saved = await written(() => save.click());
      assert.equal(saved.section, "sharpening");
      assert.deepEqual(saved.values, {
        maxSlots: 12,
        announcementDaysBefore: 2,
        cyclesPerBlade: 5,
        lowRingPercent: 25,
      });
      assert.deepEqual(Object.keys(saved.base).sort(), [
        "announcementDaysBefore",
        "cyclesPerBlade",
        "lowRingPercent",
        "maxSlots",
      ]);
      // One request for the whole page.
      assert.equal(writes.length, before + 1);
      await page.getByText("Sharpening saved.").waitFor();
      await save.waitFor();
      assert.equal(await save.isDisabled(), true);
      // The equipment pool follows in the same press: the section first, then the pool.
      await panel("Rings").getByLabel("Passes", { exact: true }).fill("6");
      await pick(panel("Equipment pool"), "Source", "Rink B");
      const count = writes.length;
      await save.click();
      await page.waitForFunction(() => true);
      const began = Date.now();
      while (writes.length < count + 2) {
        if (Date.now() - began > 5000)
          throw new Error(
            `no pool write landed: ${JSON.stringify(writes.slice(count))}`,
          );
        await page.waitForTimeout(25);
      }
      assert.deepEqual(
        writes.slice(count).map((item) => item.action),
        ["settings-section", "equipment-pool"],
      );
      assert.equal(writes.at(-1).sourceGuildId, OTHER);

      await open("/ice-times");
      const ice = panel();
      await ice.waitFor();
      await shot("ice-times");
      await layout("ice-times");
      assert.equal(await save.count(), 1);
      assert.equal(await save.isDisabled(), true);
      await pick(ice, "Post time (Pacific Time)", "8 PM");
      await pick(ice, "Post day", "Friday");
      await ice.getByLabel("Drop in · Youth", { exact: true }).check();
      saved = await written(() => save.click());
      assert.equal(saved.section, "ice-times");
      assert.deepEqual(saved.values, {
        groups: ["stick-puck:female", "drop-in:youth"],
        postDay: 5,
        postHour: 20,
      });
      await page.getByText("Ice times saved.").waitFor();
      await save.waitFor();
      assert.equal(await save.isDisabled(), true);

      await open("/offers");
      const offers = panel();
      await offers.waitFor();
      await shot("offers");
      await layout("offers");
      if (size === "phone") {
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
        });
        await layout("double-sized offers");
        const cropped = await offers
          .locator(".field-control input")
          .evaluateAll((inputs) =>
            inputs
              .filter((input) => input.clientWidth < input.scrollWidth)
              .map((input) => input.id),
          );
        assert.deepEqual(
          cropped,
          [],
          "Offer values fit beside or above their units",
        );
        await page.evaluate(() =>
          window.scrollTo({
            top: document.documentElement.scrollHeight,
            behavior: "instant",
          }),
        );
        const last = await save.boundingBox();
        const bar = await page.locator(".app-nav").boundingBox();
        assert.ok(
          last.y >= 0 && last.y + last.height <= bar.y,
          "Save clears the bottom bar",
        );
        await page.evaluate(() =>
          document.documentElement.style.removeProperty("font-size"),
        );
      }
      await offers.getByLabel("Offers beyond free slots").fill("2");
      saved = await written(() => save.click());
      assert.equal(saved.section, "offers");
      assert.deepEqual(saved.values, { offerExtra: 2 });
    });

    // Ice times: both channels and groups are chosen, saved and kept; a channel can be cleared.
    await scenario("ice", {}, async (t) => {
      const { page, save, panel, open, pick, written, shot, layout, own } = t;
      await open("/ice-times");
      const ice = panel();
      await ice.waitFor();
      await shot("default");
      await layout("ice-times");
      await pick(ice, "Drop in channel", "rink-alerts");
      await ice.getByLabel("Drop in · Female only", { exact: true }).check();
      await ice.getByLabel("Drop in · MH's Chill", { exact: true }).check();
      await shot("filled");
      let saved = await written(() => save.click());
      assert.equal(saved.section, "ice-times");
      assert.equal(saved.values.dropInChannelId, CHANNELS[1].id);
      assert.deepEqual(saved.values.groups, [
        "stick-puck:female",
        "drop-in:female",
        "drop-in:named:mh's chill",
      ]);
      await page.getByText("Ice times saved.").waitFor();
      await page.reload();
      await ice.waitFor();
      assert.equal(
        await ice
          .getByLabel("Drop in · Female only", { exact: true })
          .isChecked(),
        true,
      );
      assert.equal(
        await ice
          .getByLabel("Stick and Puck · Female only", { exact: true })
          .isChecked(),
        true,
      );
      assert.ok(own["ice-times"].dropInChannelId);
      await pick(ice, "Stick and Puck channel", "None");
      saved = await written(() => save.click());
      assert.equal(saved.values.channelId, "");
      await page.getByText("Ice times saved.").waitFor();
      await shot("cleared");
      await layout("ice-times cleared");
      // A changed, unsaved area hides the old area's groups and sends none.
      await pick(ice, "Area", "None");
      assert.equal(
        await ice.getByLabel("Drop in · Female only", { exact: true }).count(),
        0,
      );
      saved = await written(() => save.click());
      assert.equal(saved.values.area, "");
      assert.equal("groups" in saved.values, false);
      await page.getByText("Ice times saved.").waitFor();
    });

    // Rinks: all are followed and one is unticked, saved and kept; a grouped area ticks a region with its rinks beneath.
    await scenario("rinks", {}, async (t) => {
      const { page, save, panel, open, pick, written, shot, layout } = t;
      await open("/ice-times");
      const ice = panel();
      await ice.waitFor();
      const kraken = ice.getByLabel(SEATTLE.rinks[0].name, { exact: true });
      assert.equal(await kraken.isChecked(), true);
      await shot("rinks-all");
      await kraken.uncheck();
      let saved = await written(() => save.click());
      assert.equal(saved.section, "ice-times");
      assert.deepEqual(
        saved.values.follow,
        SEATTLE_RINKS.slice(1).map(([value]) => value),
      );
      await page.getByText("Ice times saved.").waitFor();
      await page.reload();
      await ice.waitFor();
      assert.equal(await kraken.isChecked(), false);
      assert.equal(
        await ice
          .getByLabel(SEATTLE.rinks[1].name, { exact: true })
          .isChecked(),
        true,
      );
      await shot("rinks-one-off");
      await layout("rinks");
      // A changed, unsaved area hides the old area's rinks and sends none.
      await pick(ice, "Area", "None");
      assert.equal(await ice.getByLabel(SEATTLE.rinks[1].name).count(), 0);
      saved = await written(() => save.click());
      assert.equal("follow" in saved.values, false);
    });
    await scenario("rinks-grouped", { grouped: true }, async (t) => {
      const { page, save, panel, open, written, shot, layout } = t;
      await open("/ice-times");
      const ice = panel();
      await ice.waitFor();
      const region = ice.getByLabel("North shore", { exact: true });
      assert.equal(await region.isChecked(), true);
      const under = ice.getByLabel("Harbor Ice 1", { exact: true });
      assert.equal(await under.isChecked(), true);
      assert.equal(await under.isDisabled(), true);
      assert.equal(
        await ice.getByLabel("East side", { exact: true }).isChecked(),
        false,
      );
      await shot("rinks-grouped");
      await layout("rinks grouped");
      await ice.getByLabel("East side", { exact: true }).check();
      await ice.getByLabel("Harbor Ice 5", { exact: true }).uncheck();
      await shot("rinks-grouped-edited");
      const saved = await written(() => save.click());
      assert.deepEqual(saved.values.follow, ["region:north", "region:east"]);
      await page.getByText("Ice times saved.").waitFor();
      await page.reload();
      await ice.waitFor();
      assert.equal(await region.isChecked(), true);
      assert.equal(
        await ice.getByLabel("East side", { exact: true }).isChecked(),
        true,
      );
      const east = ice.getByLabel("Harbor Ice 3", { exact: true });
      assert.equal(await east.isChecked(), true);
      assert.equal(await east.isDisabled(), true);
      assert.equal(
        await ice.getByLabel("Harbor Ice 5", { exact: true }).isChecked(),
        false,
      );
    });

    // A failed save shows the shared failure and keeps what was typed.
    await scenario("failed", {}, async (t) => {
      const { page, save, panel, open, written, shot, layout, behaviour } = t;
      await open("/time");
      const time = panel();
      await time.waitFor();
      const field = time.getByLabel("Quiet hours from");
      await field.fill("23:30");
      behaviour.fail = true;
      const before = await save.boundingBox();
      await written(() => save.click());
      await page.getByText("Discord did not answer. Try again.").waitFor();
      // The failure does not move Save.
      assert.deepEqual(await save.boundingBox(), before);
      assert.equal(await field.inputValue(), "23:30");
      await shot("failed-save");
      await layout("failed-save");
      // The same Save works once Discord answers.
      const saved = await written(() => save.click());
      assert.deepEqual(saved.values, { quietStart: "23:30" });
    });

    // A stale save reloads the current values and keeps what was typed.
    await scenario("stale", {}, async (t) => {
      const { page, save, panel, open, written, shot, behaviour } = t;
      await open("/time");
      const time = panel();
      await time.waitFor();
      const field = time.getByLabel("Quiet hours from");
      await field.fill("23:30");
      behaviour.stale = ["team.quietStart", "21:00"];
      await written(() => save.click());
      await page.getByText(SETTINGS_STALE).first().waitFor();
      assert.equal(await field.inputValue(), "23:30");
      await shot("stale-save");
      // Saving again goes against the values another editor left.
      const saved = await written(() => save.click());
      assert.deepEqual(saved.base, { quietStart: "21:00" });
      assert.deepEqual(saved.values, { quietStart: "23:30" });
    });

    // A channel Discord no longer has shows as unknown and can be replaced.
    await scenario("unknown", { alerts: GONE }, async (t) => {
      const { page, save, panel, open, pick, written, shot, layout } = t;
      await open("/channels");
      const team = panel("Team channels");
      await team.waitFor();
      await team
        .getByRole("combobox", { name: "League alerts" })
        .filter({ hasText: "Unknown channel" })
        .waitFor();
      await shot("unknown-channel");
      await layout("unknown-channel");
      await pick(team, "League alerts", "rink-alerts");
      const saved = await written(() => save.click());
      assert.deepEqual(saved.values, { alertsChannelId: "100000000000000004" });
      assert.deepEqual(saved.base, { alertsChannelId: GONE });
      await page.getByText("Unknown channel").waitFor({ state: "hidden" });
    });

    // A manager sees the administrator's fields disabled, with their labels.
    await scenario("manager", { tier: "manager" }, async (t) => {
      const { panel, open, shot, layout } = t;
      await open("/sharpening");
      const bookings = panel("Bookings");
      await bookings.waitFor();
      const slots = bookings.getByLabel("Maximum slots");
      assert.equal(await slots.isDisabled(), true);
      const posts = panel("Posts");
      assert.equal(
        await posts.getByLabel("Post", { exact: true }).isDisabled(),
        true,
      );
      assert.equal(
        await posts.getByRole("button", { name: "Post service panel" }).count(),
        0,
      );
      await shot("manager-disabled");
      await layout("manager-disabled");
      await open("/time");
      const time = panel();
      await time.waitFor();
      assert.equal(await time.getByLabel("Time zone").isDisabled(), true);
      assert.equal(
        await time.getByLabel("Quiet hours from").isDisabled(),
        false,
      );
    });

    await scenario(
      "manager-sharpener",
      { tier: "manager", operator: true },
      async ({ page, open, panel }) => {
        await open("/sharpening");
        const posts = panel("Posts");
        await posts.getByRole("button", { name: "Post service panel" }).click();
        await page
          .getByRole("dialog", { name: "Post service panel" })
          .getByRole("button", { name: "Post and pin" })
          .waitFor();
      },
    );

    // A module that is off leaves the menu and its fields leave the pages; Modules still lists it.
    await scenario("off", { modules: ["team"] }, async (t) => {
      const { page, open, shot, layout } = t;
      await open("/roles");
      await page.getByRole("heading", { name: "Roles", exact: true }).waitFor();
      await page.getByText("Managers", { exact: true }).waitFor();
      assert.equal(await page.getByText("Organizers").count(), 0);
      const menu = page.locator("nav.settings-menu");
      assert.equal(
        await menu.locator("a", { hasText: /^Sharpening$/ }).count(),
        0,
      );
      assert.equal(await menu.locator("a", { hasText: "Offers" }).count(), 0);
      assert.equal(
        await menu.locator("a", { hasText: "League and messages" }).count(),
        1,
      );
      await shot("module-off");
      await layout("module-off");
      await open("");
      await page.getByRole("button", { name: "Turn on Sharpening" }).waitFor();
    });

    // A sharpener sees the Sharpening posts fields only, lands on the first, and saves one.
    await scenario("sharpener", { tier: "sharpener" }, async (t) => {
      const { page, save, panel, open, written, shot, layout } = t;
      await open("");
      await page.waitForURL((url) => url.pathname.startsWith("/settings/"));
      assert.equal(await page.getByText("Choose a section").count(), 0);
      const menu = page.locator("nav.settings-menu");
      await menu.waitFor({ state: "attached" });
      const links = await menu.locator("a").allTextContents();
      assert.deepEqual(links, ["Channels", "Time", "Sharpening"]);
      const sections = page.getByRole("button", {
        name: "Sections",
        exact: true,
      });
      const picker = page.getByRole("dialog", {
        name: "Settings",
        exact: true,
      });
      if (await sections.isVisible()) {
        await sections.focus();
        await page.keyboard.press("Enter");
        await picker.waitFor();
        await shot("sections");
        await page.keyboard.press("Escape");
        await picker.waitFor({ state: "hidden" });
        await page.waitForFunction(
          () => document.activeElement?.textContent.trim() === "Sections",
        );
        await sections.click();
        await picker.waitFor();
      }
      await menu.getByRole("link", { name: "Sharpening", exact: true }).click();
      await page.waitForURL((url) => url.pathname === "/settings/sharpening");
      await picker.waitFor({ state: "hidden" });
      const posts = panel();
      await posts.waitFor();
      assert.equal(await posts.getByRole("heading").count(), 0);
      assert.equal(
        await posts.getByRole("button", { name: "Post service panel" }).count(),
        0,
      );
      assert.equal(await posts.locator("input, [role=combobox]").count(), 1);
      await shot("posts");
      await layout("posts");
      await posts.getByLabel("Post", { exact: true }).fill("4");
      assert.equal(await save.count(), 1);
      const saved = await written(() => save.click());
      assert.equal(saved.section, "sharpening");
      assert.deepEqual(saved.values, { announcementDaysBefore: 4 });
    });

    // Saving twice at once sends one request.
    await scenario("double", {}, async (t) => {
      const { page, save, panel, open, writes, behaviour } = t;
      await open("/time");
      const time = panel();
      await time.waitFor();
      await time.getByLabel("Quiet hours from").fill("23:15");
      behaviour.delay = 600;
      await save.dblclick();
      await time.getByLabel("Quiet hours from").press("Enter");
      await page.waitForTimeout(1200);
      assert.equal(
        writes.filter((item) => item.action === "settings-section").length,
        1,
      );
    });
  }
  assert.deepEqual(failures, [], "page errors");
  console.log(`settings-browser-check: screenshots in ${output}`);
} finally {
  await browser.close();
}
