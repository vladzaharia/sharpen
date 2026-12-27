import assert from "node:assert/strict";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const dialog = (page, name) => page.getByRole("dialog", { name });
const rested = (page) =>
  page.waitForFunction(
    () => !document.getAnimations().some((a) => a.playState === "running"),
  );
const gone = async (page) => {
  await page.waitForFunction(
    () => !document.querySelector('[role="dialog"], [data-leaving]'),
  );
};
const focused = (_page, target) =>
  target.evaluate(
    (node) =>
      new Promise((resolve, reject) => {
        const until = performance.now() + 2000;
        const look = () => {
          if (document.activeElement === node) resolve();
          else if (performance.now() > until)
            reject(
              new Error(
                `Focus is on ${document.activeElement?.outerHTML.slice(0, 120)}`,
              ),
            );
          else requestAnimationFrame(look);
        };
        look();
      }),
  );

/** A finger: down, along the points, and up unless it is held. */
async function pull(page, points, { hold = 0 } = {}) {
  const session = await page.context().newCDPSession(page);
  const send = (type, touchPoints) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints });
  const [first, ...rest] = points;
  await send("touchStart", [first]);
  for (const point of rest) {
    await send("touchMove", [point]);
    // Without a rest at the end it is a flick, which has to stay quick.
    if (hold) await page.evaluate(() => new Promise(requestAnimationFrame));
  }
  if (hold) await page.waitForTimeout(hold);
  await send("touchEnd", []);
}
const down = (x, y, by, steps = 8) =>
  Array.from({ length: steps + 1 }, (_, step) => ({
    x,
    y: y + (by * step) / steps,
  }));

async function pulls(page) {
  const open = button(page, "Open drawing first");
  const sheet = dialog(page, "Tonight");
  const height = async () => (await sheet.boundingBox()).height;
  const place = async () => (await sheet.boundingBox()).y;
  const show = async () => {
    await open.click();
    await sheet.waitFor();
    await rested(page);
  };
  await show();
  const x = page.viewportSize().width / 2;
  const top = await place();
  const body = sheet.locator(".layer-body");

  // Let go before a third of the way, after a rest: it returns.
  await pull(page, down(x, top + 50, 90), { hold: 150 });
  await rested(page);
  assert.ok(Math.abs((await place()) - top) < 1, "The sheet did not return");
  // A second finger's pull takes it while it still settles.
  await pull(page, down(x, top + 50, 90), { hold: 150 });
  await pull(page, down(x, top + 80, 40), { hold: 150 });
  await rested(page);
  assert.ok(Math.abs((await place()) - top) < 1, "A caught sheet stayed off");

  // The content scrolls first and lets go only from its top.
  await body.evaluate((node) => {
    node.scrollTop = 200;
  });
  await pull(page, down(x, top + 300, 120), { hold: 150 });
  await rested(page);
  assert.ok(await sheet.isVisible(), "A scrolled sheet let go");
  assert.ok(Math.abs((await place()) - top) < 1, "A scrolled sheet moved");
  await body.evaluate((node) => {
    node.scrollTop = 0;
  });
  await pull(page, down(x, top + 300, (await height()) / 2, 12), {
    hold: 150,
  });
  await gone(page);
  await focused(page, open);

  // A flick from the head.
  await show();
  await pull(page, down(x, top + 40, 200, 4));
  await gone(page);

  // A slider keeps the finger.
  await button(page, "Open long form").click();
  const form = dialog(page, "Add game");
  const slider = form.getByRole("slider");
  await slider.scrollIntoViewIfNeeded();
  await rested(page);
  const box = await slider.boundingBox();
  await pull(page, down(box.x + box.width / 2, box.y + box.height / 2, 300, 4));
  assert.ok(await form.isVisible(), "A pull on a slider closed the sheet");
  await page.keyboard.press("Escape");
  await gone(page);

  // Busy: it gives a little and stays.
  await button(page, "Open busy sheet").click();
  const busy = dialog(page, "Announcement");
  await button(busy, "Post").click();
  await rested(page);
  const rest = (await busy.boundingBox()).y;
  await pull(page, down(x, rest + 40, 300, 4));
  await page.keyboard.press("Escape");
  await rested(page);
  assert.ok(Math.abs((await busy.boundingBox()).y - rest) < 1);
  await button(busy, "Stop").click();
  await page.keyboard.press("Escape");
  await gone(page);

  // It asks first: the sheet is back in its place under the question.
  await button(page, "Open sheet that asks").click();
  const draft = dialog(page, "Draft");
  await rested(page);
  const at = (await draft.boundingBox()).y;
  await pull(page, down(x, at + 40, 200, 4));
  await focused(page, button(page, "Keep writing"));
  await rested(page);
  assert.ok(
    Math.abs((await page.locator(".sheet").boundingBox()).y - at) < 1,
    "The sheet did not come back under its question",
  );
  await button(page, "Discard").click();
  await gone(page);
}

