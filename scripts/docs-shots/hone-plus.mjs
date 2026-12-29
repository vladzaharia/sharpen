// The pictures of the unlisted Hone+ guide. The film is always the drawn one.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { open, url } from "../gameday-harness.mjs";
import { mockHone } from "../hone-browser-fixture.mjs";
import { mockDesk } from "../hone-desk-fixture.mjs";
import { visitHone } from "../hone-menu.mjs";
import { gameId } from "../hone-replay-fixture.mjs";
import { playerUrl } from "../player-checks/fixture.mjs";
import { button, capturePages } from "./admin.mjs";
import { team } from "./admin-mock.mjs";
import {
  capture,
  contextOptions,
  guildId,
  origin,
  sizes,
  wanted,
} from "./common.mjs";

const northshore = fileURLToPath(
  new URL("../../test/fixtures/media/crest-northshore.png", import.meta.url),
);

const layers = new URL(
  "../../test/fixtures/record/player-layers.json",
  import.meta.url,
);

/** The guides' own names in every answer, in place of the checks'. */
const guideNames = (page) =>
  page.addInitScript(() => {
    const read = window.fetch;
    window.fetch = async (input, init) => {
      const answer = await read(input, init);
      const { status, headers } = answer;
      if (!headers.get("content-type")?.includes("application/json"))
        return answer;
      const text = (await answer.text())
        .replaceAll("Blue Team", "Ice Owls")
        .replaceAll("Kraken Community Iceplex", "Paper Lake Arena")
        .replaceAll(/\b(?:Wolves|Ice Hogs)\b/g, "Northshore")
        // The checks' opponent has an orange square for a crest.
        .replaceAll(/data:image\/svg[^"]*d97706[^"]*/g, "/team-logos/north.png")
        // Teams and past requests that are not of the guides' own.
        .replaceAll("Kites", "Northshore")
        .replaceAll("Cranes", "Bears")
        .replaceAll("West Coast", "Wolves")
        .replaceAll("Recent request", "Falcons")
        .replaceAll("Earlier request", "Fog Hawks");
      return new Response(status === 204 ? null : text, { status, headers });
    };
  });

const heading = (page, name) =>
  page.getByRole("heading", { name, exact: true }).first().waitFor();

/** One signed-in Hone+ page of Stride, or of Rally for staff. */
async function scene(browser, kind, name, options, visit) {
  const file = `hone-plus-${name}-${kind}`;
  if (!wanted(file)) return;
  const { width, height } = sizes[kind];
  const sharp = {
    newContext: (given) =>
      browser.newContext({ ...given, ...contextOptions(kind) }),
  };
  const t = await open([kind, width, height], undefined, { engine: sharp });
  try {
    await guideNames(t.page);
    // The next opponent's crest in the menu.
    await t.page.route("**/team-logos/**", (route) =>
      route.fulfill({ path: northshore }),
    );
    await mockHone(t, origin, { tier: "plus", drawn: true, ...options });
    await t.page.goto(options.staff ? url() : playerUrl(origin));
    const photo = await visit(t.page);
    await capture(t.page, file, photo);
    assert.deepEqual(t.errors, [], file);
  } catch (error) {
    throw new Error(`${file}: ${error.message}`, { cause: error });
  } finally {
    await t.context.close();
  }
}

async function openGame(page) {
  await visitHone(page, "Overview");
  const address = new URL(page.url());
  address.searchParams.set("section", "replays");
  address.searchParams.set("game", gameId);
  await page.goto(address.href);
  await page.getByRole("slider").first().waitFor();
}

const watch = (page, name) =>
  button(page.getByRole("navigation", { name: "Ways to watch" }), name).click();

const drawing = {
  at: 20.4,
  on: "ice",
  shapes: [
    { kind: "arrow", from: [118, 18], to: [146, 30] },
    { kind: "circle", at: [152, 34], r: 7 },
  ],
};

function replayOf(path, guild) {
  const address = new URL(path, origin);
  for (const [name, value] of [
    ["guild", guild],
    ["section", "replays"],
    ["game", gameId],
    ["team", "t1"],
  ])
    address.searchParams.set(name, value);
  return address.href;
}

