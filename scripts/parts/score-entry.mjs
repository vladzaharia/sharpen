import assert from "node:assert/strict";

export async function check({ page }) {
  const board = page.locator("main .ui-score-entry").first();
  const says = (words) =>
    page.waitForFunction(
      (text) =>
        document
          .querySelector("main .ui-score-entry")
          .getAttribute("aria-label") === text,
      words,
    );
  const button = (name) => board.getByRole("button", { name, exact: true });
  const home = board.getByRole("textbox", { name: "Ice Owls, goals" });

  await says("Ice Owls vs Northshore, no score yet");
  await button("Ice Owls, one more").click();
  await says("Ice Owls 1, Northshore 0");
  await button("Northshore, one more").dblclick();
  await says("Ice Owls 1, Northshore 2");
  await board
    .getByRole("status")
    .filter({ hasText: "Ice Owls 1, Northshore 2" })
    .waitFor({ state: "attached" });

  await home.press("ArrowUp");
  await says("Ice Owls 2, Northshore 2");
  await home.press("ArrowDown");
  await says("Ice Owls 1, Northshore 2");
  // Typing replaces what stands there.
  await button("Ice Owls, one less").focus();
  await home.focus();
  await page.keyboard.type("4");
  await says("Ice Owls 4, Northshore 2");
  // An emptied field keeps the score.
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Tab");
  await says("Ice Owls 4, Northshore 2");
  assert.equal(await home.inputValue(), "4");

  await home.focus();
  await home.hover();
  await page.mouse.wheel(0, -60);
  await says("Ice Owls 5, Northshore 2");

  await page.getByRole("button", { name: "Save score" }).first().click();
  await page.locator('main .ui-score-entry[data-won="home"]').first().waitFor();
}
