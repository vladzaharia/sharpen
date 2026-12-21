import assert from "node:assert/strict";
import { openTeams } from "../account-controls.mjs";
import { fixtureMedia } from "../browser-media.mjs";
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
      if (name === "loading") await page.locator(".player-loading").waitFor();
      else if (name === "failure")
        await page.getByRole("button", { name: /try again|retry/i }).waitFor();
      else if (name === "no-team") {
        await page.getByText("No team on this server.").waitFor();
        await page.getByRole("link", { name: "Open my profile" }).waitFor();
        assert.equal(
          await page.getByRole("group", { name: "Games" }).count(),
          0,
        );
      } else {
        await page.getByRole("group", { name: "Games" }).waitFor();
        if (segment !== "Upcoming")
          await page
            .getByRole("button", { name: segment, exact: true })
            .click();
        await page
          .locator(".player-rows, .player-table, .empty")
          .first()
          .waitFor();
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
        const columns = page.locator(
          ".player-table :is(th,td):not(:first-child)",
        );
        assert.ok((await columns.count()) > 0);
        assert.ok(
          await columns.evaluateAll((nodes) =>
            nodes.every((node) => {
              const range = document.createRange();
              range.selectNodeContents(node);
              const value = range.getBoundingClientRect();
              const cell = node.getBoundingClientRect();
              return (
                value.left >= cell.left + 2 && value.right <= cell.right - 2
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
        await page.getByRole("link", { name: "View calendar" }).click();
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
  await page.locator(".player-rows").waitFor();
  const skipButton = page.getByRole("button", {
    name: "Skip games",
    exact: true,
  });
  const bounds = await skipButton.boundingBox();
  assert.ok(
    bounds.y + bounds.height <=
      (await page.locator(".segmented").boundingBox()).y,
  );
  await skipButton.click({ trial: true });
  // Team choice lives in My account. Season still aligns with the segments on Results.
  const segmentedBox = await page.locator(".segmented").boundingBox();
  assert.equal(await page.getByRole("combobox", { name: "Team" }).count(), 0);
  assert.ok(segmentedBox.height >= 48);
  const segments = page.locator(".segmented .button");
  assert.ok(
    await segments.evaluateAll(
      (buttons) =>
        buttons.length === 3 &&
        buttons.every((button) => button.getBoundingClientRect().height >= 44),
    ),
  );
  // Each alternative remains a complete target when large text wraps the group.
  await setTextScale(page, 200);
  await settle(page);
  assert.ok(
    await segments.evaluateAll((buttons) =>
      buttons.every((button) => {
        const rect = button.getBoundingClientRect();
        const parent = button.parentElement.getBoundingClientRect();
        return (
          rect.height >= 44 &&
          rect.top >= parent.top &&
          rect.bottom <= parent.bottom &&
          rect.left >= 0 &&
          rect.right <= innerWidth &&
          button.scrollWidth <= button.clientWidth + 1
        );
      }),
    ),
  );
  await setTextScale(page, null);
  await settle(page);
  const waiting = page.locator(".player-game", {
    hasText: "2nd on the skater waitlist",
  });
  assert.equal(
    await waiting.getByRole("radio", { name: "In", exact: true }).isChecked(),
    true,
  );
  assert.equal(
    await waiting.getByRole("radio", { name: "Out", exact: true }).isEnabled(),
    true,
  );
  // The divider and the dimmed rows beyond it; the cancelled game is badged.
  await page.getByText(/^After /).waitFor();
  await page.getByText("Cancelled").waitFor();
  // The urgent stripe marks exactly what waits on my answer: Bears and the moved Hawks, not Owls.
  const bears = page.locator(".player-game", { hasText: "Bears" });
  assert.equal(
    await bears.evaluate((el) => el.matches(".player-game--rail")),
    true,
  );
  assert.equal(
    await page
      .locator(".player-game", { hasText: "Hawks" })
      .evaluate((el) => el.matches(".player-game--rail")),
    true,
  );
  assert.equal(
    await page
      .locator(".player-game", { hasText: "Owls" })
      .evaluate((el) => el.matches(".player-game--rail")),
    false,
  );
  assert.equal(await page.locator(".player-game--rail").count(), 2);
  // Answering an unanswered row.
  const answeredBears = actionDone(page, (a) => a.action === "answer");
  await page
    .locator(".player-game", { hasText: "Bears" })
    .getByText("Maybe", { exact: true })
    .click();
  await answeredBears;
  assert.equal(state.actions.at(-1).status, "maybe");
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll(".player-game--rail")].some((el) =>
        el.textContent?.includes("Bears"),
      ),
  );
  // A range applies to this team alone, and individual games can be excluded.
  await openTeams(page);
  await page.getByRole("radio", { name: "Blue Team" }).click();
  await page.getByRole("button", { name: "Skip games" }).click();
  const from = page.getByLabel("From");
  const to = page.getByLabel("To");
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
  await modal.getByText("2 games selected").waitFor();
  await page.screenshot({ path: `${output}/skip-range-390.png` });
  await modal.getByRole("button", { name: "Skip games" }).click();
  await modal.getByText(/Blue Team vs Ice Hogs/).waitFor();
  await modal.getByRole("button", { name: "Cancel" }).click();
  assert.equal(
    state.actions.some((a) => a.action === "skip-games"),
    false,
  );
  await modal.getByRole("button", { name: "Skip games" }).click();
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
  await openTeams(page);
  await page.getByRole("radio", { name: "All teams" }).click();
  await page.locator(".player-game", { hasText: "Wolves" }).waitFor();
  // The listing shows both crests: a logo is plain, the opponent without one is lettered.
  assert.ok((await page.locator(".player-tv img.crest--logo").count()) > 0);
  assert.ok(
    (await page.locator(".player-tv .crest:not(.crest--logo)").count()) > 0,
  );
  await page.getByText("Iceplex Rink 2").first().waitFor();
  // Results: scores, my line, the no-show mark and the season select.
  await page.getByRole("button", { name: "Results", exact: true }).click();
  await page.getByText("No-show").waitFor();
  await page.getByText("Won 5–3").first().waitFor();
  await page.getByText("Lost 2–4").waitFor();
  await page.getByText("1 goal, 2 assists").waitFor();
  await page.getByText("No points").waitFor();
  await page.getByText("Shutout, 24 saves").waitFor();
  await openTeams(page);
  await page.getByRole("radio", { name: "Blue Team" }).click();
  await page.getByText("Lost 2–4").waitFor({ state: "hidden" });
  const selectBox = await page
    .getByRole("combobox", { name: "Season" })
    .boundingBox();
  assert.ok(
    Math.abs(segmentedBox.height - selectBox.height) <= 1,
    `segmented ${segmentedBox.height} against select ${selectBox.height}`,
  );
  await page.getByRole("combobox", { name: "Season" }).click();
  const seasonRead = page.waitForResponse((r) => r.url().includes("season=s1"));
  await page.getByRole("option", { name: "Fall 2026" }).click();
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
  const rowLink = page.locator('a.player-tv[href*="/games/r1?"]');
  await page.route(`${origin}/api/player/games/r1*`, (route) => {
    const result = payload("final", state.now);
    result.game.id = "r1";
    return route.fulfill({ json: { ...result, csrf: "csrf", guildId } });
  });
  await page.reload();
  const assertFilters = async () => {
    await rowLink.waitFor();
    assert.equal(page.url(), filtered.toString());
    assert.equal(
      await page
        .getByRole("button", { name: "Results", exact: true })
        .getAttribute("aria-pressed"),
      "true",
    );
    assert.match(await page.locator(".header-team").textContent(), /Blue Team/);
    assert.match(
      await page.getByRole("combobox", { name: "Season" }).textContent(),
      /Fall 2026/,
    );
  };
  await assertFilters();
  const venue = page.locator('a.rink-place-link[href*="/games/r1?"]');
  await venue.focus();
  await page.keyboard.press("Enter");
  await page.locator('.rg-map-pin[data-place="r2"][data-sheet]').waitFor();
  assert.deepEqual(Object.fromEntries(new URL(page.url()).searchParams), {
    ...Object.fromEntries(filtered.searchParams),
    origin: "games",
    tab: "rink",
    entry: "venue",
  });
  assert.equal(
    await page.getByRole("button", { name: /^(Share|Update) room$/ }).count(),
    0,
  );
  await page.getByRole("link", { name: "Back to Games" }).click();
  await assertFilters();
  await venue.and(page.locator(":focus")).waitFor();
  for (const back of ["browser", "header"]) {
    await rowLink.focus();
    await page.keyboard.press("Enter");
    await page.locator(".pgame").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("origin"), "games");
    if (back === "browser") await page.goBack();
    else {
      await page.reload();
      const link = page.getByRole("link", {
        name: "Back to Games",
        exact: true,
      });
      await link.waitFor();
      assert.equal(
        new URL(await link.getAttribute("href"), origin).href,
        filtered.href,
      );
      await link.click();
    }
    await assertFilters();
    await page.waitForFunction(() =>
      document.activeElement?.matches('a.player-tv[href*="/games/r1?"]'),
    );
  }
  // Leaders: numerals, my row, goal and shutout totals, and the expander.
  await page.getByRole("button", { name: "Leaders", exact: true }).click();
  await page.locator(".player-table").first().waitFor();
  assert.ok((await page.locator(".player-table .jersey-disc").count()) > 0);
  assert.equal(await page.locator(".player-table__me").count(), 1);
  await page.getByText("Sam leads with 9 goals.").waitFor();
  await page.getByRole("columnheader", { name: "SO" }).waitFor();
  await page.getByText("Remy has 2 shutouts.").waitFor();
  await page.getByRole("button", { name: /^All \d+ skaters$/ }).click();
  await page.getByText("Dana Cruz").waitFor();
  // A row opens the game.
  await page.getByRole("button", { name: "Upcoming", exact: true }).click();
  await page.locator(".player-teams").first().click();
  await page.waitForURL(/\/apps\/player\/games\/u1/);
  await page.getByText("This game is no longer available.").waitFor();
  const backToList = page
    .locator(".app-header")
    .getByRole("link", { name: "Back to Games" });
  assert.equal(
    new URL(await backToList.getAttribute("href"), origin).searchParams.get(
      "team",
    ),
    "t1",
  );
  await backToList.click();
  await page.getByRole("button", { name: "Upcoming", exact: true }).waitFor();
  await page.goto(
    `${playerUrl(origin, "/games")}&segment=results&team=retired&season=s1`,
  );
  await page.waitForURL(`${playerUrl(origin, "/games")}&segment=results`);
  await page.getByText("Lost 2–4").waitFor();
  await context.close();
}
