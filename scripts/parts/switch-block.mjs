import assert from "node:assert/strict";

export async function check({ page }) {
  const lever = page.getByRole("switch", { name: "Available to sub" }).first();
  const block = page.locator(".ui-switch-block").first();
  assert.equal(await block.locator("input").isVisible(), false);
  await lever.press("Enter");
  await block.locator("input").waitFor();
  assert.equal(await lever.getAttribute("aria-checked"), "true");
  await lever.press("Enter");
  await block.locator("input").waitFor({ state: "hidden" });
}
