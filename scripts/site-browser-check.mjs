import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { APP_NAMES, appMarkPath } from "../src/core/app-names.ts";
import { checkHomepageMotion } from "./motion-browser-check.mjs";

// The signed-out marketing page at /: no overflow, no console errors, no request
// to another origin, the hero bench full, the Who's in card lit once scrolled to, and with reduced motion the end scene still and lit.
const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || path.join(os.tmpdir(), "sharpen-site");
await fs.mkdir(output, { recursive: true });
const sections = [
  "top",
  "stride",
  "rally",
  "grind",
  "front-office",
  "team-week",
  "week",
  "lineup",
  "start",
];

async function checkHoneDraft(page, reduce) {
  const figure = page.locator("#hone > .np-hone");
  await figure.scrollIntoViewIfNeeded();
  await page.locator("#hone > .np-hone.done").waitFor();
  assert.equal(await figure.locator(".np-h-strike").count(), 3);
  assert.equal(await figure.locator(".np-h-crossout").count(), 1);
  assert.equal(await figure.locator(".np-h-red-writing .np-letter").count(), 5);
  assert.equal(await figure.locator("[data-hone-player]").count(), 7);
  if (!reduce) {
    const ink = await figure.evaluate((art) => {
      const redo = art.querySelector(".np-h-redo");
      const crossout = art.querySelector(".np-h-crossout");
      const atEnd = (stroke) => {
        const time = stroke
          .getAnimations()[0]
          .effect.getComputedTiming().endTime;
        for (const animation of art.getAnimations({ subtree: true })) {
          animation.pause();
          animation.currentTime = time;
        }
        return Number.parseFloat(getComputedStyle(crossout).strokeDashoffset);
      };
      return {
        redRewrite:
          getComputedStyle(redo).stroke ===
          getComputedStyle(art.querySelector(".np-h-red-writing .np-letter"))
            .stroke,
        afterRedo: atEnd(redo),
        afterCrossout: atEnd(crossout),
        paper: getComputedStyle(art.querySelector(".np-h-paper")).opacity,
        draft: getComputedStyle(art.querySelector(".np-h-board")).opacity,
      };
    });
    assert.deepEqual(ink, {
      redRewrite: true,
      afterRedo: 1,
      afterCrossout: 0,
      paper: "1",
      draft: "0",
    });
  }
  const poses = await figure.evaluate((art) => {
    const animations = art.getAnimations({ subtree: true });
    const row = (name) =>
      Math.round(
        art
          .querySelector(`[data-hone-player="${name}"] circle`)
          .getBoundingClientRect().y,
      );
    const lineup = () => [
      row("Bo"),
      row("Sam"),
      row("Lee"),
      row("Moe"),
      row("Kim"),
      row("Rae"),
      row("Tay"),
    ];
    if (!animations.length) return [lineup()];
    return ["np-h-arrive", "np-h-call-up", "np-h-wing-up", "finish"].map(
      (beat) => {
        const motion = animations.find(
          (animation) => animation.animationName === beat,
        );
        for (const animation of animations) {
          if (motion) {
            animation.pause();
            animation.currentTime = motion.effect.getComputedTiming().endTime;
          } else animation.finish();
        }
        return lineup();
      },
    );
  });
  assert.equal(poses.length, reduce ? 1 : 4);
  if (!reduce) {
    const [draft, called, left] = poses;
    assert.ok(draft[2] > draft[5]); // Lee is still in Spare.
    assert.equal(called[2], called[5]);
    assert.equal(called[0], called[5]); // Both left wings are still on the original lines.
    assert.equal(left[0], left[4]);
    assert.equal(left[2], left[5]); // The right wings move on the following beat.
  }
  const [bo, sam, lee, moe, kim, rae, tay] = poses.at(-1);
  assert.ok(kim < rae && rae < tay);
  assert.deepEqual([bo, sam, lee, moe], [kim, rae, kim, rae]);
}

