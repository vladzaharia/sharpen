import assert from "node:assert/strict";

const button = (page, name) => page.getByRole("button", { name, exact: true });

/** Focus stands on the safe button, whatever the question. */
export async function check({ page }) {
  for (const [name, safe] of [
    ["Ask question", "Stay in"],
    ["Ask gone for good", "Keep game"],
    ["Ask not yet possible", "Cancel"],
    ["Ask long question", "Keep them on"],
  ]) {
    const opener = button(page, name);
    await opener.press("Enter");
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await page.waitForFunction(
      (text) => document.activeElement?.textContent === text,
      safe,
    );
    assert.ok(
      await dialog.evaluate((node) => {
        const { left, right } = node.getBoundingClientRect();
        return (
          left >= 0 &&
          right <= innerWidth &&
          node.scrollWidth <= node.clientWidth + 1
        );
      }),
      `${name} is wider than the screen`,
    );
    await page.keyboard.press("Tab");
    // Alone among the controls that work, it keeps the focus.
    if (name !== "Ask not yet possible")
      await page.waitForFunction(
        (text) => document.activeElement?.textContent !== text,
        safe,
      );
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.waitForFunction(
      (text) => document.activeElement?.textContent === text,
      name,
    );
  }
}
