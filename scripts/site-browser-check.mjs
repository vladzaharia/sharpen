import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium, firefox, webkit } from "playwright";
import { APP_NAMES, interfaceMarkPath } from "../src/core/app-names.ts";
import {
  checkHomepageMotion,
  checkIceStories,
  checkLocker,
  checkReducedIce,
} from "./motion-browser-check.mjs";
import {
  checkDownloads,
  checkLineup,
  checkPhotos,
  checkPositions,
  checkReplies,
} from "./site-examples.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || path.join(os.tmpdir(), "sharpen-site");
await fs.mkdir(output, { recursive: true });

async function checkHoneDraft(page, reduce) {
  const figure = page.locator("#hone .np-hone");
  await figure.scrollIntoViewIfNeeded();
  if (!reduce) await page.locator("#hone .np-hone.np-running").waitFor();
  assert.equal(
    await figure.locator(".np-h-blue-writing .np-h-strike").count(),
    2,
  );
  assert.equal(await figure.locator(".np-h-red-writing .np-h-redo").count(), 1);
  assert.equal(await figure.locator(".np-h-crossout").count(), 1);
  assert.equal(await figure.locator(".np-h-red-writing .np-letter").count(), 4);
  assert.equal(await figure.locator("[data-hone-player]").count(), 7);
  if (!reduce) {
    const change = await figure.evaluate((art) => {
      const select = (selector) => art.querySelector(selector);
      const animations = art.getAnimations({ subtree: true });
      for (const animation of animations) animation.pause();
      function seek(element, fraction = 1) {
        const { delay, duration } = element
          .getAnimations()[0]
          .effect.getTiming();
        for (const animation of animations)
          animation.currentTime = delay + fraction * duration;
      }

      // The nib must follow the drawn stroke, including the first two
      // cross-outs and the change of ink. Sample the animations directly.
      const tip = select(".marker-grip");
      for (const path of art.querySelectorAll(
        ".np-h-blue-writing path, .np-h-red-writing path",
      )) {
        seek(path, 0.5);
        const ink = path
          .getPointAtLength(path.getTotalLength() / 2)
          .matrixTransform(path.getScreenCTM());
        const nib = tip.getScreenCTM();
        if (
          Math.hypot(ink.x - nib.e, ink.y - nib.f) > 1 ||
          getComputedStyle(path).stroke !== getComputedStyle(tip).color
        )
          throw new Error(`Marker missed ${path.getAttribute("d")}`);
      }

      const crossout = select(".np-h-crossout");
      const paper = select(".np-crush");
      const board = select(".np-h-board");
      const remaining = () =>
        Number.parseFloat(getComputedStyle(crossout).strokeDashoffset);
      seek(select(".np-h-redo"));
      const afterRedo = remaining();
      seek(crossout);
      const afterCrossout = remaining();
      const frame = art.getBoundingClientRect();
      const covered = crossout.getBoundingClientRect();
      const boardHidden = getComputedStyle(board).opacity === "0";
      seek(paper);
      const ball = paper.getBoundingClientRect();
      seek(select(".np-toss"));
      return {
        afterRedo,
        afterCrossout,
        boardHidden,
        scribbled:
          covered.width > frame.width * 0.75 &&
          covered.height > frame.height * 0.75,
        crumpled:
          ball.width < frame.width / 3 &&
          Number(getComputedStyle(select(".np-facets")).opacity) > 0,
        tossed: paper.getBoundingClientRect().left > frame.right,
        draft: getComputedStyle(board).opacity,
      };
    });
    assert.deepEqual(change, {
      afterRedo: 1,
      afterCrossout: 0,
      boardHidden: true,
      scribbled: true,
      crumpled: true,
      tossed: true,
      draft: "1",
    });
  }
  const chart = figure.locator(".np-h-board");
  assert.deepEqual(
    await chart
      .locator("text")
      .filter({ hasText: /^(LW|C|RW)$/ })
      .allTextContents(),
    ["LW", "C", "RW"],
  );
  const poses = await chart.evaluate((art) => {
    const animations = art.getAnimations({ subtree: true });
    function lineup() {
      // Read the visible rows and columns, not the SVG drawing order.
      const rows = new Map();
      for (const player of art.querySelectorAll("[data-hone-player]")) {
        const jersey = player.querySelector(".np-h-sweater");
        const { x, y } = jersey.getBoundingClientRect();
        const at = Math.round(y);
        if (!rows.has(at)) rows.set(at, []);
        rows.get(at).push({ x, name: player.dataset.honePlayer });
      }
      return [...rows]
        .sort(([a], [b]) => a - b)
        .map(([, players]) =>
          players.sort((a, b) => a.x - b.x).map(({ name }) => name),
        );
    }
    if (!animations.length) return [lineup()];
    return [art, art.querySelector(".call-up"), null].map((step) => {
      const time = step?.getAnimations()[0].effect.getComputedTiming().endTime;
      for (const animation of animations) {
        if (step) {
          animation.pause();
          animation.currentTime = time;
        } else animation.finish();
      }
      return lineup();
    });
  });
  assert.equal(poses.length, reduce ? 1 : 3);
  if (!reduce) {
    assert.deepEqual(poses[0], [
      ["Sam", "Kim", "Moe"],
      ["Bo", "Rae", "Tay"],
      ["Lu"],
    ]);
    assert.deepEqual(poses[1], [
      ["Sam", "Kim", "Moe"],
      ["Bo", "Rae", "Lu"],
      ["Tay"],
    ]);
  }
  const first = ["Bo", "Kim", "Moe"];
  assert.deepEqual(poses.at(-1), [first, ["Sam", "Rae", "Lu"], ["Tay"]]);
  assert.deepEqual(
    await page
      .locator(
        '.line-demo :is([data-place="LW"],[data-place="C"],[data-place="RW"]) .rink-name',
      )
      .allTextContents(),
    first,
    "The interactive lineup starts with Hone’s first forward line",
  );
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

async function checkOpening(page, width) {
  const apps = page.getByRole("navigation", { name: "Explore the apps" });
  for (const [id, name] of Object.entries(APP_NAMES)) {
    const link = apps.getByRole("link", { name, exact: true });
    const mark = interfaceMarkPath(id, "snow");
    assert.equal(await link.locator("img").getAttribute("src"), mark);
    const target = await link.getAttribute("href");
    const section = page.getByRole("region", { name, exact: true });
    assert.equal(target, `#${await section.getAttribute("id")}`);
    assert.equal(
      await section
        .getByRole("heading", { level: 2, name, exact: true })
        .count(),
      1,
    );
    assert.equal(
      await section.getByRole("term").count(),
      id === "dashboard" ? 4 : 3,
    );
    if (width >= 390) {
      const box = await link.boundingBox();
      const bottom = await page
        .locator("#app-content")
        .evaluate((node) => node.getBoundingClientRect().bottom);
      assert.ok(
        box && box.y >= 0 && box.y + box.height <= bottom,
        `${width} ${name} visible before scrolling`,
      );
    }
  }
  assert.equal(
    await page.locator('.app-nav a[aria-current="page"]').getAttribute("href"),
    "#mobile-apps",
  );
  const header = page.getByRole("banner");
  assert.equal(await page.getByRole("main").count(), 1);
  assert.equal(await page.getByRole("contentinfo").count(), 1);
  const login = header.getByRole("link", { name: "Sign in" });
  assert.equal(await login.getAttribute("href"), "/signin");
  const button = header.getByRole("link", { name: "Add to Discord" });
  const a = await login.boundingBox(),
    b = await button.boundingBox();
  assert.ok(b.x - a.x - a.width >= (width >= 820 ? 24 : 16));
  assert.ok(a.height >= 44 && a.height === b.height);
  assert.equal(
    await page
      .locator('a.add[href^="https://discord.com/oauth2/authorize"]')
      .count(),
    3,
  );
  assert.equal(await page.locator('a[href="#"]').count(), 0);
  for (const id of [
    "top",
    "week",
    "team-week",
    "mobile-apps",
    "positions",
    "skater",
    "skater-h",
    "bench",
    "net",
    "hone",
    "lineup",
    "start",
    "web",
    "sharpening",
  ]) {
    assert.equal(await page.locator(`#${id}`).count(), 1, id);
  }
  assert.deepEqual(
    await page
      .locator('a[href^="#"]')
      .evaluateAll((links) =>
        links
          .filter((a) => !document.getElementById(a.hash.slice(1)))
          .map((a) => a.hash),
      ),
    [],
  );
  assert.equal(
    await page
      .locator(".clock .nr-seg")
      .evaluate((node) => getComputedStyle(node).fontFeatureSettings),
    '"ss04"',
  );
}

async function checkLinks(page) {
  // A smooth scroll can be within a pixel of the anchor while it still
  // owns the scroller. Don't let the next click interrupt that last frame.
  await page.locator("#app-content").evaluate((scroller) => {
    if (!("onscrollend" in scroller)) return;
    scroller.addEventListener("scroll", () => {
      window.movingToAnchor = true;
    });
    scroller.addEventListener("scrollend", () => {
      window.movingToAnchor = false;
    });
  });
  for (const link of await page
    .locator('#apps a,.app-nav a[href^="#"]')
    .all()) {
    const target = await link.getAttribute("href");
    await link.click();
    await page.locator(`${target}:target`).waitFor();
    assert.equal(new URL(page.url()).origin, new URL(origin).origin);
    await page.waitForFunction((selector) => {
      if (window.movingToAnchor) return false;
      const section = document.querySelector(selector);
      const heading = (
        section.querySelector("h2") ?? section
      ).getBoundingClientRect();
      const scroller = document.getElementById("app-content");
      const content = scroller.getBoundingClientRect();
      const inset =
        Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) +
        Number.parseFloat(getComputedStyle(section).scrollMarginTop);
      const top = section.getBoundingClientRect().top - content.top;
      if (Math.abs(top - inset) > 1) return false;
      if (selector === "#mobile-apps") {
        const count = document
          .querySelector("#top .headcount")
          .getBoundingClientRect();
        if (count.bottom > content.top + 1) return false;
      }
      return (
        heading.top >= content.top - 1 && heading.bottom <= content.bottom + 1
      );
    }, target);
    const chapter = await page.locator(target).getAttribute("data-chapter");
    assert.ok(chapter, target);
    await page
      .locator(`.app-nav a[href="${chapter}"][aria-current="page"]`)
      .waitFor();
  }
  const questions = page.locator("#questions details");
  assert.equal(await questions.count(), 8);
  for (const question of await questions.all()) {
    const summary = question.locator("summary");
    await summary.press("Enter");
    assert.ok(await question.getByRole("link").isVisible());
    await summary.press("Enter");
    assert.ok(await question.getByRole("link").isHidden());
  }
}

