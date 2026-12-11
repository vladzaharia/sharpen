import assert from "node:assert/strict";

const choices = (past) => [
  ...(past ? [] : [{ decision: "apply", label: "Use rink", target: null }]),
  { decision: "keep", label: "Keep ours", target: null },
];
const question = (past) => ({
  id: "q1",
  kind: "schedule",
  what: "Rink",
  title: "Game rink differs",
  note: past
    ? "Rink schedule says Mon 8:00 pm · Ours Mon 9:00 pm · That time has passed. Only Keep ours is left."
    : "Rink schedule says North · Ours Rink 2",
  league: "North",
  ours: "Rink 2",
  seenAt: 500,
  choices: choices(past),
});

/** A changed time, rink or locker room: asked on Home and in the alerts sheet, answered with the seen marker. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, lineupGame } = h;
  const bell = (t) => t.page.getByRole("button", { name: /^\d+ alerts?$/ });
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame({ leagueChanges: [question(false)] })];
    });
    await t.page.goto(`${url("/g1")}&tab=roll`);
    await bell(t).click();
    const card = t.page
      .getByRole("dialog", { name: "Alerts" })
      .locator(".gd-alert", { hasText: "Game rink differs" });
    await card.waitFor();
    await card.getByText("Rink schedule says North").waitFor();
    await noOverflow(t, "schedule question");
    await shot(t, "schedule-open");
    const sent = await t.written(
      () => card.getByRole("button", { name: "Use rink" }).click(),
      (p) => p.action === "league-decide",
    );
    assert.deepEqual(
      [sent.id, sent.decision, sent.gameId, sent.seenAt],
      ["q1", "apply", "g1", 500],
    );
    await t.context.close();
  }
  {
    // A source time already past: only Keep ours.
    const t = await open(size, (s) => {
      s.games = [lineupGame({ leagueChanges: [question(true)] })];
    });
    await t.page.goto(`${url("/g1")}&tab=roll`);
    await bell(t).click();
    const card = t.page
      .getByRole("dialog", { name: "Alerts" })
      .locator(".gd-alert", { hasText: "Game rink differs" });
    await card.getByText(/That time has passed/).waitFor();
    assert.equal(
      await card.getByRole("button", { name: "Use rink" }).count(),
      0,
    );
    await card.getByRole("button", { name: "Keep ours" }).waitFor();
    await noOverflow(t, "schedule question past");
    await shot(t, "schedule-past");
    await t.context.close();
  }
}
