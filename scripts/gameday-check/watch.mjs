import assert from "node:assert/strict";

const players = [
  { name: "Dana Reyes", games: 9, goals: 8, assists: 5, points: 13 },
  { name: "Mo Ito", games: 3, goals: 1, assists: 1, points: 2 },
  { name: "Lee Kovac", games: 7, goals: 0, assists: 3, points: 3 },
];

/** Players to look out for on a game's Home: three rows of published figures, or nothing at all. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, game } = h;
  {
    const t = await open(size, (s) => {
      s.games = [game("g1", { watch: players })];
    });
    await t.page.goto(url());
    const panel = t.page.locator(".gd-watch");
    await panel.waitFor();
    await t.page
      .getByRole("heading", { name: "Players to look out for", level: 3 })
      .waitFor();
    const rows = panel.locator(".gd-watch-row");
    assert.equal(await rows.count(), 3);
    assert.deepEqual(await rows.locator("span").allTextContents(), [
      "8 goals, 5 assists in 9 games",
      "1 goal, 1 assist in 3 games",
      "3 assists in 7 games",
    ]);
    assert.equal(await panel.locator(".badge, svg, button, a").count(), 0);
    assert.doesNotMatch(await panel.textContent(), /0 goals/);
    await panel.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await noOverflow(t, "watch");
    await shot(t, "watch-three");
  }
  {
    const t = await open(size, (s) => {
      s.games = [game("g1", { watch: [] })];
    });
    await t.page.goto(url());
    await t.page.getByRole("link", { name: "Open roll call" }).waitFor();
    assert.equal(await t.page.getByText("Players to look out for").count(), 0);
    assert.equal(await t.page.locator(".gd-watch").count(), 0);
    await noOverflow(t, "watch none");
    await shot(t, "watch-none");
  }
}
