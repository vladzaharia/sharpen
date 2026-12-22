// @ts-check

/** @param {import("playwright").Page | import("playwright").FrameLocator} page */
export const accountTrigger = (page) =>
  page.getByRole("banner").getByRole("button", { name: /^My account/ });

/** @param {import("playwright").Page | import("playwright").FrameLocator} page */
export async function openAccount(page) {
  await accountTrigger(page).click();
  const panel = page.getByRole("dialog", { name: "My account", exact: true });
  await panel.waitFor();
  return panel;
}

/** @param {import("playwright").Page} page @param {string} [server] */
export async function openServers(page, server) {
  const panel = await openAccount(page);
  await panel
    .getByRole("button", {
      name: server ? `Switch server, ${server}` : /^Switch server/,
      exact: !!server,
    })
    .click();
  const choices = page.getByRole("dialog", { name: "Switch server" });
  await choices.waitFor();
  return choices;
}

/** @param {import("playwright").Page} page @param {string} [team] */
export async function openTeams(page, team) {
  const panel = await openAccount(page);
  await panel
    .getByRole("button", {
      name: team ? `Switch team, ${team}` : /^(Switch|Choose) team/i,
      exact: !!team,
    })
    .click();
  const choices = page.getByRole("dialog", { name: "Team", exact: true });
  await choices.waitFor();
  return choices;
}

/** A place of the app: in the side, or through Everything where only the bar stands.
 * @param {import("playwright").Page} page @param {string} name */
export async function toPlace(page, name) {
  const link = page.getByRole("link", { name, exact: true });
  if (!(await link.first().isVisible()))
    await page.getByRole("button", { name: "Everything", exact: true }).click();
  await link.first().click();
}
