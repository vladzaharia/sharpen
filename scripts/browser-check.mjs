import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";
import { checkActivity } from "./check-activity.mjs";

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
    await page.route(`${origin}/api/servers`, (route) =>
      route.fulfill({
        json: {
          servers: [
            { id: "100000000000000002", name: "Team" },
            { id: "100000000000000009", name: "Second team" },
          ],
        },
      }),
    );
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
    const serverPicker = page.getByRole("combobox", {
      name: "Server",
      exact: true,
    });
    await serverPicker.click();
    await page.screenshot({
      path: `${output}/${name}-server-picker.png`,
      fullPage: true,
    });
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector("#main").inert);
    assert.equal(
      await page
        .getByRole("combobox", { name: "Server", exact: true })
        .inputValue(),
      "100000000000000009",
    );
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
    await page.locator("#sessions-table summary").first().click();
    await page
      .getByRole("button", { name: "Confirm sharpening", exact: true })
      .first()
      .click();
    await page
      .getByRole("dialog", { name: "Confirm sharpening", exact: true })
      .waitFor();
    await page.locator("#completion-hollow").selectOption("radius-5_8");
    await page.locator("#completion-pairs").fill("2");
    await page.locator("#completion-cycles").fill("5");
    await page.screenshot({
      path: `${output}/${name}-completion.png`,
      fullPage: true,
    });
    await page
      .locator("#completion-form")
      .getByRole("button", { name: "Confirm sharpening", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Hollow changed", exact: true })
      .waitFor();
    await page
      .getByRole("button", { name: "Confirm 10 passes", exact: true })
      .click();
    await page
      .getByRole("status")
      .filter({ hasText: "Sharpening confirmed." })
      .waitFor();
    assert.equal(writes.at(-1).actualHollow, "radius-5_8");
    assert.equal(writes.at(-1).pairs, 2);
    assert.equal(writes.at(-1).cyclesPerBlade, 10);
    assert.equal(writes.at(-1).hollowChangeConfirmed, true);
    assert.equal(await page.locator("#completion-dialog").isVisible(), false);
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
    await page.locator("#pool-source").selectOption("100000000000000002");
    await page.locator("#pool-form button[type=submit]").click();
    await page
      .getByRole("status")
      .filter({ hasText: "Equipment pool saved." })
      .waitFor();
    assert.equal(writes.at(-1).action, "equipment-pool");
    assert.equal(writes.at(-1).sourceGuildId, "100000000000000002");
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
    await page.goto(`${origin}/emojis`, { waitUntil: "networkidle" });
    await page.locator("#emoji-grid li").first().waitFor();
    assert.ok((await page.locator("#emoji-grid li").count()) >= 41);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
      `${name}: emoji gallery overflow`,
    );
    await page.locator("#emoji-grid img").evaluateAll(async (images) => {
      for (const image of images) image.loading = "eager";
      await Promise.all(images.map((image) => image.decode()));
    });
    await page.screenshot({
      path: `${output}/${name}-emojis.png`,
      fullPage: true,
    });
    await page
      .getByRole("combobox", { name: "Group", exact: true })
      .selectOption("hollows");
    assert.equal(await page.locator("#emoji-grid li").count(), 17);
    await page.getByLabel("Search", { exact: true }).fill("hollow_1_2");
    assert.equal(await page.locator("#emoji-grid li").count(), 1);
    const downloadPromise = page.waitForEvent("download");
    await page
      .getByRole("link", {
        name: "Download hollow_1_2 PNG",
        exact: true,
      })
      .click();
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), "hollow_1_2.png");
    assert.equal(await download.failure(), null);
    for (const policy of ["terms", "privacy"]) {
      await page.goto(`${origin}/${policy}`);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
        `${name}: ${policy} overflow`,
      );
      await page.screenshot({
        path: `${output}/${name}-${policy}.png`,
        fullPage: true,
      });
    }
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
  await checkActivity(browser, origin, fixture, output);
  assert.deepEqual(failures, []);
  console.log(`Screenshots: ${output}`);
} finally {
  await browser.close();
}
