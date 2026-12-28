// The pages `no-flash-check.mjs` loads, each with a signed-in fixture whose reads it can hold.
import { readFileSync } from "node:fs";
import { APP_NAMES } from "../src/core/app-names.ts";
import { fixtureMedia } from "./browser-media.mjs";
import { creditFixture } from "./credit-checks.mjs";
import { emptyRally } from "./empty-team-fixture.mjs";
import { origin } from "./gameday-harness.mjs";
import { fixture as honeData, mockHone } from "./hone-browser-fixture.mjs";
import { iceCatalog } from "./hone-ice-fixture.mjs";
import { planRead } from "./hone-plan-read.mjs";
import { honePrivacy } from "./hone-privacy-fixture.mjs";
import { sessions } from "./hone-replay-fixture.mjs";
import { mockAccount } from "./my-sign-in-check.mjs";
import { officeReads, operatorReads } from "./office-fixture.mjs";
import { officePaths, operatorPaths } from "./office-pages.mjs";
import {
  guildId,
  homePayload,
  mePayload,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  sharpeningPayload,
  teams,
} from "./player-checks/fixture.mjs";
import { payload as gamePayload } from "./player-checks/game.mjs";
import { staffProfile } from "./staff-fixture.mjs";

/** Stops a new context's clock a second after `now`. The clock runs from install until it
 * pauses and cannot go back, so it starts a minute early: a slow machine never overshoots. */
async function pinClock(context, now) {
  await context.clock.install({ time: now * 1000 - 60_000 });
  await context.clock.pauseAt(now * 1000 + 1000);
}

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const dashboard = JSON.parse(
  readFileSync(new URL("../test/fixtures/dashboard.json", import.meta.url)),
);

/** The hub of one team, as Hone's own fixture builds it. */
const hub = (hone, staff) =>
  honeData(
    { id: "t1", name: "Ice Owls", logo: null, color: "#ffca46", hone },
    staff,
  );

/** An entry whose team has scrimmages to show. */
const filmed = (entry, app) => ({
  ...entry,
  async open(harness) {
    const page = await entry.open(harness);
    const staff = app === "gameday";
    await page.route(`${origin}/api/${app}/hone**`, (route) =>
      route.fulfill({
        json: {
          ...hub("plus", staff),
          scrimmages: {
            sessions: sessions(staff),
            ...(staff && { version: "a".repeat(24), roster: [] }),
          },
          guildId,
        },
      }),
    );
    return page;
  },
});
/** A session held on its first drill, as the tab keeps it for a page loaded again. The place is
 * said as the page asks for it: the app completes its address first. */
function running(page, now) {
  return page.addInitScript(
    ({ at }) => {
      const read = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (key !== "sharpen:hone:session") return read.call(this, key);
        return JSON.stringify({
          skate: {
            drills: [0, 1, 2],
            people: 2,
            goalie: false,
            participants: ["p1", "p2"],
          },
          run: { step: 0, rest: false, total: 480_000, left: 480_000 },
          offset: 0,
          started: at,
          at,
          place: JSON.stringify([location.pathname, location.search, "p1"]),
        });
      };
    },
    { at: now * 1000 },
  );
}

/** The team's read, with the training pages' state when a page asks for one. */
const honeRead = (read, plan, now = PINNED_NOW) =>
  plan ? planRead(read, plan, now) : read;

/** A signed-in player, on a desktop and on a phone. `edit` changes what single reads answer. */
function stride(name, path, options) {
  return [
    at(DESKTOP, name, path, options),
    at(PHONE, `phone ${name}`, path, options),
  ];
}

