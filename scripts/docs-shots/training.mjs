import assert from "node:assert/strict";
import { people, teams } from "./cast.mjs";
import { guildId, origin, pinned, sizes } from "./common.mjs";
import { scene as captainScene, team } from "./gameday.mjs";
import { button, scene as playerScene } from "./player-club.mjs";

const roster = people.map(({ id, name, number }) => ({ id, name, number }));
const person = (name) => roster.find((p) => p.name === name);
const pair = [person("Germaine"), person("Dunlop")];
const pass = {
  people: 2,
  goalie: false,
  drills: [2, 24, 0], // Give and go
  minutes: 25,
  small: false,
  basics: false,
  participants: pair,
};
const shared = {
  ...pass,
  id: "pair",
  owner: "Hollander",
  at: pinned - 3600,
  mine: false,
};
const log = [
  {
    id: "two",
    drills: pass.drills.slice(0, 2),
    minutes: 13,
    people: 2,
    goalie: false,
    at: pinned - 86400,
    started: pinned - 86400 - 15 * 60,
  },
  {
    id: "solo",
    drills: [16],
    minutes: 6,
    people: 1,
    goalie: false,
    at: pinned - 3 * 86400,
    started: pinned - 3 * 86400 - 6 * 60,
  },
];

// Only the standard member screens. The same pair sees Hollander’s practice in Stride.
async function practice(page, staff, self, state = {}) {
  const data = {
    team: teams.ice.id,
    name: teams.ice.name,
    guildId,
    csrf: "csrf",
    now: pinned,
    hone: false,
    plus: false,
    last: null,
    next: null,
    practice: {
      revision: 0,
      plan: null,
      self,
      roster,
      shared: [],
      priorities: [],
      favorites: [],
      log: [],
      ...state,
    },
  };
  const api = staff ? "gameday" : "player";
  await page.route(`${origin}/api/${api}/hone?*`, (route) => {
    assert.equal(route.request().method(), "GET");
    return route.fulfill({ json: data });
  });
}

async function open(page, staff, section) {
  const name = staff ? "Practice" : "Training";
  await page
    .locator(".app-nav")
    .getByRole("link", { name, exact: true })
    .click();
  await button(page, section).click();
  await button(page, "Sessions").waitFor();
}

async function choose(page, name, choice) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: choice, exact: true }).click();
}

export async function playerTraining(browser) {
  const skate = (
    names,
    visit,
    { goalie = false, kind = "phone", ...state } = {},
  ) => {
    const self = goalie ? person("Goldberg") : pair[0];
    const me = {
      gameDay: false,
      name: self.name,
      numeral: self.number,
      personId: self.id,
      positions: goalie ? ["G"] : ["W"],
      teams: [
        {
          ...teams.ice,
          role: "player",
          numeral: self.number,
          hone: "training",
        },
      ],
    };
    return playerScene(
      browser,
      kind,
      names,
      "",
      { me, beforeOpen: (page) => practice(page, false, self, state) },
      async (page, shot) => {
        await open(page, false, goalie ? "Goalies" : "OnIce");
        await visit(page, shot, (name) => button(page, name).click());
      },
    );
  };
  await skate(["ice-filters", "ice-skill"], async (page, shot, tap) => {
    await tap("Filters");
    await choose(page, "Group", "Pair");
    await shot("ice-filters");
    await tap("Skills");
    await tap("Stops and starts");
    await button(page, "Open drill").waitFor();
    await tallPhone(page);
    await shot("ice-skill");
  });
  await skate(["ice-repeat", "ice-avoid"], async (_page, shot, tap) => {
    await tap("Drills");
    await tap("Staggered entry");
    await tap("Pair");
    await tap("Read");
    await shot("ice-repeat");
    await tap("Avoid");
    await tap("Read");
    await shot("ice-avoid");
  });
  await skate(
    ["ice-compare"],
    async (page, shot, tap) => {
      await tap("Drills");
      await tap("Staggered entry");
      await tap("Pair");
      await page.setViewportSize({ width: 1440, height: 1240 });
      await tap("Compare the full play");
      await tap("Read");
      await page
        .locator(".app-page")
        .first()
        .evaluate((el) => el.scrollTo(0, 0));
      await shot("ice-compare");
    },
    { kind: "desktop" },
  );
  await skate(
    ["ice-session", "ice-clock", "ice-end"],
    async (page, shot, tap) => {
      await tap("Give and go");
      await button(page, "Start session").waitFor();
      await shot("ice-session");
      await tap("Start session");
      await button(page, "Start timer").waitFor();
      await rinkPhone(page);
      await shot("ice-clock");
      await tap("Complete drill");
      await button(page, "Start timer").waitFor();
      await tap("Complete drill");
      await tap("Back");
      await button(page, "Log completed drills").waitFor();
      await shot("ice-end");
    },
  );
  await skate(["ice-builder", "ice-order"], async (page, shot, tap) => {
    await tap("Drills");
    await tap("My plan");
    await tap("Pair");
    await chooseMinutes(page, "25");
    await shot("ice-builder");
    await tap("Back");
    await tap("Drills");
    await tap("My plan");
    await tap("Reorder");
    await page
      .getByRole("button", { name: /^Move Pass and cut .* up$/ })
      .click();
    await shot("ice-order");
  });
  await skate(
    ["ice-shared", "ice-log"],
    async (page, shot, tap) => {
      await tap("Log");
      await page.locator(".hone-library__ses").first().click();
      await button(page, "Remove from log").waitFor();
      await shot("ice-log");
      await tap("Drills");
      await tap("My plan");
      await tap("Shared practice");
      await button(page, "Copy to plan").waitFor();
      await shot("ice-shared");
    },
    { log, shared: [shared] },
  );
  await skate(
    ["ice-goalies", "ice-depth"],
    async (page, shot, tap) => {
      await button(page, "Goalie movement").waitFor();
      await shot("ice-goalies");
      await tap("Skills");
      await tap("Depth and angle");
      await button(page, "Open drill").waitFor();
      await tallPhone(page);
      await shot("ice-depth");
    },
    { goalie: true },
  );
  await skate(
    ["ice-watch", "ice-shooter"],
    async (page, shot, tap) => {
      await tap("Goalie and shooter");
      await tap("Start session");
      await button(page, "Start timer").waitFor();
      await rinkPhone(page);
      await shot("ice-watch");
      await tap("Complete drill");
      await button(page, "Start timer").waitFor();
      await shot("ice-shooter");
    },
    { goalie: true },
  );
}

