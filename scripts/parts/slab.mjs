import assert from "node:assert/strict";

const pressed = (group) =>
  group.locator('[aria-pressed="true"]').allTextContents();

export async function check({ page }) {
  // An arrow key moves the focus and sends nothing.
  const answer = page.getByRole("group", { name: "Can you sub?" });
  const at = (name) => answer.getByRole("button", { name, exact: true });
  await at("In").focus();
  await page.keyboard.press("ArrowRight");
  assert(await at("Maybe").evaluate((node) => node.matches(":focus-visible")));
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowRight");
  assert.deepEqual(await pressed(answer), []);
  await page.keyboard.press("Enter");
  assert.deepEqual(await pressed(answer), ["In"]);

  // A second press while the thumb still moves is the one that counts.
  await at("Out").click();
  await at("Maybe").click();
  assert.deepEqual(await pressed(answer), ["Maybe"]);
  await page.waitForFunction(() => {
    const row = document.querySelector('[aria-label="Can you sub?"]');
    const box = row.querySelector("[data-on]").getBoundingClientRect();
    const thumb = row.querySelector(".ui-slab__thumb").getBoundingClientRect();
    return (
      Math.abs(thumb.left - box.left) < 1 && Math.abs(thumb.top - box.top) < 1
    );
  });

  // What is not confirmed is not said to hold, and goes back when refused.
  const sent = page.getByRole("group", { name: "Sent answer" });
  await sent.getByRole("button", { name: "Out" }).click();
  assert.equal(await sent.getAttribute("aria-busy"), "true");
  assert.deepEqual(await pressed(sent), ["In"]);
  await sent.locator("[data-on]").filter({ hasText: "Out" }).waitFor();
  await sent.locator("[data-on]").filter({ hasText: "In" }).waitFor();
  assert.equal(await sent.getAttribute("aria-busy"), null);

  // A setting is a radio group.
  const period = page.getByRole("radiogroup", { name: "Period" }).first();
  await period.getByRole("radio", { name: "2" }).press("ArrowRight");
  assert(await period.getByRole("radio", { name: "3" }).isChecked());

  const closed = page.getByRole("group", { name: "Closed answer" });
  await closed.getByRole("button", { name: "Out" }).press("Enter");
  assert.deepEqual(await pressed(closed), ["Maybe"]);
  await page.getByText("Answers closed at 6:00 PM").last().waitFor();

  // No words leave their part, at any size.
  const cut = await page.evaluate(() =>
    [...document.querySelectorAll(".ui-slab__words")]
      .filter((node) => node.scrollWidth > node.clientWidth)
      .map((node) => node.textContent),
  );
  assert.deepEqual(cut, []);

  // The former answer: an arrow moves, and only a press sends.
  const former = page.getByRole("radiogroup", { name: "Former answer" });
  const radio = (name) => former.getByRole("radio", { name, exact: true });
  await radio("In").focus();
  await page.keyboard.press("ArrowRight");
  assert(await radio("Maybe").evaluate((n) => n === document.activeElement));
  assert(await radio("In").isChecked(), "An arrow key sent an answer");
  await page.keyboard.press("Space");
  assert(await radio("Maybe").isChecked());
}
