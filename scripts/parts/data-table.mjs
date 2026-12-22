import assert from "node:assert/strict";

/** One tab stop for the rows; arrows, Space, Shift, Enter and Escape. */
export async function check({ page }) {
  const table = page.getByRole("table", { name: "Players, 3" });
  const rows = table.locator("tbody tr");
  const stops = () =>
    table.locator("tbody :is(tr, input)[tabindex='0']").count();
  assert.equal(await stops(), 1);
  await rows.nth(0).focus();
  await page.keyboard.press("ArrowDown");
  assert(await rows.nth(1).evaluate((row) => row === document.activeElement));
  assert.equal(await stops(), 1);
  await page.keyboard.press("Space");
  await page.keyboard.press("Shift+ArrowDown");
  await page.getByText("2 selected").waitFor();
  await page.keyboard.press("Enter");
  await page.getByText("Opened 2").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.getByText("selected").count(), 0);
  const many = page.getByRole("navigation", { name: "Players, 130 pages" });
  // At either end the button under the keys keeps them.
  const focused = (node) => node === document.activeElement;
  const next = many.getByRole("button", { name: "Next" });
  await next.press("Enter");
  await many.getByText("101–130 of 130").waitFor();
  assert(await next.evaluate(focused), "Next lost focus");
  await page.keyboard.press("Enter");
  await many.getByText("101–130 of 130").waitFor();
  const previous = many.getByRole("button", { name: "Previous" });
  await previous.press("Enter");
  await many.getByText("1–100 of 130").waitFor();
  assert(await previous.evaluate(focused), "Previous lost focus");
}