function at(viewport, name, path, options = {}) {
  const {
    scenario = "day",
    mock,
    edit = {},
    side,
    wear,
    plan,
    run,
    refuses,
  } = options;
  const [route, query] = path.split("?");
  return {
    name: `stride ${name}`,
    refuses,
    width: viewport.width,
    side,
    url: playerUrl(origin, route) + (query ? `&${query}` : ""),
    async open({ browser }) {
      const context = await browser.newContext({
        viewport,
        serviceWorkers: "block",
      });
      // A theme chosen in the picker, so these pages are worn on any day of the year.
      if (wear)
        await context.addCookies([
          { name: "sharpen_theme", value: wear, url: origin },
        ]);
      await pinClock(context, PINNED_NOW);
      const page = await context.newPage();
      await fixtureMedia(page);
      const state = await mockPlayer(page, origin, { scenario, ...mock });
      state.sharpening ??= sharpeningPayload(state.now);
      await page.route(`${origin}/api/player/hone**`, (route) =>
        route.fulfill({
          json: {
            ...honeRead(hub(edit.hone ?? "training", false), plan),
            guildId,
          },
        }),
      );
      if (run) await running(page, PINNED_NOW);
      for (const [read, change] of Object.entries(edit))
        if (read !== "hone")
          await page.route(
            (url) => url.pathname === read,
            (route) =>
              route.fulfill({
                json: { csrf: "csrf", guildId, ...change(state.now) },
              }),
          );
      return page;
    },
  };
}

const quiet = (now) => ({
  ...homePayload("quiet", now),
  hero: null,
  stream: [],
  sharpening: [],
});
const rostered = (hone) => ({
  meFields: { teams: mePayload().teams.map((team) => ({ ...team, hone })) },
});

const blocks = {
  "/api/people/blocks": () => ({
    players: [],
    blocked: [{ id: "block-1", name: "Dolo", at: PINNED_NOW - 86400 }],
  }),
};

const training = [
  ["plan, empty", "plan", "empty"],
  ["plan", "plan", "full"],
  ["shared practice, empty", "shared", "empty"],
  ["shared practice", "shared", "full"],
  ["running session", "plan", "full", true],
];

const stridePages = [
  stride("next, a game tonight", ""),
  stride("next, a game next week", "", { scenario: "week" }),
  stride("next, a result", "", { scenario: "final" }),
  stride("next, clean sheet", "", { edit: { "/api/player": quiet } }),
  stride("next, clean sheet with a drill", "", {
    mock: rostered("plus"),
    edit: {
      hone: "plus",
      "/api/player": (now) => ({
        ...quiet(now),
        teams: teams.map((team) => ({ ...team, hone: "plus" })),
      }),
    },
  }),
  stride("next, no team yet", "", {
    mock: { meFields: { teams: [] } },
    edit: {
      "/api/player": (now) => ({ ...quiet(now), stream: [], sharpening: [] }),
      "/api/player/join": () => ({
        teams: mePayload().teams.map(({ id, name }) => ({
          id,
          name,
          logo: null,
          canAsk: true,
        })),
        request: null,
      }),
    },
  }),
  stride("calendar", "/schedule"),
  stride("results", "/games?segment=results"),
  stride("upcoming games", "/games"),
  stride("leaders", "/games?segment=leaders"),
  stride("missing game", "/games/nope", {
    refuses: ["404 /api/player/games/nope"],
  }),
  stride("team", "/games?segment=team"),
  stride("game before", "/games/g1", {
    edit: { "/api/player/games/g1": (now) => gamePayload("day", now) },
  }),
  stride("game after", "/games/g1", {
    scenario: "final",
    edit: { "/api/player/games/g1": (now) => gamePayload("final", now) },
  }),
  // Its lineup is another paint than the page it stands in.
  stride("game on its lineup", "/games/g1?detail=lineup", {
    edit: { "/api/player/games/g1": (now) => gamePayload("published", now) },
  }),
  stride("training", "/hone"),
  stride("Hone+", "/hone", { mock: rostered("plus"), edit: { hone: "plus" } }),
  stride("Hone+ privacy", "/hone?section=privacy", {
    edit: { "/api/player/hone/privacy": () => honePrivacy },
  }),
  stride("open ice", "/hone?section=ice", {
    mock: rostered("plus"),
    edit: {
      hone: "plus",
      "/api/player/hone/ice": () => iceCatalog().catalog,
    },
  }),
  stride("my routines", "/hone?section=away&detail=routines", {
    mock: rostered("plus"),
    edit: { hone: "plus" },
  }),
  ...[
    ["skill plan", "development"],
    ["TrainAway", "away"],
  ].flatMap(([name, section]) =>
    stride(name, `/hone?section=${section}`, {
      mock: rostered("plus"),
      edit: { hone: "plus" },
    }),
  ),
  stride("sharpening", "/sharpening"),
  stride("my season", "/profile", { mock: { meFields: {} } }),
  stride("my profile", "/me", { mock: { meFields: {} } }),
  stride("my season, without numbers", "/profile", {
    edit: {
      "/api/player/me": () => ({ ...mePayload(), stats: [], recent: [] }),
    },
  }),
  stride("teammate", "/players/p3", {
    edit: {
      ...blocks,
      "/api/player/players/p3": () => ({
        personId: "p3",
        name: "Dolo",
        numeral: "3",
        kind: "skater",
        positions: ["W"],
        teams: [teams[0]],
        stats: [],
        lastGames: [],
        nextTogether: null,
        canMessage: false,
        gameDay: false,
      }),
    },
  }),
  stride("settings", "/settings", { mock: { meFields: {} } }),
  stride("rules", "/rules"),
  stride("signals", "/rules?topic=signals"),
  stride("blocked people", "/blocked", { edit: blocks }),
  stride("next, worn Holidays", "", { wear: "holidays" }),
  stride("season goals", "/profile?team=t1&view=goals", {
    mock: { goals: "three", meFields: {} },
  }),
  stride("my season, worn Holidays", "/profile", {
    wear: "holidays",
    mock: { meFields: {} },
  }),
  ...stride("scrimmages", "/hone?section=scrimmages", {
    mock: rostered("plus"),
    edit: { hone: "plus" },
  }).map((entry) => filmed(entry, "player")),
  stride("focus", "/hone?section=focus", {
    mock: rostered("plus"),
    edit: { hone: "plus" },
  }),
  ...stride("what to practice", "/hone?section=coaching", {
    mock: rostered("plus"),
    edit: { hone: "plus" },
  }).map((entry) => filmed(entry, "player")),
  // The training plan, what is shared and a session on the ice.
  ...training.map(([name, section, plan, run]) =>
    stride(name, `/hone?section=${section}`, {
      plan,
      run,
      mock: rostered("plus"),
      edit: { hone: "plus" },
    }),
  ),
  // What opens beside Next.
  ...[
    "settings",
    "sub-requests",
    "reminders",
    "duties",
    "trips",
    "credits",
    "account",
    "blocked",
    "messages",
    "rink/everett",
  ].map((side) =>
    stride(`side ${side}`, `?side=${side}`, {
      side: true,
      mock: { meFields: {} },
      edit: side === "blocked" ? blocks : {},
    }),
  ),
].flat();