/** An arrow and a circle, drawn by hand on the paused film. */
async function draws(page) {
  await page.getByRole("slider").first().waitFor();
  await page.keyboard.press("k");
  for (let i = 0; i < 4; i++) await page.keyboard.press("l");
  await button(page, "Draw").click();
  const pad = await page.locator(".hone-draw").boundingBox();
  const drag = async (from, to) => {
    const at = ([x, y]) => [pad.x + pad.width * x, pad.y + pad.height * y];
    await page.mouse.move(...at(from));
    await page.mouse.down();
    await page.mouse.move(...at(to), { steps: 6 });
    await page.mouse.up();
  };
  const said = page.locator("[data-drawn-said]");
  // Ink is taken once the picture stands, a moment after the last step.
  for (let i = 0; i < 40 && !(await said.textContent())?.trim(); i++) {
    await drag([0.35, 0.7], [0.6, 0.6]);
    await page.waitForTimeout(200);
  }
  await button(page, "Circle").click();
  await drag([0.68, 0.56], [0.75, 0.59]);
  await said.filter({ hasText: "Circle drawn" }).waitFor({ state: "attached" });
}

/** The checks' skaters stand still. Here each of them turns his own circle. */
async function everybodySkates(page) {
  const { places } = JSON.parse(await readFile(layers, "utf8"));
  const own = { 19: true, 13: true, 14: true };
  for (const one of places["0"])
    for (const [axis, turn] of [
      ["x", Math.cos],
      ["y", Math.sin],
    ])
      if (!own[one.id])
        one[axis] = one[axis].map((step, i) =>
          i && step !== null
            ? Math.round(8 * turn(((one.id % 2 ? 1 : -1) * i) / 13 + one.id))
            : step,
        );
  await page.route(
    ({ pathname, searchParams }) =>
      pathname.endsWith("/hone/replay") &&
      searchParams.get("record") === "places" &&
      searchParams.get("minute") === "0",
    (route) =>
      route.fulfill({
        contentType: "application/octet-stream",
        body: gzipSync(JSON.stringify(places["0"])),
      }),
  );
}

async function answered(page) {
  await openGame(page);
  await watch(page, "Events");
  await button(page, "Outlet support").last().click();
  await page
    .getByRole("radiogroup", { name: "Your answer" })
    .getByRole("radio", { name: "No", exact: true })
    .click({ force: true });
  await page.getByText("You said No", { exact: true }).waitFor();
  await button(page, "What to do").click();
  await button(page, "Next step").waitFor();
  // The switch between film and drawing stands clear of the bottom bar.
  await page.evaluate(() => window.scrollTo(0, 70));
  // The play's name slides into place.
  await page.waitForTimeout(1500);
}

