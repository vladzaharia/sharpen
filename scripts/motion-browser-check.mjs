import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || path.join(os.tmpdir(), "sharpen-motion");
await mkdir(output, { recursive: true });
const browser = await chromium.launch();

try {
  for (const width of [390, 820, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: width < 700 ? 844 : 960 },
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
    await page.locator("[data-next]").click();
    assert.equal(await picker.inputValue(), "phone");
    await page.goto(`${origin}/motion/rinkside#sharpener`);
    assert.equal(await page.locator("#sharpener .art-frame").count(), 1);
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
} finally {
  await browser.close();
}
console.log("motion browser check passed");
