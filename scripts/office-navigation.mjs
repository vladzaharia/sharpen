import assert from "node:assert/strict";

/** Check the actual control, including the clickable label around a checkbox. */
export async function assertTapTargets(controls) {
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
      target.width >= 44 && target.height >= 44 && target.cursor === "pointer",
      `Tap target: ${JSON.stringify(target)}`,
    );
}

// The same four destinations are visible in the header or at the bottom.
// A drawer makes the other authorized pages and staff actions available.
export const officeBar = (page) =>
  page.getByRole("navigation", { name: "Dashboard", exact: true });
export const moreSheet = (page) =>
  page.getByRole("dialog", { name: "More", exact: true });

export async function openMore(page) {
  const sheet = moreSheet(page);
  await officeBar(page)
    .getByRole("button", { name: "More", exact: true })
    .click();
  await sheet.waitFor();
  return sheet;
}

export async function officeLink(page, name) {
  const link = (root) => root.getByRole("link", { name, exact: true });
  const primary = link(officeBar(page));
  return (await primary.count()) ? primary : link(await openMore(page));
}

export async function officeDestinations(page) {
  const names = (root) => root.getByRole("link").allTextContents();
  const tabs = await names(officeBar(page));
  const sheet = await openMore(page);
  const other = await names(
    sheet.getByRole("navigation", { name: "More", exact: true }),
  );
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await sheet.waitFor({ state: "hidden" });
  const labels = [...tabs, ...other].map((text) => text.trim());
  assert.equal(
    new Set(labels).size,
    labels.length,
    "Each staff page has one destination",
  );
  return labels;
}
