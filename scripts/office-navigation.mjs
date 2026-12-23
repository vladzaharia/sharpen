import assert from "node:assert/strict";
import { accountPanel, openAccount } from "./account-controls.mjs";

/** Touch needs 44px. A wide page under a fine pointer has 40px controls. */
export const targetSize = (page) =>
  page.evaluate(() =>
    matchMedia("(min-width: 68.75em) and (pointer: fine)").matches ? 40 : 44,
  );

/** Check the actual control, including the clickable label around a checkbox. */
export async function assertTapTargets(controls) {
  const size = await targetSize(controls.page());
  const targets = await controls.evaluateAll((nodes) =>
    nodes.map((node) => {
      const target = node.labels?.[0] ?? node;
      const { width, height } = target.getBoundingClientRect();
      // A box between two pixels measures up to a 64th of one less than it is.
      const whole = (px) => Math.round(px * 10) / 10;
      return {
        name: node.getAttribute("aria-label") || target.textContent.trim(),
        width: whole(width),
        height: whole(height),
        cursor: getComputedStyle(target).cursor,
      };
    }),
  );
  assert.ok(targets.length > 0, `Missing tap targets: ${controls}`);
  for (const target of targets)
    assert.ok(
      target.width >= size &&
        target.height >= size &&
        target.cursor === "pointer",
      `Tap target: ${JSON.stringify(target)}`,
    );
}

const everything = (page) =>
  page.getByRole("button", { name: "Everything", exact: true });

/** The places: the side on a wide screen, behind Everything where only the bar stands. */
export const officeBar = (page) =>
  page
    .getByRole("navigation", { name: "Places", exact: true })
    .or(everything(page))
    .filter({ visible: true })
    .first();
export const officeMenu = (page, name) =>
  name === "Staff actions"
    ? accountPanel(page)
    : page.locator(`.shell-everything section[data-group="${groups[name]}"]`);

/** Every place of the office, opened out where this width keeps it behind a press. */
export async function openOffice(page) {
  await officeBar(page).waitFor();
  const open = page.getByRole("navigation", {
    name: "Everything",
    exact: true,
  });
  // A second press of Everything would close it again.
  if ((await everything(page).isVisible()) && !(await open.isVisible()))
    await everything(page).click();
  const places = page.locator("nav.shell-everything");
  await places.getByRole("link", { includeHidden: true }).first().waitFor({
    state: "attached",
  });
  return places;
}

async function unfold(group) {
  const fold = group.locator("button[aria-expanded=false]");
  if (await fold.count()) await fold.click();
}

export async function openOfficeGroup(page, name) {
  if (name === "Staff actions") return openAccount(page);
  await openOffice(page);
  const group = officeMenu(page, name);
  await unfold(group);
  return group;
}
export const openStaffActions = (page) =>
  openOfficeGroup(page, "Staff actions");

/** Escape shuts both the account and Everything; the side of a wide screen stays. */
export async function closeOfficeMenu(menu) {
  const page = menu.page();
  const sheet = page
    .getByRole("navigation", { name: "Everything", exact: true })
    .or(accountPanel(page));
  if (!(await sheet.filter({ visible: true }).count())) return;
  await page.keyboard.press("Escape");
  await sheet.filter({ visible: true }).waitFor({ state: "hidden" });
}

/** Read the office again. The card stays open and Refresh stays off while it runs. */
export async function refreshOffice(page) {
  const card = await openStaffActions(page);
  const refresh = card.getByRole("button", { name: "Refresh", exact: true });
  await refresh.click();
  await card
    .locator("button:disabled")
    .filter({ hasText: "Refresh" })
    .waitFor({ state: "hidden" });
  await closeOfficeMenu(card);
}

/** Old headings of the menus, as groups of the places. */
const groups = {
  Server: "settings",
  Games: "games",
  Teams: "team",
  Sharpening: "sharpening",
  "Ice times": "ice",
};
const account = ["My profile", "Emojis", "Guides", "Terms", "Privacy"];
const renamed = { Home: "This week", "Team list": "Teams" };

/** Use the same places as a viewer: the menu, or the account for what is personal. */
export async function officeLink(page, name) {
  if (account.includes(name))
    return (await openAccount(page)).getByRole("link", { name, exact: true });
  const places = await openOffice(page);
  const link = places
    .getByRole("link", { includeHidden: true })
    .filter({ has: page.getByText(renamed[name] ?? name, { exact: true }) });
  await link.first().waitFor({ state: "attached" });
  // `has` is matched from inside each section, so it starts from the page.
  await unfold(
    places.locator("section").filter({
      has: page.locator("a").filter({
        has: page.getByText(renamed[name] ?? name, { exact: true }),
      }),
    }),
  );
  return link;
}

export async function officeDestinations(page) {
  const places = await openOffice(page);
  const labels = await places
    .locator("a .shell-everything__name")
    .allTextContents();
  for (const fold of await places.locator("button[aria-expanded]").all()) {
    if ((await fold.getAttribute("aria-expanded")) === "false")
      await fold.click();
    await assertTapTargets(
      places.locator("section:not([data-shut]) a.shell-everything__row"),
    );
  }
  await closeOfficeMenu(places);
  assert.equal(
    new Set(labels).size,
    labels.length,
    "Each staff page has one destination",
  );
  assert.ok(!labels.includes("Scan"), "Scan belongs to Grind");
  return labels;
}