/** A Captain's Rally, from its harness. */
/** `film` is what Hone's own fixture serves instead of the plain hub. */
/** Two people waiting for an answer. */
const askers = (team) =>
  ["Reilly", "Crosby"].map((name, i) => ({
    id: `j${i}`,
    team,
    teamName: "Ice Owls",
    askedAt: PINNED_NOW - i,
    name,
    avatar: null,
    roster: [],
  }));

function rally(
  name,
  path,
  {
    setup,
    hone = "plus",
    plan,
    run,
    film,
    asks,
    duties,
    viewport = DESKTOP,
  } = {},
) {
  return {
    name: `rally ${name}`,
    width: viewport.width,
    url: `${origin}/apps/gameday${path}${path.includes("?") ? "&" : "?"}guild=${guildId}`,
    async open(harness) {
      const opened = await harness.open(
        [
          viewport === PHONE ? "phone" : "desktop",
          viewport.width,
          viewport.height,
        ],
        setup,
      );
      const { page, context, server } = opened;
      await pinClock(context, server.now);
      // What the harness does not serve, as a team with nothing to list answers it.
      await emptyRally(page, origin, {
        only: [
          "/api/gameday/players",
          "/api/gameday/rules",
          "/api/gameday/discipline",
          "/api/gameday/bench/subs",
        ],
      });
      if (asks)
        await page.route(`${origin}/api/gameday/bench/joins**`, (route) =>
          route.fulfill({ json: { requests: asks, csrf: "csrf" } }),
        );
      if (duties)
        await page.route(`${origin}/api/gameday/bench/duties**`, (route) =>
          route.fulfill({
            json: {
              game: new URL(route.request().url()).searchParams.get("game"),
              duties,
              eligible: duties.map(({ holder }) => holder),
              turns: [],
              season: [],
              timeZone: "America/Los_Angeles",
              csrf: "csrf",
              viewer: server.viewer,
              guildId,
            },
          }),
        );
      await page.route(`${origin}/api/tours**`, (route) =>
        route.fulfill({
          json: { progress: {}, available: [], csrf: "csrf" },
        }),
      );
      // Settings says what the person has chosen.
      await page.route(`${origin}/api/player/me**`, (route) =>
        route.fulfill({ json: mePayload() }),
      );
      await page.route(`${origin}/api/people/blocks**`, (route) =>
        route.fulfill({ json: blocks["/api/people/blocks"]() }),
      );
      if (film) await mockHone(opened, origin, { staff: true, ...film });
      else
        await page.route(`${origin}/api/gameday/hone**`, (route) =>
          route.fulfill({
            json: { ...honeRead(hub(hone, true), plan, server.now), guildId },
          }),
        );
      if (run) await running(page, server.now);
      await page.route(`${origin}/api/gameday/hone/ice?*`, (route) =>
        route.fulfill({ json: iceCatalog().catalog }),
      );
      // A Captain's own credits stand beside the team's.
      await page.route(`${origin}/api/player/credits?*`, (route) =>
        route.fulfill({
          json: creditFixture(new URL(route.request().url()), true),
        }),
      );
      return page;
    },
  };
}

