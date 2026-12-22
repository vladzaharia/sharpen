import assert from "node:assert/strict";
import { button, checkLayout, focused } from "./shared.mjs";

const example = (page, id) => page.locator(`fieldset[aria-labelledby="${id}"]`);
async function rooms(page) {
  const root = example(page, "rink-directory");
  const north = root.getByRole("link", { name: "North rink" });
  const target = root.getByText("Room 3 · Skills clinic");
  const show = button(root, "Entrance for North rink");
  const initial = page.url();
  await show.click();
  const popover = page.getByRole("dialog", { name: "North rink" });
  await popover.getByText("First floor · Door A").waitFor();
  assert.equal(page.url(), initial);
  await checkLayout(page);
  await page.keyboard.press("Escape");
  await focused(page, show);
  assert.equal(
    await north.getAttribute("href"),
    `#${await target.getAttribute("id")}`,
  );
  await north.evaluate((el) =>
    el.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  const point = await north.evaluate((link) => {
    const row = link.parentElement.getBoundingClientRect();
    const label = link.getBoundingClientRect();
    const x = label.left + label.width / 2;
    const y = row.top + 2;
    return { x, y, hit: document.elementFromPoint(x, y) === link };
  });
  assert.ok(point.hit, "The row padding should follow the primary link");
  await page.mouse.click(point.x, point.y);
  await target.and(page.locator(":target")).waitFor();
  const back = root.getByRole("link", { name: "Back to rinks" });
  await back.press("Enter");
  await root.locator("div:target").waitFor();
}

async function exportLine(page) {
  const root = example(page, "line-export");
  const copy = button(root, "Copy line");
  await button(root, "Blue").click();
  await copy.press("Enter");
  await root.getByRole("status").filter({ hasText: "Copied." }).waitFor();
  assert.equal(
    await page.evaluate(() => window.lastCopy),
    "0 Bea Roy\n19 Val Fox\n23 Lou Park",
  );
  await focused(page, copy);
  await page.evaluate(() => {
    window.denyCopy = true;
  });
  await button(root, "White").click();
  await copy.press("Enter");
  const manual = page
    .getByRole("dialog", { name: "Clipboard" })
    .getByRole("textbox", { name: "Copy manually" });
  await focused(page, manual);
  assert.equal(await manual.inputValue(), "00 Kim Lee\n8 Max Chen\n14 Jo Cruz");
  await checkLayout(page);
  await page.keyboard.press("Escape");
  await focused(page, copy);
  await page.evaluate(() => {
    window.denyCopy = false;
  });
}

async function gameActions(page) {
  const root = example(page, "game-actions");
  await button(root, "Running late").press("Enter");
  const late = root.getByRole("group", { name: "Minutes late" });
  const ten = button(late, "10 minutes");
  await button(late, "On time").press("ArrowRight");
  await focused(page, button(late, "5 minutes"));
  await page.keyboard.press("ArrowRight");
  await focused(page, ten);
  assert.equal(await ten.getAttribute("aria-pressed"), "false");
  await page.keyboard.press("Enter");
  assert.equal(await ten.getAttribute("aria-pressed"), "true");
  const call = button(root, "Call");
  await call.press("Enter");
  await focused(page, call);
  await page
    .getByRole("dialog")
    .filter({ hasText: "Calling needs a signal" })
    .waitFor();
}

async function finalScore(page) {
  const root = example(page, "final-score");
  await button(root, "Ice Owls, one more").press("Enter");
  await root.getByRole("textbox", { name: "Northshore, goals" }).fill("3");
  await root
    .getByRole("group", { name: "Ice Owls 1, Northshore 3", exact: true })
    .waitFor();
  await button(root, "Save score").press("Enter");
  await root
    .getByRole("img", { name: "Ice Owls 1, Northshore 3", exact: true })
    .waitFor();
  await checkLayout(page);
}

export async function check({ page }) {
  await gameActions(page);
  await finalScore(page);
  await rooms(page);
  await exportLine(page);
}