async function checkNapkinReview(page, reduce) {
  await page.goto(`${origin}/motion/hone?take=fold#hone`);
  const review = page.locator(".np-review");
  const stage = review.locator(".np-stage");
  const replay = review.getByRole("button", { name: "Replay" });
  await stage.scrollIntoViewIfNeeded();
  if (!reduce) await page.locator(".np-review.np-running").waitFor();
  assert.ok(await review.getByRole("radio", { name: "Fold" }).isChecked());
  assert.equal(await replay.isDisabled(), reduce);
  const height = (await stage.boundingBox()).height;
  for (const cut of ["pencil", "stack", "hone", "original", "revamp"]) {
    await review.locator(`label:has(input[value="${cut}"])`).click();
    const active = stage.locator(".np-panel:visible");
    assert.equal(await active.count(), 1);
    assert.equal(await active.getAttribute("data-cut"), cut);
    assert.equal(new URL(page.url()).searchParams.get("take"), cut);
    assert.equal((await stage.boundingBox()).height, height);
    const count = await active.evaluate((panel) => {
      const animations = panel.getAnimations({ subtree: true });
      for (const animation of animations) animation.finish();
      return animations.length;
    });
    assert.equal(count > 0, !reduce);
    if (!reduce) {
      await replay.click();
      assert.ok(
        await active.evaluate((panel) =>
          panel
            .getAnimations({ subtree: true })
            .some((animation) => animation.playState === "running"),
        ),
      );
    }
  }
  await page.goBack();
  assert.ok(await review.getByRole("radio", { name: "Original" }).isChecked());
}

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
      if (reduce) {
        // A section link can start and finish its highlight between screenshots.
        await page.addInitScript(() => {
          window.transitions = [];
          document.addEventListener("transitionrun", (event) => {
            window.transitions.push(event.propertyName);
          });
        });
      }
      await page.goto(`${origin}/`, { waitUntil: "load" });
      await page.waitForTimeout(3200);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      assert.ok(overflow <= 0, `${label}: horizontal overflow ${overflow}px`);
      const apps = page.getByRole("navigation", { name: "Explore the apps" });
      for (const [id, name] of Object.entries(APP_NAMES)) {
        const link = apps.getByRole("link", { name, exact: true });
        const mark = link.locator("img");
        assert.equal(await mark.getAttribute("src"), appMarkPath(id));
        const box = await link.boundingBox();
        assert.ok(
          box && box.y >= 0 && box.y + box.height <= page.viewportSize().height,
          `${label}: ${name} in the first screen`,
        );
        const target = await link.getAttribute("href");
        assert.ok(target.startsWith("#"));
        const section = page.getByRole("region", { name, exact: true });
        assert.equal(`#${await section.getAttribute("id")}`, target);
        assert.equal(
          await section
            .getByRole("heading", { level: 2, name, exact: true })
            .count(),
          1,
        );
        assert.equal(await section.getByRole("term").count(), 3);
      }
      assert.equal(
        await page
          .locator('a.add[href^="https://discord.com/oauth2/authorize"]')
          .count(),
        3,
        `${label}: install links`,
      );
      assert.equal(await page.locator('a[href="#"]').count(), 0);
      assert.equal(
        await page.locator('#top [data-scene="bench"].done').count(),
        1,
        `${label}: hero bench played`,
      );
      const running = () =>
        page.evaluate(
          () =>
            document.getAnimations().filter((a) => a.playState === "running")
              .length,
        );
      if (reduce) {
        const end = await page.evaluate(() => {
          const bench = document.querySelector(".benchview");
          const lit = document.querySelector(".sheetlit");
          return {
            done: bench?.classList.contains("done"),
            lit: lit && getComputedStyle(lit).opacity,
            running: document
              .getAnimations()
              .filter((a) => a.playState === "running").length,
          };
        });
        assert.equal(end.done, true, `${label}: end scene done`);
        assert.equal(end.lit, "1", `${label}: end scene lit`);
        assert.equal(end.running, 0, `${label}: end scene still`);
      }
      for (const link of await apps.getByRole("link").all()) {
        const target = await link.getAttribute("href");
        await link.click();
        await page.locator(`section${target}:target`).waitFor();
        assert.equal(new URL(page.url()).origin, new URL(origin).origin);
        await page.waitForFunction((selector) => {
          const heading = document
            .querySelector(`${selector} h2`)
            .getBoundingClientRect();
          return (
            heading.top >=
              document.querySelector(".top").getBoundingClientRect().bottom &&
            heading.bottom <= innerHeight
          );
        }, target);
      }
      for (const id of sections) {
        const section = page.locator(`#${id}`);
        await section.scrollIntoViewIfNeeded();
        if (!reduce) await page.waitForTimeout(1500);
        if (reduce) assert.equal(await running(), 0, `${label}: ${id} still`);
        if (id === "week") {
          const card = section.locator(".stage");
          await card.locator(".sheet").scrollIntoViewIfNeeded();
          await section.locator(".stage.lit").waitFor();
        }
        await section.screenshot({
          path: `${output}/${reduce ? "reduced-" : ""}${width}-${id}.png`,
        });
      }
      if (reduce)
        assert.deepEqual(
          await page.evaluate(() => window.transitions),
          [],
          `${label}: no transitions while navigating sections`,
        );
      const legacyBench = page.locator('#top figure[data-scene="bench"]');
      assert.equal(await legacyBench.locator(".s-bench-pl").count(), 12);
      assert.equal(
        await legacyBench.evaluate(
          (el) => el.hasAttribute("data-once") && !el.classList.contains("run"),
        ),
        true,
      );
      const rinkScenes = page.locator("main figure.rinkside-art");
      await checkHoneDraft(page, reduce);
      assert.deepEqual(
        await rinkScenes.evaluateAll((figures) =>
          figures.map((fig) => fig.dataset.scene),
        ),
        ["sharpener", "phone", "bin", "locker", "faceoff", "net", "board"],
      );
      for (const scene of await rinkScenes.all()) {
        await scene.scrollIntoViewIfNeeded();
        await page.waitForFunction(
          ({ key, state }) =>
            document
              .querySelector(`figure[data-scene="${key}"]`)
              ?.classList.contains(state),
          {
            key: await scene.getAttribute("data-scene"),
            state: reduce ? "done" : "run",
          },
        );
        assert.equal(
          await scene.evaluate(
            (el) => el.getAnimations({ subtree: true }).length > 0,
          ),
          !reduce,
        );
      }
      await checkNapkinReview(page, reduce);
      assert.deepEqual(problems, [], `${label}: ${problems.join("; ")}`);
      await context.close();
    }
  }
  await checkHomepageMotion(browser, origin, output);
} finally {
  await browser.close();
}
console.log("site browser check passed");
