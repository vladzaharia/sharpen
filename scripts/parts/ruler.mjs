import assert from "node:assert/strict";

/** Arrow keys and a drag: seeks while it moves, one commit when it lets go. */
export async function check({ page }) {
  const slider = page.getByRole("slider", { name: "Leave before" });
  const said = (seeks, commits) =>
    page.getByText(`${seeks} seeks, ${commits} commits`).waitFor();
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await said(1, 1);
  assert.equal(await slider.getAttribute("aria-valuetext"), "35 min");
  const strip = await page.locator(".ui-ruler__track").first().boundingBox();
  const y = strip.y + strip.height / 2;
  await page.mouse.move(strip.x + strip.width * 0.25, y);
  await page.mouse.down();
  await page.mouse.move(strip.x + strip.width * 0.5, y);
  await page.mouse.move(strip.x + strip.width * 0.75, y);
  await page.mouse.up();
  await said(4, 2);
  assert.equal(await slider.getAttribute("aria-valuetext"), "45 min");
}
