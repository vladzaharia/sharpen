import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";
import {
  assertToastClear,
  fixtureMedia,
  serverIcon,
} from "./browser-media.mjs";

// Runs the internal demo tour on Hollows: a missing anchor, Back, a do step that opens a dialog,
// a dialog opened mid-tour, a toast while the card shows, Esc, and focus in and out.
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
            { id: "100000000000000002", name: "North Shore" },
            {
              id: "100000000000000009",
              name: "Harbor Hockey",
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
      route.fulfill({ status: 403, json: { error: "Profile unavailable." } }),
    );
    await page.route(`${origin}/api/tours**`, async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({
          json: { progress: {}, available: [], csrf: "csrf" },
        });
      const payload = route.request().postDataJSON();
      tours.push(payload);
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
      const problems = await page.evaluate((anchor) => {
        const card = document.querySelector(".coach")?.getBoundingClientRect();
        const target = document
          .querySelector(`[data-tour="${anchor}"]`)
          ?.getBoundingClientRect();
        if (!card || !target) return ["card or anchor missing"];
        const lane = Number.parseFloat(
          getComputedStyle(document.querySelector(".tour-layer")).bottom,
        );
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
    const focusedOn = () =>
      page.evaluate(
        () =>
          document.activeElement?.closest("[data-tour]")?.dataset.tour ??
          document.activeElement?.textContent,
      );

    const started = await written(() => page.goto(`${origin}/hollows`));
    assert.deepEqual(
      [started.tour, started.status, started.step, started.version],
      ["demo", "started", 0, 1],
    );
    await card("Ring life").waitFor();
    assert.equal(await focusedOn(), "Ring life");
    assert.equal(await coach.getAttribute("aria-modal"), "false");
    await placed("rings", "hollows-ring");
    await shot("rings");

    // Step 2's anchor only exists without rings: it is passed over and left out of the count.
    await coach.getByRole("button", { name: "Next", exact: true }).click();
    await card("Set availability").waitFor();
    await coach.getByText("2 of 3", { exact: true }).waitFor();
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

    // A do step: its action opens the real dialog; the card waits under it.
    await coach
      .getByRole("button", { name: "Manage availability", exact: true })
      .click();
    const availability = page.getByRole("dialog", {
      name: "Manage availability",
    });
    await availability.waitFor();
    await coach.waitFor({ state: "detached" });
    assert.equal(await page.locator(".tour-spot").count(), 0);
    await shot("under-dialog");
    await availability
      .getByRole("button", { name: "Save", exact: true })
      .click();
    await page
      .getByRole("status")
      .filter({ hasText: "Availability saved." })
      .waitFor();
    await card("Record usage").waitFor();
    assert.equal(await coach.getByText("3 of 3", { exact: true }).count(), 1);
    await placed("record", "hollows-record");
    await shot("toast");
    await assertToastClear(page, `${name} tour card with a toast`);

    // A dialog opened mid-tour hides the card; it comes back when the dialog closes.
    await page.locator('[data-tour="hollows-record"]').scrollIntoViewIfNeeded();
    await page.locator('[data-tour="hollows-record"]').click();
    const usage = page
      .getByRole("dialog", { name: "Record usage" })
      .and(page.locator(":not(.coach)"));
    await usage.waitFor();
    await coach.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await usage.waitFor({ state: "hidden" });
    await card("Record usage").waitFor();
    assert.equal(tours.length, 1, `${name}: Esc in a dialog ended the tour`);

    // Esc ends the tour, records it, and gives focus back to the anchor.
    await coach.getByRole("heading", { name: "Record usage" }).focus();
    const dismissed = await written(() => page.keyboard.press("Escape"));
    assert.deepEqual(
      [dismissed.status, dismissed.step, dismissed.version],
      ["dismissed", 3, 1],
    );
    await coach.waitFor({ state: "detached" });
    assert.equal(await page.locator(".tour-spot").count(), 0);
    assert.equal(await focusedOn(), "hollows-record");
    assert.deepEqual(
      tours.map((write) => write.status),
      ["started", "dismissed"],
    );
    for (const write of tours)
      assert.equal(Object.hasOwn(write, "discordId"), false);
    await shot("ended");
    console.log(`${name}: demo tour passed`);
    await context.close();
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