const rallyPages = [
  rally("next", ""),
  rally("game", "/g1"),
  ...[
    "add-player",
    "blocked",
    "calendar",
    "discipline",
    "find-sub",
    "hone",
    "players",
    "rules",
    "settings",
    "subs",
  ].map((view) => rally(view, `/team/${view}`)),
  rally("players, asked to join", "/team/players", {
    asks: askers("t1"),
  }),
  // On a phone the requests add a line that the page starts below.
  rally("phone players, asked to join", "/team/players", {
    asks: askers("t1"),
    viewport: PHONE,
  }),
  rally("season goals", "/team/goals", {
    setup: (server) => {
      server.goals = "three";
    },
  }),
  // Everyone has one: the page is snow.
  rally("duties all set", "/team/duties", {
    duties: [
      {
        duty: "beer",
        holder: { personId: "p1", name: "Hollander" },
        version: 1,
        mayEdit: true,
      },
    ],
  }),
  rally("open ice", "/team/hone?section=ice"),
  rally("focus", "/team/hone?section=focus", {
    film: { tier: "plus", drawn: true, learning: true },
  }),
  rally("team findings", "/team/hone?team=t1&section=team", {
    film: { tier: "plus", drawn: true },
  }),
  rally("reviews", "/team/hone?team=t1&section=findings", {
    film: { tier: "plus", drawn: true, learning: true },
  }),
  rally("team film", "/team/hone?team=t1&section=findings&subject=recordings", {
    film: { tier: "plus", archive: true, learning: true, drawn: true },
  }),
  filmed(rally("scrimmages", "/team/hone?section=scrimmages"), "gameday"),
  ...training.map(([name, section, plan, run]) =>
    rally(name, `/team/hone?section=${section}`, { plan, run }),
  ),
];

/** A page with a browser context of its own. `routes` says what its reads answer. */
function own(name, url, now, routes, viewport = DESKTOP) {
  return {
    name,
    width: viewport.width,
    url,
    async open({ browser }) {
      const context = await browser.newContext({
        viewport,
        serviceWorkers: "block",
      });
      await pinClock(context, now);
      const page = await context.newPage();
      await fixtureMedia(page);
      await routes(page);
      return page;
    },
  };
}

const server = (app, context) => ({
  id: app,
  name: APP_NAMES[app],
  route: `/apps/${app}`,
  embedded: "browser",
  servers: [
    { guildId, name: "North Shore", icon: null, context, today: false },
  ],
});
const home = own(
  "home",
  `${origin}/apps?from=app`,
  PINNED_NOW,
  async (page) => {
    // As Home's own check answers: the list of apps, and nothing else.
    await page.route(`${origin}/api/**`, (route) =>
      new URL(route.request().url()).pathname === "/api/apps"
        ? route.fulfill({
            json: {
              apps: [
                server("player", "Ice Owls"),
                server("gameday", "Ice Owls"),
                server("sharpening", "Walk-in"),
              ],
            },
          })
        : route.fulfill({ status: 503, json: { error: "Offline." } }),
    );
  },
);

