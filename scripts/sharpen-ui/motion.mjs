import { button, checkDisabledAction } from "./shared.mjs";

async function checkMotion(page, tab) {
  const root = page.locator('fieldset[aria-labelledby="attendance"]');
  const count = (n) =>
    root.getByRole("status").filter({ hasText: new RegExp(`^${n}$`) });
  await button(root, "Add skater").press("Enter");
  await count(2).waitFor();
  await button(root, "Remove skater").click();
  await count(1).waitFor();
  await button(root, "Add skater").press(tab);
  await checkDisabledAction(page, "Remove skater", "Enter", () =>
    count(0).isVisible(),
  );
}

export async function check({ page, tab }) {
  await checkMotion(page, tab);
}
