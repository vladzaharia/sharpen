// Drives the dashboard settings pages in a browser against a fake settings API: every section
// loads, one field per panel is edited and saved, and a failed save, a stale save and a channel
// Discord no longer has are shown. Layout checks run at phone, tablet and desktop widths.
// Usage: SHARPEN_PREVIEW_URL=http://127.0.0.1:<port> node scripts/settings-browser-check.mjs
// SETTINGS_ONLY=<scenario> and SETTINGS_SIZE=<narrow|phone|tablet|laptop|desktop> narrow a run,
// --shard=1/2 takes one hand of the size and scenario pairs, and --list only names them.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { registerHooks } from "node:module";
import { assertLayerFits } from "./browser-media.mjs";
import { chromium, webkit } from "./browsers.mjs";
import { deal, takeShard } from "./ci/deal.mjs";
import {
  messagesFixture,
  nextGames,
  postExamples,
  team,
} from "./office-fixture.mjs";
import { assertTapTargets } from "./office-navigation.mjs";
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
const { SECTIONS } = await import("../src/core/sections.ts");
const { SETTINGS_STALE, MODULE_NAMES, LEAGUE_SOURCE_NAMES } = await import(
  "../src/copy.ts"
);
const { SEATTLE } = await import("../src/stick-puck/packs/index.ts");

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-settings-review";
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

/** A task is a sheet, and from 1100 px the pane beside the page. */
const task = (page, name) =>
  page
    .getByRole("dialog", { name, exact: true })
    .or(page.getByRole("region", { name, exact: true }));
