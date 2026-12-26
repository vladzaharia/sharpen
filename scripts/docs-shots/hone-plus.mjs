// The pictures of the unlisted Hone+ guide. The film is always the drawn one.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { fixtureMedia } from "../browser-media.mjs";
import { open, url } from "../gameday-harness.mjs";
import { mockHone } from "../hone-browser-fixture.mjs";
import { mockDesk } from "../hone-desk-fixture.mjs";
import { visitHone } from "../hone-menu.mjs";
import { gameId } from "../hone-replay-fixture.mjs";
import {
  meFields,
  mockPlayer,
  playerUrl,
  teams,
} from "../player-checks/fixture.mjs";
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

const crest = fileURLToPath(
  new URL("../../test/fixtures/media/crest-ice-owls.png", import.meta.url),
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
        .replaceAll(/\b(?:Wolves|Ice Hogs)\b/g, "Northshore");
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

async function answered(page) {
  await openGame(page);
  await watch(page, "Events");
  await button(page, "Outlet support").last().click();
  await page
    .getByRole("radiogroup", { name: "Your answer" })
    .getByRole("radio", { name: "No", exact: true })
    .click({ force: true });
  await page.getByText("You said No", { exact: true }).waitFor();
  await page
    .getByRole("radiogroup", { name: "The play" })
    .getByRole("radio", { name: "What to do", exact: true })
    .click({ force: true });
  await button(page, "Next step").waitFor();
  // The switch between film and drawing stands clear of the bottom bar.
  await page.evaluate(() => window.scrollTo(0, 70));
}

export async function run(browser) {
  // A player with a reviewed game.
  await scene(browser, "phone", "coaching", {}, async (page) => {
    await visitHone(page, "Overview");
    await page.getByRole("button", { name: /^Start / }).waitFor();
  });
  // A game with this player's shifts beside the film, stopped on the second.
  for (const kind of ["desktop", "phone"])
    await scene(browser, kind, "replay", { archive: true }, async (page) => {
      await visitHone(page, "Overview");
      const address = new URL(page.url());
      address.searchParams.set("section", "scrimmages");
      await page.goto(address.href);
      await button(page, "Watch replay").click();
      await watch(page, "Events");
      await page
        .getByRole("radio", { name: "My shifts" })
        .check({ force: true });
      await page.getByText(/^Shift 1 ·/).waitFor();
      // The sample film has no marks of its own, so rings would lie on empty ice.
      await page.keyboard.press("m");
      await page.evaluate(() => document.activeElement?.blur());
    });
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
      await page.getByRole("button", { name: /^Drop-in .*Rink 2/ }).click();
      await button(page, "Upload goalie clip").click();
      await heading(page, "Behind the net");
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
        await visitHone(page, "Overview");
        await button(page, "Manage film").waitFor();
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
      await visitHone(page, "Overview");
      await button(page, "Manage film").click();
      await button(
        page,
        kind === "phone" ? "Set the sheet" : "Check video",
      ).waitFor();
    });
  // Two scouted games of the next opponent.
  for (const kind of ["desktop", "phone"])
    await scene(
      browser,
      kind,
      "scouting",
      { staff: true, scouting: true },
      async (page) => {
        await visitHone(page, "Overview");
        await button(page, "Scouting").click();
        // A phone opens on the report; the list of opponents is behind its name.
        if (kind === "desktop")
          await page
            .getByRole("button", { name: /Northshore/ })
            .first()
            .click();
        await heading(page, "Inside pressure");
      },
    );
  await credits(browser);
  await capturePages(["desktop"], [frontOffice]);
}

/** A player's own credits with a Hone+ team. */
async function credits(browser) {
  const file = "hone-plus-credits-phone";
  if (!wanted(file)) return;
  const context = await browser.newContext(contextOptions("phone"));
  try {
    const page = await context.newPage();
    await fixtureMedia(page);
    await guideNames(page);
    await mockPlayer(page, origin, {
      meFields: {
        teams: meFields(0).teams.map((row) =>
          row.id === teams[0].id ? { ...row, hone: "plus" } : row,
        ),
      },
    });
    // Settings shows the server's icon beside the name.
    await page.route("**/guild-icons/**", (route) =>
      route.fulfill({ path: crest }),
    );
    await page.goto(
      `${playerUrl(origin, "/settings")}&team=t1&tab=extra-usage`,
    );
    await page.locator(".hone-credits__key").waitFor();
    await capture(page, file);
  } finally {
    await context.close();
  }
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
              livebarn: false,
              upload: true,
              remaining: null,
              used: { footageMinutes: 94, downloadMinutes: 0, downloads: 0 },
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
