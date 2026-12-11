import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { publicUrl } from "../src/hosts.ts";

// Every guide under /docs: no overflow, no console errors, no request to another
// origin, a pointer on everything clickable, the sheet on a phone, a page-to-page
// navigation that lands, and with reduced motion nothing left running. Every
// scene on the kit plays once in view, or stands still under reduced motion
// and without JavaScript.
const preview = new URL(
  process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794",
);
if (["127.0.0.1", "localhost"].includes(preview.hostname))
  preview.hostname = "sharpen.localhost";
const guideLink = (path) => publicUrl(path, preview.origin);
const guideUrl = (path) => new URL(guideLink(path), preview).href;
const origin = new URL(guideUrl("/docs")).origin;
// Every screen is shot only when SHARPEN_DOCS_SHOTS is set: a full set is about 1,500
// images and triples the run.
const shoot = Boolean(process.env.SHARPEN_DOCS_SHOTS);
const output =
  process.env.SHARPEN_SCREENSHOTS || path.join(os.tmpdir(), "sharpen-docs");
await fs.mkdir(output, { recursive: true });
// Walk every published guide on its own host, as well as the unlisted kit.
const guides = JSON.parse(
  await fs.readFile(
    new URL("../web/generated/docs.json", import.meta.url),
    "utf8",
  ),
);
const routes = [...guides.index, "/docs/kit"];
const pages = Object.fromEntries(
  routes.map((route) => [
    route.replace(/^\/docs\/?/, "").replaceAll("/", "-") || "home",
    route,
  ]),
);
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
        await page.goto(guideUrl(route), { waitUntil: "load" });
        await page.waitForTimeout(reduce ? 300 : shoot ? 1800 : 700);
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
        // The current guide is in view in the sidebar.
        if (width >= 900 && route !== "/docs/kit") {
          const inView = await page.evaluate(() => {
            const side = document.querySelector(".side");
            const on = side.querySelector("a.on");
            if (!on) return false;
            const a = on.getBoundingClientRect();
            const b = side.getBoundingClientRect();
            return (
              a.top >= b.top && a.bottom <= Math.min(b.bottom, innerHeight)
            );
          });
          assert.ok(inView, `${where}: current guide in the sidebar`);
        }
        // Scroll a screen at a time so every once-only entrance plays, and
        // shoot each screen as a reader sees it.
        const height = await page.evaluate(() => document.body.scrollHeight);
        const screen = await page.evaluate(() => innerHeight);
        let shot = 0;
        // Under reduced motion every entrance is already in its final state,
        // so there is nothing to scroll for.
        if (!reduce)
          for (
            let y = 0;
            y < height;
            y += Math.round(screen * (shoot ? 0.8 : 1))
          ) {
            await page.evaluate(
              (top) => scrollTo({ top, behavior: "instant" }),
              y,
            );
            await page.waitForTimeout(shoot ? 450 : 120);
            if (shoot)
              await page.screenshot({
                path: `${output}/${width}-${name}-${++shot}.png`,
              });
          }
        await page.waitForTimeout(reduce ? 200 : 900);
        if (reduce) assert.equal(await running(), 0, `${where}: still`);
        const waiting = await page.evaluate(
          () =>
            [...document.querySelectorAll("[data-once]:not(.done)")].filter(
              (el) => el.getClientRects().length,
            ).length,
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
        if (reduce)
          await page.screenshot({
            path: `${output}/reduced-${width}-${name}.png`,
          });
      }

      // A screenshot opens full size and closes again.
      await page.goto(guideUrl("/docs/kit"), { waitUntil: "load" });
      await page
        .locator(".shot .zoom:visible")
        .first()
        .scrollIntoViewIfNeeded();
      await page.locator(".shot .zoom:visible").first().click();
      await page.waitForTimeout(400);
      assert.ok(
        await page.locator("#lb").evaluate((d) => d.open),
        `${label}: lightbox`,
      );
      const big = await page
        .locator("#lb img")
        .evaluate((img) => img.getBoundingClientRect().width);
      const small = await page
        .locator(".shot .zoom:visible img")
        .first()
        .evaluate((img) => img.getBoundingClientRect().width);
      assert.ok(big >= small, `${label}: full size ${big} >= ${small}`);
      await page.screenshot({
        path: `${output}/${reduce ? "reduced-" : ""}${width}-lightbox.png`,
      });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
      assert.equal(
        await page.locator("#lb").evaluate((d) => d.open),
        false,
        `${label}: lightbox closes`,
      );

      // The kit's Discord card answers in place.
      await page.locator(".dc [data-answer]").first().scrollIntoViewIfNeeded();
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
      await page.goto(guideUrl("/docs/kit"), { waitUntil: "load" });
      await page
        .locator(`a[href="${guideLink("/docs")}"]:visible`)
        .first()
        .click();
      await page.waitForURL(guideUrl("/docs"));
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
    await page.goto(guideUrl("/docs/kit"), { waitUntil: "load" });
    for (const scene of scenes)
      assert.ok(
        await page.locator(`[data-scene="${scene}"]`).isVisible(),
        `no script ${width}: ${scene} shown`,
      );
    await page.screenshot({
      path: `${output}/noscript-${width}-kit.png`,
      fullPage: true,
    });
    if (width === 390) {
      const artwork = () =>
        page.locator("figure[data-scene]").evaluateAll((figures) =>
          Object.fromEntries(
            figures.map((figure) => [
              figure.dataset.scene,
              {
                label: figure.getAttribute("aria-label"),
                art: figure.innerHTML,
              },
            ]),
          ),
        );
      const kit = await artwork();
      await page.goto(new URL(publicUrl("/", preview.origin), preview).href, {
        waitUntil: "load",
      });
      const homepage = await artwork();
      for (const scene of scenes)
        assert.deepEqual(
          kit[scene],
          homepage[scene],
          `guide artwork matches the homepage: ${scene}`,
        );
    }
    await context.close();
  }
} finally {
  await browser.close();
}
console.log("docs browser check passed");
