import assert from "node:assert/strict";
import path from "node:path";

export async function checkHomepageMotion(browser, origin, output) {
  for (const width of [390, 820, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: width < 700 ? 844 : 960 },
      colorScheme: width === 820 ? "dark" : "light",
    });
    const page = await context.newPage();
    const problems = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.protocol !== "data:" && url.origin !== new URL(origin).origin)
        problems.push(url.href);
    });
    assert.equal((await page.goto(`${origin}/motion#phone`)).status(), 200);
    const checkPalette = async () => {
      assert.deepEqual(
        await page.evaluate(() => {
          const body = getComputedStyle(document.body);
          return [body.colorScheme, body.backgroundColor, body.color];
        }),
        ["dark", "rgb(15, 22, 28)", "rgb(242, 245, 244)"],
      );
    };
    await checkPalette();
    assert.equal(
      await page
        .locator("#phone .paper-art .art-frame")
        .evaluate((frame) => getComputedStyle(frame).backgroundColor),
      "rgb(31, 38, 46)",
    );
    const picker = page.locator("[data-picker]");
    assert.equal(await picker.inputValue(), "phone");
    const count = width < 700 ? 1 : 2;
    const ready = () =>
      page.waitForFunction(
        (n) =>
          [...document.querySelectorAll(".pair:not([hidden]) .scene")].filter(
            (el) => el.getClientRects().length && el.classList.contains("run"),
          ).length === n,
        count,
      );
    await ready();
    await page.locator("[data-next]").click();
    assert.equal(await picker.inputValue(), "bin");
    await page.goBack();
    await page.waitForFunction(
      () => document.querySelector("[data-picker]").value === "phone",
    );
    assert.equal(await picker.inputValue(), "phone");
    const keys = await picker
      .locator("option")
      .evaluateAll((opts) => opts.map((o) => o.value));
    assert.equal(keys.length, 8);
    for (const key of keys) {
      await picker.selectOption(key);
      await ready();
      if (width < 700) {
        await page.locator('[data-version="sheet"]').click();
        assert.equal(
          await page.locator(`#${key} [data-take="sheet"]`).isVisible(),
          true,
        );
        assert.equal(await picker.inputValue(), key);
        await page.locator('[data-version="rinkside"]').click();
      }
      await page.locator("[data-replay]").click();
      await ready();
      const state = await page
        .locator(`#${key} .scene:visible`)
        .evaluateAll((figures) =>
          figures.map((el) => {
            const animations = el.getAnimations({ subtree: true });
            return {
              moves: animations.some((a) =>
                a.effect
                  .getKeyframes()
                  .some((frame) => frame.transform || frame.scale),
              ),
            };
          }),
        );
      assert.ok(
        state.every((s) => s.moves),
        `${width} ${key} artwork and animation`,
      );
    }
    assert.equal(await page.locator("[data-next]").isDisabled(), true);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await picker.selectOption("bench");
    assert.equal(await page.locator("[data-prev]").isDisabled(), true);
    assert.equal(await page.locator("[data-replay]").isDisabled(), true);
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    if (browser.browserType().name() !== "webkit")
      await page.screenshot({
        path: path.join(output, `motion-review-${width}.png`),
      });
    if (width < 700) await page.locator('[data-version="sheet"]').click();
    await page.locator('#bench [data-take="sheet"] header a').click();
    assert.equal(new URL(page.url()).pathname, "/motion/game-sheet");
    await checkPalette();
    await page.locator("[data-next]").click();
    assert.equal(await picker.inputValue(), "phone");
    await page.goto(`${origin}/motion/rinkside#sharpener`);
    await checkPalette();
    assert.equal(await page.locator("#sharpener .art-frame").count(), 1);
    const current = await page.goto(`${origin}/motion/current#week`);
    assert.equal(current.status(), 200);
    assert.equal(current.headers()["x-robots-tag"], "noindex");
    await page.locator("#week:target").waitFor();
    assert.equal(
      await page.locator(".arena-small").textContent(),
      "10 skaters · 1 goalie",
    );
    await page.locator("#week .answer-control label").first().click();
    assert.equal(await page.locator(".arena-digit").textContent(), "12");
    assert.deepEqual(problems, []);
    await context.close();
  }
  const staticPage = await browser.newPage({
    javaScriptEnabled: false,
    reducedMotion: "reduce",
  });
  await staticPage.goto(`${origin}/motion`);
  assert.equal(await staticPage.locator(".pair:visible").count(), 8);
  assert.equal(await staticPage.locator(".take:visible").count(), 16);
  assert.equal(await staticPage.locator("[data-replay]").isVisible(), false);
  await staticPage.close();
}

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

