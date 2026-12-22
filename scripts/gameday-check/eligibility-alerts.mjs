import assert from "node:assert/strict";

const dates = Array.from({ length: 15 }, (_, back) => {
  const day = new Date(Date.UTC(2030, 0, 15 - back));
  return day.toISOString().slice(0, 10);
});
const eligibility = {
  lineup: [{ kind: "suspended", personId: "p2", game: 1, of: 2 }],
  belowStart: { count: 5, minimum: 6, source: "USAH 201(a)" },
};
const reviews = [
  { id: "w1", personId: "p3", name: "Max Hill", minimum: 2, openEnded: false },
];

/** The open eligibility and below-start states and a likely suspension, on Home and in the game's Alerts sheet. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, game } = h;
  {
    const t = await open(size, (s) => {
      s.games = [game("g1", { eligibility, reviews, reviewDates: dates })];
    });
    await t.page.goto(url());
    const panel = t.page.locator(".gd-needs");
    await panel.getByText("Suspended player in the lineup").waitFor();
    await panel.getByText("Below the league minimum").waitFor();
    await panel.getByText("Likely suspension").waitFor();
    await panel.getByText("In 5 · need 6 · USAH 201(a)").waitFor();
    await noOverflow(t, "eligibility home");
    await shot(t, "elig-alerts-home");
    // Add suspension asks what Discord asks.
    await panel.getByRole("button", { name: "Add suspension" }).click();
    const sheet = t.page.getByRole("dialog", { name: "Add suspension" });
    await sheet.getByText("Length").waitFor();
    await sheet.getByText("Date").waitFor();
    await shot(t, "elig-alerts-add");
    const added = await t.written(
      () => sheet.getByRole("button", { name: "Add suspension" }).click(),
      (p) => p.action === "susp-review",
    );
    assert.equal(added.decision, "apply");
    assert.equal(added.date, dates[0]);
    assert.equal(added.games, "2");
    await panel.getByText("Suspension added.").waitFor();
    await shot(t, "elig-alerts-added");
    await t.context.close();
  }
  {
    const t = await open(size, (s) => {
      s.games = [
        game("g1", {
          eligibility: { lineup: [], belowStart: null },
          reviews,
          reviewDates: dates,
        }),
      ];
    });
    await t.page.goto(url());
    const panel = t.page.locator(".gd-needs");
    await panel.getByRole("button", { name: "Dismiss" }).click();
    const sheet = t.page.getByRole("dialog", { name: "Dismiss" });
    await shot(t, "elig-alerts-dismiss");
    await sheet.getByRole("button", { name: "Dismiss" }).click();
    // A reason is required first.
    assert.equal(await sheet.count(), 1);
    await sheet.getByRole("combobox", { name: "Reason" }).click();
    await t.page.getByRole("option", { name: "Other" }).click();
    const kept = await t.written(
      () => sheet.getByRole("button", { name: "Dismiss" }).click(),
      (p) => p.action === "susp-review",
    );
    assert.deepEqual([kept.decision, kept.target], ["keep", "other"]);
    await t.page.getByText("Dismissed.").waitFor();
    await t.context.close();
  }
  {
    // On the game, the same needs are in the Alerts sheet with the ways to answer them.
    const t = await open(size, (s) => {
      s.games = [h.lineupGame({ eligibility, reviews, reviewDates: dates })];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await t.page.getByRole("button", { name: /^Notices, 3 new$/ }).click();
    const sheet = t.page.getByRole("dialog", { name: "Alerts" });
    await sheet.getByText("Below the league minimum").waitFor();
    await shot(t, "elig-alerts-sheet");
    await t.context.close();
  }
}
