import assert from "node:assert/strict";
import { pickTeam } from "../account-controls.mjs";
import { backTo, fixtureMedia } from "../browser-media.mjs";
import {
  actionDone,
  guildId,
  mockPlayer,
  playerUrl,
  setTextScale,
  settle,
} from "./fixture.mjs";
import { payload } from "./game.mjs";

const widths = [390, 820, 1440];
const heights = { 390: 844, 820: 1180, 1440: 900 };

async function open(browser, origin, width, initial) {
  const context = await browser.newContext({
    viewport: { width, height: heights[width] },
  });
  const page = await context.newPage();
  await fixtureMedia(page);
  const state = await mockPlayer(page, origin, initial);
  return { page, state, context };
}

const segments = (page) => page.getByRole("radiogroup", { name: "Games" });
// The radio follows the address, so it is checked once the route has moved.
const show = async (page, segment) => {
  const radio = segments(page).getByRole("radio", {
    name: segment,
    exact: true,
  });
  await radio.click();
  await radio.and(page.locator(":checked")).waitFor();
};
const listed = (page, list, hasText) =>
  page
    .getByRole("list", { name: list, exact: true })
    .getByRole("listitem")
    .filter({ hasText });
const upcoming = (page, hasText) => listed(page, "Upcoming games", hasText);
/** The next game: it leads the page on its own field, before the rows. */
const lead = (page, name) =>
  page.getByRole("region", { name: new RegExp(`^vs ${name}, `) });
const result = (page, hasText) => listed(page, "Results", hasText);
const season = (page) => page.getByRole("button", { name: /^Season, / });

