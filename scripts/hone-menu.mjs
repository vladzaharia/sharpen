// @ts-check
import assert from "node:assert/strict";
import { closeAccount, openAccount } from "./account-controls.mjs";

/** On the bar of a phone; wider, in the side's group of games.
 * @param {import("playwright").Page} page */
async function toCalendar(page) {
  const places = page.getByRole("navigation", { name: "Places" });
  // In the side its name ends with a count.
  const link = places.getByRole("link", { name: /^Calendar/ });
  const games = places.getByRole("button", { name: "Games", expanded: false });
  await link.or(games).first().waitFor();
  if (!(await link.isVisible())) await games.click();
  await link.click();
}

/** The goalie switch stands in the account, over whichever page is open.
 * @param {import("playwright").Page} page */
export async function openGoalie(page) {
  const panel = await openAccount(page);
  const toggle = panel.getByRole("switch", {
    name: "Hone+ for Goalies",
    exact: true,
  });
  await toggle.waitFor();
  return toggle;
}

/** Saved over the calendar, where no film is being read.
 * @param {import("playwright").Page} page @param {boolean} on */
export async function setGoalie(page, on) {
  await toCalendar(page);
  await page.getByRole("heading", { name: "Calendar", level: 1 }).waitFor();
  const toggle = await openGoalie(page);
  assert.equal(await toggle.isChecked(), !on);
  if (on) {
    await toggle.focus();
    await toggle.press("Space");
  } else {
    // The name is part of the switch.
    await toggle.getByText("Hone+ for Goalies", { exact: true }).click();
  }
  await toggle
    .and(page.locator(`[aria-checked="${on}"]:not([aria-busy="true"])`))
    .waitFor();
  await closeAccount(page);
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
