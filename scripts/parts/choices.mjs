import assert from "node:assert/strict";

export async function check({ page }) {
  const post = page.getByRole("switch", { name: "Weekly post" });
  await post.press("Space");
  assert(await post.isChecked());
  const blocked = page.getByRole("switch", { name: "Blocked" });
  await blocked.press("Space");
  assert(!(await blocked.isChecked()));
  const group = page.getByRole("group", { name: "Blocked" });
  await group.getByRole("radio", { name: "Center" }).press("ArrowDown");
  assert(await group.getByRole("radio", { name: "Center" }).isChecked());

  // Blocked fields are read and tabbed through, never changed or opened.
  const code = page.getByLabel("Rink code");
  await code.focus();
  await page.keyboard.type("9");
  assert.equal(await code.inputValue(), "4481");
  await page.keyboard.press("Tab");
  const sheet = page.getByRole("combobox", { name: "Sheet" });
  assert(await sheet.evaluate((node) => node === document.activeElement));
  const list = page.getByRole("listbox");
  for (const key of ["Enter", "ArrowDown", "Space"])
    await page.keyboard.press(key);
  await sheet.click({ force: true });
  await page.waitForTimeout(100);
  assert.equal(await list.count(), 0, "A blocked list opened");
}
