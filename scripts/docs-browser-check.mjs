import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

// The guides under /docs: no overflow, no console errors, no request to another
// origin, a pointer on everything clickable, the sheet on a phone, a page-to-page
// navigation that lands, and with reduced motion nothing left running. Every
// scene on the kit plays once in view, or stands still under reduced motion
// and without JavaScript.
const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || path.join(os.tmpdir(), "sharpen-docs");
await fs.mkdir(output, { recursive: true });
const pages = { home: "/docs", kit: "/docs/kit" };
const scenes = ["bench", "board", "locker", "phone", "sharpener"];

const browser = await chromium.launch();
try {
  for (const reduce of [false, true]) {
    for (const width of [390, 820, 1440]) {
      const label = `${reduce ? "reduced" : "motion"} ${width}`;
      const context = await browser.newContext({
        viewport: { width, height: width === 1440 ? 900 : 844 },
        reducedMotion: reduce ? "reduce" : "no-preference",
      });
      const page = await context.newPage();
      // Each scene that starts an animation names itself here.
      await page.addInitScript(() => {
        window.played = new Set();
        document.addEventListener("animationstart", (event) => {
          const scene = event.target.closest?.("[data-scene]");
          if (scene) window.played.add(scene.dataset.scene);
        });
      });
      const problems = [];
      page.on("console", (message) => {
        if (message.type() === "error")
          problems.push(`console: ${message.text()}`);
      });
      page.on("pageerror", (error) => problems.push(`page: ${error.message}`));
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.protocol !== "data:" && url.origin !== new URL(origin).origin)
          problems.push(`request: ${request.url()}`);
      });
      const running = () =>
        page.evaluate(
          () =>
            document.getAnimations().filter((a) => a.playState === "running")
              .length,
        );
      for (const [name, route] of Object.entries(pages)) {
        const where = `${label} ${route}`;
        await page.goto(`${origin}${route}`, { waitUntil: "load" });
        await page.waitForTimeout(reduce ? 300 : 1800);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        );
        assert.ok(overflow <= 0, `${where}: horizontal overflow ${overflow}px`);
        assert.equal(await page.locator('a[href="#"]').count(), 0, where);
        assert.equal(await page.locator("h1").count(), 1, `${where}: one h1`);
        const noPointer = await page.evaluate(() =>
          [...document.querySelectorAll("a[href], button:not(:disabled)")]
            .filter((el) => el.getClientRects().length)
            .filter((el) => getComputedStyle(el).cursor !== "pointer")
            .map((el) => el.outerHTML.slice(0, 80)),
        );
        assert.deepEqual(noPointer, [], `${where}: pointer cursor`);
        // Scroll through so every once-only entrance plays, then shoot the page.
        const height = await page.evaluate(() => document.body.scrollHeight);
        for (let y = 0; y < height; y += 500) {
          await page.evaluate((top) => scrollTo(0, top), y);
          await page.waitForTimeout(reduce ? 30 : 160);
        }
        await page.waitForTimeout(reduce ? 200 : 1600);
        if (reduce) assert.equal(await running(), 0, `${where}: still`);
        const waiting = await page.evaluate(
          () => document.querySelectorAll("[data-once]:not(.done)").length,
        );
        assert.equal(waiting, 0, `${where}: every entrance played`);
        if (name === "kit") {
          const shown = await page.evaluate(() =>
            [...document.querySelectorAll("[data-scene]")]
              .map((el) => el.dataset.scene)
              .sort(),
          );
          assert.deepEqual(shown, scenes, `${where}: every scene shown`);
          const played = await page.evaluate(() => [...window.played].sort());
          assert.deepEqual(
            played,
            reduce ? [] : scenes,
            `${where}: scenes played`,
          );
          const sizes = await page.evaluate(() =>
            [...document.querySelectorAll("[data-scene]")].map(
              (el) => el.getBoundingClientRect().height,
            ),
          );
          for (const height of sizes)
            assert.ok(height > 120, `${where}: a scene ${height}px tall`);
        }
        await page.evaluate(() => scrollTo(0, 0));
        await page.waitForTimeout(300);
        await page.screenshot({
          path: `${output}/${reduce ? "reduced-" : ""}${width}-${name}.png`,
          fullPage: true,
        });
      }

      // The kit's Discord card answers in place.
      await page.locator(".dc [data-answer]").first().click();
      await page.waitForTimeout(700);
      assert.equal(
        await page.locator('.dc [aria-pressed="true"]').count(),
        1,
        `${label}: answer saved`,
      );

      // The sheet holds the guides list on a phone and tablet; the sidebar does from 900 up.
      const open = page.locator("button.open");
      if (width < 900) {
        assert.ok(await open.isVisible(), `${label}: Guides button`);
        await open.click();
        await page.waitForTimeout(500);
        assert.ok(await page.locator("#drawer").evaluate((d) => d.open));
        assert.equal(await open.getAttribute("aria-expanded"), "true");
        await page.screenshot({
          path: `${output}/${reduce ? "reduced-" : ""}${width}-sheet.png`,
        });
        await page.keyboard.press("Escape");
        await page.waitForTimeout(500);
        assert.equal(
          await page.locator("#drawer").evaluate((d) => d.open),
          false,
          `${label}: sheet closes`,
        );
        assert.equal(await open.getAttribute("aria-expanded"), "false");
      } else {
        assert.equal(await open.isVisible(), false, `${label}: no sheet`);
        assert.ok(await page.locator("aside.side").isVisible());
      }

      // A guide link lands on its page.
      await page.goto(`${origin}/docs/kit`, { waitUntil: "load" });
      await page.locator('a[href="/docs"]:visible').first().click();
      await page.waitForURL(`${origin}/docs`);
      await page.waitForTimeout(600);
      assert.equal(
        await page.locator("h1").textContent(),
        "Guides",
        `${label}: navigation`,
      );
      assert.deepEqual(problems, [], `${label}: ${problems.join("; ")}`);
      await context.close();
    }
  }

  // Without JavaScript every scene is its finished frame.
  for (const width of [390, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 1440 ? 900 : 844 },
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    await page.goto(`${origin}/docs/kit`, { waitUntil: "load" });
    for (const scene of scenes)
      assert.ok(
        await page.locator(`[data-scene="${scene}"]`).isVisible(),
        `no script ${width}: ${scene} shown`,
      );
    await page.screenshot({
      path: `${output}/noscript-${width}-kit.png`,
      fullPage: true,
    });
    await context.close();
  }
} finally {
  await browser.close();
}
console.log("docs browser check passed");
