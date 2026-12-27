import assert from "node:assert/strict";

const players = [
  { name: "Dana Reyes", games: 9, goals: 8, assists: 5, points: 13 },
  { name: "Mo Ito", games: 3, goals: 1, assists: 1, points: 2 },
  { name: "Lee Kovac", games: 7, goals: 0, assists: 3, points: 3 },
];

/** Players to look out for on game day: three rows of published figures, or nothing at all. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, game } = h;
  /** Below the desktop width the pane of today is behind Details. */
  const details = async (page) => {
    if (size[1] < 1100)
      await page.getByRole("button", { name: "Details" }).first().click();
  };
  const heading = "Players to look out for";
  {
    const t = await open(size, (s) => {
      s.games = [game("g1", { watch: players })];
    });
    await t.page.goto(url());
    await details(t.page);
    const panel = t.page
      .locator(".ui-group")
      .filter({ has: t.page.getByRole("heading", { name: heading }) });
    await panel.waitFor();
    assert.deepEqual(
      await panel
        .locator("thead abbr")
        .evaluateAll((all) => all.map((el) => [el.textContent, el.title])),
      [
        ["GP", "Games played"],
        ["G", "Goals"],
        ["A", "Assists"],
        ["PTS", "Points"],
      ],
    );
    const rows = panel.locator("tbody tr");
    assert.equal(await rows.count(), 3);
    assert.deepEqual(
      await rows.evaluateAll((all) =>
        all.map((row) => [...row.cells].map((cell) => cell.textContent.trim())),
      ),
      players.map((p) => [
        p.name,
        `${p.games}`,
        `${p.goals}`,
        `${p.assists}`,
        `${p.points}`,
      ]),
    );
    assert.equal(await panel.locator(".badge, svg, button, a").count(), 0);
    await panel.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await noOverflow(t, "watch");
    await shot(t, "watch-three");
    await t.context.close();
  }
  {
    const t = await open(size, (s) => {
      s.games = [game("g1", { watch: [] })];
    });
    await t.page.goto(url());
    await details(t.page);
    await t.page
      .locator(".rally-day__pane")
      .getByText(/^Puck drop/)
      .first()
      .waitFor();
    assert.equal(await t.page.getByText(heading).count(), 0);
    await noOverflow(t, "watch none");
    await shot(t, "watch-none");
    await t.context.close();
  }
}
