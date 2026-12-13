import { button, checkGuards, checkLayout, focused } from "./shared.mjs";

async function checkDialogs(page) {
  const label = "Note for the Ice Owls";
  const note = page.getByRole("textbox", { name: label });
  for (const [trigger, title, first] of [
    ["Edit note", "Edit note", note],
    ["Preview", "Ice Owls", button(page, "Close")],
    ["Reset note", "Reset note?", button(page, "Cancel")],
  ]) {
    const control = button(page, trigger);
    await control.press("Enter");
    const dialog = page.getByRole("dialog", { name: title });
    await dialog.waitFor();
    await focused(page, first);
    await checkLayout(page);
    await checkGuards(page, "Return to dialog");
    for (const key of ["Shift+Tab", "Tab", "Tab", "Tab", "Tab"]) {
      await page.keyboard.press(key);
      // Base UI's focus guards hand focus back to the first or last control
      // on the next animation frame. Check the destination after that handoff.
      await dialog.locator(":focus").waitFor();
    }
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await focused(page, control);
  }
  await button(page, "Edit note").click();
  await note.fill("Wear dark jerseys.");
  await button(page, "Save note").click();
  await button(page, "Preview").click();
  await page
    .getByRole("dialog")
    .getByText("Wear dark jerseys.", { exact: true })
    .waitFor();
  await button(page, "Close").click();
  await button(page, "Reset note").click();
  await button(page, "Reset").click();
  await page
    .getByText("Bring light and dark jerseys.", { exact: true })
    .waitFor();
}

async function checkFrame(page) {
  const open = button(page, "Open team app");
  await open.press("Enter");
  await page.getByRole("main", { name: "Ice Owls" }).waitFor();
  await checkLayout(page);
  await button(page, "Duties").press("Enter");
  await page.getByText("Kim brings pucks", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await focused(page, open);
  await open.press("Enter");
  await button(page, "Back to guide").press("Enter");
  await focused(page, open);
}

export async function check({ page }) {
  await checkDialogs(page);
  await checkFrame(page);
}
