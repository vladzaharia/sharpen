import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";
import {
  button,
  checkGuards,
  checkLayout,
  checkPopup,
  focused,
} from "./shared.mjs";

async function checkDialogs(page) {
  const label = "Note for the Ice Owls";
  const note = page.getByRole("textbox", { name: label });
  for (const [trigger, title, first] of [
    ["Edit note", "Edit note", note],
    ["Preview", "Ice Owls", page.getByRole("heading", { name: "Ice Owls" })],
    ["Reset note", "Reset note?", button(page, "Keep note")],
  ]) {
    const control = button(page, trigger);
    await control.press("Enter");
    const dialog = page.getByRole("dialog", { name: title });
    await dialog.waitFor();
    await focused(page, first);
    // It slides in, and is measured where it comes to rest.
    await dialog.evaluate((node) =>
      Promise.allSettled(node.getAnimations().map((a) => a.finished)),
    );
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
  // A previous pointer press needn't move focus in WebKit. Put both
  // activations in one frame so a frame callback can't mask a stale opener.
  const edit = button(page, "Edit note");
  await edit.evaluate(
    (control, previous) => {
      previous.addEventListener("click", (event) => event.stopPropagation(), {
        once: true,
      });
      previous.dispatchEvent(
        new MouseEvent("click", { bubbles: true, detail: 1 }),
      );
      control.focus();
      control.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
      );
      control.click();
    },
    await button(page, "Preview").elementHandle(),
  );
  await focused(page, note);
  await page.keyboard.press("Escape");
  await focused(page, edit);

  await edit.click();
  await note.fill("Wear dark jerseys.");
  await button(page, "Save note").click();
  await button(page, "Preview").click();
  await page
    .getByRole("dialog")
    .getByText(asSaid("Wear dark jerseys.", true))
    .waitFor();
  await button(page, "Close").click();
  await focused(page, button(page, "Preview"));
  await button(page, "Reset note").click();
  await button(page, "Reset").click();
  await focused(page, button(page, "Reset note"));
  await page.getByText(asSaid("Bring light and dark jerseys.", true)).waitFor();
  const undo = button(page, "Undo");
  await undo.waitFor();
  await page.keyboard.press("ControlOrMeta+z");
  await page.getByText(asSaid("Wear dark jerseys.", true)).waitFor();
  await undo.waitFor({ state: "detached" });
}

async function checkMenu(page) {
  const trigger = button(page, "Lineup");
  const menu = page.getByRole("menu", { name: "Lineup" });
  const item = (name) => menu.getByRole("menuitem", { name, exact: true });
  const choose = item("Captain Shoresy");
  const clear = item("Clear captain");
  await trigger.press("Enter");
  await focused(page, item("Hollander"));
  await checkPopup(menu);
  await checkGuards(page, "Return to Lineup");
  assert(await item("Captain Hollander").isDisabled());
  await page.keyboard.press("Escape");
  await focused(page, trigger);

  await trigger.click();
  await choose.click();
  await page.getByText("Shoresy (captain)", { exact: true }).waitFor();

  // Focus moves from the disappearing item to a sibling dialog and back
  // to the live menu button on both cancellation and confirmation.
  for (const confirm of [false, true]) {
    await trigger.press("ArrowDown");
    await focused(page, item("Hollander"));
    await page.keyboard.press("End");
    await focused(page, clear);
    await page.keyboard.press("Enter");
    await focused(page, button(page, "Cancel"));
    assert.equal(await menu.count(), 0);
    if (confirm) await button(page, "Clear").click();
    else await page.keyboard.press("Escape");
    await focused(page, trigger);
  }
  await trigger.click();
  assert(await clear.isDisabled());
  await page.mouse.click(2, 2);
  await menu.waitFor({ state: "hidden" });

  for (const name of ["Hollander", "Shoresy"]) {
    await trigger.press("Enter");
    const link = item(name);
    const href = await link.getAttribute("href");
    assert(href?.endsWith(`-${name}`));
    if (name === "Hollander") await link.press("Enter");
    else await link.click();
    await menu.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).hash, href);
  }
}

async function checkTour(page, tab) {
  const root = page.locator('fieldset[aria-labelledby="game-tour"]');
  const next = button(root, "Next game");
  const previous = button(root, "Previous game");
  const tour = button(root, "Game tour");
  const offer = page.getByRole("dialog", { name: "Game tour" });
  await next.press("Enter");
  await checkPopup(offer, previous);
  await focused(page, previous);
  await page.keyboard.press("Escape");
  await offer.waitFor({ state: "hidden" });
  await previous.press("Enter");
  await offer.waitFor();
  await page.keyboard.press(tab);
  await button(page, "Start").click();
  const step = root.getByRole("status");
  for (const [stop, value] of [
    ["Arrival", "5 pm"],
    ["Faceoff", "5:30 pm"],
    ["Jersey", "White"],
  ]) {
    await step.filter({ hasText: `${stop} ${value}` }).waitFor();
    await checkLayout(page);
    await button(root, stop === "Jersey" ? "Finish tour" : "Next stop").press(
      "Enter",
    );
  }
  await step.waitFor({ state: "detached" });
  await tour.waitFor();
}

async function checkSections(page) {
  const region = page.getByRole("region", { name: "Rink entrances" });
  const summary = (name) => region.getByText(name, { exact: true });
  await summary("North rink").press("Space");
  await summary("Parking").click();
  const lot = region.getByText("Lot B on Pine Street");
  await lot.waitFor();
  await summary("South rink").press("Enter");
  await summary("Main doors on Lake Avenue").waitFor();
  assert(await lot.isHidden());
  await summary("North rink").click();
  await lot.waitFor();
}

export async function check({ page, tab }) {
  await checkDialogs(page);
  await checkMenu(page);
  await checkTour(page, tab);
  await checkSections(page);
}
