// Dashboard shots for the Teams tour, the rink schedule link, playoff minimums and Check again.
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

const player = (personId, name, number, skaterGames, over = {}) => ({
  personId,
  name,
  number,
  skaterGames,
  goalieGames: 0,
  fromRollCall: 0,
  exempt: null,
  short: skaterGames < 8,
  ...over,
});
/** A running season with a playoff minimum of 8 games: two skaters short, one of them exempt. */
const playoffSeason = (seasonStates) => ({
  ...seasonStates.running,
  name: "Winter 2026",
  teams: [
    ["t-blue", "Ice Owls"],
    ["t-red", "Barn Owls"],
  ].map(([id, name]) => ({
    id,
    name,
    previous: name,
    current: name,
    suggestion: null,
    missing: false,
  })),
  schedule: seasonStates.running.schedule.map((row) => ({
    ...row,
    name: row.teamId === "t-blue" ? "Ice Owls" : "Barn Owls",
  })),
  playoff: {
    seasonType: "fw",
    countedSeason: "77",
    minimumGames: 8,
    teams: [
      {
        teamId: "t-blue",
        name: "Ice Owls",
        minimumGames: 8,
        forfeits: 0,
        forfeitRisk: 3,
        rosterSkaters: 11,
        rosterGoalies: 1,
        skaterLimit: { min: 8, max: 20 },
        goalieLimit: { min: 1, max: 3 },
        players: [
          player("p3", "Moe", "12", 5),
          player("p4", "Bo", "8", 3),
          player("p10", "Lu", "27", 4, { exempt: "", short: null }),
          player("p5", "Rae", "9", 9),
        ],
      },
    ],
  },
});

const tours = (page, progress = {}) =>
  page.route(`${origin}/api/tours**`, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({
          json: { progress, available: ["teams-manage"], csrf: "csrf" },
        })
      : route.fulfill({
          json: { tour: "teams-manage", progress: {} },
        }),
  );

/** [name, path, capture options]; `setup` runs after the admin mock, before the page loads. */
const screens = [
  [
    "tour-offer",
    "/teams",
    {
      setup: (page) => tours(page),
      act: async (page) => {
        await page
          .getByRole("dialog", { name: "Take the Teams tour?" })
          .waitFor();
        await page.waitForTimeout(500);
      },
    },
  ],
  [
    "tour-step",
    "/teams",
    {
      setup: (page) => tours(page),
      act: async (page) => {
        const offer = page.getByRole("dialog", {
          name: "Take the Teams tour?",
        });
        await offer.waitFor();
        await offer.getByRole("button", { name: "Start", exact: true }).click();
        await page.getByText("1 of 6").waitFor();
        await page.waitForTimeout(800);
      },
    },
  ],
  [
    "rink-schedule",
    "/settings/teams",
    {
      setup: (page) =>
        page.route(`${origin}/api/team/rink**`, (route) =>
          route.fulfill({
            json: {
              teamId: "t1",
              companies: ["rinkco"],
              names: { rinkco: "Lakeside Ice Arena" },
              links: [
                {
                  company: "rinkco",
                  rinkTeamId: 501,
                  name: "Ice Owls",
                  season: "Winter 2026",
                  confirmedBy: "u1",
                  confirmedAt: 1,
                  status: null,
                },
              ],
              candidates: [],
              matched: [],
              unmatched: [],
              ties: [],
              csrf: "fixture-csrf",
              guildId,
            },
          }),
        ),
      act: async (page) => {
        await page
          .getByRole("button", { name: "League for Ice Owls", exact: true })
          .click();
        await page.getByRole("dialog", { name: "Ice Owls" }).waitFor();
        await page.getByText("Rink schedule").first().waitFor();
        await page.waitForTimeout(500);
      },
      selector: "[role=dialog]",
    },
  ],
  [
    "playoffs",
    "/league/seasons/77",
    {
      setup: (page, mock) =>
        page.route(`${origin}/api/team/season**`, (route) =>
          route.fulfill({
            json: { ...playoffSeason(mock.seasonStates), guildId },
          }),
        ),
      act: async (page) => {
        await page.getByRole("list", { name: "Playoff minimum" }).waitFor();
        await page.waitForTimeout(500);
      },
      full: true,
    },
  ],
  [
    "check-again",
    "/games/g-last",
    {
      act: async (page) => {
        await page
          .getByRole("button", { name: "Check again", exact: true })
          .waitFor();
        await page.waitForTimeout(500);
      },
    },
  ],
];

export async function run(kinds) {
  const { chromium } = await import("playwright");
  const realNow = Date.now;
  Date.now = () => pinnedMs;
  const mock = await import("./admin-mock.mjs");
  Date.now = realNow;
  const browser = await chromium.launch({ headless: true });
  for (const kind of kinds) {
    for (const [name, path, options] of screens) {
      if (kind !== "desktop") continue;
      if (!wanted(`admin-${name}-${kind}`)) continue;
      const context = await browser.newContext(contextOptions(kind));
      await context.clock.install({ time: pinnedMs });
      const page = await context.newPage();
      page.on("pageerror", (error) => console.log(`${name}: ${error.message}`));
      await fixtureMedia(page);
      const wrapped = renamed(page);
      await mock.installAdmin(wrapped, origin);
      await options.setup?.(page, mock);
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
      await capture(page, `admin-${name}-${kind}`, {
        ...options,
        act: undefined,
        setup: undefined,
      });
      await context.close();
    }
  }
  await browser.close();
}
