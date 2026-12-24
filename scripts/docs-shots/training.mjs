import assert from "node:assert/strict";
import { people, teams } from "./cast.mjs";
import { guildId, origin, pinned, sizes } from "./common.mjs";
import { scene as captainScene, team } from "./gameday.mjs";
import { button, dialog, scene as playerScene } from "./player-club.mjs";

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

// Stride opens on today's drill; the library's four tabs stand behind it.
async function openLibrary(page, goalie) {
  if (page.viewportSize().width > sizes.phone.width) {
    // The desktop menu names the library; the phone reaches it through Training.
    await button(page, "Training").click();
    await page
      .getByRole("link", { name: goalie ? "Goalies" : "OnIce Training" })
      .click();
  } else {
    await page
      .getByRole("link", { name: "Training", exact: true })
      .first()
      .click();
    await button(page, "Library").click();
    await button(page, goalie ? "Goalie drills" : "OnIce Training").click();
  }
  await page.getByRole("radio", { name: "Sessions", exact: true }).waitFor();
}

/** Staff reach OnIce by its own address. */
async function openOnIce(page) {
  const url = new URL(page.url());
  url.pathname = url.pathname.replace(/\/g1$|\/$/, "") + "/team/hone";
  url.searchParams.set("section", "onice");
  await page.goto(url.href);
  await page.getByRole("list", { name: "Sessions" }).waitFor();
}

async function choose(page, name, choice) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: choice, exact: true }).click();
}

export async function playerTraining(browser) {
  // The reader is the Stride guide's own player, who skates with Dunlop.
  const reader = person("Hollander");
  const participants = [reader, person("Dunlop")];
  const planned = { ...pass, participants };
  const theirs = {
    ...shared,
    owner: "Germaine",
    participants: [reader, ...pair],
    people: 3,
  };
  const skate = (
    names,
    visit,
    { goalie = false, kind = "phone", ...state } = {},
  ) => {
    const self = goalie ? person("Goldberg") : reader;
    const me = {
      gameDay: false,
      name: self.name,
      numeral: self.number,
      personId: self.id,
      positions: goalie ? ["G"] : ["C"],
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
        await openLibrary(page, goalie);
        await visit(page, shot, (name) => button(page, name).click());
      },
    );
  };
  const tab = (page, name) =>
    page.getByRole("radio", { name, exact: true }).click();
  const row = (page, name) =>
    page
      .getByRole("button", { name: new RegExp(`^${name} `) })
      .first()
      .click();
  const plan = async (page) => {
    await tab(page, "Drills");
    await page.getByRole("button", { name: /^My plan/ }).click();
  };
  await skate(["ice-filters", "ice-skill"], async (page, shot, tap) => {
    await tap("Filters");
    await button(dialog(page), "Pair").click();
    await dialog(page)
      .getByRole("button", { name: /^Show \d+ sessions$/ })
      .click();
    await show(
      page.getByRole("searchbox", { name: "Search sessions" }),
      "start",
    );
    await shot("ice-filters");
    await tab(page, "Skills");
    await tap("See drills");
    await button(page, "Open drill").waitFor();
    await tallPhone(page);
    await shot("ice-skill");
  });
  await skate(["ice-repeat", "ice-avoid"], async (page, shot, tap) => {
    await tab(page, "Drills");
    await row(page, "Staggered entry");
    const moment = page.getByRole("button", { name: /arcs outside the line/ });
    await moment.click();
    await top(page);
    await shot("ice-repeat");
    await tab(page, "Not this");
    await page.getByRole("button", { name: /goes straight across/ }).click();
    await top(page);
    await shot("ice-avoid");
  });
  await skate(
    ["ice-compare"],
    async (page, shot, tap) => {
      await tab(page, "Drills");
      await row(page, "Staggered entry");
      await page.setViewportSize({ width: 1440, height: 1240 });
      await tap("Compare the full play");
      await button(page, "Back to drill").waitFor();
      await show(page.getByText("Arc wide as the carrier slows"), "start");
      await shot("ice-compare");
    },
    { kind: "desktop" },
  );
  await skate(
    ["ice-session", "ice-clock", "ice-end"],
    async (page, shot, tap) => {
      await row(page, "Give and go");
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
  await skate(["ice-builder"], async (page, shot, tap) => {
    await plan(page);
    await tap("Pair");
    await chooseMinutes(page, "25");
    await shot("ice-builder");
  });
  await skate(
    ["ice-order", "ice-shared", "ice-log"],
    async (page, shot, tap) => {
      await tab(page, "Log");
      await page.locator("summary").first().click();
      await show(button(page, "Remove from log"), "end");
      await shot("ice-log");
      await plan(page);
      await tap("Reorder");
      await page
        .getByRole("button", { name: /^Move Pass and cut .* up$/ })
        .click();
      await shot("ice-order");
      await button(dialog(page), "Cancel").click();
      await tap("Shared practice");
      await button(page, "Copy to plan").waitFor();
      await shot("ice-shared");
    },
    { log, plan: planned, shared: [theirs] },
  );
  await skate(
    ["ice-goalies", "ice-depth"],
    async (page, shot, tap) => {
      await tab(page, "Sessions");
      await page.getByText("Goalie movement").first().waitFor();
      await shot("ice-goalies");
      await tab(page, "Skills");
      await tap("See drills");
      await button(page, "Open drill").waitFor();
      await tallPhone(page);
      await shot("ice-depth");
    },
    { goalie: true },
  );
  await skate(
    ["ice-watch", "ice-shooter"],
    async (page, shot, tap) => {
      await tab(page, "Sessions");
      await row(page, "Goalie and shooter");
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

const show = (locator, block) =>
  locator.first().evaluate((el, block) => el.scrollIntoView({ block }), block);

// A drill page scrolls inside the app's own frame.
const top = (page) =>
  page.evaluate(() => {
    window.scrollTo(0, 0);
    for (const el of document.querySelectorAll("*")) el.scrollTop = 0;
  });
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
      await openOnIce(page);
      await page
        .getByRole("list", { name: "Sessions" })
        .getByRole("button", { name: /^Give and go/ })
        .click();
      await button(page, "Run practice").waitFor();
      // Bring the two controls under Run practice above the tab bar.
      await page.mouse.wheel(0, 60);
      await page.waitForTimeout(300);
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
      await openOnIce(page);
      await button(page, "View plan").click();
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
      await openOnIce(page);
      await button(page, "View plan").click();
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
