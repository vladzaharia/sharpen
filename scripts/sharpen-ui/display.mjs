import assert from "node:assert/strict";
import { button, checkDisabledAction, focused } from "./shared.mjs";

async function checkMotion(page, tab) {
  await button(page, "Add skater").press("Enter");
  await page.getByText("2 skaters", { exact: true }).waitFor();
  await button(page, "Remove skater").click();
  await page.getByText("1 skater", { exact: true }).waitFor();
  await button(page, "Add skater").press(tab);
  await checkDisabledAction(page, "Remove skater", "Enter", () =>
    page.getByText("0 skaters", { exact: true }).isVisible(),
  );
  await focused(
    page,
    page.locator("summary").filter({ hasText: "for Motion" }),
  );
}

async function checkColors(page, tab) {
  const picker = page.getByRole("combobox", { name: "Accent" });
  const apply = button(page, "Apply to page");
  const reset = button(page, "Reset page");
  assert(await reset.isDisabled());
  // Read the resting fill even if a previous action left the pointer here.
  await page.mouse.move(0, 0);
  for (const [color, fill, ink] of [
    ["#123664", "rgb(18, 54, 100)", "rgb(255, 255, 255)"],
    ["#ffbc64", "rgb(255, 188, 100)", "rgb(0, 0, 0)"],
  ]) {
    await picker.selectOption(color);
    assert.deepEqual(
      await apply.evaluate((el) => [
        getComputedStyle(el).backgroundColor,
        getComputedStyle(el).color,
      ]),
      [fill, ink],
    );
    await apply.press("Enter");
    await page.waitForFunction(
      (color) =>
        document.documentElement.style.getPropertyValue("--primary") === color,
      color,
    );
    await button(page, "Preview dialog").press("Enter");
    const save = button(page, "Done");
    await save.waitFor();
    assert.equal(
      await save.evaluate((el) => getComputedStyle(el).backgroundColor),
      fill,
    );
    await page.keyboard.press("Escape");
    await focused(page, button(page, "Preview dialog"));
  }
  const isReset = () =>
    !document.documentElement.style.getPropertyValue("--primary");
  await reset.click();
  await page.waitForFunction(isReset);
  await apply.click();
  await apply.press(tab);
  await checkDisabledAction(page, "Reset page", "Space", () =>
    page.evaluate(isReset),
  );
  await focused(
    page,
    page.locator("summary").filter({ hasText: "for Team colors" }),
  );
}

export async function check({ page, tab }) {
  await checkMotion(page, tab);
  await checkColors(page, tab);
}
