import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-review";
const fixture = JSON.parse(
  await fs.readFile(
    new URL("../test/fixtures/dashboard.json", import.meta.url),
    "utf8",
  ),
);
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  for (const [name, width, height] of [
    ["phone", 390, 844],
    ["tablet", 768, 1024],
    ["desktop", 1440, 1000],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const writes = [];
    page.on("pageerror", (error) => failures.push(error.message));
    await page.route(`${origin}/api/dashboard`, (route) =>
      route.fulfill({ json: fixture }),
    );
    await page.route(`${origin}/api/action`, async (route) => {
      writes.push(route.request().postDataJSON());
      await route.fulfill({ json: { saved: true } });
    });
    await page.goto(origin, { waitUntil: "networkidle" });
    await page
      .getByRole("heading", { name: "Overview", exact: true })
      .waitFor();
    assert.equal(await page.locator(".metric").count(), 4);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
      `${name}: horizontal overflow`,
    );
    await page.screenshot({
      path: `${output}/${name}-overview.png`,
      fullPage: true,
    });
    await page.getByRole("button", { name: "Hollows", exact: true }).click();
    assert.equal(await page.locator("#current-rings article").count(), 4);
    assert.equal(
      await page.locator("#inventory-form input:checked").count(),
      4,
    );
    assert.equal(
      await page.locator("#common-hollows label:visible").count(),
      0,
    );
    await page.locator("#current-rings img").evaluateAll(async (images) => {
      await Promise.all(images.map((img) => img.decode().catch(() => {})));
    });
    await page.screenshot({
      path: `${output}/${name}-hollows.png`,
      fullPage: true,
    });
    await page.locator("#availability>summary").click();
    assert.equal(
      await page.locator("#common-hollows label:visible").count(),
      6,
    );
    assert.equal(await page.locator("#other-radius label:visible").count(), 0);
    assert.equal(await page.locator("#other-fire label:visible").count(), 0);
    await page.locator("#common-hollows img").evaluateAll(async (images) => {
      await Promise.all(images.map((img) => img.decode().catch(() => {})));
    });
    await page.screenshot({
      path: `${output}/${name}-availability.png`,
      fullPage: true,
    });
    await page.getByRole("button", { name: "Save availability" }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "Availability saved." })
      .waitFor();
    assert.equal(writes.at(-1).action, "inventory");
    assert.equal(writes.at(-1).ids.length, 4);
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await page
      .locator("#schedule-form")
      .locator("..")
      .locator("summary")
      .click();
    const form = page.locator("#schedule-form");
    await form.locator('[name="date"]').fill("2030-02-03");
    await form.locator('[name="time"]').fill("18:00");
    await form.locator('[name="description"]').fill("Sunday games");
    await form.locator('[name="weeks"]').fill("3");
    await form
      .locator('[name="priorityRoleId"]')
      .selectOption("100000000000000500");
    await form.locator('[name="publicAt"]').fill("2030-02-01T09:00");
    await form.getByRole("button", { name: "Schedule", exact: true }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "Sessions scheduled." })
      .waitFor();
    assert.equal(writes.at(-1).sessions.length, 3);
    assert.equal(writes.at(-1).daysBefore, 3);
    assert.deepEqual(
      writes.at(-1).sessions.map((s) => s.publicAt),
      ["2030-02-01 09:00", "2030-02-08 09:00", "2030-02-15 09:00"],
    );
    assert.deepEqual(
      writes.at(-1).sessions.map((s) => s.date),
      ["2030-02-03", "2030-02-10", "2030-02-17"],
    );
    const count = writes.length;
    await form.locator('[name="description"]').fill("");
    await form.getByRole("button", { name: "Schedule", exact: true }).click();
    assert.equal(writes.length, count, "Invalid forms must not submit");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator('#settings-form [name="slotMinutes"]').fill("6");
    await page.getByRole("button", { name: "Save settings" }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "Settings saved." })
      .waitFor();
    assert.equal(writes.at(-1).settings.slotMinutes, 6);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
      `${name}: settings overflow`,
    );
    await page.screenshot({
      path: `${output}/${name}-settings.png`,
      fullPage: true,
    });
    await context.close();
    console.log(
      `${name}: layout, availability, scheduling, validation, and settings passed`,
    );
  }
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(origin);
  await page.getByRole("link", { name: "Sign in with Discord" }).waitFor();
  assert.equal(await page.locator("#dashboard").isHidden(), true);
  await context.close();
  assert.deepEqual(failures, []);
  console.log(`Screenshots: ${output}`);
} finally {
  await browser.close();
}
