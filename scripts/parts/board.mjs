import assert from "node:assert/strict";

const name = (page) =>
  page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
const place = (board, words) =>
  board.getByRole("button", { name: words, exact: true });

/** Space picks up, the arrows choose, a refused place says why. */
async function carry(page, label) {
  const board = page.getByRole("group", { name: label, exact: true });
  const status = board.getByRole("status");
  assert.equal(await board.locator('[tabindex="0"]').count(), 1);
  const bo = place(board, "Left wing, Bo, 8");
  await bo.press("ArrowRight");
  assert.equal(await name(page), "Center, Rae, 9");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Space");
  assert.match(await status.textContent(), /^Picked up Left wing, Bo, 8/);
  await place(board, "Goal, Dee, 31").press("Enter");
  assert.equal(await status.textContent(), "Only a goalie plays in goal");
  await page.keyboard.press("Escape");
  assert.equal(await status.textContent(), "Put back");
  assert.equal(await name(page), "Left wing, Bo, 8");
  await page.keyboard.press("Space");
  await place(board, "Right wing, open").press("Space");
  assert.equal(await name(page), "Right wing, Bo, 8");
  await place(board, "Left wing, open").waitFor();
  return board;
}

/** Press, carry and let go, with a finger or the mouse. */
async function drag(page, from, to, touch) {
  const [a, b] = [await from.boundingBox(), await to.boundingBox()];
  const at = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  const [start, end] = [at(a), at(b)];
  const half = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  if (!touch) {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(half.x, half.y, { steps: 4 });
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await page.mouse.up();
    return;
  }
  const session = await page.context().newCDPSession(page);
  const send = (type, points) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints: points });
  await send("touchStart", [start]);
  await send("touchMove", [half]);
  await send("touchMove", [end]);
  await send("touchEnd", []);
}

export async function check({ page }) {
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
  for (const label of ["Lineup", "Lineup on the ice"]) {
    const board = await carry(page, label);
    const bo = place(board, "Right wing, Bo, 8");
    await bo.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await drag(page, bo, place(board, "Center, Rae, 9"), touch);
    await place(board, "Center, Bo, 8").waitFor();
    await place(board, "Right wing, Rae, 9").waitFor();
    // Not on a refused place, and what was carried goes back.
    await drag(
      page,
      place(board, "Center, Bo, 8"),
      place(board, "Goal, Dee, 31"),
      touch,
    );
    await board.locator("[popover]").waitFor({ state: "detached" });
    await place(board, "Center, Bo, 8").waitFor();
    assert.equal(await board.locator("[popover]").count(), 0);
    // A press while it is still on its way back is a press of its own.
    await drag(
      page,
      place(board, "Center, Bo, 8"),
      place(board, "Goal, Dee, 31"),
      touch,
    );
    await place(board, "Right wing, Rae, 9").evaluate((node) => node.click());
    await place(board, "Center, Bo, 8").waitFor();
    await page.keyboard.press("Escape");
    await board.locator("[popover]").waitFor({ state: "detached" });
    // A press picks up and a second one puts down.
    await place(board, "Center, Bo, 8").click();
    await place(board, "Left wing, open").click();
    await place(board, "Left wing, Bo, 8").waitFor();
  }
  const roll = page.getByRole("group", { name: "Who is here" });
  const nik = place(roll, "Nik, 4, alternate");
  await nik.press("Space");
  assert.equal(await nik.getAttribute("aria-pressed"), "true");
  await place(roll, "Rae, 9").press("Enter");
  assert.equal(
    await roll.getByRole("status").textContent(),
    "Rae answered Out",
  );
  assert.equal(
    await place(roll, "Rae, 9").getAttribute("aria-pressed"),
    "false",
  );
}
