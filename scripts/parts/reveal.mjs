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
  // Focus first: a lever below the fold would scroll the page at its first press.
  await lever.focus();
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

  // What is still closing is not asked for.
  const remind = page.getByRole("switch", { name: "Remind me" });
  await remind.press("Space");
  await page.getByLabel("Minutes before").waitFor();
  await remind.evaluate(async (node) => {
    node.click();
    await new Promise((done) => setTimeout(done, 20));
    node.form.requestSubmit();
  });
  await page.getByText("Reminder saved").waitFor({ timeout: 2000 });

  // Focus leaves for a control that can take it.
  await page.getByRole("button", { name: "Done with the note" }).press("Enter");
  const show = page.getByRole("button", { name: "Show the note" });
  assert(
    await show.evaluate((node) => node === document.activeElement),
    "Focus was lost when the note closed",
  );

  // On a phone a sheet stands on its foot. It takes its new height only when
  // the finger has gone: the lever that was pressed stays where it was.
  await page.getByRole("button", { name: "Reminders" }).press("Enter");
  const sheet = page.getByRole("dialog");
  // While a press is fresh the sheet holds its old height and stands still. It
  // rests when it has let go of that height and nothing in it moves.
  const rest = async () =>
    page.waitForFunction(
      (box) =>
        !box.style.height &&
        box
          .getAnimations({ subtree: true })
          .every(({ playState }) => playState !== "running"),
      await sheet.elementHandle(),
    );
  for (const name of ["Game day", "Available to sub"]) {
    const inside = sheet.getByRole("switch", { name });
    await inside.click({ trial: true });
    await rest();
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
      await rest();
    }
  }
  await page.keyboard.press("Escape");
}
