import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

export async function check({ page }) {
  const day = page.getByLabel("Day", { exact: true });
  await day.focus();
  // Month, day and year are typed one after the other, without a mask.
  await page.keyboard.type("01092027");
  assert.equal(await day.inputValue(), "2027-01-09");
  await page.keyboard.press("ArrowUp");
  assert.equal(await day.inputValue(), "2028-01-09");

  const time = page.getByLabel("Time", { exact: true }).first();
  await time.focus();
  await page.keyboard.type("0845PM");
  assert.equal(await time.inputValue(), "20:45");

  const both = page.getByRole("group", { name: "Posts at" });
  // The field knows better than its caller why this time cannot be.
  const fault = both.getByText(
    asSaid("Clocks skip this time. Choose another."),
  );
  assert(await fault.isVisible());
  const late = both.getByLabel("Time");
  assert.equal(await late.getAttribute("aria-invalid"), "true");
  assert.equal(
    await late.getAttribute("aria-describedby"),
    await fault.getAttribute("id"),
  );
}
