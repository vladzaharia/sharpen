import assert from "node:assert/strict";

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
      return {
        name: node.getAttribute("aria-label") || target.textContent.trim(),
        width,
        height,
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

export const officeBar = (page) =>
  page.getByRole("navigation", { name: "Dashboard", exact: true });
export const officeMenu = (page, name) =>
  page.getByRole("dialog", { name, exact: true });

export async function openOfficeGroup(page, name) {
  const trigger = (name === "Staff actions" ? page : officeBar(page)).getByRole(
    "button",
    { name, exact: true },
  );
  await trigger.click();
  const menu = officeMenu(page, name);
  await menu.waitFor();
  await menu.locator('nav:not([aria-busy="true"])').waitFor();
  return menu;
}
export const openStaffActions = (page) =>
  openOfficeGroup(page, "Staff actions");

export async function closeOfficeMenu(menu) {
  await menu.getByRole("button", { name: "Close", exact: true }).click();
  await menu.waitFor({ state: "hidden" });
}

const groups = {
  Server: [
    "Settings",
    "People",
    "Sync history",
    "Roles",
    "Channels",
    "Time zone",
  ],
  Teams: [
    "Team list",
    "Players",
    "Games",
    "League sync",
    "Rules",
    "League and rinks",
    "Rulebooks",
    "Team defaults",
    "Messages",
  ],
  Sharpening: [
    "Sessions",
    "Hollows",
    "Requests",
    "Labels",
    "Reports",
    "Bookings",
    "Session posts",
    "Equipment",
    "Offers",
  ],
  "Ice times": ["Area and rinks", "Weekly posts"],
  "Staff actions": ["My profile", "Emojis", "Guides", "Terms", "Privacy"],
};

/** Use the same menus as a viewer, including the scheduler-only direct link. */
export async function officeLink(page, name) {
  const link = (root) => root.getByRole("link", { name, exact: true });
  const bar = officeBar(page);
  await bar.waitFor();
  const primary = link(bar);
  if (await primary.count()) return primary;
  const group =
    name === "People" &&
    !(await bar.getByRole("button", { name: "Server", exact: true }).count())
      ? "Sharpening"
      : Object.keys(groups).find((group) => groups[group].includes(name));
  assert.ok(group, `Missing navigation group for ${name}`);
  return link(await openOfficeGroup(page, group));
}

export async function officeDestinations(page) {
  const bar = officeBar(page);
  await bar.waitFor();
  const labels = await bar.getByRole("link").allTextContents();
  for (const name of await bar.getByRole("button").allTextContents()) {
    const menu = await openOfficeGroup(page, name);
    const links = menu.getByRole("link");
    await assertTapTargets(links);
    labels.push(...(await links.allTextContents()));
    await closeOfficeMenu(menu);
  }
  assert.equal(
    new Set(labels).size,
    labels.length,
    "Each staff page has one destination",
  );
  assert.ok(!labels.includes("Scan"), "Scan belongs to Grind");
  return labels;
}
