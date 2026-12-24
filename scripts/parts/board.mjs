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
  const moreau = place(board, "Left wing, Moreau, 18");
  await moreau.press("ArrowRight");
  assert.equal(await name(page), "Center, Germaine, 00");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Space");
  assert.match(await status.textContent(), /^Picked up Left wing, Moreau, 18/);
  await place(board, "Goal, Goldberg, 33").press("Enter");
  assert.equal(await status.textContent(), "Only a goalie plays in goal");
  await page.keyboard.press("Escape");
  assert.equal(await status.textContent(), "Put back");
  assert.equal(await name(page), "Left wing, Moreau, 18");
  await page.keyboard.press("Space");
  await place(board, "Right wing, open").press("Space");
  assert.equal(await name(page), "Right wing, Moreau, 18");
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
    const moreau = place(board, "Right wing, Moreau, 18");
    await moreau.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await drag(page, moreau, place(board, "Center, Germaine, 00"), touch);
    await place(board, "Center, Moreau, 18").waitFor();
    await place(board, "Right wing, Germaine, 00").waitFor();
    // Not on a refused place, and what was carried goes back.
    await drag(
      page,
      place(board, "Center, Moreau, 18"),
      place(board, "Goal, Goldberg, 33"),
      touch,
    );
    await board.locator("[popover]").waitFor({ state: "detached" });
    await place(board, "Center, Moreau, 18").waitFor();
    assert.equal(await board.locator("[popover]").count(), 0);
    // A press while it is still on its way back is a press of its own.
    await drag(
      page,
      place(board, "Center, Moreau, 18"),
      place(board, "Goal, Goldberg, 33"),
      touch,
    );
    await place(board, "Right wing, Germaine, 00").evaluate((node) =>
      node.click(),
    );
    await place(board, "Center, Moreau, 18").waitFor();
    await page.keyboard.press("Escape");
    await board.locator("[popover]").waitFor({ state: "detached" });
    // A press picks up and a second one puts down.
    await place(board, "Center, Moreau, 18").click();
    await place(board, "Left wing, open").click();
    await place(board, "Left wing, Moreau, 18").waitFor();
  }
  const roll = page.getByRole("group", { name: "Who is here" });
  const dolo = place(roll, "Dolo, 3, alternate");
  await dolo.press("Space");
  assert.equal(await dolo.getAttribute("aria-pressed"), "true");
  await place(roll, "Germaine, 00").press("Enter");
  assert.equal(
    await roll.getByRole("status").textContent(),
    "Germaine answered Out",
  );
  assert.equal(
    await place(roll, "Germaine, 00").getAttribute("aria-pressed"),
    "false",
  );
}
