import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";
import { fixtureMedia, serverIcon } from "./browser-media.mjs";

// Runs the Sharpening tour as an administrator: the offer on Sessions, Not now (recorded, not
// offered again), the header Tour button, every step through to the Settings menu, a version bump
// that offers it again, and a person whose settings pages are closed to them.
const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output =
  process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-tour-content";
const read = async (name) =>
  JSON.parse(
    await fs.readFile(
      new URL(`../test/fixtures/${name}`, import.meta.url),
      "utf8",
    ),
  );
const fixture = await read("dashboard.json");
const settings = await read("settings.json");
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
    ["desktop", 1280, 900],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      reducedMotion: "reduce",
      hasTouch: width <= 850,
    });
    const page = await context.newPage();
    await fixtureMedia(page);
    page.on("pageerror", (error) => failures.push(error.message));
    const writes = [];
    let stored = {};
    await page.route(`${origin}/api/**`, (route) =>
      route.fulfill({ status: 503, json: { error: "Offline." } }),
    );
    await page.route(`${origin}/api/servers`, (route) =>
      route.fulfill({
        json: {
          servers: [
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
    await page.route(`${origin}/api/settings**`, (route) =>
      route.fulfill({ json: settings }),
    );
    await page.route(`${origin}/api/profile?*`, (route) =>
      route.fulfill({ status: 403, json: { error: "Profile unavailable." } }),
    );
    await page.route(`${origin}/api/tours**`, async (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({
          json: {
            progress: stored,
            available: ["sharpening-manage"],
            csrf: "csrf",
          },
        });
      const payload = route.request().postDataJSON();
      writes.push(payload);
      stored = {
        ...stored,
        [payload.tour]: {
          status: payload.status,
          step: payload.step,
          version: payload.version,
          updatedAt: 1,
        },
      };
      await route.fulfill({
        json: { tour: payload.tour, progress: { ...payload, updatedAt: 1 } },
      });
    });
    const shot = (label) =>
      page.screenshot({ path: `${output}/tour-${label}-${name}.png` });
    const offer = page.getByRole("dialog", {
      name: "Take the Sharpening tour?",
    });
    const card = (title) =>
      page
        .getByRole("dialog", { name: new RegExp(title) })
        .and(page.locator(".coach"));

    await page.goto(`${origin}/sessions`);
    await offer.waitFor();
    await shot("offer");
    assert.equal(
      await page.locator(".tour-spot").count(),
      0,
      "the offer has no spotlight",
    );
    await offer.getByRole("button", { name: "Not now", exact: true }).click();
    await offer.waitFor({ state: "detached" });
    while (!writes.length) await page.waitForTimeout(50);
    assert.deepEqual(
      writes.map((w) => [w.tour, w.status]),
      [["sharpening-manage", "dismissed"]],
    );
    await page.reload();
    await page.getByRole("button", { name: "Tour", exact: true }).waitFor();
    assert.equal(
      await offer.count(),
      0,
      "a dismissed tour is not offered again",
    );

    // A newer version is offered again.
    stored = {
      "sharpening-manage": {
        status: "dismissed",
        step: 0,
        version: 0,
        updatedAt: 1,
      },
    };
    await page.reload();
    await offer.waitFor();
    await offer.getByRole("button", { name: "Start", exact: true }).click();

    const titles = [
      "Schedule a session",
      "Session slots",
      "Ring life",
      "Manage availability",
      "Record usage",
      "Requests",
      "Sharpening settings",
    ];
    for (const [index, title] of titles.entries()) {
      await card(title).waitFor();
      await page.waitForTimeout(150);
      if (index === 0 || index === 3 || index === 6)
        await shot(`step-${index + 1}`);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `${name} ${title}: page wider than the viewport`,
      );
      await page
        .locator(".coach")
        .getByRole("button", {
          name: index === titles.length - 1 ? "Done" : "Next",
          exact: true,
        })
        .click();
    }
    await page.locator(".coach").waitFor({ state: "detached" });
    while (writes.at(-1)?.status !== "done") await page.waitForTimeout(50);

    // The header button starts it again.
    await page.goto(`${origin}/sessions`);
    await page.getByRole("button", { name: "Tour", exact: true }).click();
    await card("Schedule a session").waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".coach").waitFor({ state: "detached" });
    console.log(`${name}: sharpening tour passed`);
    await context.close();
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
