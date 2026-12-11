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
    await page.goto(`${origin}/motion`);
    await page.getByRole("link", { name: "Homepage mockup" }).click();
    assert.equal(new URL(page.url()).pathname, "/motion/homepage");
    await checkPalette();
    assert.equal(await page.locator("main figure.scene").count(), 8);
    const goalie = page.locator("#bench .s-bench-gk");
    const goalieOpacity = () =>
      goalie.evaluate((g) => getComputedStyle(g).opacity);
    await page.getByLabel("Maybe", { exact: true }).check();
    assert.equal(await goalieOpacity(), "0");
    assert.equal(
      await page.locator(".game-response [role=status]").textContent(),
      "Dee replied Maybe. 11 in, no goalie.",
    );
    await page.getByLabel("In", { exact: true }).check();
    assert.equal(await goalieOpacity(), "1");
    await page.goto(`${origin}/motion/homepage#bin`);
    assert.equal(await page.locator("details[open]").getAttribute("id"), "bin");
    assert.equal(await page.locator("#bin .quiet-reminder").isVisible(), true);
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await page.screenshot({
      path: path.join(output, `homepage-mockup-${width}.png`),
    });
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
