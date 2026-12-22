import assert from "node:assert/strict";

export async function check({ page }) {
  const lever = page.getByRole("switch", { name: /Nudge/ });
  const hours = page.getByLabel("Hours before");
  const under = page.getByText("What stands under it.");
  const top = async (item) => Math.round((await item.boundingBox()).y);
  assert(!(await hours.isVisible()));
  const [at, closed] = [await top(lever), await top(under)];
  await lever.press("Space");
  await hours.waitFor();
  await hours.fill("12");
  await lever.press("Space");
  await hours.waitFor({ state: "hidden" });
  assert.equal(await top(under), closed);
  await lever.press("Space");
  await lever.press("Space");
  await lever.press("Space");
  await hours.waitFor();
  assert.equal(await hours.inputValue(), "12");
  assert.equal(await top(lever), at);
  // Two presses in one place: the second never reaches what came up under it.
  await lever.click();
  await lever.click();
  await hours.waitFor();
}
