import assert from "node:assert/strict";

const choices = (past) => [
  ...(past
    ? []
    : [{ decision: "apply", label: "Use rink schedule", target: null }]),
  { decision: "keep", label: "Keep ours", target: null },
];
const question = (past) => ({
  id: "q1",
  kind: "schedule",
  what: past ? "Time" : "Rink",
  title: past ? "Game time differs" : "Game rink differs",
  note: past
    ? "League says Mon 8:00 pm · Ours Mon 9:00 pm · That time has passed"
    : "Rink schedule says North · Ours Rink 2",
  league: "North",
  ours: "Rink 2",
  seenAt: 500,
  choices: choices(past),
});

/** A changed time, rink or locker room: asked on Home and in the alerts sheet, answered with the seen marker. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, lineupGame } = h;
  const bell = (t) =>
    t.page.getByRole("button", { name: /^Notices(, \d+ new)?$/ });
  // Beside the page at the desktop width, on a sheet below it.
  const notices = (t) =>
    t.page
      .getByRole("dialog", { name: "Notices" })
      .or(t.page.getByRole("region", { name: "Notices" }));
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame({ leagueChanges: [question(false)] })];
    });
    await t.page.goto(`${url("/g1")}&tab=roll`);
    await bell(t).click();
    const card = notices(t).locator(".rally-alerts-sheet__row", {
      hasText: "Rink schedule says",
    });
    await card.waitFor();
    await card.getByText("Rink schedule says North").waitFor();
    await noOverflow(t, "schedule question");
    await shot(t, "schedule-open");
    const sent = await t.written(
      () => card.getByRole("button", { name: "Use rink schedule" }).click(),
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
    const card = notices(t).locator(".rally-alerts-sheet__row", {
      hasText: "League says Mon 8:00 pm",
    });
    await card.getByText(/That time has passed/).waitFor();
    assert.equal(
      await card.getByRole("button", { name: "Use rink schedule" }).count(),
      0,
    );
    await card.getByRole("button", { name: "Keep ours" }).waitFor();
    await noOverflow(t, "schedule question past");
    await shot(t, "schedule-past");
    await t.context.close();
  }
}
