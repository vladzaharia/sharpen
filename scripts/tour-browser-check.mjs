import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {
  assertToastClear,
  fixtureMedia,
  serverIcon,
} from "./browser-media.mjs";
import { chromium } from "./browsers.mjs";
import { administrator, staffProfile } from "./staff-fixture.mjs";

// Runs the internal demo tour from Hollows to Requests: a missing anchor, Back, a do step that
// opens a dialog, a step inside that dialog, a dialog opened mid-tour, a toast while the card
// shows, Next onto another page, a reload that resumes there, Esc or Done, and focus in and out.
const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-tour";
const fixture = JSON.parse(
  await fs.readFile(
    new URL("../test/fixtures/dashboard.json", import.meta.url),
    "utf8",
  ),
);
fixture.panels ??= [];
fixture.equipment ??= {
  id: "fixture-pool",
  epoch: 0,
  members: ["100000000000000009"],
  shared: false,
  exclusive: false,
};
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  for (const [name, width, height] of [
    ["phone", 390, 844],
    ["tablet", 820, 1180],
    ["desktop", 1440, 900],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      reducedMotion: "reduce",
      hasTouch: width <= 850,
    });
    await context.addInitScript(() =>
      localStorage.setItem("sharpen-tour-demo", "1"),
    );
    const page = await context.newPage();
    await fixtureMedia(page);
    page.on("pageerror", (error) => failures.push(error.message));
    const tours = [];
    let stored = {};
    const writeWaiters = [];
    // Resolves with the tour write the trigger causes, once the route handler has recorded it.
    const written = async (trigger) => {
      const landed = new Promise((resolve) => writeWaiters.push(resolve));
      await trigger();
      return landed;
    };
    await page.route(`${origin}/api/**`, (route) =>
      route.fulfill({ status: 503, json: { error: "Offline." } }),
    );
    await page.route(`${origin}/api/servers`, (route) =>
      route.fulfill({
        json: {
          servers: [
            { id: "100000000000000002", name: "North Shore", ...administrator },
            {
              id: "100000000000000009",
              name: "Harbor Hockey",
              ...administrator,
              icon: serverIcon,
            },
          ],
        },
      }),
    );
    await page.route(`${origin}/api/dashboard**`, (route) =>
      route.fulfill({ json: fixture }),
    );
    await page.route(`${origin}/api/action**`, (route) =>
      route.fulfill({ json: { saved: true } }),
    );
    await page.route(`${origin}/api/profile?*`, (route) =>
      staffProfile(route, fixture.enabledModules),
    );
    await page.route(`${origin}/api/tours**`, async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({
          json: { progress: stored, available: [], csrf: "csrf" },
        });
      const payload = route.request().postDataJSON();
      tours.push(payload);
      stored = {
        [payload.tour]: {
          status: payload.status,
          step: payload.step,
          version: payload.version,
          updatedAt: 1,
        },
      };
      for (const resolve of writeWaiters.splice(0)) resolve(payload);
      await route.fulfill({
        json: {
          tour: payload.tour,
          progress: { ...payload, updatedAt: 1 },
        },
      });
    });

    const coach = page.locator(".coach");
    const card = (title) =>
      page.getByRole("dialog", { name: title }).and(coach);
    async function shot(label) {
      await page.screenshot({ path: `${output}/tour-${label}-${name}.png` });
    }
    // The card sits inside the viewport, above the toast lane, off its anchor; no motion.
    async function placed(label, anchor) {
      // Wait until the card and its anchor hold still across two animation frames (bounded).
      await page.evaluate(async (anchor) => {
        const rects = () =>
          [
            document.querySelector(".coach"),
            document.querySelector(`[data-tour="${anchor}"]`),
          ]
            .map((node) => {
              const r = node?.getBoundingClientRect();
              return r ? [r.left, r.top, r.width, r.height].join() : "none";
            })
            .join("|");
        const frame = () => new Promise((done) => requestAnimationFrame(done));
        let last = rects();
        for (let i = 0; i < 120; i++) {
          await frame();
          const now = rects();
          if (now === last) return;
          last = now;
        }
      }, anchor);
      const problems = await page.evaluate((anchor) => {
        const card = document.querySelector(".coach")?.getBoundingClientRect();
        const target = document
          .querySelector(`[data-tour="${anchor}"]`)
          ?.getBoundingClientRect();
        if (!card || !target) return ["card or anchor missing"];
        // The toast lane's height, measured, as the layer may sit inside a dialog.
        const probe = document.createElement("div");
        probe.style.blockSize = "var(--toast-size)";
        document.body.append(probe);
        const lane = probe.getBoundingClientRect().height;
        probe.remove();
        const found = [];
        if (document.documentElement.scrollWidth > innerWidth)
          found.push("page wider than the viewport");
        if (card.left < 0 || card.right > innerWidth)
          found.push("card wider than the viewport");
        if (card.top < 0 || card.bottom > innerHeight - lane + 0.5)
          found.push("card in the toast lane or off screen");
        const seen = {
          left: Math.max(target.left, 0),
          right: Math.min(target.right, innerWidth),
          top: Math.max(target.top, 0),
          bottom: Math.min(target.bottom, innerHeight - lane),
        };
        if (
          card.left < seen.right &&
          seen.left < card.right &&
          card.top < seen.bottom &&
          seen.top < card.bottom
        )
          found.push("card covers its anchor");
        for (const node of document.querySelectorAll(".coach, .tour-spot")) {
          const style = getComputedStyle(node);
          if (
            style.animationName !== "none" ||
            style.transitionDuration !== "0s"
          )
            found.push(`${node.className} moves under reduced motion`);
        }
        return found;
      }, anchor);
      if (problems.length) await shot(`failed-${label}`);
      assert.deepEqual(problems, [], `${name} ${label}`);
    }
    const statuses = () =>
      tours.map((write) => `${write.status} ${write.step}`);
    await page.goto(`${origin}/hollows`);
    const started = await written(() =>
      coach.getByRole("button", { name: "Start tour" }).click(),
    );
    assert.deepEqual(
      [started.tour, started.status, started.step, started.version],
      ["demo", "started", 0, 1],
    );
    await card("Ring life").waitFor();
    // Focus moves in an effect after the card shows: wait for it.
    await page.waitForFunction(
      () => document.activeElement?.textContent === "Ring life",
    );
    assert.equal(await coach.getAttribute("aria-modal"), "false");
    await placed("rings", "hollows-ring");
    await shot("rings");

    // Step 2's anchor only exists without rings: it is passed over and left out of the count.
    await coach.getByRole("button", { name: "Next", exact: true }).click();
    await card("Set availability").waitFor();
    await coach.getByText("2 of 5", { exact: true }).waitFor();
    await placed("availability", "hollows-availability");
    await shot("availability");

    // Back passes over the missing step too.
    await coach.getByRole("button", { name: "Back", exact: true }).click();
    await card("Ring life").waitFor();
    assert.equal(
      await coach.getByRole("button", { name: "Back", exact: true }).count(),
      0,
    );
    await coach.getByRole("button", { name: "Next", exact: true }).click();
    await card("Set availability").waitFor();

    // A do step: the card offers only Skip and Back; the person uses the highlighted control.
    assert.deepEqual(
      (await coach.locator("footer button").allTextContents()).sort(),
      ["Back", "Skip"],
    );
    await page.locator('[data-tour="hollows-availability"]:visible').click();
    // A desktop stands this task in the side pane, narrower pages in a sheet.
    const beside = name === "desktop";
    const availability = page.getByRole(beside ? "region" : "dialog", {
      name: "Hollows on offer",
    });
    await availability.waitFor();
    // The next step lives in that dialog: the card shows inside it, above its scrim.
    await card("Save your choice").waitFor();
    assert.equal(await availability.locator(".coach").count(), beside ? 0 : 1);
    await coach.getByText("3 of 5", { exact: true }).waitFor();
    await placed("in-dialog", "availability-save");
    await shot("in-dialog");
    // Nothing to save until a hollow changes.
    await availability.getByRole("button", { pressed: true }).first().click();
    await availability
      .getByRole("button", { name: "Save", exact: true })
      .click();
    await page
      .getByRole("status")
      .filter({ hasText: "Availability saved." })
      .waitFor();
    await card("Record usage").waitFor();
    assert.equal(await coach.getByText("4 of 5", { exact: true }).count(), 1);
    await placed("record", "hollows-record");
    await shot("toast");
    await assertToastClear(page, `${name} tour card with a toast`);

    // A dialog opened mid-tour hides the card; it comes back when the dialog closes.
    await page.locator('[data-tour="hollows-record"]').scrollIntoViewIfNeeded();
    await page.locator('[data-tour="hollows-record"]').click();
    const usage = page
      .getByRole(beside ? "region" : "dialog", { name: "Record usage" })
      .and(page.locator(":not(.coach)"));
    await usage.waitFor();
    await coach.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await usage.waitFor({ state: "hidden" });
    await card("Record usage").waitFor();
    // Each step shown was recorded as started; Esc in the dialog did not end the tour.
    assert.deepEqual(
      [...new Set(statuses())],
      ["started 0", "started 2", "started 3", "started 4"],
      `${name}: writes before the last page`,
    );

    // Next takes the person to the last step's page.
    const moved = await written(() =>
      coach.getByRole("button", { name: "Next", exact: true }).click(),
    );
    assert.deepEqual([moved.status, moved.step], ["started", 5]);
    await card("Hollow requests").waitFor();
    assert.equal(new URL(page.url()).pathname, "/requests");
    await coach.getByText("5 of 5", { exact: true }).waitFor();
    await placed("requests", "requests-list");
    await shot("requests");

    // A reload waits for an explicit choice to resume on the saved page.
    await page.reload();
    await coach.getByRole("button", { name: "Resume" }).click();
    await card("Hollow requests").waitFor();
    await placed("resumed", "requests-list");

    // Esc, or Done on the last step, ends the tour and records how.
    const outcome = name === "desktop" ? "done" : "dismissed";
    await coach.getByRole("heading", { name: "Hollow requests" }).focus();
    const ended = await written(() =>
      outcome === "done"
        ? coach.getByRole("button", { name: "Done", exact: true }).click()
        : page.keyboard.press("Escape"),
    );
    assert.deepEqual(
      [ended.status, ended.step, ended.version],
      [outcome, 5, 1],
    );
    await coach.waitFor({ state: "detached" });
    assert.equal(await page.locator(".tour-spot").count(), 0);
    // Done hands the task back to the highlighted action. Escape returns to
    // the entry control. Neither leaves a focus ring on a container.
    await page.waitForFunction(
      (outcome) =>
        document.activeElement ===
        document.querySelector(
          outcome === "done"
            ? '[data-tour="requests-list"] input[type="search"]'
            : '[data-tour="shell-apps"]',
        ),
      outcome,
    );
    assert.deepEqual(
      await page.evaluate(() =>
        [...document.querySelectorAll(":focus-visible")]
          .filter(
            (node) =>
              getComputedStyle(node).outlineStyle !== "none" &&
              !node.matches(
                'a[href], button, input, select, textarea, [role="button"], [role="menuitem"]',
              ),
          )
          .map((node) => node.className || node.tagName),
      ),
      [],
      `${name}: no focus ring on a container after the tour`,
    );
    assert.equal(
      tours.filter((write) => write.status !== "started").length,
      1,
      `${name}: one end recorded`,
    );
    for (const write of tours)
      assert.equal(Object.hasOwn(write, "discordId"), false);
    await shot("ended");

    // A link off the tour's pages: in the bar on a phone, in the open group wider.
    const away = () =>
      page
        .getByRole("navigation", { name: "Places", exact: true })
        .locator('a:is([href^="/dashboard"], [href^="/labels"]):visible')
        .first();
    // Later cases resume the tour on its do step, as a reload would.
    const resume = async () => {
      stored = {
        demo: { status: "started", step: 2, version: 1, updatedAt: 1 },
      };
      tours.length = 0;
      await page.goto(`${origin}/hollows`);
      await coach.getByRole("button", { name: "Resume" }).click();
      await card("Set availability").waitFor();
    };
    // A marker write queues behind earlier ones, so what they sent has arrived once it lands.
    const settled = async () => {
      await written(() =>
        page.evaluate(() =>
          fetch("/api/tours", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ tour: "marker" }),
          }),
        ),
      );
      return tours.filter((write) => write.tour === "demo");
    };

    // A do step survives its anchor being replaced: the used control still advances it.
    await resume();
    await page.evaluate(() => {
      const node = [
        ...document.querySelectorAll('[data-tour="hollows-availability"]'),
      ].find((button) => button.getClientRects().length);
      node.replaceWith(node.cloneNode(true));
    });
    await page.locator('[data-tour="hollows-availability"]:visible').click();
    await card("Set availability").waitFor({ state: "detached" });

    // A quiet end (leaving the tour's pages) stores nothing beyond the steps shown.
    await resume();
    await away().click();
    await coach.waitFor({ state: "detached" });
    assert.deepEqual(
      (await settled()).filter((write) => write.status !== "started"),
      [],
      `${name}: a quiet end records nothing`,
    );

    // Focus returns to the app switcher after closing, and stays where the
    // person put it otherwise.
    await resume();
    await coach.getByRole("heading", { name: "Set availability" }).focus();
    await page.keyboard.press("Escape");
    await coach.waitFor({ state: "detached" });
    await page.waitForFunction(
      () =>
        document.activeElement?.matches('[data-tour="shell-apps"]') === true,
    );
    await resume();
    await away().focus();
    await page.keyboard.press("Escape");
    await coach.waitFor({ state: "detached" });
    assert.equal(
      await away().evaluate((node) => node === document.activeElement),
      true,
      `${name}: focus stays where the person put it`,
    );
    if (name === "phone") {
      await page.setViewportSize({ width: 320, height: 568 });
      await resume();
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      const target = page.locator('[data-tour="hollows-availability"]:visible');
      await target.evaluate((node) => node.scrollIntoView({ block: "center" }));
      await page.waitForFunction(() => {
        const anchor = [
          ...document.querySelectorAll('[data-tour="hollows-availability"]'),
        ]
          .find((button) => button.getClientRects().length)
          .getBoundingClientRect();
        const coach = document.querySelector(".coach").getBoundingClientRect();
        const bar = document
          .querySelector(".shell-bar")
          .getBoundingClientRect();
        return (
          (coach.top >= anchor.bottom || coach.bottom <= anchor.top) &&
          coach.bottom <= bar.top &&
          document.documentElement.scrollWidth <= innerWidth
        );
      });
      await shot("double");
      await target.click();
      await page.locator('[role="dialog"]:not(.coach)').waitFor();
    }
    console.log(`${name}: demo tour passed`);
    await context.close();
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