// Seek animations by their authored delays. Running the real playback code
// keeps the jersey arrivals, the scoreboard and the two answer controls in sync.
export async function checkLocker(page, reduce) {
  const bench = page.locator('#top figure[data-scene="bench"][data-once].done');
  await bench.waitFor();
  assert.equal(await bench.locator(".s-bench-pl").count(), 12);
  assert.equal(await bench.locator(".sweater-slot").count(), 3);
  assert.equal(await page.locator(".replay-hero").isDisabled(), reduce);
  if (!reduce) {
    const answer = page.locator("#top .answer-control").first();
    const top = await answer.evaluate((el) => el.offsetTop);
    const { seats, lift, initial } = await bench.evaluate(async (figure) => {
      // Pause through the player. Its visibility observer can resume tracks
      // paused individually just as the first intersection arrives.
      document.querySelector(".replay-hero").click();
      document.querySelector("#bench [data-pause]").click();
      const motions = figure.getAnimations({ subtree: true });
      await Promise.all(motions.map((a) => a.ready));
      return {
        initial: figure.querySelector(".arena-digit").textContent,
        seats: motions
          .filter((a) => a.animationName === "sit-down")
          .map((a) => a.effect.getTiming().delay)
          .sort((a, b) => a - b),
        lift: motions.some((a) => a.animationName === "locker-lift-rack"),
      };
    });
    assert.equal(initial, "0");
    assert.equal(lift, true);
    assert.equal(seats.length, 11);
    for (const [i, time] of seats.entries()) {
      await bench.evaluate((figure, delay) => {
        for (const a of figure.getAnimations({ subtree: true }))
          a.currentTime = delay + 1;
      }, time);
      // animationstart updates the board independently of the paint loop.
      const arrived = bench.and(page.locator(`[data-arrivals="${i + 1}"]`));
      assert.equal(
        await arrived.locator(".arena-digit").textContent(),
        String(i + 1),
      );
      assert.equal(await answer.evaluate((el) => el.offsetTop), top);
    }
    await bench.evaluate((figure) => {
      for (const a of figure.getAnimations({ subtree: true })) a.finish();
    });
  }
  assert.equal(await bench.locator(".arena-digit").textContent(), "11");
  assert.equal(
    await bench.locator(".arena-small").textContent(),
    "10 skaters · 1 goalie",
  );
}

