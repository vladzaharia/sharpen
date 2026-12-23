// The pages `no-flash-check.mjs` loads, each with a signed-in fixture whose reads it can hold.
import { fixtureMedia } from "./browser-media.mjs";
import { origin } from "./gameday-harness.mjs";
import { fixture as honeData } from "./hone-browser-fixture.mjs";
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

const DESKTOP = { width: 1440, height: 900 };

/** The hub of one team, as Hone's own fixture builds it. */
const hub = (hone, staff) =>
  honeData(
    { id: "t1", name: "Blue Team", logo: null, color: "#ffca46", hone },
    staff,
  );

/** A signed-in player. `edit` changes what single reads answer. */
function stride(name, path, { scenario = "day", mock, edit = {} } = {}) {
  const [route, query] = path.split("?");
  return {
    name: `stride ${name}`,
    width: DESKTOP.width,
    url: playerUrl(origin, route) + (query ? `&${query}` : ""),
    async open({ browser }) {
      const context = await browser.newContext({
        viewport: DESKTOP,
        serviceWorkers: "block",
      });
      await context.clock.install({ time: PINNED_NOW * 1000 });
      await context.clock.pauseAt(PINNED_NOW * 1000 + 1000);
      const page = await context.newPage();
      await fixtureMedia(page);
      const state = await mockPlayer(page, origin, { scenario, ...mock });
      state.sharpening ??= sharpeningPayload(state.now);
      await page.route(`${origin}/api/player/hone**`, (route) =>
        route.fulfill({
          json: { ...hub(edit.hone ?? "training", false), guildId },
        }),
      );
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
  stride("calendar", "/schedule"),
  stride("results", "/games?segment=results"),
  stride("upcoming games", "/games"),
  stride("leaders", "/games?segment=leaders"),
  stride("team", "/games?segment=team"),
  stride("game before", "/games/g1", {
    edit: { "/api/player/games/g1": (now) => gamePayload("day", now) },
  }),
  stride("game after", "/games/g1", {
    scenario: "final",
    edit: { "/api/player/games/g1": (now) => gamePayload("final", now) },
  }),
  stride("training", "/hone"),
  stride("Hone+", "/hone", { mock: rostered("plus"), edit: { hone: "plus" } }),
  stride("sharpening", "/sharpening"),
  stride("my season", "/profile", { mock: { meFields: {} } }),
  stride("my season, without numbers", "/profile", {
    edit: {
      "/api/player/me": () => ({ ...mePayload(), stats: [], recent: [] }),
    },
  }),
  stride("teammate", "/players/p3", {
    edit: {
      "/api/player/players/p3": () => ({
        personId: "p3",
        name: "Sam Ortiz",
        numeral: "17",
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
  stride("blocked people", "/blocked", {
    edit: {
      "/api/people/blocks": () => ({
        players: [],
        blocked: [{ id: "block-1", name: "Sam", at: 1 }],
      }),
    },
  }),
];

/** A Captain's Rally, from its harness. */
function rally(name, path, setup, hone = "plus") {
  return {
    name: `rally ${name}`,
    width: DESKTOP.width,
    url: `${origin}/apps/gameday${path}${path.includes("?") ? "&" : "?"}guild=${guildId}`,
    async open(harness) {
      const { page, context, server } = await harness.open(
        ["desktop", DESKTOP.width, DESKTOP.height],
        setup,
      );
      await context.clock.install({ time: server.now * 1000 });
      await context.clock.pauseAt(server.now * 1000 + 1000);
      await page.route(`${origin}/api/gameday/hone**`, (route) =>
        route.fulfill({ json: { ...hub(hone, true), guildId } }),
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
    "ask-task",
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
];

export const pages = [...stridePages, ...rallyPages];
