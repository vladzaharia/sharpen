import assert from "node:assert/strict";
import { player, SUB_GOALIES } from "../src/review/cast.ts";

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
      [".rink-line button", ".rink-plate", "Cole Reed"],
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

// Exercise the same real invitation on the site and in the Captain’s Guide.
// Seek on the animation clock so this also covers slow devices and CI.
export async function checkGoalieSave(page, reduce) {
  const net = page.locator('[data-scene="net"]');
  const player = net.locator(".sub-goalie use");
  const next = page.locator(".ice-actions [data-next]");
  const pause = page.locator(".ice-actions [data-pause]");
  const replay = page.locator(".ice-actions [data-replay]");
  const center = () =>
    net.evaluate((node) =>
      node.scrollIntoView({ behavior: "instant", block: "center" }),
    );
  const paint = () =>
    page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
  await center();
  await paint();
  const sheet = await player.getAttribute("data-sheet");
  assert.match(sheet, /#save$/);
  assert.equal(await player.getAttribute("href"), null);
  await next.press("Enter");
  assert.equal(await net.getAttribute("data-cover"), "bench");
  assert.equal(await player.getAttribute("href"), sheet);
  assert.equal(await player.isVisible(), false);
  await next.press("Enter");
  assert.equal(await net.getAttribute("data-cover"), "goal");
  await page.waitForFunction(
    () => document.querySelector(".sub-goalie use")?.getBBox().width > 0,
  );
  if (reduce) {
    assert.equal(
      await player.evaluate((el) => getComputedStyle(el).transform),
      "none",
    );
    assert.equal(await player.evaluate((el) => el.getAnimations().length), 0);
  } else {
    await center();
    await paint();
    assert.equal(
      await replay.getAttribute("aria-label"),
      `Replay ${player(SUB_GOALIES, "Gaffney").name}’s save`,
    );
    await replay.press("Enter");
    // A second replay must cancel the first clock and all its callbacks.
    await replay.press("Enter");
    await pause.press("Space");
    await paint();
    const time = () =>
      player.evaluate((el) =>
        el.getAnimations().map((a) => [a.playState, a.currentTime]),
      );
    const held = await time();
    assert.equal(held.length, 1);
    assert.equal(held[0][0], "paused");
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await paint();
    await center();
    await paint();
    assert.deepEqual(await time(), held);
    await pause.press("Space");
    await paint();
    assert.equal((await time())[0][0], "running");
    // Finish both the artwork and the caption, even on a fast replay.
    await net.evaluate((el) => {
      for (const track of el.getAnimations({ subtree: true })) track.finish();
    });
    await paint();
    // Switching the external reference for each pose blanks frames in WebKit.
    assert.equal(await player.getAttribute("href"), sheet);
    const lastPose = await player.evaluate((el) => {
      const last = Number(el.dataset.frames) - 1;
      const columns = Number(el.dataset.columns);
      const box = el.ownerSVGElement.viewBox.baseVal;
      const pos = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      return (
        pos.e === -(last % columns) * box.width &&
        pos.f === -Math.floor(last / columns) * box.height
      );
    });
    assert.ok(lastPose);
    assert.ok(await pause.isDisabled());
  }
  await next.press("Enter");
  assert.equal(await net.getAttribute("data-cover"), "");
  assert.equal(await player.isVisible(), false);
}
