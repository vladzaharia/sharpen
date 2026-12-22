import assert from "node:assert/strict";

const box = async (item) => {
  const { x, y } = await item.boundingBox();
  return `${Math.round(x)} ${Math.round(y)}`;
};

export async function check({ page }) {
  const lever = page.getByRole("switch", { name: "Available to sub" }).first();
  const value = page.locator(".ui-switch-block__value").first();
  await lever.scrollIntoViewIfNeeded();
  const at = await box(lever);
  await lever.press("Enter");
  await value.waitFor({ state: "hidden" });
  assert.equal(await lever.getAttribute("aria-checked"), "false");
  // Back and forth while it moves: it ends as the last press said.
  for (let press = 0; press < 3; press++) await lever.press("Enter");
  await value.waitFor();
  assert.equal(await lever.getAttribute("aria-checked"), "true");
  assert.equal(await box(lever), at);
  await value.press("Enter");
  assert.equal(await value.getAttribute("aria-expanded"), "true");

  // The way out of a change that waits, and focus stays with the switch.
  const cancel = page.getByRole("button", { name: "Cancel" }).first();
  await cancel.press("Enter");
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute("role")),
    "switch",
  );

  const half = page
    .getByRole("switch", { name: "Clips for goalies, Ice Owls" })
    .first();
  await half.press("Space");
  assert.equal(await half.getAttribute("aria-checked"), "true");
}
