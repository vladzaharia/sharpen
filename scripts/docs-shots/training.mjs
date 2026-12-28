import assert from "node:assert/strict";
import { openDoor, visitHone } from "../hone-menu.mjs";
import { installPhone, phoneAgenda } from "../mobile-browser-fixture.mjs";
import { people, teams } from "./cast.mjs";
import { guildId, origin, pinned, sizes } from "./common.mjs";
import { scene as captainScene, team } from "./gameday.mjs";
import { button, focus, scene as playerScene } from "./player-club.mjs";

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

// One eight-minute drill skated, for the phone's Save button.
const skated = {
  id: "5b1f0c2e-7a44-4f6a-9d3b-2c8e1a90d417",
  drills: [0],
  minutes: 8,
  people: 2,
  goalie: false,
  at: pinned - 86400,
  started: pinned - 86400 - 8 * 60,
};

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
    // A changed plan is saved; the answer holds the new order.
    if (route.request().method() === "POST") {
      const { change } = route.request().postDataJSON();
      assert.equal(change.op, "edit");
      data.practice.revision += 1;
      data.practice.plan = { ...data.practice.plan, drills: change.drills };
    }
    return route.fulfill({ json: data });
  });
}

async function open(page, staff) {
  if (staff) {
    // A team without Hone+ has no practice of its own in the menu.
    await page
      .getByRole("navigation", { name: "Places" })
      .getByRole("link", { name: "Training", exact: true })
      .click();
    await openDoor(page, "OnIce Training");
  } else {
    // A goalie finds their own training under the same name.
    await visitHone(page, "OnIce Training");
  }
  await page.getByRole("radio", { name: "Sessions", exact: true }).waitFor();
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
    { goalie = false, kind = "phone", platform, ...state } = {},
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
          logo: "/team-logos/ice-owls.png",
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
      {
        me,
        platform,
        plain: !!platform,
        beforeOpen: async (page) => {
          // The installed app: the same page, with the phone's own buttons.
          if (platform)
            await installPhone(
              page,
              origin,
              platform,
              phoneAgenda("player", guildId, pinned, [teams.ice], []),
              true,
              true,
            );
          await practice(page, false, self, state);
        },
      },
      async (page, shot) => {
        await open(page, false);
        // The parts of a page are chosen, everything else is pressed.
        await visit(page, shot, (name) =>
          page
            .getByRole("button", { name: new RegExp(`^${name}`) })
            .or(page.getByRole("radio", { name, exact: true }))
            .first()
            .click(),
        );
      },
    );
  };
  await skate(
    ["stride-watch-drill"],
    async (page, shot, tap) => {
      await tap("Drills");
      await tap("Staggered entry");
      await tap("Pair");
      await focus(page, ".hp-wrist");
      await shot("stride-watch-drill");
    },
    { platform: "iOS" },
  );
  for (const [device, platform] of [
    ["iphone", "iOS"],
    ["android", "Android"],
  ])
    await skate(
      [`widget-training-log-${device}`],
      async (page, shot, tap) => {
        await tap("Log");
        await page.locator("summary.hone-log__row").first().click();
        await focus(page, ".hone-library__duo");
        await shot(`widget-training-log-${device}`);
      },
      { platform, log: [skated] },
    );
  await skate(
    ["widget-settings-android"],
    async (page, shot) => {
      await page
        .getByRole("navigation", { name: "Places" })
        .getByRole("button", { name: "Everything" })
        .click();
      await page
        .getByRole("link", { name: "All settings", exact: true })
        .click();
      const settings = page.getByRole("dialog", {
        name: "Settings",
        exact: true,
      });
      await settings.getByRole("link", { name: "Trips and alarms" }).click();
      await page.getByRole("link", { name: /^Trip settings/ }).click();
      await page.getByText("Widgets", { exact: true }).click();
      await button(page, "Add Training").waitFor();
      await shot("widget-settings-android");
    },
    { platform: "Android" },
  );
  await skate(["ice-filters", "ice-skill"], async (page, shot, tap) => {
    await tap("Filters");
    const sheet = page.getByRole("dialog", { name: "Filters" });
    await sheet
      .getByRole("group", { name: "Group" })
      .getByRole("button", { name: "Pair", exact: true })
      .click();
    await shot("ice-filters");
    await sheet.getByRole("button", { name: "Close", exact: true }).click();
    await sheet.waitFor({ state: "hidden" });
    await tap("Skills");
    await tap("See drills");
    await page
      .getByRole("heading", { name: "Stops and starts", exact: true })
      .waitFor();
    await tallPhone(page);
    await shot("ice-skill");
  });
  await skate(["ice-repeat", "ice-avoid"], async (_page, shot, tap) => {
    await tap("Drills");
    await tap("Staggered entry");
    await tap("Pair");
    await shot("ice-repeat");
    await tap("Not this");
    await shot("ice-avoid");
  });
  for (const kind of ["desktop", "phone"])
    await skate(
      ["ice-compare"],
      async (page, shot, tap) => {
        await tap("Drills");
        await tap("Staggered entry");
        await tap("Pair");
        if (kind === "desktop")
          await page.setViewportSize({ width: 1440, height: 1240 });
        await tap("Compare the full play");
        await page.locator(".hone-drill-page__whole").scrollIntoViewIfNeeded();
        await shot("ice-compare");
      },
      { kind },
    );
  await skate(
    ["ice-session", "ice-clock", "ice-end"],
    async (page, shot, tap) => {
      await tap("Give and go");
      await button(page, "Start session").waitFor();
      await shot("ice-session");
      await tap("Start session");
      await button(page, "Pause").waitFor();
      await rinkPhone(page);
      await shot("ice-clock");
      // Two drills skated, the third just begun.
      for (const minutes of [5, 10]) {
        await page.clock.setFixedTime((pinned + minutes * 60) * 1000);
        await tap("Next");
      }
      await tap("End session");
      await button(page, "Log what you did").waitFor();
      await shot("ice-end");
    },
  );
  await skate(["ice-builder"], async (page, shot, tap) => {
    await tap("Drills");
    await tap("My plan");
    await tap("Build a plan");
    await tap("Pair");
    await chooseMinutes(page, "25");
    await shot("ice-builder");
  });
  await skate(
    ["ice-order"],
    async (page, shot, tap) => {
      await tap("Drills");
      await tap("My plan");
      // A drill's handle moves it with the arrow keys.
      await page
        .getByRole("button", { name: "Move Pass and cut, arrow keys" })
        .press("ArrowUp");
      await shot("ice-order");
    },
    { plan: planned },
  );
  await skate(
    ["ice-shared", "ice-log"],
    async (page, shot, tap) => {
      await tap("Log");
      await page.locator("summary.hone-log__row").first().click();
      await button(page, "Remove from log").waitFor();
      await shot("ice-log");
      await tap("Drills");
      await tap("My plan");
      await tap("Shared plans");
      await button(page, "Copy to plan").waitFor();
      await shot("ice-shared");
    },
    { log, shared: [theirs] },
  );
  await skate(
    ["ice-goalies", "ice-depth"],
    async (page, shot, tap) => {
      await tap("Goalie");
      await page
        .getByRole("button", { name: "Goalie", pressed: true })
        .waitFor();
      // Pressing the chip brought it into view; the picture starts at the top.
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot("ice-goalies");
      await tap("Skills");
      await tap("See drills");
      await page
        .getByRole("heading", { name: "Depth and angle", exact: true })
        .waitFor();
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
      await button(page, "Pause").waitFor();
      await rinkPhone(page);
      await shot("ice-watch");
      await tap("Next");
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
      await open(page, true);
      await page
        .getByRole("button", { name: /^Give and go/ })
        .first()
        .click();
      await button(page, "Start session").waitFor();
      await shot("ice-preset");
      await button(page, "Start session").click();
      await rinkPhone(page);
      await button(page, "Pause").waitFor();
      await button(page, "Switch roles").click();
      await shot("ice-timer");
    },
  );
  await captainScene(
    ["desktop", "phone"],
    ["ice-group"],
    prepare,
    async ({ page, go, shot, kind }) => {
      await practice(page, true, person("Hollander"), { plan: pass });
      await go();
      await open(page, true);
      await button(page, "View plan").click();
      if (kind === "phone") await button(page, "Time and people").click();
      await page.getByRole("combobox", { name: "Skater 1" }).waitFor();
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
      await open(page, true);
      await button(page, "View plan").click();
      await button(page, "Time and people").click();
      const first = page.getByRole("combobox", { name: "Skater 1" });
      await first.scrollIntoViewIfNeeded();
      // Only the pair and their names: the whole sheet is the "ice-group" picture.
      const from = await page
        .getByText("People", { exact: true })
        .last()
        .boundingBox();
      const to = await button(page, "Clear names").boundingBox();
      const top = from.y - 12;
      await shot("ice-names", {
        clip: {
          x: 0,
          y: top,
          width: page.viewportSize().width,
          height: to.y + to.height + 12 - top,
        },
      });
      await button(page, "Close").click();
      await first.waitFor({ state: "detached" });
      await button(page, "Share plan").click();
      await button(page, "Share plan").waitFor();
      await shot("ice-share");
      await button(page, "Close").click();
      await button(page, "Start session").click();
      await rinkPhone(page);
      await button(page, "Switch roles").click();
      await shot("ice-rotate");
      await button(page, "Next").click();
      await shot("ice-next");
    },
  );
}
