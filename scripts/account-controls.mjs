// @ts-check

/** In the header, and on My apps on the back of the sweater under it.
 * @param {import("playwright").Page | import("playwright").FrameLocator} page */
export const accountTrigger = (page) =>
  page.getByRole("button", { name: /^My account/ });

/** A sheet on a phone, a card in the corner wider: a dialog at every width.
 * @param {import("playwright").Page | import("playwright").FrameLocator} page */
export const accountPanel = (page) => {
  const name = { name: "My account", exact: true };
  return page.getByRole("dialog", name);
};

/** The header's app switch: a button in the frame, a link in Front Office's header. An
 * installed app has a way home there instead.
 * @param {import("playwright").Page} page */
export const appSwitch = (page) => {
  const banner = page.getByRole("banner");
  return banner
    .getByRole("button", { name: /, switch app$/ })
    .or(banner.getByRole("link", { name: /, Switch apps$/ }));
};

/** Back to the page this one belongs to: in the header on a phone, in the page wider.
 * @param {import("playwright").Page} page */
export const backControl = (page) =>
  page
    .getByRole("banner")
    .getByRole("button", { name: "Back", exact: true })
    .or(page.getByRole("link", { name: /^Back( to |$)/ }))
    .first();

/** @param {import("playwright").Page | import("playwright").FrameLocator} page */
export async function openAccount(page) {
  await accountTrigger(page).click();
  const panel = accountPanel(page);
  await panel.waitFor();
  return panel;
}

/** @param {import("playwright").Page} page @param {string} [club] */
export async function openClubs(page, club) {
  const panel = await openAccount(page);
  await panel
    .getByRole("button", {
      name: club ? `Switch club, ${club}` : /^Switch club/,
      exact: !!club,
    })
    .click();
  const choices = panel.getByRole("region", { name: "Switch club" });
  await choices.waitFor();
  return choices;
}

/** Rally's teams stand on the card itself; elsewhere the team's patch opens them.
 * @param {import("playwright").Page} page @param {string} [team] The one shown now. */
export async function openTeams(page, team) {
  const panel = await openAccount(page);
  const patch = panel.getByRole("button", {
    name: team ? `Switch team, ${team}` : /^(Switch|Choose) team/i,
    exact: !!team,
  });
  const card = panel.getByRole("group", { name: "Team", exact: true });
  await patch.or(card).first().waitFor();
  if (await card.count()) {
    if (team)
      await card.getByRole("button", { name: team, pressed: true }).waitFor();
    return card;
  }
  await patch.click();
  const choices = panel.getByRole("region", { name: "Team", exact: true });
  await choices.waitFor();
  return choices;
}

/** One team of the open choice.
 * @param {import("playwright").Page} page @param {string | RegExp} name */
export const teamChoice = (page, name) =>
  accountPanel(page)
    .getByRole("group", { name: "Team", exact: true })
    .getByRole("button", { name });

/** Escape shuts the account; it stays open over a new team.
 * @param {import("playwright").Page} page */
export async function closeAccount(page) {
  await page.keyboard.press("Escape");
  await accountPanel(page).waitFor({ state: "hidden" });
}

/** @param {import("playwright").Page} page @param {string | RegExp} name @param {string} [from] */
export async function pickTeam(page, name, from) {
  const choices = await openTeams(page, from);
  await teamChoice(page, name).click();
  await choices.waitFor({ state: "hidden" });
  // Where the address names the team, the whole account shuts with the choice.
  if (await accountPanel(page).isVisible()) await closeAccount(page);
}

/** Front Office narrows the page it is on: its teams stand on the card itself.
 * @param {import("playwright").Page} page @param {string} on @param {string} name */
export async function showTeam(page, on, name) {
  const panel = await openAccount(page);
  const shown = panel.getByRole("region", { name: `Show on ${on}` });
  // The office's menu shuts as the page takes the new team.
  await shown.getByRole("button", { name }).click();
  await panel.waitFor({ state: "hidden" });
}

/** Front Office narrows the page it is on: its teams stand on the card itself.
 * @param {import("playwright").Page} page @param {string} on @param {string} name */
export async function showTeam(page, on, name) {
  const panel = await openAccount(page);
  const shown = panel.getByRole("region", { name: `Show on ${on}` });
  await shown.getByRole("button", { name }).click();
  await shown.getByRole("button", { name, pressed: true }).waitFor();
  await closeAccount(page);
}

/** A place of the app: in the side, or through Everything where only the bar stands.
 * @param {import("playwright").Page} page @param {string} name */
export async function toPlace(page, name) {
  const link = page.getByRole("link", { name, exact: true });
  const all = page.getByRole("button", { name: "Everything", exact: true });
  const side = page.getByRole("navigation", { name: "Places" });
  // Whichever this width has, once the frame has drawn it.
  await all.or(side).filter({ visible: true }).first().waitFor();
  // A team's places are drawn once its read lands, in groups that may be shut.
  // Count the groups only when the place stands in one of them.
  await page
    .getByRole("link", { name, exact: true, includeHidden: true })
    .first()
    .waitFor({ state: "attached" });
  if (!(await link.first().isVisible())) {
    if (await all.isVisible()) await all.click();
    else {
      // The side keeps the other groups shut: open each in turn until the
      // place shows. Opening one can shut another, so go through them once.
      const folds = side.locator("button[aria-expanded]");
      const count = await folds.count();
      for (let i = 0; i < count && !(await link.first().isVisible()); i++)
        if ((await folds.nth(i).getAttribute("aria-expanded")) === "false")
          await folds.nth(i).click();
    }
  }
  await link.first().click();
}