export default async function ({ browser, origin, output }) {
  for (const width of widths) {
    for (const [name, segment, initial] of [
      ["upcoming", "Upcoming", {}],
      ["results", "Results", {}],
      ["leaders", "Leaders", {}],
      [
        "no-team",
        "Upcoming",
        {
          empty: true,
          homeTeams: [],
          meFields: { teams: [], gameDay: false, numeral: "" },
        },
      ],
      ["empty", "Upcoming", { empty: true }],
      ["failure", "Upcoming", { gamesFail: true }],
      ["loading", "Upcoming", { slow: 4000 }],
    ]) {
      const { page, context } = await open(browser, origin, width, initial);
      await page.goto(playerUrl(origin, "/games"), {
        waitUntil: "domcontentloaded",
      });
      if (name === "loading")
        await page.getByRole("status").getByText("Loading").waitFor();
      else if (name === "failure")
        await page.getByRole("button", { name: /try again|retry/i }).waitFor();
      else if (name === "no-team") {
        await page.getByRole("heading", { name: "No team yet" }).waitFor();
        await page
          .getByRole("main")
          .getByRole("link", { name: "Calendar" })
          .waitFor();
        await segments(page).waitFor();
      } else {
        await segments(page).waitFor();
        if (segment !== "Upcoming") await show(page, segment);
        await (name === "empty"
          ? page.getByText("No games coming up")
          : segment === "Leaders"
            ? page.getByRole("table").first()
            : page.getByRole("list", {
                name: segment === "Results" ? "Results" : "Upcoming games",
              })
        ).waitFor();
      }
      await settle(page);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        `games ${name} ${width}: wider than the viewport`,
      );
      await page.screenshot({
        path: `${output}/games-${name}-${width}.png`,
        fullPage: true,
      });
      if (name === "leaders") {
        // Exercise a text-size change after table layout. In WebKit, stale
        // column widths once made save percentage run into shutouts.
        await setTextScale(page, 150);
        await settle(page);
        const columns = page
          .getByRole("table")
          .locator(":is(th,td):not(:first-child)");
        assert.ok((await columns.count()) > 0);
        assert.ok(
          await columns.evaluateAll((nodes) =>
            nodes.every((node) => {
              const range = document.createRange();
              range.selectNodeContents(node);
              const value = range.getBoundingClientRect();
              const cell = node.getBoundingClientRect();
              return (
                value.left >= cell.left + 2 && value.right <= cell.right + 0.5
              );
            }),
          ),
          `Leaders at ${width}px must keep every value inside its own column`,
        );
        await page.screenshot({
          path: `${output}/games-leaders-large-${width}.png`,
        });
      }
      if (name === "empty") {
        await page
          .getByRole("main")
          .getByRole("link", { name: "Calendar", exact: true })
          .click();
        await page.waitForURL(playerUrl(origin, "/schedule"));
        await page.getByRole("heading", { name: "Calendar" }).waitFor();
      }
      await context.close();
    }
  }

  const { page, state, context } = await open(browser, origin, 390, {});
  await page.goto(playerUrl(origin, "/games"), {
    waitUntil: "domcontentloaded",
  });
  await page.getByRole("list", { name: "Upcoming games" }).waitFor();
  const skipButton = page.getByRole("button", {
    name: "Skip games",
    exact: true,
  });
  const bounds = await skipButton.boundingBox();
  const slab = await segments(page).boundingBox();
  assert.ok(
    bounds.y >= slab.y + slab.height,
    "Skip games stands under the segments",
  );
  const count = await page.getByText(/^\d+ games?$/).boundingBox();
  assert.ok(
    count.y < bounds.y + bounds.height && bounds.y < count.y + count.height,
    "Skip games stands in the head of the list",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  const wide = await skipButton.boundingBox();
  const views = await segments(page).boundingBox();
  assert.ok(
    wide.y >= views.y + views.height &&
      Math.abs(wide.x + wide.width - (views.x + views.width)) <= 10,
    "Skip games stands under the end of the segments at every width",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await skipButton.click({ trial: true });
  // Team choice lives in the header and My account, not beside the segments.
  assert.equal(await page.getByRole("combobox", { name: "Team" }).count(), 0);
  assert.ok(slab.height >= 48);
  // Each segment's target is the whole of its label.
  const targets = segments(page).getByRole("radio");
  assert.equal(await targets.count(), 5);
  assert.ok(
    await targets.evaluateAll((inputs) =>
      inputs.every(
        (input) => input.closest("label").getBoundingClientRect().height >= 44,
      ),
    ),
  );
  // Views keep one row at large text, turned sideways: each is a complete target once in sight.
  await setTextScale(page, 200);
  await settle(page);
  assert.ok(
    await targets.evaluateAll((inputs) =>
      inputs.every((input) => {
        const label = input.closest("label");
        label.scrollIntoView({ block: "nearest", inline: "nearest" });
        const rect = label.getBoundingClientRect();
        const parent = label.parentElement.getBoundingClientRect();
        return (
          rect.height >= 44 &&
          rect.top >= parent.top &&
          rect.bottom <= parent.bottom &&
          rect.left >= Math.max(0, parent.left) - 1 &&
          rect.right <= Math.min(innerWidth, parent.right) + 1 &&
          label.scrollWidth <= label.clientWidth + 1 &&
          document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          ) === input
        );
      }),
    ),
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    "Only the row turns sideways, never the page",
  );
  await setTextScale(page, null);
  await settle(page);
  const waiting = upcoming(page, "Waitlist, 2nd");
  assert.equal(
    await waiting
      .getByRole("button", { name: "In", exact: true })
      .getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(
    await waiting.getByRole("button", { name: "Out", exact: true }).isEnabled(),
    true,
  );
  // The divider and the dimmed rows beyond it; the cancelled game is badged.
  await page.getByText(/^After /).waitFor();
  await page.getByText("Cancelled").waitFor();
  // The bar at the right marks exactly what waits on my answer: Bears and the
  // moved Fog Hawks, not Wolves.
  const marked = ".player-game[data-bar]";
  const bears = upcoming(page, "Bears");
  const marks = (row) => row.evaluate((el, at) => el.matches(at), marked);
  assert.equal(await marks(bears), true);
  assert.equal(await marks(upcoming(page, "Fog Hawks")), true);
  assert.equal(await marks(upcoming(page, "Wolves")), false);
  assert.equal(await page.locator(marked).count(), 2);
  // Answering an unanswered row.
  const answeredBears = actionDone(page, (a) => a.action === "answer");
  await bears.getByText("Maybe", { exact: true }).click();
  await answeredBears;
  assert.equal(state.actions.at(-1).status, "maybe");
  await page.waitForFunction(
    (at) =>
      ![...document.querySelectorAll(at)].some((el) =>
        el.textContent?.includes("Bears"),
      ),
    marked,
  );
  // A range applies to this team alone, and individual games can be excluded.
  await pickTeam(page, "Ice Owls");
  await page.getByRole("button", { name: "Skip games" }).click();
  const from = page.getByLabel("From", { exact: true });
  const to = page.getByLabel("To", { exact: true });
  await to.fill("2026-12-14");
  await from.fill("2026-12-15");
  assert.ok(await from.evaluate((input) => input.validity.rangeOverflow));
  assert.ok(await to.evaluate((input) => input.validity.rangeUnderflow));
  assert.ok(
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Skip games" })
      .isDisabled(),
  );
  await from.fill("2026-12-11");
  assert.ok(await to.evaluate((input) => input.validity.valid));
  const modal = page.getByRole("dialog");
  assert.equal(await modal.getByRole("checkbox").count(), 3);
  assert.equal(await modal.getByText(/Purple Team/).count(), 0);
  await modal.getByRole("checkbox", { name: /Bears/ }).uncheck();
  await modal.getByRole("button", { name: "Skip 2 games" }).waitFor();
  await page.screenshot({ path: `${output}/skip-range-390.png` });
  await modal.getByRole("button", { name: "Skip 2 games" }).click();
  await modal.getByText(/Ice Owls vs Northshore/).waitFor();
  await modal.getByRole("button", { name: "Cancel" }).click();
  assert.equal(
    state.actions.some((a) => a.action === "skip-games"),
    false,
  );
  await modal.getByRole("button", { name: "Skip 2 games" }).click();
  const skipped = actionDone(page, (a) => a.action === "skip-games");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Skip 2 games" })
    .click();
  await skipped;
  await modal.waitFor({ state: "hidden" });
  const skip = state.actions.find((a) => a.action === "skip-games");
  assert.deepEqual(
    [skip.from, skip.to, skip.teamId, skip.confirmed],
    ["2026-12-11", "2026-12-14", "t1", true],
  );
  assert.deepEqual(skip.gameIds, ["u1", "u3"]);
  assert.deepEqual(
    skip.expected.map((game) => game.published),
    [true, false],
  );
  await pickTeam(page, "All teams");
  await upcoming(page, "Wolves").waitFor();
  // An opponent without a logo is lettered, on the lead and in the rows.
  for (const at of [".player-lead", ".player-game"])
    await page.locator(`${at} .crest:not(.crest--logo)`).first().waitFor();
  await page.getByText("Iceplex, Rink 2").first().waitFor();
  // The rink guide returns to the same list, with focus on the rink it left from.
  await page.getByRole("button", { name: "Skip games" }).waitFor();
  const teamList = page.url();
  const venue = lead(page, "Northshore").getByRole("link", {
    name: "Rink guide, Iceplex, Rink 2",
  });
  const ahead = `${origin}/api/player/games/u1?*`;
  await page.route(ahead, (route) => {
    const game = payload("upcoming", state.now);
    game.game.id = "u1";
    return route.fulfill({ json: { ...game, csrf: "csrf", guildId } });
  });
  await venue.focus();
  await page.keyboard.press("Enter");
  await page
    .getByRole("region", { name: "Plan" })
    .locator(
      '.rinks-plan__view:not([data-old]) [data-pin="r2"]:is([data-lit], [data-ours])',
    )
    .waitFor();
  assert.deepEqual(Object.fromEntries(new URL(page.url()).searchParams), {
    ...Object.fromEntries(new URL(teamList).searchParams),
    side: "rink/iceplex/2",
  });
  assert.equal(
    await page.getByRole("button", { name: /^(Share|Update) room$/ }).count(),
    0,
  );
  await page.goBack();
  await page.waitForURL(teamList);
  await venue.and(page.locator(":focus")).waitFor();
  await page.unroute(ahead);
  // Results: scores, my line, the no-show mark and the season menu.
  await show(page, "Results");
  await result(page, "Fog Hawks").getByText("No-show").waitFor();
  await result(page, "Northshore").getByText("Won").waitFor();
  await result(page, "Northshore").getByText("5–3").waitFor();
  await result(page, "Northshore").getByText("1 goal, 2 assists").waitFor();
  await result(page, "Eagles").getByText("Shutout, 24 saves").waitFor();
  await pickTeam(page, "All teams");
  await result(page, "Wolves").getByText("Lost").waitFor();
  await result(page, "Wolves").getByText("2–4").waitFor();
  await result(page, "Wolves").getByText("No points").waitFor();
  await pickTeam(page, "Ice Owls");
  await result(page, "Wolves").waitFor({ state: "hidden" });
  // The season stands under the segments as a full-size target.
  const slabBox = await segments(page).boundingBox();
  const seasonBox = await season(page).boundingBox();
  assert.ok(seasonBox.height >= 44, `season ${seasonBox.height} high`);
  assert.ok(seasonBox.y >= slabBox.y + slabBox.height);
  await season(page).click();
  const seasonRead = page.waitForResponse((r) => r.url().includes("season=s1"));
  await page.getByRole("menuitem", { name: "Fall 2026" }).click();
  await seasonRead;
  assert.ok(state.gamesRequests.some((q) => q.includes("season=s1")));
  // This is the same list after a reload, browser Back and the named return from a reloaded detail.
  const filtered = new URL(playerUrl(origin, "/games"));
  filtered.searchParams.set("segment", "results");
  filtered.searchParams.set("team", "t1");
  filtered.searchParams.set("season", "s1");
  await page.waitForURL(filtered.toString());
  await page.goBack();
  await page.waitForURL((u) => !u.searchParams.has("season"));
  assert.equal(new URL(page.url()).searchParams.get("team"), "t1");
  assert.equal(new URL(page.url()).searchParams.get("segment"), "results");
  await page.goForward();
  await page.waitForURL(filtered.toString());
  const rowLink = page
    .getByRole("list", { name: "Results" })
    .getByRole("link", { name: "Northshore", exact: true });
  await page.route(`${origin}/api/player/games/r1*`, (route) => {
    const final = payload("final", state.now);
    final.game.id = "r1";
    return route.fulfill({ json: { ...final, csrf: "csrf", guildId } });
  });
  await page.reload();
  const assertFilters = async () => {
    await rowLink.waitFor();
    assert.equal(page.url(), filtered.toString());
    assert.ok(
      await segments(page)
        .getByRole("radio", { name: "Results", exact: true })
        .isChecked(),
    );
    await page.getByRole("banner").getByText("Ice Owls").waitFor();
    assert.match(await season(page).textContent(), /Fall 2026/);
  };
  await assertFilters();
  for (const back of ["browser", "header"]) {
    await rowLink.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Your night" }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("origin"), "games");
    if (back === "browser") await page.goBack();
    else {
      // A reload keeps the way back to the filtered list.
      await page.reload();
      await page.getByRole("heading", { name: "Your night" }).waitFor();
      await backTo(page, "Games").click();
    }
    await assertFilters();
    await rowLink.and(page.locator(":focus")).waitFor();
  }
  // Leaders: numerals, my row, goal and shutout totals, and the expander.
  await show(page, "Leaders");
  await page.getByRole("table").first().waitFor();
  assert.ok(
    (await page
      .getByRole("table")
      .getByRole("img", { name: /^Jersey/ })
      .count()) > 0,
  );
  assert.equal(await page.getByRole("row", { name: /\bYou\b/ }).count(), 1);
  // The figure's own box is empty: its number and its word are placed on the art.
  await page.locator(".stride-leaders__figure b", { hasText: "9" }).waitFor();
  await page.getByText(/2 shutouts/).waitFor();
  await page.getByRole("button", { name: /^All \d+ skaters$/ }).click();
  await page.getByText("Boone").waitFor();
  // My season and Team are on the season page; a row of All games opens the game.
  const all = new URL(page.url());
  for (const view of ["My season", "Team"]) {
    // The season page takes over, so the tab is pressed, not checked.
    await segments(page).getByRole("radio", { name: view }).click();
    await page.waitForURL(/\/apps\/player\/profile/);
    // The same tabs, in the same order, stand on the season's own pages.
    const tabs = page.getByRole("radiogroup", { name: "Season" });
    await tabs.getByRole("radio", { name: "Upcoming" }).waitFor();
    assert.deepEqual((await tabs.innerText()).split("\n"), [
      "Upcoming",
      "My season",
      "Results",
      "Leaders",
      "Team",
    ]);
    await page.goBack();
    await segments(page).waitFor();
  }
  all.searchParams.delete("segment");
  await page.goto(all.href);
  await lead(page, "Northshore")
    .getByRole("link", { name: /Northshore/ })
    .click();
  await page.waitForURL(/\/apps\/player\/games\/u1/);
  await page.getByRole("heading", { name: "Game not found" }).waitFor();
  // The empty page offers its own way back, at every width.
  const backToList = page.getByRole("link", { name: "Back to Upcoming" });
  assert.equal(
    new URL(await backToList.getAttribute("href"), origin).searchParams.get(
      "team",
    ),
    "t1",
  );
  await backToList.click();
  await segments(page).waitFor();
  await page.goto(
    `${playerUrl(origin, "/games")}&segment=results&team=retired&season=s1`,
  );
  await page.waitForURL(`${playerUrl(origin, "/games")}&segment=results`);
  await result(page, "Wolves").getByText("Lost").waitFor();
  await context.close();
}
