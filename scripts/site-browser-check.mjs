import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { APP_NAMES } from "../src/core/app-names.ts";
import { chromium, firefox, webkit } from "./browsers.mjs";
import { checkHomepageMotion } from "./motion-browser-check.mjs";
import {
  checkGallery,
  checkGoalie,
  checkLineup,
  checkPlan,
  checkPlans,
  checkPositions,
  checkReplies,
  checkRing,
  checkWeek,
} from "./site-examples.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || path.join(os.tmpdir(), "sharpen-site");
await fs.mkdir(output, { recursive: true });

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

// Every address the page has ever had still leads to its part.
const ADDRESSES = {
  top: ["apps", "bench"],
  week: [],
  phone: [],
  bin: [],
  stride: ["mobile-apps"],
  locker: [],
  "team-week": [],
  board: [],
  rally: [],
  positions: ["skater", "skater-h"],
  lineup: ["hone"],
  goalie: ["net"],
  faceoff: [],
  grind: ["sharpening"],
  sharpener: [],
  "front-office": ["web"],
  start: [],
  questions: [],
  ice: [],
};

async function checkOpening(page, width) {
  const apps = page.getByRole("navigation", { name: "The apps" });
  for (const name of Object.values(APP_NAMES)) {
    const link = apps.getByRole("link", { name: new RegExp(`^${name}`) });
    const section = page.getByRole("region", { name, exact: true });
    assert.equal(
      await link.getAttribute("href"),
      `#${await section.getAttribute("id")}`,
    );
    assert.ok(await link.locator(".mark").isVisible());
    assert.equal(
      await section
        .getByRole("heading", { level: 2, name, exact: true })
        .count(),
      1,
    );
  }
  assert.equal(await page.getByRole("main").count(), 1);
  assert.equal(await page.getByRole("contentinfo").count(), 1);
  assert.equal(await page.getByRole("heading", { level: 1 }).count(), 1);
  assert.equal(
    await page
      .getByRole("main")
      .locator('a[href^="https://discord.com/oauth2/authorize"]')
      .count(),
    4,
  );
  assert.equal(await page.locator('a[href="#"]').count(), 0);
  for (const [id, inside] of Object.entries(ADDRESSES)) {
    assert.equal(await page.locator(`[id="${id}"]`).count(), 1, id);
    for (const old of inside)
      assert.equal(await page.locator(`#${id} [id="${old}"]`).count(), 1, old);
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
  // What the bar has no room for stands in the menu, and nothing twice.
  const header = page.getByRole("banner");
  const more = header.getByRole("button", { name: "Menu", exact: true });
  const menu = page.locator("#h-menu");
  const open = await more.isVisible();
  if (open) await more.click();
  for (const [name, to] of [
    ["Guides", "/docs"],
    ["Sign in", "/signin"],
    ["Add to Discord", "https://discord.com/oauth2/authorize"],
  ]) {
    const both = [header, menu].map((place) =>
      place.locator("a:visible").filter({ hasText: name }),
    );
    const counts = await Promise.all(both.map((links) => links.count()));
    assert.equal(counts[0] + counts[1], 1, `${width} ${name}`);
    const link = counts[0] ? both[0] : both[1];
    assert.ok((await link.getAttribute("href")).startsWith(to), name);
    assert.ok((await link.boundingBox()).height >= 44, name);
  }
  if (open) {
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
  }
}

async function checkLinks(page) {
  const links = page.locator(
    '#apps a, #chapters a:visible, .goes[href^="#"], .ways a[href^="#"]',
  );
  for (const link of await links.all()) {
    const target = await link.getAttribute("href");
    await link.click();
    await page.locator(`${target}:target`).waitFor();
    assert.equal(new URL(page.url()).origin, new URL(origin).origin);
    await page.waitForFunction((selector) => {
      const section = document.querySelector(selector);
      const bar = document.querySelector(".h-bar").getBoundingClientRect();
      const heading = section.querySelector("h2").getBoundingClientRect();
      return heading.top >= bar.bottom - 1 && heading.bottom <= innerHeight + 1;
    }, target);
    const chapter = await page.locator(target).getAttribute("data-chapter");
    const lit = page.locator(`#chapters a[href="#${chapter}"]`);
    if (await lit.count())
      await page
        .locator(`#chapters a[href="#${chapter}"][aria-current="true"]`)
        .waitFor({ state: "attached" });
  }
  const questions = page.locator("#questions details");
  assert.equal(await questions.count(), 8);
  for (const question of await questions.all()) {
    const summary = question.locator("summary");
    await summary.press("Enter");
    await question.getByRole("link").waitFor();
    await summary.press("Enter");
    await question.getByRole("link").waitFor({ state: "hidden" });
  }
}

/** On a phone the points of a part open one by one; wide, they all stand. */
async function checkPoints(page, width) {
  const points = page.locator(".points > *");
  assert.equal(await points.count(), 19);
  for (const point of await points.all()) {
    const text = point.locator("p");
    if (width >= 768) assert.ok(await text.isVisible());
    else {
      assert.ok(await text.isHidden());
      await point.locator("summary").press("Enter");
      await text.waitFor();
      await point.locator("summary").press("Enter");
    }
  }
}

async function checkSignal(page) {
  const add = page
    .locator('a[data-needs="signal"]:visible')
    .filter({ hasText: "Add to Discord" })
    .first();
  await page.context().setOffline(true);
  const strip = page.locator(".signal");
  await strip.getByText("No signal.", { exact: true }).waitFor();
  assert.equal(await add.getAttribute("aria-disabled"), "true");
  const before = page.url();
  await add.click({ force: true });
  assert.equal(page.url(), before);
  await strip.getByRole("button", { name: "Try again" }).click();
  await strip.getByText("Still no signal.", { exact: true }).waitFor();
  await page.context().setOffline(false);
  await strip.waitFor({ state: "detached" });
  assert.equal(await add.getAttribute("aria-disabled"), null);
}

/** Scrolls, and waits until the page has heard what is in view. */
const view = (scene, away = false) =>
  scene.evaluate(async (node, away) => {
    if (away) {
      const low = node.getBoundingClientRect().top + scrollY > innerHeight * 2;
      scrollTo({
        top: low ? 0 : document.documentElement.scrollHeight,
        behavior: "instant",
      });
    } else node.scrollIntoView({ behavior: "instant", block: "center" });
    await new Promise((done) =>
      new IntersectionObserver((_, eye) => {
        eye.disconnect();
        requestAnimationFrame(() => requestAnimationFrame(done));
      }).observe(node),
    );
  }, away);

/** Going to a part ends only what stands above it; the rest still plays. */
async function checkArrivals(page) {
  for (const arrive of [
    () => page.goto(`${origin}/#rally`),
    async () => {
      await page.goto(`${origin}/`);
      await page.locator('#apps a[href="#rally"]').click();
    },
  ]) {
    await page.goto("about:blank");
    await arrive();
    await page.locator("#rally:target").waitFor();
    const scene = (name) => page.locator(`[data-scene="${name}"]`);
    await view(scene("bench"));
    assert.equal(await scene("bench").getAttribute("data-moving"), "over");
    for (const name of ["net", "sharpener"]) {
      await view(scene(name));
      await page
        .locator(`[data-scene="${name}"][data-moving="on"]`)
        .waitFor({ state: "attached" });
    }
  }
}

/** A closed viewer is out of sight before it is out of the page, and its step
 * back puts the focus back once more when it lands. */
const viewerGone = (page) =>
  page.waitForFunction(
    () =>
      !document.querySelector("dialog.h-view") &&
      history.scrollRestoration === "auto",
  );

/** A picture that went behind while it was large does not take the focus. */
async function checkViewerFocus(page) {
  await viewerGone(page);
  const box = page.locator('[data-shots="stride"]');
  await box.locator('.h-shot[data-at="0"]').press("Enter");
  const dialog = page.getByRole("dialog", { name: "Stride", exact: true });
  await dialog.locator('.slab button[aria-pressed="false"]').first().click();
  await dialog.getByRole("button", { name: "Close" }).click();
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(() =>
    document.activeElement.matches(
      '[data-shots="stride"] .h-shot[data-at="0"][aria-hidden="false"]',
    ),
  );
}

/** A picture opened while the one before it still steps back stays open, and
 * Back closes it. */
async function checkViewerAgain(page) {
  await viewerGone(page);
  await page.evaluate(async () => {
    const picture = (app) =>
      document.querySelector(`[data-shots="${app}"] .h-shot[data-at="0"]`);
    picture("rally").click();
    const first = document.querySelector("dialog.h-view");
    const closed = new Promise((done) =>
      first.addEventListener("close", done, { once: true }),
    );
    first.querySelector("[data-shut]").click();
    await closed;
    const landed = new Promise((done) =>
      addEventListener("popstate", done, { once: true }),
    );
    picture("grind").click();
    await landed;
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
  });
  const dialog = page.getByRole("dialog", { name: "Grind", exact: true });
  assert.ok(await dialog.isVisible());
  await page.evaluate(() => history.back());
  await dialog.waitFor({ state: "detached" });
  assert.equal(new URL(page.url()).pathname, "/");
}

/** Whoever goes on while a closed picture still steps back keeps the focus. */
async function checkViewerLeft(page) {
  await viewerGone(page);
  const kept = await page.evaluate(async () => {
    const picture = (app) =>
      document.querySelector(`[data-shots="${app}"] .h-shot[data-at="0"]`);
    picture("rally").click();
    const dialog = document.querySelector("dialog.h-view");
    const landed = new Promise((done) =>
      addEventListener("popstate", done, { once: true }),
    );
    dialog.addEventListener("close", () => picture("grind").focus(), {
      once: true,
    });
    dialog.querySelector("[data-shut]").click();
    await landed;
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
    return document.activeElement === picture("grind");
  });
  assert.ok(kept, "a closed picture took the focus back");
}

/** Each scene plays when it comes into view, stops and goes on, and ends on
 * the frame that stands without motion. */
async function checkScenes(page, toTheEnd) {
  const scenes = page.locator("[data-scene]");
  assert.equal(await scenes.count(), 12);
  for (const scene of await scenes.all()) {
    const name = await scene.getAttribute("data-scene");
    const row = page.locator(`[data-scene="${name}"] .moves`);
    await view(scene);
    const state = (value) =>
      page
        .locator(`[data-scene="${name}"][data-moving="${value}"]`)
        .waitFor({ state: "attached" });
    const again = row.locator(".moves__again");
    if (await again.isVisible()) await again.click();
    await state("on");
    await row.getByRole("button", { name: /^Pause/ }).click();
    await state("held");
    // A pause that was pressed stays, away and back.
    await view(scene, true);
    await view(scene);
    assert.equal(await scene.getAttribute("data-moving"), "held", name);
    await row.getByRole("button", { name: /^Play/ }).click();
    await state("on");
    // One that only left the view goes on by itself.
    await view(scene, true);
    await state("held");
    await view(scene);
    await state("on");
    if (toTheEnd) await state("over");
  }
}

const overflow = (page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

async function capture(page, width, reduce) {
  for (const id of Object.keys(ADDRESSES)) {
    const section = page.locator(`[id="${id}"]`);
    await section.evaluate(async (node) => {
      node.scrollIntoView({ behavior: "instant", block: "start" });
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
    });
    if (reduce)
      assert.equal(
        await page.evaluate(
          () =>
            document
              .getAnimations()
              .filter(
                (a) =>
                  a.playState === "running" &&
                  a.effect.getComputedTiming().duration > 200,
              ).length,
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

async function demos(page) {
  await checkReplies(page);
  await checkWeek(page);
  await checkPlan(page);
  await checkPlans(page);
  await checkGallery(page);
  await checkViewerFocus(page);
  await checkViewerAgain(page);
  await checkViewerLeft(page);
  await checkPositions(page);
  await checkLineup(page);
  await checkGoalie(page);
  await checkRing(page);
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
      url.pathname.startsWith("/home/")
    )
      return photos.promise.then(() => route.continue());
    if (url.origin === new URL(origin).origin) return route.continue();
    problems.push(url.href);
    return route.abort("blockedbyclient");
  });
  if (!staticPage)
    await page.addInitScript((recordMotion) => {
      // What moves without a press is a jump.
      if (PerformanceObserver.supportedEntryTypes.includes("layout-shift")) {
        window.shifted = 0;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries())
            if (!entry.hadRecentInput) window.shifted += entry.value;
        }).observe({ type: "layout-shift", buffered: true });
      }
      if (!recordMotion) return;
      // Without motion a tone may still fade; nothing moves or takes time.
      const moves = (animation) =>
        animation.effect.getComputedTiming().duration > 200 ||
        !/^(?:color|opacity|fill|stroke|[a-z-]+-color|outline.*|box-shadow|visibility)$/.test(
          animation.transitionProperty ?? "opacity",
        );
      window.played = [];
      for (const name of ["transitionrun", "animationstart"])
        document.addEventListener(
          name,
          (event) => {
            for (const animation of event.target.getAnimations())
              if (moves(animation))
                window.played.push([
                  event.target.tagName,
                  event.target.className,
                  event.propertyName ?? event.animationName,
                ]);
          },
          true,
        );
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
      // The page stands before its script is there.
      assert.ok(await page.getByRole("heading", { level: 1 }).isVisible());
      script.resolve();
      await page.waitForLoadState("load");
    }
    if (staticPage) {
      assert.equal(
        await page.locator(".demo:visible, .moves:visible").count(),
        0,
      );
      assert.equal(await page.locator(".h-pic:visible").count(), 11);
      assert.equal(await page.locator(".points > *:visible").count(), 19);
      assert.equal(await page.locator("#count .vh").textContent(), "10");
      assert.equal(await page.locator("#start li:visible").count(), 4);
      assert.ok(
        await page.getByRole("link", { name: "Answer for a game" }).isVisible(),
      );
      assert.ok(await page.locator("#questions details").first().isVisible());
      assert.equal(await overflow(page), 0);
      // The way in is there however large the text is.
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      const signIn = (place) =>
        place.getByRole("link", { name: "Sign in", exact: true });
      if (!(await signIn(page.getByRole("banner")).isVisible())) {
        await page.getByRole("button", { name: "Menu", exact: true }).click();
        await signIn(page.locator("#h-menu")).waitFor();
      }
    } else {
      await page.evaluate(() => document.fonts.ready);
      if (zoom) {
        if (insets) {
          const covered = await page
            .locator("#main :is(a,button,summary,h1,h2,label):visible")
            .evaluateAll(
              (nodes, { left, right }) =>
                nodes
                  .filter((node) => {
                    // The pictures beside the one in front are only looks.
                    if (node.closest('[aria-hidden="true"]')) return false;
                    // A row painted from edge to edge has its words inside.
                    const inside = (part) =>
                      part.children.length > 0 &&
                      part.getBoundingClientRect().width === innerWidth
                        ? [...part.children].flatMap(inside)
                        : [part];
                    const parts = inside(node);
                    return parts.some((part) => {
                      const rect = part.getBoundingClientRect();
                      return (
                        rect.width > 0 &&
                        (rect.left < left - 0.5 ||
                          rect.right > innerWidth - right + 0.5)
                      );
                    });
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
        await demos(page);
        assert.equal(await overflow(page), 0);
        assert.deepEqual(await page.evaluate(() => window.played), []);
      } else {
        await checkOpening(page, width);
        if (!reduce && width === 390) await checkBundle(page, response);
        const reserved = () =>
          page
            .locator("[data-shots] img, .h-shot")
            .evaluateAll((nodes) => nodes.map((node) => node.offsetHeight));
        const before = await reserved();
        photos.resolve();
        await page.waitForLoadState("load");
        await checkPoints(page, width);
        if (!reduce) await checkScenes(page, width === 1440);
        await checkLinks(page);
        await capture(page, width, reduce);
        await demos(page);
        if (holdPhotos)
          assert.deepEqual(
            await reserved(),
            before,
            "late pictures shifted the page",
          );
        await checkSignal(page);
        assert.equal(await overflow(page), 0);
        if (reduce)
          assert.deepEqual(await page.evaluate(() => window.played), []);
        assert.ok((await page.evaluate(() => window.shifted ?? 0)) < 0.02);
        await checkNapkinReview(page, reduce);
        if (!reduce) await checkArrivals(page);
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