const overflow = (page) =>
  page.evaluate(() => {
    const containers = [
      document.documentElement,
      document.querySelector(".app-header"),
      document.getElementById("app-content"),
    ];
    return Math.max(
      ...containers.map((node) => node.scrollWidth - node.clientWidth),
    );
  });

async function capture(page, width, reduce) {
  for (const id of [
    "top",
    "week",
    "stride",
    "team-week",
    "rally",
    "positions",
    "lineup",
    "goalie",
    "grind",
    "front-office",
    "start",
    "ice",
  ]) {
    const section = page.locator(`#${id}`);
    await section.evaluate(async (node) => {
      node.scrollIntoView({ behavior: "instant", block: "start" });
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
      for (const a of node.getAnimations({ subtree: true }))
        if (a.effect.getTiming().iterations !== Infinity) a.finish();
    });
    if (reduce)
      assert.equal(
        await page.evaluate(
          () =>
            document.getAnimations().filter((a) => a.playState === "running")
              .length,
        ),
        0,
        id,
      );
    assert.equal(await overflow(page), 0, id);
    // Playwright's WebKit screenshot inserts a style tag blocked by our CSP.
    if (engine !== webkit)
      await page.screenshot({
        path: path.join(
          output,
          `${reduce ? "reduced-" : ""}${width}-${id}.png`,
        ),
      });
  }
}
const requested = process.env.SHARPEN_BROWSER ?? "chromium";
const engine = [chromium, webkit, firefox].find((e) => e.name() === requested);
assert(engine, `Unknown browser: ${requested}`);
const browser = await engine.launch();

