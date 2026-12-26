import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

export async function check({ page }) {
  // A fault that comes after the person moved on leaves them there.
  const nickname = page.getByLabel("Nickname");
  await page.getByRole("button", { name: "Keep number" }).press("Enter");
  await nickname.focus();
  await page.getByText(asSaid("That number was taken.")).waitFor();
  assert(
    await nickname.evaluate((node) => node === document.activeElement),
    "A late fault took focus",
  );

  const form = page.locator("form").last();
  const field = form.getByLabel("Ends");
  await field.fill("Friday");
  await form.getByRole("button", { name: "Save" }).press("Enter");
  await form
    .getByText(asSaid("Choose an end time in the next 24 hours."))
    .waitFor();
  assert.equal(await field.inputValue(), "Friday");
  assert(await field.evaluate((node) => node === document.activeElement));
  // Without a form the answer to a button still takes the hand to the fault.
  const starts = page.getByLabel("Starts");
  await page.getByRole("button", { name: "Book" }).press("Enter");
  await page.getByText(asSaid("That slot is taken.")).waitFor();
  assert(await starts.evaluate((node) => node === document.activeElement));
  // Whoever has moved on is left alone.
  await page.getByRole("button", { name: "Book" }).press("Enter");
  await page.getByLabel("Rink sheet").focus();
  await page.getByText(asSaid("That slot is taken.")).waitFor();
  assert.equal(
    await page.evaluate(() => document.activeElement.labels[0].textContent),
    "Rink sheet",
  );

  // A list opens, is walked and closed by the keys, and gives focus back.
  const rink = page.getByRole("combobox", { name: "Rink" }).last();
  await rink.press("Enter");
  const list = page.getByRole("listbox");
  await list.waitFor();
  const on = (name) =>
    page.waitForFunction(
      (name) => document.activeElement.textContent.startsWith(name),
      name,
    );
  await on("North");
  // The list answers the arrows once it has marked where one stands.
  await list.locator("[data-highlighted]", { hasText: /^North/ }).waitFor();
  await page.keyboard.press("ArrowDown");
  await on("The very long");
  await page.keyboard.press("Enter");
  await list.waitFor({ state: "hidden" });
  assert.match(await rink.textContent(), /very long/);
  assert(await rink.evaluate((node) => node === document.activeElement));

  const row = page.locator(".inline-form");
  const [input, button] = await Promise.all(
    [row.getByLabel("Search"), row.getByRole("button")].map((item) =>
      item.boundingBox(),
    ),
  );
  if ((page.viewportSize()?.width ?? 0) > 700)
    assert.equal(Math.round(input.height), Math.round(button.height));
}
