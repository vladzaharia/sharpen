import assert from "node:assert/strict";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const focus = (page, text) =>
  page.waitForFunction(
    (words) => document.activeElement?.textContent?.startsWith(words),
    text,
  );

export async function check({ page }) {
  const vic = button(page, "Vic");
  const menu = page.getByRole("menu", { name: "Vic" });
  await vic.press("Enter");
  await focus(page, "Message Vic");
  await page.keyboard.press("ArrowDown");
  await focus(page, "Rink 1");
  await page.keyboard.press("End");
  await focus(page, "Block Vic");
  const box = await menu.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width);
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  await focus(page, "Vic");

  await button(page, "Hollow").press("Enter");
  await focus(page, "Change");
  await page.keyboard.press("Escape");
  await focus(page, "Hollow");

  const south = page.getByText("Use the side door.");
  await page.getByText("South rink", { exact: true }).press("Enter");
  await south.waitFor();
  assert.ok(await page.getByText("Main doors on Lake Avenue.").isHidden());
}
