import assert from "node:assert/strict";

export async function check({ page }) {
  const form = page.locator("form").last();
  const field = form.getByLabel("Ends");
  await field.fill("Friday");
  await form.getByRole("button", { name: "Save" }).press("Enter");
  await form.getByText("Choose an end time in the next 24 hours.").waitFor();
  assert.equal(await field.inputValue(), "Friday");
  assert(await field.evaluate((node) => node === document.activeElement));
  const row = page.locator(".inline-form");
  const [input, button] = await Promise.all(
    [row.getByLabel("Search"), row.getByRole("button")].map((item) =>
      item.boundingBox(),
    ),
  );
  if ((page.viewportSize()?.width ?? 0) > 700)
    assert.equal(Math.round(input.height), Math.round(button.height));
}
