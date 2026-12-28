import assert from "node:assert/strict";

const said = (personId, status, more = {}) => ({
  personId,
  status,
  timing: "on_time",
  note: "",
  runningLateAt: null,
  runningLateMinutes: null,
  by: null,
  at: 0,
  version: 0,
  ...more,
});

/** The Lineup rows say how each player arrives or leaves and what they wrote; on time says nothing. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, lineupGame } = h;
  const t = await open(size, (s) => {
    s.games = [
      lineupGame({
        answers: [
          said("p1", "in"),
          said("p2", "in", { timing: "early", note: "Gone by 7" }),
          said("p3", "in", {
            timing: "late",
            runningLateMinutes: 10,
            note: "Parking",
          }),
          said("p4", "in", { timing: "late", note: "x".repeat(60) }),
          said("p5", "in", {
            timing: "late_early",
            runningLateMinutes: 45,
          }),
          said("p7", "out", { note: "Away" }),
        ],
      }),
    ];
  });
  await t.page.goto(`${url("/g1")}&tab=lineup`);
  // The players stand beside the ice on a desktop, behind "Details" below it.
  const openPlayers = async () => {
    const chips = t.page.getByRole("group", { name: "Show" });
    const details = t.page.getByRole("button", {
      name: "Details",
      exact: true,
    });
    await chips.or(details).filter({ visible: true }).first().waitFor();
    if (!(await chips.isVisible())) await details.click();
    await chips.waitFor();
    return chips;
  };
  const chips = await openPlayers();
  // A player's row, not the place on the ice that names the same player.
  const row = (name) =>
    t.page
      .getByRole("listitem")
      .and(t.page.locator(".list-row"))
      .filter({ hasText: name })
      .first();
  await row("Dunlop").waitFor();
  const words = async (name) => (await row(name).textContent()) ?? "";
  assert.match(await words("Dunlop"), /Note: Parking.*10 minutes late/);
  assert.match(await words("Dolo"), /Note: Gone by 7.*Leaves early/);
  assert.match(await words("Wu"), /Running late/);
  assert.match(await words("Conway"), /30 minutes or more late, leaves early/);
  // On time is the default: no word for it.
  assert.doesNotMatch(await words("Hollander"), /late|early|Note|on time/i);
  await noOverflow(t, "lineup-notes");
  // A long unbroken note stays inside its row.
  assert.ok(
    await row("Wu").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    "the note stays inside its row",
  );
  // The filter chips are one height, and the row never scrolls at rest.
  const heights = () =>
    chips
      .getByRole("button")
      .evaluateAll((els) =>
        els.map((el) => Math.round(el.getBoundingClientRect().height)),
      );
  assert.equal(new Set(await heights()).size, 1, "chips are one height");
  const fit = await chips.evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(fit <= 1, `chips are ${fit}px too wide`);
  await shot(t, "lineup-notes");
  // Who is out says it too, folded and behind its chip.
  await t.page.getByText("Out 1", { exact: true }).last().click();
  await row("Reilly").getByText("Note: Away").waitFor();
  await chips.getByRole("button", { name: "Out 1", exact: true }).click();
  await row("Reilly").getByText("Note: Away").waitFor();
  // And at 320, as a phone that narrow has it.
  if (size[0] === "phone") {
    await t.page.setViewportSize({ width: 320, height: 700 });
    await openPlayers();
    assert.equal(
      new Set(await heights()).size,
      1,
      "chips are one height at 320",
    );
    await noOverflow(t, "lineup-notes-320");
  }
  await t.context.close();
}