// Frame the complete lesson list or end at the timer before Setup.
const tallPhone = (page) =>
  page.setViewportSize({ ...sizes.phone, height: 932 });
const rinkPhone = (page) =>
  page.setViewportSize({ ...sizes.phone, height: 772 });

async function chooseMinutes(page, value) {
  const minutes = page.getByRole("spinbutton", { name: "Minutes" });
  await minutes.fill(value);
  await minutes.blur();
}

export async function captainTraining() {
  const prepare = (server) => {
    server.teams = [{ ...team, hone: "training" }];
  };
  await captainScene(
    ["phone"],
    ["ice-preset", "ice-timer"],
    prepare,
    async ({ page, go, shot }) => {
      await practice(page, true, person("Hollander"));
      await go();
      await open(page, true, "OnIce");
      await button(page, "Give and go").click();
      await button(page, "Run practice").waitFor();
      await shot("ice-preset");
      await button(page, "Run practice").click();
      await rinkPhone(page);
      await button(page, "Start timer").click();
      await page.clock.setFixedTime((pinned + 60) * 1000);
      await page.locator('progress[value="60"]').waitFor({ state: "attached" });
      await button(page, "Switch roles").click();
      await shot("ice-timer");
    },
  );
  await captainScene(
    ["desktop"],
    ["ice-group"],
    prepare,
    async ({ page, go, shot }) => {
      await practice(page, true, person("Hollander"), { plan: pass });
      await go();
      await open(page, true, "OnIce");
      await page.getByRole("button", { name: /^Group plan/ }).click();
      await page.locator(".hp-names summary").click();
      await shot("ice-group");
    },
  );
  await captainScene(
    ["phone"],
    ["ice-names", "ice-share", "ice-rotate", "ice-next"],
    prepare,
    async ({ page, go, shot }) => {
      await practice(page, true, person("Hollander"), { plan: pass });
      await go();
      await open(page, true, "OnIce");
      await page.getByRole("button", { name: /^Group plan/ }).click();
      const players = page.locator(".hp-names summary");
      await players.click();
      await shot("ice-names");
      await players.click();
      await button(page, "Share session").click();
      await button(page, "Cancel").waitFor();
      await shot("ice-share");
      await button(page, "Cancel").click();
      await button(page, "Run practice").click();
      await rinkPhone(page);
      await button(page, "Switch roles").click();
      await shot("ice-rotate");
      await button(page, "Next drill").click();
      await button(page, "Start timer").waitFor();
      await shot("ice-next");
    },
  );
}
