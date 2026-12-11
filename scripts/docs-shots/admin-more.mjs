import { fixtureMedia } from "../browser-media.mjs";
import { renamed } from "./admin.mjs";
import {
  capture,
  contextOptions,
  guildId,
  origin,
  pinnedMs,
  wanted,
} from "./common.mjs";
import { rulebooks, topics, viewEntries } from "./rules-book.mjs";

const rule = (group, key, topic, title, body, over = {}) => ({
  rule_set_id: group === "league" ? "set1" : "set2",
  key,
  topic,
  title,
  body,
  citation: group === "league" ? "Guidelines, p.4" : "401(b), p.83",
  page: 4,
  league_decides: 0,
  overrides: null,
  sort: 1,
  seed_title: title,
  seed_body: body,
  version: 1,
  group,
  provider: group === "league" ? "khl" : null,
  edited: false,
  url: `https://example.test/${group}.pdf#page=4`,
  replaces: null,
  ...over,
});
/** The rules read of the dashboard page (the server's rules view, plus what a manager may do). */
export const rulesView = {
  sets: [
    {
      id: "set1",
      authority: "league",
      title: rulebooks.league.title,
      state: "published",
      revision_label: "rev 9/15/2026",
    },
  ],
  league: {
    ...rulebooks.league,
    state: "published",
    revision_label: "rev 9/15/2026",
    version: 0,
  },
  usah: rulebooks.usah,
  groups: [rulebooks.league, rulebooks.usah],
  topics,
  entries: viewEntries(rule),
  values: [],
  canEdit: true,
  canBind: true,
  fileChanged: false,
  csrf: "fixture-csrf",
};
/** The admin mock, loaded under the pinned clock in `run`. */
let mock;
const joinPeople = [
  { personId: "pl", name: "Lu", number: "27", account: true, games: 14 },
  { personId: "pr", name: "Lucas", number: "27", account: false, games: 0 },
];

