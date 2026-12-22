import assert from "node:assert/strict";

export async function check({ page }) {
  const pad = page
    .getByRole("group", { name: "Number on the sweater" })
    .first();
  const shown = () => page.locator("main output").first().textContent();
  const key = (name) => pad.getByRole("button", { name, exact: true });
  for (const name of ["0", "0"]) await key(name).click();
  assert.equal(await shown(), "00");
  await key("5").click();
  assert.equal(await shown(), "5");
  await key("5").click();
  await key("Delete").click();
  assert.equal(await shown(), "5");
  await key("Clear").click();
  assert.equal(await shown(), "Number?");
  const field = pad.getByRole("textbox");
  await field.focus();
  await page.keyboard.type("17");
  assert.equal(await shown(), "17");
  await page.keyboard.type("8x");
  assert.equal(await shown(), "8");
  await page.keyboard.press("Escape");
  assert.equal(await shown(), "Number?");
}
