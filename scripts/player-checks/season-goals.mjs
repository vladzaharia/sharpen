import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { mockPlayer, playerUrl, teams } from "./fixture.mjs";

const widths = [390, 820, 1440];
const heights = { 390: 844, 820: 1180, 1440: 900 };
const line = {
  games: 12,
  goals: 8,
  assists: 10,
  points: 18,
  goalieGames: 0,
  saves: 0,
  shotsAgainst: 0,
  goalsAgainst: 0,
  savePct: null,
  shutouts: 0,
  pim: 8,
};
const reliability = { answered: 11, of: 11, noShows: 1, played: 9 };

/** A team's season goals in Stride: the strip on Team and on Me, the ice, and nothing to change. */
export default async ({ browser, origin, output }) => {
  const start = async (width, goals, more, reducedMotion = "reduce") => {
    const context = await browser.newContext({
      viewport: { width, height: heights[width] },
      reducedMotion,
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await fixtureMedia(page);
    await mockPlayer(page, origin, {
      goals,
      meFields: {
        teams: [teams[0]],
        stats: [{ teamId: "t1", teamName: "Blue Team", line, reliability }],
      },
    });
    await page.goto(playerUrl(origin, "/profile") + more);
    return { context, page, errors };
  };
  const strip = (page) => page.locator("a", { hasText: "Season goals" });

  for (const width of widths) {
    const t = await start(width, "three", "&team=t1");
    const { page } = t;
    // My season has the strip, the team's page too, and either opens the ice.
    await strip(page).waitFor();
    await page.screenshot({ path: `${output}/season-goals-me-${width}.png` });
    await strip(page).click();
    await page.getByText("Pucks deep").waitFor();
    assert.equal(await page.locator("button[data-goal]").count(), 3);
    for (const name of ["Add season goal", "Edit"])
      assert.equal(
        await page.getByRole("button", { name, exact: true }).count(),
        0,
      );
    await page.locator('button[data-goal="ga"]').click();
    await page
      .getByRole("region")
      .getByRole("heading", { name: "Games", exact: true })
      .or(
        page
          .getByRole("dialog")
          .getByRole("heading", { name: "Games", exact: true }),
      )
      .first()
      .waitFor();
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    );
    assert.ok(wide <= 0, `season goals at ${width} are ${wide}px too wide`);
    await page.screenshot({ path: `${output}/season-goals-${width}.png` });
    assert.deepEqual(t.errors, []);
    await t.context.close();

    const team = await start(width, "three", "&team=t1&view=team");
    await strip(team.page).waitFor();
    await team.context.close();
  }

  // A team without goals has no strip.
  const none = await start(390, "none", "&team=t1&view=team");
  await none.page.getByText("Boucher").first().waitFor();
  assert.equal(await strip(none.page).count(), 0);
  await none.context.close();

  // The lamp goes on once for a goal that is reached, and not again on the next visit.
  const lit = await start(
    390,
    "reached",
    "&team=t1&view=goals",
    "no-preference",
  );
  const flashes = (page) =>
    page.evaluate(
      () =>
        document
          .querySelector(".parts-goals__lamp")
          ?.getAnimations()
          .filter((one) => one.constructor.name === "Animation").length,
    );
  await lit.page.locator(".parts-goals__lamp").waitFor();
  assert.equal(await flashes(lit.page), 1);
  await lit.page.reload();
  await lit.page.locator(".parts-goals__lamp").waitFor();
  assert.equal(await flashes(lit.page), 0);
  assert.deepEqual(lit.errors, []);
  await lit.context.close();
};
