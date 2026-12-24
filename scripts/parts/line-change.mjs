import assert from "node:assert/strict";

/** One pair after the other, with the keyboard, twice in a row and taken away. */
export async function check({ page }) {
  await page.reload();
  const pair = (name) => page.getByRole("region", { name, exact: true });
  const done = page.getByRole("button", { name: "Sharpened" });
  const named = () => page.evaluate(() => document.activeElement?.ariaLabel);

  await done.press("Enter");
  await pair("Dolo, 5/8″").waitFor();
  // What has come takes the focus. A second press of the key does nothing.
  assert.equal(await named(), "Dolo, 5/8″");
  assert.equal(await done.count(), 1);

  // Two taps on one place finish one pair, not two.
  await page.waitForTimeout(400);
  const { x, y, width, height } = await done.boundingBox();
  await page.mouse.dblclick(x + width / 2, y + height / 2);
  await pair("Dunlop, 7/16″").waitFor();
  await page.waitForTimeout(100);
  assert.equal(await pair("Dunlop, 7/16″").count(), 1);

  await page.getByRole("button", { name: "Taken away" }).press("Enter");
  await pair("Hollander, 1/2″").waitFor();
  assert.equal(await named(), null);
  await page
    .getByRole("status")
    .filter({ hasText: "Hollander, 1/2″" })
    .waitFor();
}