export async function run(browser) {
  // A player with a reviewed game.
  await scene(browser, "phone", "coaching", {}, async (page) => {
    await visitHone(page, "Overview");
    await page.getByRole("button", { name: /^Start / }).waitFor();
  });
  // A game with a record: my shifts, the rink from above, and whom to follow.
  const player = (kind, name, visit, before) =>
    scene(browser, kind, name, { record: 24 }, async (page) => {
      await before?.(page);
      await openGame(page);
      const pause = page.getByRole("button", { name: "Pause", exact: true });
      await pause
        .first()
        .click({ timeout: 5000 })
        .catch(() => {});
      for (let i = 0; i < 2; i++) await page.keyboard.press("l");
      await page.getByRole("button", { name: /^Follow, 24 You/ }).waitFor();
      await visit(page);
      await page.waitForTimeout(1500);
      await page.evaluate(() => document.activeElement?.blur());
    });
  const above = (page) =>
    page
      .getByRole("group", { name: "Picture" })
      .getByRole("button", { name: "From above" })
      .click();
  for (const kind of ["desktop", "phone"]) {
    await player(kind, "replay", async (page) => {
      await button(page, "My shifts").click();
      await page
        .getByText(/^Shift 1 of /)
        .first()
        .waitFor();
      await page.keyboard.press("l");
      await button(page, "Pause")
        .click({ timeout: 5000 })
        .catch(() => {});
    });
    await player(kind, "above", async (page) => {
      await above(page);
      await page.locator(".hone-world__grab").first().waitFor();
    });
    await player(kind, "passing", async (page) => {
      await page
        .getByRole("group", { name: "Picture" })
        .getByRole("button", { name: "3D" })
        .click();
      await page.locator('.hone-space__grab[data-id="1"]').press("Enter");
      await button(page, "Passing").click();
      await page.locator(".hone-passing__lanes button").first().click();
    });
  }
  await player("phone", "follow", async (page) => {
    await page.getByRole("button", { name: /^Follow, / }).click();
    await page.getByRole("dialog").waitFor();
  });
  for (const kind of ["desktop", "phone"])
    await player(kind, "trails", async (page) => {
      await page.getByRole("button", { name: /^Trails/ }).click();
      await page.getByRole("group", { name: "Trails" }).waitFor();
    });
  // While it stands still: how far a skater is, and the way everybody came.
  await player("phone", "pause", async (page) => {
    for (let i = 0; i < 5; i++) {
      await page.waitForTimeout(900);
      await page.keyboard.press("l");
    }
    const skater = button(page, "9, Dolo");
    await skater.waitFor();
    await skater.press("Enter");
    await page.locator(".hone-pause__plate").first().waitFor();
  });
  await player(
    "desktop",
    "pause",
    async (page) => {
      await above(page);
      await button(page, "Last 3 seconds").click();
      await page
        .locator('.hone-world__line[data-line="way"]')
        .first()
        .waitFor({ state: "attached" });
    },
    everybodySkates,
  );
  // A Captain draws on a paused film and sends it, and the player's film stops there.
  for (const kind of ["phone", "desktop"])
    await scene(
      browser,
      kind,
      "drawing",
      { staff: true, record: true, behind: true, sends: true },
      async (page) => {
        await page.goto(
          replayOf("/apps/gameday/team/hone", "100000000000000002"),
        );
        await draws(page);
        if (kind === "phone") return;
        await button(page, "Send clip").click();
        const players = page.locator(".hone-clip-send__players label");
        await players.first().click();
        await page.waitForTimeout(800);
      },
    );
  await scene(
    browser,
    "phone",
    "from-captain",
    { record: true, behind: true, sends: drawing },
    async (page) => {
      await openGame(page);
      await page.locator(".hone-cues .hone-clip-send__still").click();
      await page
        .locator(".hone-draw__plate")
        .filter({ hasText: "Dunlop" })
        .waitFor();
      // The last shape is on the ice too.
      await page.waitForTimeout(2500);
    },
  );
  // One moment answered with No, turned to the better play on the rink.
  await scene(browser, "phone", "answer", {}, answered);
  // Six reviewed games.
  await scene(browser, "phone", "review", { progress: true }, async (page) => {
    await visitHone(page, "Reviews");
    await heading(page, "Reviews");
    await page.getByText("On-time entries").first().waitFor();
  });
  // A goalie at a drop-in that has ended, before a file is chosen.
  await scene(
    browser,
    "phone",
    "goalie-clip",
    { starter: true, goalie: true, scenario: "quiet-ice" },
    async (page) => {
      await visitHone(page, "Open ice");
      await page.getByRole("button", { name: /^Drop-in,? .*Rink 2/ }).click();
      await button(page, "Upload goalie clip").click();
      await heading(page, "Behind the net");
      // The page by its own address: the bar over it is dressed as the page is.
      await page.reload();
      await heading(page, "Behind the net");
      await page.getByRole("button", { name: /^My account,.* 24$/ }).waitFor();
      await page.waitForTimeout(1500);
    },
  );
  // A Captain with reviews of the team.
  for (const kind of ["desktop", "phone"])
    await scene(
      browser,
      kind,
      "team-coaching",
      { staff: true },
      async (page) => {
        await visitHone(page, "Reviews");
        await heading(page, "Reviews");
        if (kind === "phone") await button(page, "What to do").click();
        await button(page, "What to do").waitFor();
      },
    );
  // Manage film with video on and the next game chosen.
  for (const kind of ["desktop", "phone"])
    await scene(browser, kind, "manage-film", { staff: true }, async (page) => {
      const desk = await mockDesk(page, origin);
      desk.enabled = true;
      // How much of a film was read is nobody's business in a guide.
      await page.evaluate(() => {
        const read = window.fetch;
        window.fetch = async (input, init) => {
          const answer = await read(input, init);
          const { status, headers } = answer;
          if (!headers.get("content-type")?.includes("application/json"))
            return answer;
          const body = JSON.parse(await answer.text(), (key, value) =>
            key === "coverage" ? null : value,
          );
          return new Response(JSON.stringify(body), { status, headers });
        };
      });
      await visitHone(page, "Reviews");
      await page
        .getByRole("button", { name: /^(Manage|Add) film$/ })
        .first()
        .click();
      await button(page, "Set the sheet").waitFor();
    });
  // Two scouted games of the next opponent.
  for (const kind of ["desktop", "phone"])
    await scene(
      browser,
      kind,
      "scouting",
      { staff: true, scouting: true },
      async (page) => {
        await visitHone(page, "Scouting");
        await page.getByRole("radio", { name: "Habits", exact: true }).click();
        await heading(page, "Inside pressure");
      },
    );
  // A player's own credits, from the Hone+ menu.
  await scene(browser, "phone", "credits", {}, async (page) => {
    await visitHone(page, "Credits");
    await page.locator(".hone-credits__key").waitFor();
  });
  await capturePages(["desktop"], [frontOffice]);
  await capturePages(
    ["phone"],
    [
      {
        ...frontOffice,
        file: "hone-plus-switch-phone",
        // A phone has no side area: the switch is on the page itself.
        ready: async (page) => {
          await page
            .getByRole("radio", { name: "Hone+" })
            .check({ force: true });
          await page.getByRole("link", { name: "Hone+ guide" }).waitFor();
        },
      },
    ],
  );
}

