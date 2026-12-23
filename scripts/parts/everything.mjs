import assert from "node:assert/strict";

/** The list of places by keyboard, the search over it, and Back. */
export async function check({ page }) {
  const field = page.getByRole("combobox", { name: "Find anything" });
  const results = page.getByRole("listbox", { name: "Results" });
  const press = (key) => page.keyboard.press(key);
  const opener = page.getByRole("button", { name: "Everything", exact: true });
  const beside = page.viewportSize().width >= 768;
  const view = (name) =>
    page.locator(`.shell-everything[data-view=${name}]`).waitFor({
      state: name === "away" ? "attached" : "visible",
    });
  const [shut, open] = beside ? ["pane", "wide"] : ["away", "page"];
  const chosen = () =>
    field.evaluate(
      (input) =>
        document.getElementById(input.getAttribute("aria-activedescendant"))
          ?.textContent,
    );
  const path = () => page.evaluate(() => location.pathname);
  const start = await path();

  // Both keys open it with the field ready. Escape gives the focus back.
  await opener.focus();
  await press("/");
  await view(open);
  assert(await field.evaluate((input) => input === document.activeElement));
  assert.equal(
    await opener.evaluate((node) => !!node.closest("[inert]")),
    true,
  );
  await press("Escape");
  await view(shut);
  assert(await opener.evaluate((node) => node === document.activeElement));
  await press("Control+k");
  await view(open);

  // Without words the arrows walk the places, and up from the first is the field.
  await press("ArrowDown");
  const first = await page.evaluate(() => document.activeElement.textContent);
  await press("ArrowDown");
  assert.notEqual(
    await page.evaluate(() => document.activeElement.textContent),
    first,
  );
  await press("ArrowUp");
  await press("ArrowUp");
  assert(await field.evaluate((input) => input === document.activeElement));

  // The arrows choose among the results while the field keeps the focus.
  await field.fill("s");
  await results.waitFor();
  const best = await chosen();
  assert(best);
  await press("ArrowDown");
  assert.notEqual(await chosen(), best);
  await press("ArrowUp");
  assert.equal(await chosen(), best);
  assert.equal(
    await results.getByRole("option", { selected: true }).count(),
    1,
  );
  assert(await field.evaluate((input) => input === document.activeElement));

  // Nothing found is said, and shows the way back.
  await field.fill("zzzz");
  await page.getByRole("status").getByText("Nothing by that name").waitFor();
  assert.equal(await field.getAttribute("aria-expanded"), "false");
  await page.getByRole("button", { name: "Show everything" }).press("Enter");
  assert.equal(await field.inputValue(), "");
  assert(await field.evaluate((input) => input === document.activeElement));

  // Back closes the layer and stays on the page.
  await page.goBack();
  await view(shut);
  assert.equal(await path(), start);

  // Another word finds a place, and Enter goes there.
  await press("/");
  await view(open);
  await field.fill("help");
  assert.match(await chosen(), /Guides/);
  await page.getByRole("status").getByText("1 result").waitFor();
  await press("Enter");
  await view(shut);
  assert.match(await path(), /\/guides/);
  if (!beside) return;

  // The pane opens the group of the place, and a press on another one is remembered.
  const place = page.getByRole("navigation", { name: "Places" });
  const group = (name) => place.getByRole("button", { name, exact: true });
  assert.equal(await group("Settings").getAttribute("aria-expanded"), "true");
  assert.match(
    await place.locator("[aria-current=page]").textContent(),
    /Guides/,
  );
  await group("Settings").press("Enter");
  assert.equal(await group("Settings").getAttribute("aria-expanded"), "false");
  await field.fill("help");
  await press("Escape");
  assert.equal(await field.inputValue(), "");
  assert.equal(await group("Settings").getAttribute("aria-expanded"), "false");
}
