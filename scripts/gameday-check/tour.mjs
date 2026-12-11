import assert from "node:assert/strict";

/** The Captain tour: offered once, every anchor on screen, the card clear of its anchor. */
export async function run(h, size) {
  const { open, shot, url, lineupGame } = h;
  const t = await open(size, (s) => {
    s.games = [
      lineupGame({
        post: {
          failed: true,
          reason: "Discord denied access to the channel.",
          retryable: true,
        },
      }),
    ];
    s.tours = { progress: {}, available: ["gameday-captain"], saved: [] };
  });
  const { page } = t;
  await page.emulateMedia({ reducedMotion: "reduce" });
  const coach = page.locator(".coach");
  const card = (title) => page.getByRole("dialog", { name: title }).and(coach);
  const next = () =>
    coach.getByRole("button", { name: "Next", exact: true }).click();
  // The card sits inside the viewport and never covers its anchor; the page is never wider.
  async function placed(label, anchor) {
    await page.evaluate(async () => {
      const frame = () => new Promise((done) => requestAnimationFrame(done));
      for (let i = 0; i < 20; i++) await frame();
    });
    const problems = await page.evaluate((anchor) => {
      const card = document.querySelector(".coach")?.getBoundingClientRect();
      const target = document
        .querySelector(`[data-tour="${anchor}"]`)
        ?.getBoundingClientRect();
      if (!card || !target) return ["card or anchor missing"];
      const found = [];
      if (document.documentElement.scrollWidth > innerWidth)
        found.push("page wider than the viewport");
      if (card.left < 0 || card.right > innerWidth)
        found.push("card wider than the viewport");
      if (card.top < 0 || card.bottom > innerHeight)
        found.push("card off screen");
      const seen = {
        left: Math.max(target.left, 0),
        right: Math.min(target.right, innerWidth),
        top: Math.max(target.top, 0),
        bottom: Math.min(target.bottom, innerHeight),
      };
      if (
        card.left < seen.right &&
        seen.left < card.right &&
        card.top < seen.bottom &&
        seen.top < card.bottom
      )
        found.push("card covers its anchor");
      return found;
    }, anchor);
    assert.deepEqual(problems, [], `${label} ${size[0]}`);
    await shot(t, `tour-${label}`);
  }

  await page.goto(url());
  // Offered once, on the first visit.
  await page.getByRole("dialog", { name: "Take the Game day tour?" }).waitFor();
  await shot(t, "tour-offer");
  await page.getByRole("button", { name: "Start", exact: true }).click();

  await card("Who’s in").waitFor();
  await coach.getByText("1 of 7", { exact: true }).waitFor();
  await placed("who", "gd-who");
  await next();

  // A do step: the person opens the highlighted step.
  await card("Lineup").waitFor();
  await placed("lineup", "gd-step-lineup");
  await page.locator('[data-tour="gd-step-lineup"]').click();
  await card("Roll call").waitFor();
  await placed("roll", "gd-step-roll");
  await page.locator('[data-tour="gd-step-roll"]').click();
  await card("Player sheet").waitFor();
  await placed("player", "gd-player");
  await next();
  await card("Alerts").waitFor();
  await placed("alerts", "gd-alerts");
  await next();
  await card("Wrap-up").waitFor();
  await placed("wrap", "gd-step-after");
  await page.locator('[data-tour="gd-step-after"]').click();
  await card("Result").waitFor();
  await coach.getByText("7 of 7", { exact: true }).waitFor();
  await placed("result", "gd-result");
  await coach.getByRole("button", { name: "Done", exact: true }).click();
  await coach.waitFor({ state: "detached" });
  await page.waitForFunction(() => true);
  assert.ok(
    t.server.tours.saved.some((x) => x.status === "done"),
    "finishing is saved",
  );

  // It starts again from the one control in the header, and can be left at any step.
  await page.goto(url());
  await page.getByRole("button", { name: "Tour", exact: true }).waitFor();
  assert.equal(
    await page.getByRole("dialog", { name: "Take the Game day tour?" }).count(),
    0,
    "a finished tour is not offered again",
  );
  await page.getByRole("button", { name: "Tour", exact: true }).click();
  await card("Who’s in").waitFor();
  await coach.getByRole("button", { name: "Close tour" }).click();
  await coach.waitFor({ state: "detached" });
  await t.context.close();
}