/** An administrator on an invited team's page, with both switches on. */
const frontOffice = {
  name: "hone-plus",
  file: "hone-plus-switch-desktop",
  path: `/teams/${team.id}`,
  role: "administrator",
  setup: async (page) => {
    await page.route(
      (to) => to.origin === origin && to.pathname === "/api/team/hone",
      (route) =>
        route.fulfill({
          json: {
            guildId,
            csrf: "csrf",
            hone: true,
            plus: true,
            revision: 0,
            disabled: [],
            usage: {
              teamId: team.id,
              month: "2026-12",
              enabled: true,
              livebarn: true,
              upload: true,
              used: { footageMinutes: 94, downloadMinutes: 0, downloads: 0 },
            },
            // What the team's purse holds, and this month's reviews.
            credits: {
              balance: {
                plan: "regular",
                month: "2026-12",
                included: 300,
                used: 46,
                reserved: 0,
                grantBalance: 0,
                available: 254,
              },
              kinds: [
                { feature: "game", used: 30, count: 2 },
                { feature: "scrimmage", used: 4, count: 1 },
                { feature: "practice", used: 12, count: 2 },
              ],
            },
            jobs: [],
          },
        }),
    );
    // The office's own answer, for a team that has Hone+.
    await page.addInitScript(() => {
      const read = window.fetch;
      window.fetch = async (input, init) => {
        const answer = await read(input, init);
        const at = new URL(
          input instanceof Request ? input.url : String(input),
          location.href,
        );
        if (at.pathname !== "/api/team/team") return answer;
        return Response.json({
          ...(await answer.json()),
          honePlusEnabled: true,
          filmAuto: true,
        });
      };
    });
  },
  ready: async (page) => {
    const details = page.getByRole("complementary", { name: "Details" });
    await details.getByRole("radio", { name: "Hone+" }).check({ force: true });
    await details.getByRole("link", { name: "Hone+ guide" }).waitFor();
  },
};