export async function check({ page }) {
  const { width, height } = page.viewportSize();
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);

  // A layer that says no to Back has not closed.
  await button(page, "Open sheet that stays").click();
  const stays = dialog(page, "Stays");
  await button(stays, "Press back").click();
  await stays.getByRole("status").getByText("false", { exact: true }).waitFor();
  await button(stays, "Done").click();
  await gone(page);

  // Focus goes in, stays in and comes back.
  const more = button(page, "Open sheet with more on it");
  await more.press("Enter");
  const sheet = dialog(page, "Moreau");
  const first = button(sheet, "More");
  await focused(page, first);
  for (let step = 0; step < 6; step++) {
    await page.keyboard.press("Tab");
    await sheet.locator(":focus").waitFor();
  }
  // A menu in a sheet: Escape closes the menu alone.
  await first.press("Enter");
  const menu = page.getByRole("menu", { name: "More" });
  await menu.waitFor();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  await focused(page, first);
  // A question opened from a menu gives focus back to the menu's button.
  await first.press("Enter");
  await focused(page, menu.getByRole("menuitem", { name: "Copy" }));
  await page.keyboard.press("End");
  await focused(page, menu.getByRole("menuitem", { name: "Take off" }));
  await page.keyboard.press("Enter");
  await focused(page, button(page, "Keep Moreau"));
  await page.keyboard.press("Escape");
  await focused(page, first);
  // A receipt over a sheet: its Undo can be pressed and the sheet stays.
  await button(sheet, "Move to Line 1").click();
  await rested(page);
  await button(page, "Undo").click();
  await page.getByText("Undone").waitFor({ state: "attached" });
  assert.ok(await sheet.isVisible(), "Undo closed the sheet under it");
  // Two layers close at once.
  await button(sheet, "Take off Line 2").click();
  await focused(page, button(page, "Keep Moreau"));
  await button(page, "Take off").click();
  await gone(page);
  await focused(page, more);
  await page.locator(".toast").click({ position: { x: 90, y: 30 } });
  await page.locator(".toast").waitFor({ state: "detached" });

  // The row a question was opened from goes a moment later.
  await button(page, "Remove Germaine").press("Enter");
  await focused(page, button(page, "Keep Germaine"));
  await button(page, "Remove").click();
  await button(page, "Remove Germaine").waitFor({ state: "detached" });
  await focused(page, button(page, "Remove Shoresy"));

  // Turning the screen keeps the sheet, its words and focus.
  await button(page, "Open long form").click();
  const form = dialog(page, "Add game");
  const rink = form.getByRole("textbox", { name: "Rink" });
  await rink.fill("North");
  for (const wide of [1200, 700, width]) {
    await page.setViewportSize({ width: wide, height });
    await focused(page, rink);
    assert.equal(await rink.inputValue(), "North");
  }
  // The page hears of a new width a frame later, and it is measured from that
  // height: the keyboard comes after, as it does on a phone.
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
  // The keyboard of a phone takes half of the screen.
  await page.setViewportSize({ width, height: 420 });
  const send = button(form, "Add game");
  // While a phone's keyboard is up the act leaves the sheet to the field: it is back without it.
  const keys =
    height - 420 > 150 &&
    (await page.evaluate(() => matchMedia("(pointer: coarse)").matches));
  if (keys) {
    await send.waitFor({ state: "hidden" });
    await rink.blur();
  }
  await send.scrollIntoViewIfNeeded();
  // The sheet follows the smaller window a moment later.
  await page.waitForFunction(
    (node) => {
      const { top, bottom } = node.getBoundingClientRect();
      return innerHeight === 420 && top >= 0 && bottom <= innerHeight + 1;
    },
    await send.elementHandle(),
  );
  await page.setViewportSize({ width, height });
  await page.keyboard.press("Escape");
  await gone(page);

  if (touch && width < 1100 && !(await page.evaluate(() => innerWidth < 330)))
    await pulls(page);
}