// The goal must stay in the picture when the window changes size, including
// while the final pose is held. A fully lit lamp can still be off screen.
async function goalInFrame(picture, selector) {
  const framed = await picture.evaluate((el, selector) => {
    const view = el.getBoundingClientRect();
    const lamp = el.querySelector(selector).getBoundingClientRect();
    return (
      lamp.width > 0 &&
      lamp.height > 0 &&
      lamp.left >= view.left &&
      lamp.right <= view.right &&
      lamp.top >= view.top &&
      lamp.bottom <= view.bottom
    );
  }, selector);
  assert.ok(framed, "The goal light is inside the rink");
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
    assert.equal(await replay.getAttribute("aria-label"), "Replay Remy’s save");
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

// A replay builds a new clock at each cut. Hold it in the same browser
// task as the cut so a slow round trip cannot skip the lights or puck drop.
// Keep playState intact so that the visibility check still has to pass.
async function holdRinkReplay(button, picture) {
  await button.evaluate(
    (replay, scene) => {
      const cuts = new MutationObserver(() => {
        if (scene.dataset.stage === "goal") return cuts.disconnect();
        for (const clock of scene.getAnimations({ subtree: true }))
          clock.playbackRate = 0;
      });
      replay.addEventListener(
        "click",
        () => cuts.observe(scene, { attributeFilter: ["data-stage"] }),
        { capture: true, once: true },
      );
    },
    await picture.elementHandle(),
  );
}

export async function checkIceStories(page, reduce) {
  const art = page.locator("figure.ice-art:not([data-scene=bench])");
  assert.deepEqual(
    await art.evaluateAll((figures) => figures.map((el) => el.dataset.scene)),
    ["phone", "bin", "locker", "board", "net", "faceoff", "sharpener"],
  );
  const finish = async (target, held = false) =>
    target.evaluate(async (el, held) => {
      const animations = el
        .getAnimations({ subtree: true })
        .filter(
          (a) =>
            a.playState === "running" &&
            a.effect.getTiming().iterations !== Infinity,
        );
      for (const a of animations) {
        if (held) a.playbackRate = 1; // finish() requires a nonzero rate.
        a.finish();
      }
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
      return animations.length;
    }, held);
  for (const name of [
    "phone",
    "bin",
    "locker",
    "board",
    "zam",
    "net",
    "faceoff",
    "skate",
    "sharpener",
    "setup",
    "rink",
  ]) {
    const section = page.locator(
      name === "setup" ? ".setup-demo" : `.theatre-${name}`,
    );
    const picture = section.locator(
      name === "setup" ? ".setup-route" : ".picture",
    );
    const button = section.locator(".ice-replay");
    await picture.evaluate((el) =>
      el.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    assert.equal(await button.isDisabled(), reduce, name);
    if (reduce) {
      assert.equal(await finish(picture), 0, name);
      if (name === "rink") await goalInFrame(picture, ".still-game > rect");
      continue;
    }
    if (["skate", "rink", "zam", "setup"].includes(name)) {
      await section.locator("[data-started]").waitFor();
    } else {
      await picture.locator("figure.done .scene.run").waitFor();
    }
    // The first setup step can finish before the keyboard event returns.
    // Clear the initial pass, then count every replay target, including
    // completed effects that hold their final frame.
    if (name === "setup")
      await picture.evaluate((el) => {
        for (const a of el.getAnimations({ subtree: true })) a.cancel();
      });
    if (name === "rink") await holdRinkReplay(button, picture);
    await button.press("Enter");
    await picture.evaluate((el) =>
      el.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    // WebKit may restore focus to Replay before the visibility observer
    // resumes a scene. Wait for the actual running track before seeking.
    await page.waitForFunction(
      (el) =>
        el
          .getAnimations({ subtree: true })
          .some(
            (a) =>
              a.playState === "running" &&
              a.effect.getTiming().iterations !== Infinity,
          ),
      await picture.elementHandle(),
    );
    if (name === "rink") {
      for (const stage of ["light", "opening", "game"]) {
        assert.equal(await picture.getAttribute("data-stage"), stage);
        assert.ok((await finish(picture, true)) > 0);
      }
      assert.equal(await picture.getAttribute("data-stage"), "goal");
      await goalInFrame(picture, ".goal-lamp");
      if (page.viewportSize()?.width === 390) {
        const start = page.viewportSize();
        for (const width of [1440, 320, start.width]) {
          await page.setViewportSize({ ...start, width });
          await page.evaluate(
            () =>
              new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(resolve)),
              ),
          );
          await goalInFrame(picture, ".goal-lamp");
          assert.equal(await picture.getAttribute("data-stage"), "goal");
        }
      }
      assert.equal(
        await picture
          .locator(".goal-lamp")
          .evaluate((lamp) => getComputedStyle(lamp).opacity),
        "1",
      );
    } else {
      const count = await finish(picture);
      if (name === "setup") {
        const tracks = await picture
          .locator(".step-number,.puck")
          .evaluateAll((nodes) =>
            nodes.map((node) => node.getAnimations().length),
          );
        assert.deepEqual(tracks, [1, 1, 1, 1, 1]);
      } else assert.ok(count > 0, name);
      if (name === "skate")
        assert.equal(await picture.getAttribute("data-stage"), "crossed");
    }
  }
  if (page.viewportSize()?.width === 390) await checkGoalieSave(page, reduce);
  const lit = await page
    .locator(".sheetlit")
    .evaluate((el) => getComputedStyle(el).opacity);
  assert.equal(lit, "1");
}

export async function checkReducedIce(page, reduce) {
  if (!reduce) {
    await page.locator(".theatre-rink .ice-replay").press("Enter");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page
      .locator(".theatre-rink [data-stage]")
      .waitFor({ state: "detached" });
  }
  assert.ok(await page.locator(".theatre-rink .still-game").isVisible());
  assert.equal(
    await page.evaluate(
      () =>
        document.getAnimations().filter((a) => a.playState === "running")
          .length,
    ),
    0,
  );
  if (!reduce) await page.emulateMedia({ reducedMotion: "no-preference" });
}