const failures = [];
const shard = takeShard();
/** Every size and scenario pair, in the order they run. */
const pairs = [];
let browser;
try {
  for (const [size, width, height] of [
    ["narrow", 320, 568],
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
      pairs.push({
        name: `settings/${size}/${label}`,
        run: () => drive(label, options, body),
      });
    }
    async function drive(label, options, body) {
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
            ["drop-in:45-plus", "Drop-in · 45 and over"],
            ["drop-in:invite-only", "Drop-in · Invite only"],
            ["drop-in:skills", "Drop-in · Skills classes"],
            ["drop-in:female", "Drop-in · Female only"],
            ["drop-in:youth", "Drop-in · Youth"],
            ["drop-in:named:mh's chill", "Drop-in · MH's Chill"],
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
            "Drop-in · No channel",
          ],
          postTimeLabel: "Post time (Pacific time)",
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
      const channels = options.long
        ? [
            ...CHANNELS,
            {
              id: "100000000000000009",
              name: "International-北海岸アイスホッケー協会-".repeat(4),
            },
          ]
        : CHANNELS;
      const messages = structuredClone(fixture.messageDefaults);
      const setupModules = [];
      const equipment = structuredClone(fixture.equipment);
      const writes = [];
      const behaviour = { fail: false, stale: null, hold: null };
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
      await page.route(`${origin}/api/tours**`, (r) =>
        r.fulfill({
          json: { progress: {}, available: [], csrf: fixture.csrf },
        }),
      );
      await page.route(`${origin}/api/apps**`, (r) =>
        r.fulfill({ json: { apps: [] } }),
      );
      await page.route(`${origin}/api/servers**`, (r) =>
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
      await page.route(`${origin}/api/profile-servers**`, (r) =>
        r.fulfill({ json: listed }),
      );
      const actor = {
        id: "100000000000000010",
        name: "Bombay",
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
              name: "Bombay",
              discord_id: actor.id,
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
      // The next game of each team, which the list of teams reads.
      await page.route(`${origin}/api/team/overview-games**`, (r) =>
        r.fulfill({
          json: options.next
            ? { ...nextGames(...options.next), last: [] }
            : { teams: [], games: [], last: [] },
        }),
      );
      await page.route(`${origin}/api/team/team?**`, (r) =>
        r.fulfill({
          json: { team, messages: { ...messagesFixture, overrides: [] } },
        }),
      );
      await page.route(`${origin}/api/team/overview?**`, (r) =>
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
              paused: options.paused ?? false,
              access,
              actor,
              settings: {
                timeZone: stored.timeZone,
                announcementChannelId: stored.announcementChannelId ?? "",
                announcementDaysBefore: stored.announcementDaysBefore,
              },
              panels: [],
              enabledModules: enabled,
              channels,
              csrf: "fixture-csrf",
            }
          : {
              ...fixture,
              // One ring a little over the stored limit, so that a higher one makes it low.
              hollows: fixture.hollows.map((ring) =>
                options.next && ring.label === '1/2"'
                  ? { ...ring, cycles_used: 250 }
                  : ring,
              ),
              scope: "manager",
              paused: options.paused ?? false,
              setupModules,
              equipment,
              messageDefaults: messages,
              panelChannelId: stored.announcementChannelId,
              access,
              actor,
              settings: stored,
              own,
              enabledModules: enabled,
              channels,
              csrf: "fixture-csrf",
            };
      await page.route(`${origin}/api/dashboard**`, (r) =>
        sharpener
          ? r.fulfill({
              status: 403,
              json: { error: "Staff access required." },
            })
          : r.fulfill({ json: read() }),
      );
      await page.route(`${origin}/api/settings**`, async (route) => {
        if (route.request().method() !== "POST") {
          const asked = new URL(route.request().url()).searchParams;
          // The office counts failed imports beside the page: a list of its own.
          return route.fulfill({
            json: asked.has("sync")
              ? []
              : (postExamples[asked.get("example")] ?? read()),
          });
        }
        const payload = route.request().postDataJSON();
        writes.push(payload);
        if (behaviour.revoke) {
          access.administrator = false;
          grants.administrator = false;
          return route.fulfill({
            status: 403,
            json: { error: "Only an administrator can change this." },
          });
        }
        if (behaviour.hold) await behaviour.hold;
        if (payload.action === "module-state") {
          if (behaviour.reject) {
            behaviour.reject = false;
            return route.fulfill({
              status: 409,
              json: { error: "Teams could not be enabled." },
            });
          }
          if (payload.on) setupModules.push(payload.module);
          else if (setupModules.includes(payload.module))
            setupModules.splice(setupModules.indexOf(payload.module), 1);
          const index = enabled.indexOf(payload.module);
          if (payload.on && index < 0) enabled.push(payload.module);
          if (!payload.on && index >= 0) enabled.splice(index, 1);
          return route.fulfill({ json: { saved: true } });
        }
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
          if (field.kind === "messages") {
            Object.assign(messages, value);
            continue;
          }
          if (field.path) put(stored, field.path, value);
          else own[section.id][id] = value;
        }
        return route.fulfill({ json: { saved: true } });
      });
      const shot = async (name) => {
        const path = `${output}/${label}-${name}-${size}`;
        const dialog = await page.getByRole("dialog").count();
        await page.screenshot({ path: `${path}.png`, fullPage: !dialog });
        if (!dialog && label === "admin")
          await page.screenshot({ path: `${path}-viewport.png` });
      };
      // A closing sheet still steps back in the history, which would call off the reload.
      const reload = async () => {
        await page.waitForFunction(
          () => !history.state?.layers && !history.state?.workDialog,
        );
        await page.reload();
      };
      const written = async (trigger) => {
        const response = page.waitForResponse(
          (item) =>
            item.request().method() === "POST" &&
            item.url().startsWith(`${origin}/api/`),
        );
        await trigger();
        await response;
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
              'main a[href], main button:not([disabled], [aria-disabled="true"])',
            ),
          ]
            .filter((node) => node.getClientRects().length)
            .filter((node) => getComputedStyle(node).cursor !== "pointer")
            .map(
              (node) =>
                node.textContent?.trim().slice(0, 30) ||
                node.outerHTML.slice(0, 160),
            ),
        );
        assert.deepEqual(cursors, [], `${label} ${name} ${size}: pointer`);
      };
      /** The Save of the bar, which stands only while something is not saved. */
      const save = page
        .locator(".shell-save-bar")
        .getByRole("button", { name: /^(Save|Try again)$/ });
      /** One group of the page's form; a page with one group has no group heading. */
      const panel = (name) =>
        name
          ? page.locator(".office-form__group", {
              has: page.getByRole("heading", { name, exact: true }),
            })
          : page.locator(".office-form");
      const open = async (path) => {
        await page.goto(
          `${origin}/settings${path}${path.includes("?") ? "&" : "?"}guild=${guild}`,
        );
        // A page that waits for its styles hides the waiting page behind a second one.
        await page.locator("main").filter({ visible: true }).waitFor();
      };
      const pick = async (scope, name, option) => {
        const row = scope
          .locator("button.office-form__choose")
          .and(page.getByRole("button", { name }));
        if (await row.count()) {
          await row.click();
          const dialog = task(page, name);
          // Focus moves in, Escape closes, and the row has it again.
          await dialog.locator(":focus").waitFor({ timeout: 5000 });
          await page.keyboard.press("Escape");
          await dialog.waitFor({ state: "hidden" });
          await row.and(page.locator(":focus")).waitFor({ timeout: 5000 });
          await row.click();
          const radio = dialog.getByRole("radio", { name: option });
          await radio.check();
          // A side saves its choice at once.
          await dialog.getByRole("button", { name: "Save" }).click();
          await dialog.waitFor({ state: "hidden" });
          return;
        }
        // A few short choices stand side by side as radios.
        const side = scope
          .getByRole("radiogroup", { name, exact: true })
          .or(scope.getByRole("group", { name, exact: true }))
          .getByRole("radio", { name: option, exact: true });
        if (await side.count()) {
          await side.check();
          return;
        }
        await scope.getByRole("combobox", { name }).click();
        // The popup settles on its side of the trigger before an option is clicked.
        await page.getByRole("listbox").waitFor();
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
          reload,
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
          equipment,
          access,
          grants,
          setupModules,
        });
      } catch (error) {
        await shot("failed").catch(() => {});
        throw error;
      } finally {
        await context.close();
      }
    }

    // A setting somebody may read but not change.
    const locked = async (scope, id, label, value) => {
      const row = scope.locator(`[data-row="${id}"]`);
      await row.waitFor();
      assert.equal(
        await row.locator("input, select, button, [role=combobox]").count(),
        0,
      );
      // The unit is said once, with the value.
      assert.equal(
        await row.locator(".office-form__row-name").innerText(),
        label,
      );
      assert.equal(
        (await row.locator(".office-form__row-control").innerText()).trim(),
        value,
      );
    };
    // What the index offers: the name on each of its rows, in order.
    const indexRows = async (page) => {
      await page.locator("a.office-settings__row").first().waitFor();
      return page.locator("a.office-settings__row strong").allInnerTexts();
    };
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
        await open("/teams?part=rulebooks");
        const add = page.getByRole("link", { name: "Add team", exact: true });
        await add.waitFor();
        await add.scrollIntoViewIfNeeded();
        await layout("empty");
        await shot("empty");
        await add.click();
        const dialog = task(page, "Add team");
        await pick(dialog, "Team", "Ice Owls · North · Winter");
        assert.equal(new URL(page.url()).searchParams.get("guild"), guild);
        await shot("add");
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        assert.equal(new URL(page.url()).searchParams.has("action"), false);
      },
    );

    await scenario(
      "rulebooks-manager",
      { tier: "manager" },
      async ({ page, open, shot }) => {
        await open("/teams?part=rulebooks");
        const book = page.getByRole("switch", {
          name: "Kraken Hockey League",
          exact: true,
        });
        await book.waitFor();
        assert.ok(await book.isDisabled());
        await page
          .getByText("Administrators only", { exact: true })
          .waitFor({ timeout: 5000 });
        await shot("locked");
      },
    );
    await scenario(
      "rulebooks",
      {},
      async ({ page, open, pick, shot, layout }) => {
        await open("/teams?part=rulebooks");
        const change = page.getByRole("button", {
          name: "Change the books of Blue Liners",
        });
        const book = (name) => page.getByRole("switch", { name, exact: true });
        await change.waitFor();
        assert.ok(await change.isDisabled());
        await book("Kraken Hockey League").click();
        await change.click();
        const dialog = task(page, "Blue Liners");
        await dialog
          .getByRole("radio", { name: "Kraken Hockey League", exact: true })
          .check();
        await shot("choice");
        // Beside the table, another team's Change does not drop the choice.
        if (page.viewportSize().width >= 1100) {
          await page
            .getByRole("button", { name: "Change the books of the server" })
            .click();
          const discard = page.getByRole("dialog", {
            name: "Discard changes?",
          });
          await discard
            .getByRole("button", { name: /^(Cancel|Keep editing)$/ })
            .click();
          await discard.waitFor({ state: "hidden" });
          assert.ok(
            await dialog
              .getByRole("radio", { name: "Kraken Hockey League", exact: true })
              .isChecked(),
          );
        }
        await dialog.getByRole("button", { name: "Save" }).click();
        await page
          .getByRole("listitem")
          .filter({ has: change })
          .getByText("Plays by: Kraken Hockey League")
          .waitFor();
        await assertTapTargets(change);
        assert.ok(await book("Kraken Hockey League").isChecked());
        // A book in use stays on, and says who uses it.
        await book("Kraken Hockey League").click();
        await page
          .getByText("Kraken Hockey League is used by Blue Liners", {
            exact: true,
          })
          .waitFor();
        assert.ok(await book("Kraken Hockey League").isChecked());
        await change.scrollIntoViewIfNeeded();
        await shot("selected");
        await layout("selected");
        await book("USA Hockey").click();
        await page
          .getByRole("switch", { name: "USA Hockey", checked: true })
          .waitFor();
        for (const [type, option] of [
          ["league", "Kraken Hockey League"],
          ["rulebook", "USA Hockey"],
        ]) {
          await open(
            `/teams?part=${type === "rulebook" ? "rulebooks" : "league"}`,
          );
          await page
            .getByRole("button", {
              name:
                type === "rulebook"
                  ? "Change the books of the server"
                  : "Change default league",
            })
            .click();
          const modal = task(page, "Server default");
          if (type === "rulebook") {
            await modal
              .getByRole("radio", { name: option, exact: true })
              .waitFor();
            await modal
              .getByRole("radio", {
                name: `Kraken Hockey League, then ${option}`,
                exact: true,
              })
              .check();
            await shot("combined");
          } else await modal.getByRole("radio", { name: option }).check();
          await modal.getByRole("button", { name: "Save" }).click();
          await modal.waitFor({ state: "hidden" });
        }
        await page
          .getByRole("switch", {
            name: "USA Hockey",
            checked: true,
          })
          .waitFor();
        await shot("defaults");
        await layout("defaults");
      },
    );

    // Every section loads, and one field per panel saves.
    await scenario("admin", {}, async (t) => {
      const {
        page,
        reload,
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
      // Each module stands over its own places with its switch.
      for (const name of MODULES.map((id) => MODULE_NAMES[id]))
        await page.getByRole("switch", { name, exact: true }).waitFor();
      await shot("overview");
      await layout("overview");
      // Team management comes before Sharpening in the menu.
      const headings = await page
        .locator(".office-settings__group")
        .evaluateAll((groups) =>
          groups.map((group) => group.getAttribute("aria-label")),
        );
      assert.ok(
        headings.indexOf(MODULE_NAMES.team) >= 0 &&
          headings.indexOf(MODULE_NAMES.team) <
            headings.indexOf(MODULE_NAMES.sharpening),
        `${size}: group order ${headings.join(", ")}`,
      );

      // Each role is a row; its choice opens beside the list and saves alone.
      await open("/roles");
      const row = (label) =>
        page.getByRole("button", { name: new RegExp(`^${label}`) });
      await row("Captains").waitFor();
      await shot("roles");
      await layout("roles");
      let saved;
      for (const [label, option, field, value] of [
        ["Captains", "@Operators", "captainRoleId", "100000000000000501"],
        ["Organizers", "@Team", "organizerRoleId", "100000000000000500"],
      ]) {
        await row(label).click();
        const choice = task(page, label);
        await choice.getByLabel(option, { exact: true }).check();
        saved = await written(() =>
          choice.getByRole("button", { name: "Save" }).click(),
        );
        assert.equal(saved.section, "roles");
        assert.deepEqual(saved.values, { [field]: value });
        await choice.waitFor({ state: "hidden" });
      }
      assert.equal(writes.length, 2);

      await open("/channels");
      for (const name of ["Server", "Teams"]) await panel(name).waitFor();
      await shot("channels");
      await layout("channels");
      assert.equal(
        await page
          .getByRole("heading", { name: "Channels", exact: true })
          .count(),
        1,
      );
      assert.equal(await save.count(), 0);
      saved = await written(() => pick(panel("Teams"), "Captains", "captains"));
      assert.equal(saved.section, "channels");
      assert.deepEqual(saved.values, {
        captainsChannelId: "100000000000000005",
      });
      await page.getByText("Captains: #captains", { exact: true }).waitFor();
      saved = await written(() =>
        pick(panel("Server"), "Announcements", "rink-alerts"),
      );
      assert.deepEqual(saved.values, {
        announcementsChannelId: "100000000000000004",
      });
      assert.equal(await save.count(), 0);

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
      await page.getByRole("heading", { name: "League and rinks" }).waitFor();
      assert.equal(
        await teams
          .getByRole("spinbutton", { name: "Skater maximum", exact: true })
          .count(),
        0,
      );
      assert.equal(
        await teams.getByText("Messages", { exact: true }).count(),
        0,
      );
      await shot("teams");
      await layout("teams");
      await teams.getByRole("radio", { name: "Schedule only" }).check();
      saved = await written(() => save.click());
      assert.deepEqual(saved.values, { fetchScope: "schedule" });
      // Each team's league source is chosen in a dialog; stopping asks first.
      const leagues = page.locator(".office-league__group");
      await leagues.waitFor();
      await shot("league-list");
      await layout("league-list");
      await leagues
        .getByRole("button", { name: "League for Blue Liners" })
        .click();
      const dialog = task(page, /^(Blue Liners|Rink Rats)$/);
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
      await dialog.getByText("Blue Liners A, Winter").waitFor();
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
      await page.keyboard.press("Escape");
      await stop.waitFor({ state: "hidden" });
      await dialog.getByRole("button", { name: "Save" }).click();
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
        await teams.getByRole("radio", { name: "Schedule only" }).count(),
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
      await dialog.waitFor({ state: "hidden" });
      await reload();
      await leagues.waitFor();
      assert.equal(
        await teams.getByRole("radio", { name: "Schedule only" }).count(),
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
      await reload();
      await leagues.waitFor();
      await leagues
        .getByRole("button", { name: "League for Blue Liners" })
        .click();
      await pick(dialog, "League", calendarName);
      await dialog.getByLabel("Calendar link").waitFor();
      // Who sees the value stands under the field.
      await dialog.getByText("Only administrators see the host").waitFor();
      // The zone is chosen once a link is held.
      assert.equal(await dialog.getByText("Time zone").count(), 0);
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
      const zone = dialog.getByRole("combobox", { name: "Time zone" });
      await zone.waitFor();
      await dialog.getByText("Only administrators see the host").waitFor();
      await shot("calendar-link-saved");
      await layout("calendar-link-saved");
      await written(async () => {
        await zone.click();
        await page.getByRole("option", { name: /^New York ·/ }).click();
      });
      assert.deepEqual(withoutId(writes.at(-1).link), {
        teamId: "t2",
        zone: "America/New_York",
      });
      // A link that could not be read says what to do, in the note's place.
      league.links[0].failure = "type";
      await dialog.getByRole("button", { name: "Close" }).click();
      await dialog.waitFor({ state: "hidden" });
      await reload();
      await leagues.waitFor();
      await leagues
        .getByRole("button", { name: "League for Blue Liners" })
        .click();
      await dialog
        .getByText(asSaid("That link is not a calendar. Replace it."))
        .waitFor();
      assert.equal(
        await dialog.getByText("Only administrators see the host").count(),
        0,
      );
      await shot("calendar-link-failed");
      await layout("calendar-link-failed");
      await dialog.getByRole("button", { name: "Replace" }).click();
      assert.equal(await dialog.getByLabel("Calendar link").inputValue(), "");
      await dialog.getByRole("button", { name: "Keep the old link" }).waitFor();
      await shot("calendar-link-replacing");
      await layout("calendar-link-replacing");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      // A manager who is not an administrator sees the team's choice and no link or trace of the field.
      league.linkSource = { id: "ical", name: calendarName };
      league.links = null;
      await reload();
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
      await reload();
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
      await open("/teams?part=messages");
      await page.getByRole("heading", { name: "Messages", level: 1 }).waitFor();
      await shot("messages");
      await layout("messages");
      // Each choice saves as it is made.
      saved = await written(() =>
        page
          .locator(".office-messages__row")
          .filter({ hasText: "Who’s in card" })
          .getByRole("radio", { name: "3 days", exact: true })
          .check(),
      );
      assert.deepEqual(saved.values, { messages: { open_days: 3 } });
      assert.equal(saved.base.messages.open_days, 7);
      await open("/teams?part=defaults");
      await page.getByRole("heading", { name: "Team defaults" }).waitFor();
      await shot("defaults");
      await layout("defaults");
      // The maximums and the duties that are on show and save with the page.
      assert.equal(
        await teams
          .getByRole("spinbutton", { name: "Skater maximum", exact: true })
          .inputValue(),
        "12",
      );
      assert.equal(
        await teams
          .getByRole("spinbutton", { name: "Goalie maximum", exact: true })
          .inputValue(),
        "2",
      );
      assert.equal(await teams.getByLabel("Beer").isChecked(), true);
      assert.equal(await teams.getByLabel("Laundry").isChecked(), false);
      await teams
        .getByRole("spinbutton", { name: "Skater maximum", exact: true })
        .fill("14");
      await teams.getByLabel("Laundry").check();
      saved = await written(() => save.click());
      assert.deepEqual(saved.values, {
        maxSkaters: 14,
        dutiesOn: ["beer", "pucks", "laundry"],
      });

      await open("/sharpening");
      await page.getByRole("heading", { name: "Bookings" }).waitFor();
      await shot("sharpening");
      await layout("sharpening");
      assert.equal(await save.count(), 0);
      await panel()
        .getByRole("spinbutton", { name: "Maximum slots", exact: true })
        .fill("12");
      saved = await written(() => save.click());
      assert.deepEqual(saved.values, { maxSlots: 12 });
      assert.deepEqual(Object.keys(saved.base), ["maxSlots"]);
      await open("/sharpening?part=posts");
      await page.getByRole("button", { name: "Post booking panel" }).waitFor();
      await shot("session-posts");
      await layout("session-posts");
      await panel()
        .getByRole("spinbutton", { name: "Post", exact: true })
        .fill("2");
      saved = await written(() => save.click());
      assert.deepEqual(saved.values, { announcementDaysBefore: 2 });
      assert.deepEqual(Object.keys(saved.base), ["announcementDaysBefore"]);
      await open("/sharpening?part=equipment");
      await page.getByRole("heading", { name: "Equipment pool" }).waitFor();
      await shot("equipment");
      await layout("equipment");
      await panel()
        .getByRole("spinbutton", { name: "Passes", exact: true })
        .fill("5");
      await panel()
        .getByRole("spinbutton", { name: "Low at or below", exact: true })
        .fill("25");
      assert.equal(await save.isDisabled(), false);
      const before = writes.length;
      saved = await written(() => save.click());
      assert.equal(saved.section, "sharpening");
      assert.deepEqual(saved.values, { cyclesPerBlade: 5, lowRingPercent: 25 });
      assert.deepEqual(Object.keys(saved.base).sort(), [
        "cyclesPerBlade",
        "lowRingPercent",
      ]);
      assert.equal(writes.length, before + 1);
      await page.getByText("Equipment saved", { exact: true }).waitFor();
      await save.waitFor({ state: "hidden" });
      // The equipment pool follows in the same press: the section first, then the pool.
      await panel()
        .getByRole("spinbutton", { name: "Passes", exact: true })
        .fill("6");
      await pick(
        page.locator(".office-form .settings-group"),
        "Source",
        "Rink B",
      );
      const count = writes.length;
      await Promise.all([
        page.waitForResponse(
          (item) =>
            item.url().startsWith(`${origin}/api/action`) &&
            item.request().method() === "POST",
        ),
        save.click(),
      ]);
      assert.deepEqual(
        writes.slice(count).map((item) => item.action),
        ["settings-section", "equipment-pool"],
      );
      assert.equal(writes.at(-1).sourceGuildId, OTHER);

      await open("/ice-times?part=posts");
      const ice = panel();
      await ice.waitFor();
      await shot("ice-times");
      await layout("ice-times");
      assert.equal(await save.count(), 0);
      await pick(ice, "Post time (Pacific time)", "8:00 PM");
      await ice.getByRole("radio", { name: /^Fri/ }).check();
      await ice.getByLabel("Drop-in · Youth", { exact: true }).check();
      saved = await written(() => save.click());
      assert.equal(saved.section, "ice-times");
      assert.deepEqual(saved.values, {
        groups: ["stick-puck:female", "drop-in:youth"],
        postDay: 5,
        postHour: 20,
      });
      await page.getByText("Weekly posts saved", { exact: true }).waitFor();
      await save.waitFor({ state: "hidden" });

      await open("/offers");
      const offers = panel();
      await offers.waitFor();
      await shot("offers");
      await layout("offers");
      // Save stands only once something has changed.
      assert.equal(await save.count(), 0);
      await offers
        .getByRole("spinbutton", {
          name: "Offers beyond free slots",
          exact: true,
        })
        .fill("2");
      if (size === "phone" || size === "narrow") {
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
        await save.evaluate((button) =>
          button.scrollIntoView({ block: "nearest", behavior: "instant" }),
        );
        assert.ok(
          await save.evaluate((button) => {
            const box = button.getBoundingClientRect();
            const at = document.elementFromPoint(
              box.x + box.width / 2,
              box.y + box.height / 2,
            );
            return button.contains(at) && box.bottom <= window.innerHeight;
          }),
          "Nothing covers Save",
        );
        await shot("offers-zoom");
        await page.evaluate(() =>
          document.documentElement.style.removeProperty("font-size"),
        );
      }
      saved = await written(() => save.click());
      assert.equal(saved.section, "offers");
      assert.deepEqual(saved.values, { offerExtra: 2 });
    });

    // Ice times: both channels and groups are chosen, saved and kept; a channel can be cleared.
    await scenario("ice", {}, async (t) => {
      const {
        page,
        reload,
        save,
        panel,
        open,
        pick,
        written,
        shot,
        layout,
        own,
      } = t;
      await open("/ice-times?part=posts");
      const ice = panel();
      await ice.waitFor();
      await shot("default");
      await layout("ice-times");
      // The two channels are chosen on Channels; this page leads there.
      await page
        .locator('[data-tour="office-ice-destinations"] a')
        .filter({ hasText: "Drop-in channel" })
        .waitFor();
      await ice.getByLabel("Drop-in · Female only", { exact: true }).check();
      await ice.getByLabel("Drop-in · MH's Chill", { exact: true }).check();
      await shot("filled");
      let saved = await written(() => save.click());
      assert.equal(saved.section, "ice-times");
      assert.deepEqual(saved.values.groups, [
        "stick-puck:female",
        "drop-in:female",
        "drop-in:named:mh's chill",
      ]);
      await page.getByText("Weekly posts saved", { exact: true }).waitFor();
      await reload();
      await ice.waitFor();
      assert.equal(
        await ice
          .getByLabel("Drop-in · Female only", { exact: true })
          .isChecked(),
        true,
      );
      assert.equal(
        await ice
          .getByLabel("Stick and Puck · Female only", { exact: true })
          .isChecked(),
        true,
      );
      await open("/channels");
      await ice.waitFor();
      saved = await written(() => pick(ice, "Drop-in", "rink-alerts"));
      assert.equal(saved.section, "ice-times");
      assert.equal(saved.values.dropInChannelId, CHANNELS[1].id);
      await page.getByText("Drop-in: #rink-alerts", { exact: true }).waitFor();
      assert.ok(own["ice-times"].dropInChannelId);
      saved = await written(() => pick(ice, "Stick and Puck", "None"));
      assert.equal(saved.values.channelId, "");
      await page.getByText("Stick and Puck: None", { exact: true }).waitFor();
      await shot("cleared");
      await layout("ice-times cleared");
      await open("/ice-times?part=rinks");
      await ice.waitFor();
      // A changed, unsaved area hides old options and sends none.
      await pick(ice, "Area", "None");
      assert.equal(
        await ice.getByLabel("Drop-in · Female only", { exact: true }).count(),
        0,
      );
      await save.click();
      const clear = page.getByRole("dialog", { name: "Clear area?" });
      await clear
        .getByText("Rink choices and additional groups will reset.")
        .waitFor();
      await shot("clear-area");
      await clear.getByRole("button", { name: "Cancel" }).click();
      await save.click();
      saved = await written(() =>
        clear.getByRole("button", { name: "Clear area" }).click(),
      );
      assert.equal(saved.values.area, "");
      assert.equal("groups" in saved.values, false);
      await page.getByText("Area and rinks saved", { exact: true }).waitFor();
    });

    // Rinks: all are followed and one is unticked, saved and kept; a grouped area ticks a region with its rinks beneath.
    await scenario("rinks", {}, async (t) => {
      const { page, reload, save, panel, open, pick, written, shot, layout } =
        t;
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
      await page.getByText("Area and rinks saved", { exact: true }).waitFor();
      await reload();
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
      await save.click();
      saved = await written(() =>
        page
          .getByRole("dialog", { name: "Clear area?" })
          .getByRole("button", { name: "Clear area" })
          .click(),
      );
      assert.equal("follow" in saved.values, false);
    });
    // What the numbers and choices in the form mean for the next game, the rings and the rinks.
    await scenario("pictures", { next: [11, 1] }, async (t) => {
      const { page, panel, open, pick, shot, layout } = t;
      // A changed value moves neither the form nor what stands beside it.
      const still = async (field, change) => {
        const place = () =>
          field.evaluate((node) => {
            const box = node.getBoundingClientRect();
            return [box.x, box.y + scrollY, box.width].map(Math.round);
          });
        const before = await place();
        await change();
        assert.deepEqual(await place(), before, `${field} moved`);
      };
      const number = (name) =>
        panel().getByRole("spinbutton", { name, exact: true });

      await open("/teams?part=defaults");
      const bench = page.locator(".office-team-defaults");
      await bench.waitFor();
      const spots = (state) =>
        bench.locator(`li[data-spot="${state}"]`).count();
      await page
        .getByRole("heading", { name: new RegExp(`, ${team.name}$`) })
        .waitFor();
      assert.deepEqual(
        [await spots("taken"), await spots("free"), await spots("over")],
        [12, 2, 0],
      );
      await bench.getByText("11 of 12", { exact: true }).waitFor();
      await shot("team-defaults");
      await layout("team defaults");
      await still(number("Skater maximum"), () =>
        number("Skater maximum").fill("10"),
      );
      await bench.getByText("11 of 10", { exact: true }).waitFor();
      assert.equal(await spots("over"), 1);
      await still(panel().getByLabel("Water"), () =>
        panel().getByLabel("Water").check(),
      );
      await number("Skater maximum").fill("");
      await bench.getByText("11 in", { exact: true }).waitFor();
      assert.equal(await bench.count(), 1);

      await open("/sharpening?part=equipment");
      const rings = page.locator(".office-rings");
      await rings.waitFor();
      assert.equal(await rings.locator("li").count(), 4);
      assert.equal(await rings.getByText("Low", { exact: true }).count(), 0);
      await shot("rings");
      await layout("rings");
      await still(number("Low at or below"), () =>
        number("Low at or below").fill("25"),
      );
      assert.equal(await rings.getByText("Low", { exact: true }).count(), 1);
      await shot("rings-limit");

      await open("/ice-times?part=rinks");
      const map = page.locator(".office-area-map");
      await map.waitFor();
      const chosen = () => map.locator("g[data-on]").count();
      const all = await chosen();
      assert.ok(all > 1);
      await shot("map");
      await layout("map");
      const first = panel().getByLabel(SEATTLE.rinks[0].name, { exact: true });
      await still(first, () => first.uncheck());
      assert.equal(await chosen(), all - 1);
      await pick(panel(), "Area", "None");
      assert.equal(await map.count(), 1);
      assert.equal(await chosen(), 0);

      await open("/teams?part=league");
      await page
        .getByRole("heading", { name: "Comes from the league" })
        .waitFor();
      await shot("league-comes");
      await layout("league");
    });
    await scenario("rinks-grouped", { grouped: true }, async (t) => {
      const { page, reload, save, panel, open, written, shot, layout } = t;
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
      await page.getByText("Area and rinks saved", { exact: true }).waitFor();
      await reload();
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
      // With the keys away the bar stands where the press will find it.
      await field.blur();
      await page.waitForFunction(
        () => !document.documentElement.hasAttribute("data-keys"),
      );
      const before = await save.boundingBox();
      await written(() => save.click());
      // The server's words for a fault of its own are not shown: the bar says what it means.
      await page
        .getByRole("alert")
        .getByText(asSaid("Not saved. Your changes are still here.", true))
        .waitFor();
      // The failure does not move Save: "Try again" takes the room "Save" had.
      const after = await save.boundingBox();
      assert.deepEqual(
        [after.x, after.width, after.height],
        [before.x, before.width, before.height],
      );
      // The page may settle by a part of a pixel as the button takes the focus.
      assert.ok(Math.abs(after.y - before.y) <= 1, `${after.y} ${before.y}`);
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
      const clash = page.getByRole("alert").filter({
        hasText: "Quiet hours from: somebody else just set 9:00 PM",
      });
      await clash.waitFor();
      // Both values are offered by name.
      await clash.getByRole("button", { name: "Use 9:00 PM" }).waitFor();
      assert.equal(await save.isDisabled(), true);
      assert.equal(await field.inputValue(), "23:30");
      await shot("stale-save");
      await clash.getByRole("button", { name: "Keep 11:30 PM" }).click();
      // Saving again goes against the values another editor left.
      const saved = await written(() => save.click());
      assert.deepEqual(saved.base, { quietStart: "21:00" });
      assert.deepEqual(saved.values, { quietStart: "23:30" });
    });

    // A channel Discord no longer has shows as unknown and can be replaced.
    await scenario("unknown", { alerts: GONE }, async (t) => {
      const { page, panel, open, pick, written, shot, layout } = t;
      await open("/channels");
      const team = panel("Teams");
      await team.waitFor();
      await team
        .getByRole("button", { name: "League alerts" })
        .filter({ hasText: "Unknown channel" })
        .waitFor();
      await shot("unknown-channel");
      await layout("unknown-channel");
      const saved = await written(() =>
        pick(team, "League alerts", "rink-alerts"),
      );
      assert.deepEqual(saved.values, { alertsChannelId: "100000000000000004" });
      assert.deepEqual(saved.base, { alertsChannelId: GONE });
      await page
        .getByText("League alerts: #rink-alerts", { exact: true })
        .waitFor();
      assert.equal(await page.getByText("Unknown channel").count(), 0);
    });

    // A manager reads the administrator's fields under their labels, with nothing to change them.
    await scenario("manager", { tier: "manager" }, async (t) => {
      const { panel, open, shot, layout } = t;
      await open("/sharpening");
      const bookings = panel();
      await locked(bookings, "maxSlots", "Maximum slots", "20");
      await locked(bookings, "slotMinutes", "Slot length", "5 min");
      await t.page
        .getByText("Only an administrator can change this", { exact: true })
        .waitFor();
      await open("/sharpening?part=posts");
      await locked(panel(), "announcementDaysBefore", "Post", "3 days before");
      assert.equal(
        await t.page
          .getByRole("button", { name: "Post booking panel" })
          .count(),
        0,
      );
      await shot("manager-disabled");
      await layout("manager-disabled");
      await open("/time");
      const time = panel();
      await time.waitFor();
      await locked(time, "timeZone", "Time zone", "Pacific time");
      assert.equal(
        await time.getByLabel("Quiet hours from").isDisabled(),
        false,
      );
    });

    await scenario(
      "manager-sharpener",
      { tier: "manager", operator: true },
      async ({ page, open, shot, writes, written }) => {
        await open("/sharpening?part=posts");
        const posts = page.locator("main");
        await posts.getByRole("button", { name: "Post booking panel" }).click();
        const modal = task(page, "Post booking panel");
        const submit = modal.getByRole("button", { name: "Post and pin" });
        await submit.waitFor();
        // The channel is chosen on Channels; this side shows it and only posts.
        const channel = modal.getByRole("link", { name: /^Channel/ });
        assert.match(await channel.innerText(), new RegExp(CHANNELS[0].name));
        assert.equal(await modal.getByRole("combobox").count(), 0);
        await modal.getByRole("button", { name: "Close", exact: true }).click();
        await modal.waitFor({ state: "hidden" });
        assert.equal(writes.length, 0);
        await posts.getByRole("button", { name: "Post booking panel" }).click();
        await shot("panel");
        const payload = await written(() => submit.click());
        assert.equal(payload.action, "panel");
        assert.equal(payload.channelId, CHANNELS[0].id);
        await modal.waitFor({ state: "hidden" });
      },
    );

    // A module that is off leaves the menu and its fields leave the pages; Modules still lists it.
    await scenario("off", { modules: ["team"] }, async (t) => {
      const { page, open, shot, layout } = t;
      await open("/roles");
      await page.getByRole("heading", { name: "Roles", exact: true }).waitFor();
      await page.getByText("Managers", { exact: true }).waitFor();
      assert.equal(await page.getByText("Organizers").count(), 0);
      await shot("module-off");
      await layout("module-off");
      await open("");
      await page
        .getByRole("switch", { name: "Sharpening", checked: false })
        .waitFor();
      const rows = await indexRows(page);
      assert.deepEqual(
        rows.filter((name) =>
          /Bookings|Session posts|Equipment|Offers/.test(name),
        ),
        [],
      );
      assert.equal(
        rows.filter((name) => name === "League and rinks").length,
        1,
      );
    });

    // A sharpener sees the Sharpening posts fields only, lands on the first, and saves one.
    await scenario("sharpener", { tier: "sharpener" }, async (t) => {
      const { page, save, panel, open, written, shot, layout } = t;
      await open("");
      await page.waitForURL((url) => url.pathname.startsWith("/settings/"));
      assert.equal(await page.getByText("Choose a section").count(), 0);
      for (const source of [
        null,
        "/channels",
        "/time",
        "/sharpening?part=booking",
      ]) {
        if (source) await open(source);
        await page.waitForURL(
          (url) =>
            url.pathname === "/settings/sharpening" &&
            url.searchParams.get("part") === "posts",
        );
        await page.getByRole("heading", { name: "Session posts" }).waitFor();
        // No index of settings for them: this page is all there is.
        assert.equal(await page.locator("a.office-settings__row").count(), 0);
        await locked(
          panel(),
          "announcementChannelId",
          "Sessions",
          "#team-games",
        );
        await locked(panel(), "timeZone", "Time zone", "Pacific time");
        assert.equal(
          await panel()
            .getByRole("spinbutton", { name: "Maximum slots", exact: true })
            .count(),
          0,
        );
      }
      const posts = panel();
      await posts.waitFor();
      assert.equal(await posts.getByRole("heading").count(), 0);
      assert.equal(
        await t.page
          .getByRole("button", { name: "Post booking panel" })
          .count(),
        0,
      );
      assert.equal(
        await posts
          .locator(
            "input:not(:disabled), [role=combobox]:not([disabled]), button.office-form__choose:not(:disabled)",
          )
          .count(),
        1,
      );
      await shot("posts");
      await layout("posts");
      await posts
        .getByRole("spinbutton", { name: "Post", exact: true })
        .fill("4");
      assert.equal(await save.count(), 1);
      const saved = await written(() => save.click());
      assert.equal(saved.section, "sharpening");
      assert.deepEqual(saved.values, { announcementDaysBefore: 4 });
    });

    // Staged switch changes survive rejection as the same requested change.
    await scenario(
      "switches",
      { modules: [] },
      async ({ page, open, writes, behaviour, shot, layout }) => {
        await open("");
        const control = page.getByRole("switch", {
          name: "Teams",
          exact: true,
        });
        await control.waitFor();
        assert.equal(await control.isChecked(), false);
        assert.equal(await page.getByRole("switch").count(), 3);
        assert.deepEqual(await indexRows(page), [
          "Roles",
          "Channels",
          "Time zone and quiet hours",
        ]);
        await shot("zero");
        await layout("zero");
        await control.press("Space");
        const enable = page.getByRole("dialog", { name: "Turn on Teams?" });
        await enable.waitFor();
        await assertLayerFits(enable, "enable");
        // The dialog deliberately removes the source control from the accessibility tree.
        const switches = page.locator(".office-settings");
        const teams = switches.locator('input[role="switch"][name="team"]');
        assert.equal(await teams.isChecked(), false);
        await page.keyboard.press("Escape");
        await enable.waitFor({ state: "hidden" });
        await control.and(page.locator(":focus")).waitFor();
        assert.equal(writes.length, 0);
        behaviour.reject = true;
        await control.click();
        await enable.getByRole("button", { name: "Turn on" }).click();
        await enable.getByText(asSaid("Teams could not be enabled.")).waitFor();
        await shot("rejected");
        const gate = Promise.withResolvers();
        behaviour.hold = gate.promise;
        try {
          await enable.getByRole("button", { name: "Turn on" }).click();
          await teams.and(page.locator('[aria-busy="true"]')).waitFor();
          assert.equal(await teams.isChecked(), false);
          assert.ok(await teams.isDisabled());
          assert.equal(await switches.locator("input:disabled").count(), 2);
        } finally {
          gate.resolve();
        }
        await page
          .getByRole("switch", { name: "Teams", checked: true })
          .waitFor();
        await control.and(page.locator(":focus")).waitFor();
        const setup = page.getByRole("link", { name: "Continue setup" });
        await setup.waitFor();
        const url = new URL(await setup.getAttribute("href"), origin);
        assert.equal(url.pathname, "/setup");
        assert.equal(url.searchParams.get("guild"), guild);
        await page
          .getByRole("main")
          .getByRole("link", { name: "League and rinks" })
          .waitFor();
        assert.deepEqual(
          writes.map((item) => item.on),
          [true, true],
        );
        await shot("setup");
        await control.click();
        const disable = page.getByRole("dialog", { name: "Turn off Teams?" });
        await disable.getByRole("button", { name: "Turn off" }).click();
        await page
          .getByRole("switch", { name: "Teams", checked: false })
          .waitFor();
        await control.and(page.locator(":focus")).waitFor();
        assert.equal(await setup.count(), 0);
      },
    );

    // A role is chosen in the pane beside the list and saved there; unsaved picks are asked about.
    await scenario(
      "roles",
      {},
      async ({ page, open, written, shot, layout, writes }) => {
        await open("/roles");
        const row = page
          .locator("button.office-roles__row")
          .filter({ has: page.getByText("Managers", { exact: true }) });
        const pane = page.locator(".office-pane");
        const save = pane.getByRole("button", { name: "Save", exact: true });
        const team = pane.getByRole("checkbox", { name: "@Team" });
        const operators = pane.getByRole("checkbox", { name: "@Operators" });
        const discard = page.getByRole("dialog", { name: "Discard changes?" });
        await row.press("Enter");
        await pane
          .getByRole("checkbox", { name: "@Operators", checked: true })
          .waitFor();
        const filter = pane.getByRole("searchbox", { name: "Find a role" });
        await filter.fill("no match");
        await pane.getByText("No matching roles").waitFor();
        await pane.locator("button", { hasText: "Clear search" }).click();
        await filter.fill("TEAM");
        await team.check();
        await shot("find");
        await page.keyboard.press("Escape");
        await discard.getByRole("button", { name: "Discard" }).click();
        await pane.waitFor({ state: "hidden" });
        assert.equal(writes.length, 0);
        await row.press("Space");
        await pane
          .getByRole("checkbox", { name: "@Team", checked: false })
          .check();
        await shot("multiple");
        await layout("multiple");
        // Going back with picks not saved asks, and staying keeps them.
        await page.goBack();
        await discard
          .getByRole("button", { name: /^(Cancel|Keep editing)$/ })
          .click();
        assert.equal(await team.isChecked(), true);
        // So does a place beside the page, which a sheet covers.
        if (!(await page.locator(".shell-side--sheet").count())) {
          // People stands in a group of the menu that is closed here.
          const fold = page.locator(
            '.shell-everything__group[data-group="team"] .shell-everything__fold',
          );
          if ((await fold.getAttribute("aria-expanded")) === "false")
            await fold.click();
          await page
            .locator(".shell-everything a")
            .filter({ has: page.getByText("People", { exact: true }) })
            .click();
          await discard
            .getByRole("button", { name: /^(Cancel|Keep editing)$/ })
            .click();
          assert.equal(await team.isChecked(), true);
          assert.equal(new URL(page.url()).pathname, "/settings/roles");
        }
        assert.equal(await save.isEnabled(), true);
        const first = await written(() => save.click());
        assert.deepEqual(first.values.managerRoleIds.toSorted(), [
          "100000000000000500",
          "100000000000000501",
        ]);
        await page.getByText(/^Managers: /).waitFor();
        await pane.waitFor({ state: "hidden" });
        await row.click();
        await team.uncheck();
        await operators.uncheck();
        const second = await written(() => save.click());
        assert.deepEqual(second.values, { managerRoleIds: [] });
        await row.getByText("Administrators only").waitFor();
      },
    );

    await scenario("routing", {}, async ({ page, open, shot, writes }) => {
      await open("");
      await page
        .locator("a.office-settings__row")
        .filter({ has: page.getByText("Channels", { exact: true }) })
        .click();
      // Wait until we have entered Channels before its own links and active rail.
      await page.getByRole("heading", { name: "Channels", level: 1 }).waitFor();
      // The places beside the page carry none of the page's tour stops.
      assert.equal(
        await page.locator('.shell-everything [data-tour^="office-"]').count(),
        0,
      );
      const weekly = page
        .getByRole("main")
        .locator("a")
        .filter({ has: page.getByText("Weekly post time", { exact: true }) })
        .last();
      await weekly.waitFor();
      if (!compact)
        assert.equal(
          await page
            .locator('.shell-everything a[aria-current="page"]:visible')
            .count(),
          1,
        );
      await weekly.click();
      const header = page.getByRole("heading", {
        name: "Weekly posts",
        exact: true,
      });
      await header.waitFor();
      assert.equal(new URL(page.url()).searchParams.get("part"), "posts");
      assert.equal(new URL(page.url()).searchParams.get("guild"), guild);
      await page.locator('[data-tour="office-ice-schedule"]').waitFor();
      await page.locator('[data-tour="office-ice-destinations"]').waitFor();
      await page.getByLabel("Drop-in · Youth", { exact: true }).check();
      await page.goBack();
      const discard = page.getByRole("dialog", { name: "Discard changes?" });
      await discard.waitFor();
      await shot("discard");
      await discard
        .getByRole("button", { name: /^Discard( changes)?$/, exact: true })
        .click();
      await page.getByRole("heading", { name: "Channels", level: 1 }).waitFor();
      await page.goForward();
      await header.waitFor();
      assert.equal(
        await page.getByLabel("Drop-in · Youth", { exact: true }).isChecked(),
        false,
      );
      assert.equal(writes.length, 0);
    });

    await scenario(
      "paused",
      { paused: true },
      async ({ page, open, panel, save, writes, shot, written }) => {
        await open("");
        await page.getByText("Sharpen is paused on this server").waitFor();
        assert.equal(
          await page.getByRole("switch", { disabled: true }).count(),
          3,
        );
        await shot("overview");
        await open("/teams?part=league");
        assert.equal(
          await page
            .getByRole("button", { name: "Change default league" })
            .isDisabled(),
          true,
        );
        assert.equal(
          await page
            .getByRole("button", { name: "League for Blue Liners" })
            .isDisabled(),
          true,
        );
        await open("/teams?part=rulebooks");
        assert.equal(
          await page
            .getByRole("switch", { name: "USA Hockey", exact: true })
            .isDisabled(),
          true,
        );
        await open("/sharpening?part=posts");
        assert.equal(
          await page
            .getByRole("button", { name: "Post booking panel" })
            .isDisabled(),
          true,
        );
        await open("/sharpening?part=equipment");
        await page.getByRole("heading", { name: "Equipment pool" }).waitFor();
        assert.equal(
          await panel().getByRole("combobox", { name: "Source" }).isEnabled(),
          false,
        );
        await panel()
          .getByRole("spinbutton", { name: "Passes", exact: true })
          .fill("8");
        assert.equal(writes.length, 0);
        const result = await written(() => save.click());
        assert.deepEqual(result.values, { cyclesPerBlade: 8 });
      },
    );

    await scenario(
      "withdrawn",
      {},
      async ({ page, open, panel, pick, save, behaviour, writes, shot }) => {
        await open("/channels");
        await panel("Server").waitFor();
        behaviour.revoke = true;
        await pick(panel("Server"), "Announcements", "rink-alerts");
        await page.locator('[data-tour="office-access-limited"]').waitFor();
        await panel("Server")
          .getByText("Only an administrator can change this", {
            exact: true,
          })
          .waitFor({ timeout: 5000 });
        await locked(
          panel("Server"),
          "announcementsChannelId",
          "Announcements",
          "None",
        );
        // What may no longer be changed is said, and there is nothing to save.
        await page.getByText("Not saved", { exact: true }).waitFor();
        await page
          .getByRole("region", { name: "Not saved" })
          .getByText("#rink-alerts", { exact: true })
          .waitFor();
        assert.equal(await save.count(), 0);
        assert.equal(
          await page.getByRole("button", { name: "Game posts" }).isEnabled(),
          true,
        );
        assert.equal(
          await page
            .getByRole("main")
            .locator("a")
            .filter({
              has: page.getByText("Weekly post time", { exact: true }),
            })
            .count(),
          0,
        );
        assert.equal(writes.length, 1);
        await shot("no-admin");
      },
    );

    await scenario(
      "book-confirm",
      {},
      async ({ page, open, league, shot, writes, written }) => {
        league.rulebooks.books[0].enabled = true;
        league.rulebooks.teams[1].suspensions = 1;
        await open("/teams?part=rulebooks");
        await page
          .getByRole("button", { name: "Change the books of Blue Liners" })
          .click();
        const edit = task(page, "Blue Liners");
        await edit
          .getByRole("radio", { name: "USA Hockey", exact: true })
          .check();
        await edit.getByRole("button", { name: "Save" }).click();
        const confirm = page.getByRole("dialog", {
          name: "Change the books of Blue Liners?",
        });
        await confirm.waitFor();
        await shot("suspensions");
        await page.keyboard.press("Escape");
        await confirm.waitFor({ state: "hidden" });
        assert.equal(
          await edit
            .getByRole("radio", { name: "USA Hockey", exact: true })
            .isChecked(),
          true,
        );
        assert.equal(writes.length, 0);
        await edit.getByRole("button", { name: "Save" }).click();
        // The confirmation hides the editor from the accessibility tree
        // before it saves. Wait for the write and for both dialogs to close.
        await written(() =>
          confirm.getByRole("button", { name: "Change", exact: true }).click(),
        );
        await confirm.waitFor({ state: "hidden" });
        await edit.waitFor({ state: "hidden" });
        assert.equal(writes.length, 1);
        assert.equal(writes[0].confirmed, true);
      },
    );

    if (size === "narrow")
      await scenario(
        "zoom",
        { long: true },
        async ({ page, open, layout, writes }) => {
          await open("/channels");
          const trigger = page.getByRole("button", { name: "League alerts" });
          await trigger.waitFor();
          await page.evaluate(() => {
            document.documentElement.style.fontSize = "200%";
          });
          for (const [width, height] of [
            [320, 568],
            [667, 375],
          ]) {
            await page.setViewportSize({ width, height });
            await layout(`zoom ${width}`);
            await trigger.click();
            const dialog = page.getByRole("dialog", { name: "League alerts" });
            await dialog.waitFor();
            await assertLayerFits(dialog, `Zoom ${width}`);
            await dialog.getByRole("radio", { name: /International/ }).check();
            for (const name of ["Close", "Save"]) {
              const button = await dialog
                .getByRole("button", { name })
                .boundingBox();
              assert.ok(
                button.y >= 0 &&
                  button.y + button.height <= height + 1 &&
                  button.x >= 0 &&
                  button.x + button.width <= width + 1,
                `${name} remains reachable`,
              );
            }
            await page.screenshot({ path: `${output}/zoom-${width}.png` });
            await dialog.getByRole("button", { name: "Close" }).click();
            await page
              .getByRole("button", { name: /^Discard( changes)?$/ })
              .click();
            await dialog.waitFor({ state: "hidden" });
          }
          assert.equal(writes.length, 0);
        },
      );

    // Saving twice at once sends one request.
    await scenario("double", {}, async (t) => {
      const { page, save, panel, open, writes, behaviour } = t;
      await open("/time");
      const time = panel();
      await time.waitFor();
      await time.getByLabel("Quiet hours from").fill("23:15");
      const gate = Promise.withResolvers();
      behaviour.hold = gate.promise;
      const submitted = page.waitForRequest(
        (request) =>
          request.url().includes("/api/settings") &&
          request.method() === "POST",
      );
      try {
        await save.dblclick();
        await submitted;
        await time.getByLabel("Quiet hours from").press("Enter");
      } finally {
        gate.resolve();
      }
      await page
        .getByText("Time zone and quiet hours saved", { exact: true })
        .first()
        .waitFor();
      assert.equal(
        writes.filter((item) => item.action === "settings-section").length,
        1,
      );
    });
  }
  const names = pairs.map((pair) => pair.name);
  assert.equal(new Set(names).size, names.length, "a pair is named twice");
  const mine = new Set(deal(names, shard));
  const hand = pairs.filter((pair) => mine.has(pair.name));
  if (process.argv.includes("--list")) {
    for (const pair of hand) console.log(pair.name);
    process.exit();
  }
  await fs.mkdir(output, { recursive: true });
  browser = await (process.env.SHARPEN_BROWSER === "webkit"
    ? webkit
    : chromium
  ).launch({ headless: true });
  for (const pair of hand) {
    await pair.run();
    console.log(pair.name, "ok");
  }
  assert.deepEqual(failures, [], "page errors");
  console.log(`settings-browser-check: screenshots in ${output}`);
} finally {
  await browser?.close();
}
