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
  const { open, shot, noOverflow, url, lineupGame, row } = h;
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
  const small = async (name) =>
    (await row(t, name).locator("small").allTextContents()).join("");
  await row(t, "Jo Park").waitFor();
  assert.match(await small("Jo Park"), /10 minutes late · Note: Parking/);
  assert.match(await small("Sam Ortiz"), /Leaves early · Note: Gone by 7/);
  assert.match(await small("Alex Wu"), /Running late/);
  assert.match(
    await small("Riley Fox"),
    /30 minutes or more late, leaves early/,
  );
  // On time is the default: no word for it.
  assert.doesNotMatch(await small("Kim Lee"), /late|early|Note|on time/i);
  await noOverflow(t, "lineup-notes");
  // A long unbroken note wraps inside its row and stops at two lines.
  const long = row(t, "Alex Wu").locator("small").last();
  const box = await long.evaluate((el) => ({
    lines: Math.round(
      el.getBoundingClientRect().height /
        parseFloat(getComputedStyle(el).lineHeight),
    ),
    inside:
      el.getBoundingClientRect().right <=
      el.closest(".player-row").getBoundingClientRect().right,
  }));
  assert.ok(box.lines <= 2 && box.inside, `note is ${box.lines} lines`);
  // The five filter chips share one line each, and the row never scrolls at rest.
  const chips = await t.page
    .locator(".gd-main .filter-chips .segmented > .button")
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  assert.equal(new Set(chips.map(Math.round)).size, 1, "chips are one height");
  const fit = await t.page
    .locator(".gd-main .filter-chips .segmented")
    .evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(fit <= 1, `chips are ${fit}px too wide`);
  // And at 320.
  await t.page.setViewportSize({ width: 320, height: 700 });
  const narrow = await t.page
    .locator(".gd-main .filter-chips .segmented > .button")
    .evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().height)),
    );
  assert.equal(new Set(narrow).size, 1, "chips are one height at 320");
  await noOverflow(t, "lineup-notes-320");
  await t.page.setViewportSize({ width: t.size[1], height: t.size[2] });
  await shot(t, "lineup-notes");
  // A folded group and a chip list say it too.
  await t.page.getByText(/^Out · 1/).click();
  await t.page.getByText("Note: Away").waitFor();
  await t.page.getByText(/^Out · 1/).click();
  await t.page.getByRole("button", { name: /^Out/ }).click();
  await t.page.getByText("Note: Away").waitFor();
  await t.context.close();
}
