import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

export async function check({ page, button }) {
  const trim = page.locator('fieldset[aria-labelledby="trim-colors"]');
  const radio = (name) => trim.getByRole("radio", { name, exact: true });
  assert(await radio("Ocean").isChecked());
  await radio("Ocean").press("ArrowLeft");
  assert(await radio("Ice").isChecked());
  await trim.locator("output").filter({ hasText: "#f3f7f8" }).waitFor();
  await radio("Sand").check();
  await trim.getByRole("img", { name: "Sand", exact: true }).waitFor();
  await button(trim, "Copy hex").press("Enter");
  await trim.getByText(asSaid("Copied.", true)).waitFor();
  assert.equal(await page.evaluate(() => window.lastCopy), "#ffbc64");
}
