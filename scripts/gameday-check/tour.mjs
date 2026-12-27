import assert from "node:assert/strict";
import { button, chooseTour, offer } from "../tours/harness.mjs";

/** The Captain tour opens only on request and keeps every anchor reachable. */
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
        // This invitation belongs to planning time. The same game can then
        // be opened in Roll call without receiving another prompt.
        startsAt: s.now + 2 * 60 * 60,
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
  await offer(page).waitFor();
  assert.equal(await offer(page).getAttribute("data-anchor"), "gd-who");
  assert.deepEqual(t.server.tours.saved, []);
  await button(offer(page), "Start tour").click();
  await card("Who’s in").waitFor();
  await coach.getByText("1 of 7", { exact: true }).waitFor();
  const first = "Check replies first, then arrivals at roll call.";
  await card("Who’s in").getByText(first, { exact: true }).waitFor();
  await placed("who", "gd-who");
  // Starting or resuming always needs a choice.
  await expectSaved(t, (x) => x.status === "started");
  await page.reload();
  const restart = button(offer(page), "Resume");
  await restart.waitFor();
  assert.equal(
    await restart.evaluate((n) => getComputedStyle(n).cursor),
    "pointer",
  );
  assert.equal(await page.locator(".tour-spot").count(), 0);
  await restart.click();
  await card("Who’s in").waitFor();
  await next();

  // A do step: the person opens the highlighted step.
  await card("Set your lines").waitFor();
  await placed("lineup", "gd-step-lineup");
  await page.locator('[data-tour="gd-step-lineup"]').click();
  await card("Mark arrivals").waitFor();
  await placed("roll", "gd-step-roll");
  // The ways to the game's other pages answer the arrow keys.
  const ways = page.getByRole("navigation", { name: "This game" });
  await ways.getByRole("link", { name: "Roll call" }).focus();
  await page.keyboard.press("ArrowRight");
  await ways
    .getByRole("link", { name: "Wrap-up" })
    .and(page.locator(":focus"))
    .waitFor();
  await page.locator('[data-tour="gd-step-roll"]').click();
  await card("Call or text a player").waitFor();
  // No prompt over roll call. A deliberate replay resumes the current step.
  await expectSaved(t, (x) => x.status === "started" && x.step === 3);
  await page.reload();
  await page.locator('[data-tour="gd-player"]:visible').first().waitFor();
  const picker = await chooseTour(page);
  assert.equal(await coach.count(), 0);
  await button(picker, "Run a game").click();
  await card("Call or text a player").waitFor();
  await coach.getByText("4 of 7", { exact: true }).waitFor();
  await placed("player", "gd-player");
  await next();
  await card("Notices").waitFor();
  await placed("alerts", "gd-alerts");
  await next();
  await card("Finish the game").waitFor();
  await placed("wrap", "gd-step-after");
  await page.locator('[data-tour="gd-step-after"]').click();
  await card("Result").waitFor();
  await coach.getByText("7 of 7", { exact: true }).waitFor();
  await placed("result", "gd-score-fields");
  for (const name of ["Lineup", "Roll call"])
    await ways.getByRole("link", { name }).waitFor();
  await coach.getByRole("button", { name: "Done", exact: true }).click();
  await coach.waitFor({ state: "detached" });
  await page.waitForFunction(() => true);
  assert.ok(
    t.server.tours.saved.some((x) => x.status === "done"),
    "finishing is saved",
  );

  // A completed tour stays available in the switcher, without another offer.
  await page.goto(url());
  await page.locator('.rally-day__first[data-tour="gd-who"]').waitFor();
  const choices = await chooseTour(page);
  assert.equal(await coach.count(), 0);
  await button(choices, "Run a game").click();
  await card("Who’s in").waitFor();
  await coach.getByRole("button", { name: "Close tour" }).click();
  await coach.waitFor({ state: "detached" });

  // During roll call the same overview points at the arrivals count.
  t.server.games[0] = lineupGame({
    startsAt: t.server.now + 30 * 60,
    rollCall: { by: null, at: null },
  });
  await page.reload();
  // Unanswered players still stand first; the arrivals count is on the roll call line.
  await page.locator('.rally-day__first[data-tour="gd-who"]').waitFor();
  await page.getByRole("button", { name: /Roll call\s*0 of 6/ }).waitFor();
  await chooseTour(page, "Run a game");
  await card("Who’s in").getByText(first, { exact: true }).waitFor();
  await coach.getByText("1 of 7", { exact: true }).waitFor();
  await placed("arrivals", "gd-who");
  await button(coach, "Close tour").click();
  await coach.waitFor({ state: "detached" });
  await t.context.close();
}
