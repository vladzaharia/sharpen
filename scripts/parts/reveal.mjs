import assert from "node:assert/strict";

export async function check({ page }) {
  const lever = page.getByRole("switch", { name: /Nudge/ });
  const hours = page.getByLabel("Hours before");
  const under = page.getByText("What stands under it.");
  const top = async (item) => Math.round((await item.boundingBox()).y);
  // Where a thing stands in the page, however far the keys have scrolled it.
  const place = (item) =>
    item.evaluate((node) =>
      Math.round(node.getBoundingClientRect().top + scrollY),
    );
  assert(!(await hours.isVisible()));
  const [at, closed] = [await place(lever), await place(under)];
  await lever.press("Space");
  await hours.waitFor();
  await hours.fill("12");
  await lever.press("Space");
  await hours.waitFor({ state: "hidden" });
  assert.equal(await place(under), closed);
  await lever.press("Space");
  await lever.press("Space");
  await lever.press("Space");
  await hours.waitFor();
  assert.equal(await hours.inputValue(), "12");
  assert.equal(await place(lever), at);
  // Two presses in one place: the second never reaches what came up under it.
  await lever.click();
  await lever.click();
  await hours.waitFor();

  // On a phone a sheet stands on its foot. It takes its new height only when
  // the finger has gone: the lever that was pressed stays where it was.
  await page.getByRole("button", { name: "Reminders" }).press("Enter");
  const sheet = page.getByRole("dialog");
  for (const name of ["Game day", "Available to sub"]) {
    const inside = sheet.getByRole("switch", { name });
    await inside.click({ trial: true });
    for (let press = 0; press < 2; press++) {
      const before = await top(inside);
      await inside.dispatchEvent("pointerdown");
      await inside.dispatchEvent("pointerup");
      await inside.dispatchEvent("click");
      const after = await inside.evaluate(
        (node) =>
          new Promise((done) => {
            requestAnimationFrame(() =>
              requestAnimationFrame(() =>
                done(Math.round(node.getBoundingClientRect().top)),
              ),
            );
          }),
      );
      assert(
        Math.abs(after - before) <= 1,
        `${name} moved from ${before} to ${after}`,
      );
      // At rest again, wherever the sheet now stands.
      await inside.click({ trial: true });
    }
  }
  await page.keyboard.press("Escape");
}