/** My profile on Home: the list of apps, and the profile's reads. */
const homeSide = [
  ["home side", DESKTOP],
  ["phone home side", PHONE],
].map(([name, viewport]) =>
  own(
    name,
    `${origin}/apps/me?from=app&guild=${guildId}`,
    PINNED_NOW,
    async (page) => {
      const player = server("player", "Ice Owls");
      player.servers[0].guildId = guildId;
      player.servers[0].identity = { name: "Hollander", number: "24" };
      // It answers `/api/profile` and `/api/player/me` too.
      await mockPlayer(page, origin, { apps: [player] });
    },
    viewport,
  ),
);

/** The account beside Home: the list of apps, then the person's sign-in methods. */
const accountSide = [
  ["home account", DESKTOP],
  ["phone home account", PHONE],
].map(([name, viewport]) =>
  own(
    name,
    `${origin}/apps?from=app&guild=${guildId}&side=account`,
    PINNED_NOW,
    async (page) => {
      const player = server("player", "Ice Owls");
      player.servers[0].guildId = guildId;
      player.servers[0].identity = { name: "Hollander", number: "24" };
      await mockPlayer(page, origin, { apps: [player] });
      await mockAccount(page, origin);
    },
    viewport,
  ),
);

const rinks = [
  ["rinks", "/rinks"],
  ["a rink", "/rinks/everett"],
].map(([name, path]) =>
  own(name, `${origin}${path}`, PINNED_NOW, (page) =>
    mockPlayer(page, origin, { scenario: "day" }),
  ),
);

const desk = dashboard.sessions[0].guildId;
const staff = {
  administrator: false,
  manager: false,
  operator: true,
  scheduler: true,
};
const servers = [{ id: desk, name: "North Shore", ...staff }];
const grindNow = Date.parse("2030-01-02T00:00:00Z") / 1000;

/** The reads a sharpener's pages ask for, as Grind's own check answers them. */
async function grindReads(page) {
  const answers = {
    "/api/servers": { servers },
    "/api/profile-servers": { servers },
    "/api/apps": {
      apps: [
        {
          id: "sharpening",
          servers: [{ guildId: desk, name: "North Shore" }],
        },
      ],
    },
    "/api/tours": { progress: {}, available: [], csrf: dashboard.csrf },
    "/api/settings": {
      scope: "posts",
      access: {
        tier: "sharpener",
        sharpener: true,
        organizer: true,
        manager: false,
        administrator: false,
      },
      enabledModules: ["sharpening"],
      settings: { timeZone: dashboard.settings.timeZone },
      actor: dashboard.actor,
      channels: [],
      panels: [],
      csrf: dashboard.csrf,
    },
    "/api/dashboard": dashboard,
    "/api/sharpening-counts": {
      toGo: null,
      requests: dashboard.requests.length,
    },
    "/api/labels": {
      csrf: dashboard.csrf,
      timeZone: dashboard.settings.timeZone,
      labels: [],
      total: 0,
      batches: [],
    },
  };
  await page.route(`${origin}/api/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/profile")
      return staffProfile(route, ["sharpening"], {
        ...staff,
        now: grindNow,
        timeZone: dashboard.settings.timeZone,
      });
    return answers[pathname]
      ? route.fulfill({ json: answers[pathname] })
      : route.fulfill({ status: 503, json: { error: "Offline." } });
  });
}

const grindPages = [
  "sessions",
  "history",
  "reports",
  "hollows",
  "requests",
  "labels",
  "schedule",
].map((view) =>
  own(
    `grind ${view}`,
    `${origin}/apps/sharpening/${view}?guild=${desk}`,
    grindNow,
    grindReads,
  ),
);

const officePages = [
  ...officePaths.map((page) => [...page, officeReads]),
  ...operatorPaths.map((page) => [...page, operatorReads]),
].map(([name, path, reads]) =>
  own(`office ${name}`, `${origin}${path}`, Date.now() / 1000, reads),
);
const peopleAsked = own(
  "office people, asked to join",
  `${origin}${officePaths.find(([name]) => name === "people")[1]}`,
  Date.now() / 1000,
  async (page) => {
    await officeReads(page);
    await page.route(`${origin}/api/people/join-requests**`, (route) =>
      route.fulfill({
        json: { requests: askers("blue"), csrf: "fixture-csrf" },
      }),
    );
  },
);

export const pages = [
  ...stridePages,
  ...rallyPages,
  home,
  ...homeSide,
  ...accountSide,
  ...rinks,
  ...grindPages,
  ...officePages,
  peopleAsked,
];
