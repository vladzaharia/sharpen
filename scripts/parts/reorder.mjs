import assert from "node:assert/strict";

export async function check({ page }) {
  const list = page.getByRole("list", { name: "Drills", exact: true }).first();
  const names = async () =>
    (await list.getByRole("listitem").allTextContents()).map((text) =>
      text.slice(0, 5),
    );
  const start = await names();
  const swapped = [start[1], start[0], ...start.slice(2)];
  const grip = list.getByRole("button", {
    name: "Move Tight turns, arrow keys",
  });

  await grip.focus();
  await page.keyboard.press("ArrowDown");
  assert.deepEqual(await names(), swapped);
  assert(await grip.evaluate((node) => node === document.activeElement));
  await page
    .getByRole("status")
    .filter({ hasText: "Tight turns moved to 2 of 4." })
    .waitFor({ state: "attached" });
  // The next key does not wait for the rows.
  await page.keyboard.press("End");
  await page.keyboard.press("Home");
  assert.deepEqual(await names(), start);
  await list.getByRole("button", { name: "Move Give and go up" }).click();
  assert.deepEqual(await names(), swapped);
  await page.keyboard.press("Escape");
  await grip.press("Home");
  assert.deepEqual(await names(), start);

  await page.waitForFunction(() => !document.getAnimations().length);
  for (const cancel of [true, false]) {
    await grip.scrollIntoViewIfNeeded();
    const from = await grip.boundingBox();
    const next = await list.getByRole("listitem").nth(1).boundingBox();
    const x = from.x + from.width / 2;
    const y = from.y + from.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + next.height * 0.8, { steps: 6 });
    // The row follows from where it was a drag, a step after the press.
    const box = await grip.boundingBox();
    assert(Math.abs(box.y - from.y - next.height * 0.8) < next.height * 0.2);
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.deepEqual(await names(), cancel ? start : swapped);
    await page.waitForFunction(
      () =>
        !document.getAnimations().length &&
        !document.querySelector("[data-carries], [data-held]"),
    );
  }
  // A finger that lifts, or is taken away, before it has dragged.
  if (!(await page.evaluate(() => navigator.maxTouchPoints > 0))) return;
  const session = await page.context().newCDPSession(page);
  const send = (type, touchPoints) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints });
  for (const release of ["touchEnd", "touchCancel"]) {
    await grip.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await grip.boundingBox();
    const at = { x: x + width / 2, y: y + height / 2 };
    await send("touchStart", [at]);
    await send("touchMove", [{ x: at.x, y: at.y + 5 }]);
    await list.locator("[data-held]").waitFor({ state: "attached" });
    await send(release, []);
    await list.locator("[data-held]").waitFor({ state: "detached" });
    const before = await names();
    await grip.press("ArrowDown");
    assert.notDeepEqual(await names(), before);
    await grip.press("ArrowUp");
  }
}
