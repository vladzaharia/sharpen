import assert from "node:assert/strict";
import { fileChooser } from "../file-chooser.mjs";
import { asSaid } from "../said.mjs";

const file = (name) => ({
  name,
  mimeType: "text/csv",
  buffer: Buffer.from("18,Moreau"),
});
const focused = (item) =>
  item.evaluate((node) => node === document.activeElement);

export async function check({ page }) {
  const roster = page.getByLabel("Roster");
  await roster.focus();
  const chooser = await fileChooser(page, () => page.keyboard.press("Enter"));
  await chooser.setFiles(file("roster.csv"));
  const row = page.getByRole("group").filter({ has: roster });
  await row.getByText("roster.csv").waitFor();
  assert.match(await row.textContent(), /Replace file/);

  // Cleared from the keyboard, focus is back on the field.
  await row.getByRole("button", { name: "Clear" }).press("Enter");
  await row.getByText("roster.csv").waitFor({ state: "hidden" });
  assert(await focused(roster));

  // What it cannot take is refused in words, on the field.
  await roster.setInputFiles({ ...file("team.png"), mimeType: "image/png" });
  await row.getByText(asSaid("team.png is the wrong file type.")).waitFor();
  assert(await focused(roster));
}
