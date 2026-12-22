// @ts-check
import assert from "node:assert/strict";

/** Every setting stands behind one place, in a group of its own.
 * @param {import("playwright").Page} page */
export async function toSettings(page) {
  const places = page.getByRole("navigation", { name: "Places" });
  const link = page.getByRole("link", { name: "All settings", exact: true });
  const everything = places.getByRole("button", { name: "Everything" });
  const group = places.getByRole("button", {
    name: "Settings",
    exact: true,
    expanded: false,
  });
  await link.or(everything).or(group).first().waitFor();
  if (!(await link.isVisible()))
    await ((await everything.isVisible()) ? everything : group).click();
  await link.click();
}

/** @param {import("playwright").Page} page @param {boolean} on */
export async function setGoalie(page, on) {
  await toSettings(page);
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
  // In the side training is a folded group, headed Hone+ where the team has it;
  // on a phone its places stand in Everything.
  const link = page.getByRole("link", { name: destination, exact: true });
  const places = page.getByRole("navigation", { name: "Places" });
  const everything = places.getByRole("button", { name: "Everything" });
  const training = places.getByRole("button", {
    name: /^(Training|(Hone\+ )*Hone\+)/,
    expanded: false,
  });
  await link.first().or(everything).or(training).first().waitFor();
  if (!(await link.first().isVisible()))
    await ((await everything.isVisible()) ? everything : training).click();
  await link.first().click();
}