/** [name, path, capture options]; `act` runs after the page has loaded, `setup` before it loads. */
const screens = [
  ["settings-roles", "/settings/roles", {}],
  ["settings-channels", "/settings/channels", {}],
  ["settings-time", "/settings/time", {}],
  ["settings-teams", "/settings/teams", {}],
  ["settings-ice-times", "/settings/ice-times", {}],
  [
    "settings-leagues",
    "/settings/teams",
    {
      act: async (page) => {
        await page
          .getByRole("button", { name: "League for Ice Owls", exact: true })
          .click();
        await page.getByRole("dialog", { name: "Ice Owls" }).waitFor();
        await page.waitForTimeout(500);
      },
      selector: "[role=dialog]",
    },
  ],
  [
    "team-messages",
    "/teams/5c4533ae-612f-4a56-9e89-249a55dac16c",
    {
      act: async (page) => {
        await page
          .getByRole("button", { name: "Edit", exact: true })
          .last()
          .click();
        await page.getByRole("dialog").waitFor();
        await page.waitForTimeout(500);
      },
      selector: "[role=dialog]",
    },
  ],
  [
    "game-result",
    "/games/g-started",
    {
      act: async (page) => {
        await page
          .getByRole("button", { name: "Enter result" })
          .first()
          .click();
        await page.getByRole("dialog", { name: "Enter result" }).waitFor();
        await page.waitForTimeout(500);
      },
      selector: "[role=dialog]",
    },
  ],
  [
    "session-new",
    "/sessions",
    {
      act: async (page) => {
        await page
          .getByRole("button", { name: "Schedule", exact: true })
          .click();
        await page.getByRole("dialog", { name: "Schedule session" }).waitFor();
        await page.waitForTimeout(500);
      },
      selector: "[role=dialog]",
    },
  ],
  [
    "rules",
    "/rules",
    {
      setup: async (page) => {
        await page.route(`${origin}/api/team/rules**`, (route) =>
          route.fulfill({ json: rulesView }),
        );
      },
      act: (page) => page.locator(".rule-library .rule-book").first().waitFor(),
    },
  ],
  [
    "players-join",
    "/players",
    {
      setup: async (page) => {
        await page.route(`${origin}/api/team/players/join-people**`, (route) =>
          route.fulfill({
            json: { people: joinPeople, csrf: "fixture-csrf", guildId },
          }),
        );
        await page.route(`${origin}/api/team/players/join?**`, (route) =>
          route.fulfill({
            json: {
              teams: 1,
              answers: 6,
              replaced: 0,
              stats: 3,
              penalties: 1,
              suspensions: 0,
              phone: false,
              leagueLink: true,
              lineupSpots: 0,
              csrf: "fixture-csrf",
              guildId,
            },
          }),
        );
      },
      act: async (page) => {
        await page.getByRole("button", { name: "Actions: Lu" }).click();
        await page.getByRole("menuitem", { name: /Join with/ }).click();
        const sheet = page.getByRole("dialog", { name: /Join with/ });
        await sheet.waitFor();
        await sheet.getByRole("combobox").click();
        await page.getByRole("option", { name: /Lucas #27/ }).click();
        await page.waitForTimeout(600);
      },
      // The sheet runs the height of the page: keep the part down to the choice.
      measure: (page) =>
        page.getByRole("dialog").evaluate((el) => {
          const box = el.getBoundingClientRect();
          const low = el
            .querySelector("fieldset")
            .getBoundingClientRect().bottom;
          return {
            x: Math.max(0, box.x - 12),
            y: 0,
            width: Math.min(
              innerWidth - Math.max(0, box.x - 12),
              box.width + 24,
            ),
            height: low + 24,
          };
        }),
    },
  ],
  [
    "players-join-confirm",
    "/players",
    {
      setup: async (page) => {
        await page.route(`${origin}/api/team/players/join-people**`, (route) =>
          route.fulfill({
            json: { people: joinPeople, csrf: "fixture-csrf", guildId },
          }),
        );
        await page.route(`${origin}/api/team/players/join?**`, (route) =>
          route.fulfill({
            json: {
              teams: 1,
              answers: 6,
              replaced: 0,
              stats: 3,
              penalties: 1,
              suspensions: 0,
              phone: false,
              leagueLink: true,
              lineupSpots: 0,
              csrf: "fixture-csrf",
              guildId,
            },
          }),
        );
      },
      act: async (page) => {
        await page.getByRole("button", { name: "Actions: Lu" }).click();
        await page.getByRole("menuitem", { name: /Join with/ }).click();
        const sheet = page.getByRole("dialog", { name: /Join with/ });
        await sheet.waitFor();
        await sheet.getByRole("combobox").click();
        await page.getByRole("option", { name: /Lucas #27/ }).click();
        await page.waitForTimeout(600);
        await sheet.getByRole("button", { name: "Join", exact: true }).click();
        await page
          .getByText(/records? for|moves|will/i)
          .first()
          .waitFor()
          .catch(() => {});
        await page.waitForTimeout(600);
      },
      selector: ".modal--confirm",
    },
  ],
  [
    "league-rink",
    "/league",
    {
      setup: async (page) => {
        await page.route(`${origin}/api/team/league**`, (route) =>
          route.fulfill({
            json: {
              ...mock.leagueBase,
              held: [
                mock.heldRow("r1", "edited", {
                  field: "time",
                  source: "rink",
                  opponent: "Northshore",
                  startsAt: Math.floor(pinnedMs / 1000) + 42 * 60,
                  seenAt: Math.floor(pinnedMs / 1000) - 3600,
                  league: "2027-01-07 21:30",
                  yours: "2027-01-07 21:15",
                }),
                mock.heldRow("r2", "edited", {
                  field: "locker_room",
                  source: "rink",
                  opponent: "Northshore",
                  startsAt: Math.floor(pinnedMs / 1000) + 42 * 60,
                  seenAt: Math.floor(pinnedMs / 1000) - 3600,
                  league: "3",
                  yours: "1",
                }),
              ],
            },
          }),
        );
      },
      act: (page) => page.getByText("Rink schedule").first().waitFor(),
    },
  ],
  [
    "players-detail",
    "/players",
    {
      act: async (page) => {
        await page
          .locator("main")
          .getByRole("button", { name: "Gus" })
          .first()
          .click();
        const sheet = page.getByRole("dialog");
        await sheet.waitFor();
        await page.waitForTimeout(2000);
      },
      // The sheet runs the height of the page: keep the part with content.
      measure: (page) =>
        page.getByRole("dialog").evaluate((el) => {
          const box = el.getBoundingClientRect();
          let low = box.top;
          for (const child of el.querySelectorAll("*"))
            if (!child.children.length)
              low = Math.max(low, child.getBoundingClientRect().bottom);
          return {
            x: Math.max(0, box.x - 12),
            y: 0,
            width: Math.min(
              innerWidth - Math.max(0, box.x - 12),
              box.width + 24,
            ),
            height: Math.min(innerHeight, low + 24),
          };
        }),
    },
  ],
];

// Added shots for the second round.
export async function run(kinds) {
  const { chromium } = await import("playwright");
  const realNow = Date.now;
  Date.now = () => pinnedMs;
  mock = await import("./admin-mock.mjs");
  const { installAdmin } = mock;
  Date.now = realNow;
  const browser = await chromium.launch({ headless: true });
  for (const kind of kinds) {
    for (const [name, path, options] of screens) {
      if (!wanted(`admin-${name}-${kind}`)) continue;
      // The sheet's rows overlap at phone width (an app layout fault), so desktop only.
      if (name === "players-detail" && kind === "phone") continue;
      const context = await browser.newContext(contextOptions(kind));
      await context.clock.install({ time: pinnedMs });
      const page = await context.newPage();
      page.on("pageerror", (error) => console.log(`${name}: ${error.message}`));
      await fixtureMedia(page);
      const wrapped = renamed(page);
      await installAdmin(wrapped, origin);
      await options.setup?.(wrapped);
      const join = path.includes("?") ? "&" : "?";
      for (let attempt = 1; ; attempt++) {
        try {
          await page.goto(`${origin}${path}${join}guild=${guildId}`, {
            waitUntil: "domcontentloaded",
          });
          break;
        } catch (error) {
          if (attempt === 4) throw error;
          await page.waitForTimeout(3000);
        }
      }
      await page.waitForSelector("main h1, main h2, main", { timeout: 15000 });
      await page.waitForTimeout(1500);
      await options.act?.(page);
      const clip = await options.measure?.(page);
      await capture(page, `admin-${name}-${kind}`, {
        ...options,
        act: undefined,
        setup: undefined,
        measure: undefined,
        ...(clip ? { clip, selector: undefined } : {}),
      });
      await context.close();
    }
  }
  await browser.close();
}
