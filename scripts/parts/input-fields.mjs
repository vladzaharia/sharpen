import assert from "node:assert/strict";

export async function check({ page }) {
  const search = page.getByRole("searchbox", { name: "Search players" });
  await search.focus();
  await page.keyboard.press("Escape");
  assert.equal(await search.inputValue(), "");
  const count = page.getByRole("spinbutton", { name: "Skaters" });
  await page.getByRole("button", { name: "Increase Skaters" }).press("Enter");
  assert.equal(await count.inputValue(), "13");
}