async function checkBundle(page, response) {
  const script = page.locator("script[src][integrity]");
  const src = await script.getAttribute("src");
  const integrity = await script.getAttribute("integrity");
  assert.match(src, /^\/assets\/sharpen-home-[\da-f]{8}\.js$/);
  assert.ok(
    response.headers()["content-security-policy"].includes(`'${integrity}'`),
  );
  const asset = await page.request.get(new URL(src, origin).href, {
    maxRedirects: 0,
  });
  assert.ok(asset.ok());
  assert.equal(
    integrity,
    `sha384-${createHash("sha384")
      .update(await asset.body())
      .digest("base64")}`,
  );
}

async function visit(
  width,
  height,
  { reduce = false, staticPage = false, zoom = false } = {},
) {
  const label = `${width}x${height} ${staticPage ? "static" : zoom ? "200%" : reduce ? "reduced" : "motion"}`;
  const page = await browser.newPage({
    viewport: { width, height },
    javaScriptEnabled: !staticPage,
    reducedMotion: reduce ? "reduce" : "no-preference",
  });
  const problems = [];
  const insets =
    width === 667 && engine === chromium
      ? { left: 47, right: 34, bottom: 21 }
      : null;
  if (insets) {
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setSafeAreaInsetsOverride", { insets });
  }
  const photos = Promise.withResolvers();
  const script = Promise.withResolvers();
  const holdScript = zoom && width === 320;
  const holdPhotos = reduce && !staticPage && !zoom;
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  await page.route(/^https?:/, (route) => {
    const url = new URL(route.request().url());
    if (
      holdScript &&
      url.origin === new URL(origin).origin &&
      url.pathname.endsWith(".js")
    )
      return script.promise.then(() => route.continue());
    if (
      holdPhotos &&
      url.origin === new URL(origin).origin &&
      url.pathname.startsWith("/docs/img/")
    )
      return photos.promise.then(() => route.continue());
    if (url.origin === new URL(origin).origin) return route.continue();
    problems.push(url.href);
    return route.abort("blockedbyclient");
  });
  // Production selects a different clock feature on each visit.
  if (!staticPage)
    await page.addInitScript((recordMotion) => {
      Math.random = () => 0.68;
      if (recordMotion) {
        window.played = [];
        for (const name of ["transitionrun", "animationstart"])
          document.addEventListener(
            name,
            (event) =>
              window.played.push([
                event.target.tagName,
                event.pseudoElement,
                event.propertyName ?? event.animationName,
              ]),
            true,
          );
      }
    }, reduce);
  try {
    const response = await page.goto(`${origin}/`, {
      waitUntil: holdScript
        ? "commit"
        : holdPhotos
          ? "domcontentloaded"
          : "load",
    });
    assert.equal(response.status(), 200);
    if (holdScript) {
      await page.locator("#top .ice-art.done").waitFor();
      await page.locator("#top .answer-control label").first().click();
      assert.equal(await page.locator(".arena-digit").textContent(), "12");
      script.resolve();
      await page.waitForLoadState("load");
      await page
        .locator('#week .answer-control input[value="In"]:checked')
        .waitFor({ state: "attached" });
    }
    if (!zoom) {
      await checkDownloads(page, "player");
      await checkDownloads(page, "gameday");
    }
    if (staticPage) {
      assert.equal(await page.locator(".interactive:visible").count(), 0);
      assert.equal(await page.locator(".stages li:visible").count(), 3);
      assert.equal(await page.locator(".ice-art:visible").count(), 8);
      assert.equal(
        await page.locator(".arena-small").textContent(),
        "10 skaters · 1 goalie",
      );
      assert.equal(
        await page.getByRole("link", { name: "Add to Discord" }).count(),
        3,
      );
      assert.ok(
        await page.getByRole("link", { name: "Answer for a game" }).isVisible(),
      );
      assert.ok(await page.locator(".theatre-rink .still-game").isVisible());
      assert.equal(await overflow(page), 0);
    } else {
      await page.evaluate(() => document.fonts.ready);
      if (zoom) {
        if (insets) {
          const covered = await page
            .locator("#main :is(a,button,summary,h1,h2,label)")
            .evaluateAll(
              (nodes, { left, right }) =>
                nodes
                  .filter((node) => {
                    const rect = node.getBoundingClientRect();
                    return (
                      rect.width > 0 &&
                      (rect.left < left - 0.5 ||
                        rect.right > innerWidth - right + 0.5)
                    );
                  })
                  .map((node) => node.textContent),
              insets,
            );
          assert.deepEqual(covered, []);
        }
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
        });
        assert.equal(await overflow(page), 0);
        await checkDownloads(page, "player");
        await checkDownloads(page, "gameday");
        await checkReplies(page);
        await checkPositions(page);
        await checkLineup(page);
        assert.equal(await overflow(page), 0);
        assert.deepEqual(await page.evaluate(() => window.played), []);
      } else {
        await checkLocker(page, reduce);
        await checkOpening(page, width);
        if (!reduce && width === 390) await checkBundle(page, response);
        const reserved = () =>
          page
            .locator(".screen-frame")
            .evaluateAll((nodes) => nodes.map((node) => node.offsetHeight));
        const before = await reserved();
        if (holdPhotos)
          await page
            .locator("#lineup")
            .evaluate((el) =>
              el.scrollIntoView({ block: "start", behavior: "instant" }),
            );
        photos.resolve();
        await page.waitForLoadState("load");
        await checkLinks(page);
        if (reduce)
          assert.deepEqual(await page.evaluate(() => window.played), []);
        await checkHoneDraft(page, reduce);
        await checkPhotos(page);
        if (holdPhotos)
          assert.deepEqual(
            await reserved(),
            before,
            "late photos shifted the story",
          );
        await checkIceStories(page, reduce);
        await capture(page, width, reduce);
        await checkReducedIce(page, reduce);
        await checkReplies(page);
        await checkPositions(page);
        await checkLineup(page);
        if (reduce)
          assert.deepEqual(await page.evaluate(() => window.played), []);
        await checkNapkinReview(page, reduce);
      }
    }
    assert.deepEqual(problems, []);
  } catch (error) {
    console.error(label, problems.slice(0, 3));
    throw error;
  } finally {
    photos.resolve();
    script.resolve();
    await page.close();
  }
}

try {
  for (const [width, height] of [
    [390, 844],
    [820, 1180],
    [1440, 900],
    [320, 568],
  ]) {
    for (const reduce of [false, true]) await visit(width, height, { reduce });
  }
  for (const [width, height] of [
    [320, 568],
    [820, 1180],
    [667, 375],
  ]) {
    await visit(width, height, { reduce: true, zoom: true });
    await visit(width, height, { reduce: true, staticPage: true });
  }
  await checkHomepageMotion(browser, origin, output);
} finally {
  await browser.close();
}
console.log("site browser check passed");
