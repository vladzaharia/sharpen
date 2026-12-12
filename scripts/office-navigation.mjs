import assert from "node:assert/strict";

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
