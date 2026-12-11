import assert from "node:assert/strict";

/** The Captain tour: opens once by itself, every anchor on screen, the card clear of its anchor. */
const expectSaved = async (t, match) => {
  for (let i = 0; i < 50 && !t.server.tours.saved.some(match); i++)
    await new Promise((done) => setTimeout(done, 100));
  assert.ok(t.server.tours.saved.some(match), "progress was not saved");
};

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
      for (const bar of document.querySelectorAll("[data-tour-clear]")) {
        const r = bar.getBoundingClientRect();
        if (
          r.width > 0 &&
          card.left < r.right &&
          r.left < card.right &&
          card.top < r.bottom &&
          r.top < card.bottom
        )
          found.push(`card under ${bar.className}`);
      }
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
  // It opens by itself at step 1; there is no offer card.
  await card("Who’s in").waitFor();
  await coach.getByText("1 of 7", { exact: true }).waitFor();
  await placed("who", "gd-who");
  // Opened once: leaving at step 1 and coming back does not open it by itself again.
  await page.waitForFunction(() => true);
  await expectSaved(t, (x) => x.status === "started");
  await page.reload();
  const restart = page.getByRole("button", { name: "Tour", exact: true });
  await restart.waitFor();
  assert.equal(
    await restart.evaluate((n) => getComputedStyle(n).cursor),
    "pointer",
  );
  await page.waitForTimeout(1500);
  assert.equal(await coach.count(), 0, "it opened by itself a second time");
  await restart.click();
  await card("Who’s in").waitFor();
  await next();

  // A do step: the person opens the highlighted step.
  await card("Build the lineup").waitFor();
  await placed("lineup", "gd-step-lineup");
  await page.locator('[data-tour="gd-step-lineup"]').click();
  await card("Mark arrivals").waitFor();
  await placed("roll", "gd-step-roll");
  await page.locator('[data-tour="gd-step-roll"]').click();
  await card("Player sheet").waitFor();
  // A reload on the game page resumes the tour at its step.
  await page.waitForFunction(() => true);
  await page.reload();
  await card("Player sheet").waitFor();
  await coach.getByText("4 of 7", { exact: true }).waitFor();
  await placed("player", "gd-player");
  await next();
  await card("Alerts").waitFor();
  await placed("alerts", "gd-alerts");
  await next();
  await card("Finish the game").waitFor();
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
  await page.waitForTimeout(1500);
  assert.equal(await coach.count(), 0, "a finished tour opens again");
  await page.getByRole("button", { name: "Tour", exact: true }).click();
  await card("Who’s in").waitFor();
  await coach.getByRole("button", { name: "Close tour" }).click();
  await coach.waitFor({ state: "detached" });
  await t.context.close();
}
