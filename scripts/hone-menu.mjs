// @ts-check
import assert from "node:assert/strict";

/** @param {import("playwright").Page} page @param {boolean} on */
export async function setGoalie(page, on) {
  await page
    .locator(".app-nav")
    .getByRole("link", { name: "Settings", exact: true })
    .click();
  const player = page.getByRole("list", { name: "Player", exact: true });
  const toggle = player.getByRole("switch", {
    name: "Hone+ for Goalies",
    exact: true,
  });
  await toggle.waitFor();
  assert.equal(await toggle.isChecked(), !on);
  if (on) {
    await toggle.focus();
    await toggle.press("Space");
  } else {
    await player
      .locator(".list-row__open")
      .filter({ hasText: "Hone+ for Goalies" })
      .click();
  }
  await toggle
    .and(page.locator(on ? ":checked" : "input:not(:checked)"))
    .and(page.locator(':not([aria-busy="true"])'))
    .waitFor();
}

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
