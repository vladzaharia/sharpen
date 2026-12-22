import assert from "node:assert/strict";

export async function check({ page }) {
  const on = (group) =>
    group.locator('[aria-pressed="true"]').allTextContents();
  const show = page.getByRole("group", { name: "Show" }).first();
  await show.getByRole("button", { name: "Games" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  assert.deepEqual(await on(show), ["Games", "Practices"]);
  await page.keyboard.press("Space");
  assert.deepEqual(await on(show), ["Games", "Practices", "Open ice"]);
  const only = page.getByRole("group", { name: "Only" });
  await only.getByRole("button", { name: "Games" }).click();
  assert.deepEqual(await on(only), ["Games"]);
}
