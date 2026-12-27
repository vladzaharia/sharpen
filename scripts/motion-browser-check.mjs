import assert from "node:assert/strict";

/** Inspect the committed frame directly. No waiting on playback duration or
 * assuming a fast machine can catch a moving element with a screenshot. */
export async function checkHockeyMotion(page) {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    await page.emulateMedia({ reducedMotion });
    await page.reload();
    await page.locator("[data-match] .sport-detail").waitFor();
    await page.evaluate(() => document.fonts.ready);
    for (const [selector, changed, result] of [
      ["[data-tick]", ".sport-detail", "In 37 min"],
      ["[data-move]", ".sport-reading", "10:30 PM"],
      ["button[data-answer]", ".nr-headcount b", "In 10"],
      ['[data-section="sport"] input[value="out"]', ".answer-control", "Out"],
      [".rink-line button", ".rink-plate", "Reed"],
      ["[data-review]", ".session-reviewed", "4 of 4 reviewed"],
      ["[data-final]", ".sport-ice", "1–0"],
      ["[data-final]", ".nr-seg", "2–0"],
    ]) {
      const observed = await page.evaluate(
        async ({ selector, changed }) => {
          const root = document.querySelector('[data-section="sport"]');
          const action = root.querySelector(selector);
          const target = action.closest("label") || action;
          const rect = () => JSON.stringify(target.getBoundingClientRect());
          action.focus({ preventScroll: true });
          const before = rect();
          action.click();
          await Promise.resolve();
          const after = rect();
          // A final score drops a fact from the card, so the sample's own
          // button under it may rise. The cue must still not move it.
          let stable = action.matches("[data-final]") || after === before;
          const animations = root.getAnimations({ subtree: true });
          for (const animation of animations) {
            animation.pause();
            animation.currentTime = 0;
          }
          const readable = [
            ...root.querySelectorAll(
              "[data-match] :is(.game-hero__top, .sport-reading, .nr-seg, .sport-detail)",
            ),
          ].every((node) => getComputedStyle(node).opacity === "1");
          const animated = animations.some((a) =>
            a.effect.target.closest(changed),
          );
          const movedControl = animations.some((a) =>
            a.effect.target.matches("button, input, label, a"),
          );
          for (const animation of animations) animation.finish();
          stable &&= rect() === after;
          return {
            animated,
            readable,
            count: animations.length,
            stable,
            focused: document.activeElement === action,
            movedControl,
            output: root.textContent,
            selected: root.querySelector(".answer-control :checked").value,
          };
        },
        { selector, changed },
      );
      assert.ok(
        observed.output.includes(result),
        `${selector} missing ${result}`,
      );
      if (result === "Out") assert.equal(observed.selected, "out");
      assert.ok(observed.readable, `${selector} faded the game reading`);
      if (reducedMotion === "no-preference" && selector === ".rink-line button")
        assert.equal(observed.count, 1, "one filled spot gets one cue");
      assert.ok(observed.focused, `${selector} focus lost`);
      assert.ok(observed.stable && !observed.movedControl, `${selector} moved`);
      if (reducedMotion === "reduce")
        assert.equal(observed.count, 0, `${selector} reduced motion`);
      else
        assert.ok(observed.animated, `${selector} did not animate ${changed}`);
    }
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const animated = await page.evaluate(async () => {
    document.querySelector("[data-final]").click();
    await Promise.resolve();
    const score = document.querySelector("[data-match] .nr-seg");
    const animations = score.getAnimations();
    for (const animation of animations) animation.pause();
    return animations.length;
  });
  assert.equal(animated, 1, "one cue on a revised score");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(
    () =>
      !document.querySelector("[data-match]").getAnimations({ subtree: true })
        .length,
  );
  assert.equal(await page.locator("[data-match] .nr-seg").textContent(), "3–0");
}
