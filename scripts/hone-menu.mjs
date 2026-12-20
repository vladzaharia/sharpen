// @ts-check
/** @param {import("playwright").Page} page @param {string} destination */
export async function visitHone(page, destination) {
  await page
    .locator(".app-nav")
    .getByRole("button", { name: "Hone+", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Hone+", exact: true });
  await dialog.getByRole("link", { name: destination, exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
}
