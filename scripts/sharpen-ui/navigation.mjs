import assert from "node:assert/strict";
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
    .getByText("Wear dark jerseys.", { exact: true })
    .waitFor();
  await button(page, "Close").click();
  await focused(page, button(page, "Preview"));
  await button(page, "Reset note").click();
  await button(page, "Reset").click();
  await focused(page, button(page, "Reset note"));
  await page
    .getByText("Bring light and dark jerseys.", { exact: true })
    .waitFor();
}

async function checkGestureSpace(page) {
  const bar = page.getByRole("navigation", { name: "Game day", exact: true });
  const bounds = await bar.evaluate((nav) => {
    if (getComputedStyle(nav).position !== "fixed") return [];
    const items = [...nav.querySelectorAll("button")];
    const result = [];
    try {
      for (const space of [0, 21, 34]) {
        nav.style.setProperty("--nav-safe-bottom", `${space}px`);
        const end = nav.getBoundingClientRect().bottom;
        for (const item of items) {
          const label = document.createRange();
          label.selectNodeContents(item);
          const { top, bottom } = item.getBoundingClientRect();
          result.push({
            space,
            clearance: end - label.getBoundingClientRect().bottom,
            target: Math.min(bottom, end - space) - top,
          });
        }
      }
    } finally {
      nav.style.removeProperty("--nav-safe-bottom");
    }
    return result;
  });
  for (const { space, clearance, target } of bounds) {
    assert(
      clearance >= space - 1,
      `Navigation text touches the ${space}px home gesture`,
    );
    assert(
      target >= 44,
      `Only ${target}px of the navigation is above the ${space}px home gesture`,
    );
  }
}

async function checkFrame(page) {
  const open = button(page, "Open team app");
  await open.press("Enter");
  await page.getByRole("main", { name: "Ice Owls" }).waitFor();
  await checkLayout(page);
  // Exercise the published frame with the home gesture area of an installed
  // phone. Count the button padding once and keep the entire label readable.
  await checkGestureSpace(page);
  await button(page, "Duties").press("Enter");
  await page.getByText("Kim brings pucks", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await focused(page, open);
  await open.press("Enter");
  await button(page, "Back to guide").press("Enter");
  await focused(page, open);
}

async function checkPopup(popup, ...triggers) {
  await popup.waitFor();
  const fits = await popup.evaluate(async (node) => {
    await new Promise(requestAnimationFrame);
    const rect = node.getBoundingClientRect();
    return (
      rect.top >= -1 &&
      rect.left >= -1 &&
      rect.bottom <= innerHeight + 1 &&
      rect.right <= innerWidth + 1 &&
      node.scrollWidth <= node.clientWidth + 1
    );
  });
  assert(fits, `${popup} clips content`);
  for (const trigger of triggers) {
    const box = await popup.boundingBox();
    const control = await trigger.boundingBox();
    assert(
      box &&
        control &&
        (box.y + box.height <= control.y ||
          control.y + control.height <= box.y ||
          box.x + box.width <= control.x ||
          control.x + control.width <= box.x),
      `${popup} covers its trigger`,
    );
  }
}

async function checkMenu(page) {
  const trigger = button(page, "Lineup");
  const menu = page.getByRole("menu", { name: "Lineup" });
  const item = (name) => menu.getByRole("menuitem", { name, exact: true });
  const choose = item("Captain Max");
  const clear = item("Clear captain");
  await trigger.press("Enter");
  await focused(page, item("Kim"));
  await checkPopup(menu);
  await checkGuards(page, "Return to Lineup");
  assert(await item("Captain Kim").isDisabled());
  await page.keyboard.press("Escape");
  await focused(page, trigger);

  await trigger.click();
  await choose.click();
  await page.getByText("Max (captain)", { exact: true }).waitFor();

  // Focus moves from the disappearing item to a sibling dialog and back
  // to the live menu button on both cancellation and confirmation.
  for (const confirm of [false, true]) {
    await trigger.press("ArrowDown");
    await focused(page, item("Kim"));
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

  for (const name of ["Kim", "Max"]) {
    await trigger.press("Enter");
    const link = item(name);
    const href = await link.getAttribute("href");
    assert(href?.endsWith(`-${name}`));
    if (name === "Kim") await link.press("Enter");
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

async function checkPages(page) {
  const schedule = page.getByRole("group", { name: "Season games" });
  const pages = schedule.getByRole("navigation", {
    name: "Rounds",
    exact: true,
  });
  const current = async (index, game) => {
    assert.equal(
      await pages.locator('[aria-current="page"]').textContent(),
      String(index),
    );
    await schedule.getByText(game, { exact: true }).waitFor();
  };
  const previous = button(pages, "Previous page");
  const next = button(pages, "Next page");
  await previous.press("Enter");
  assert(await previous.isDisabled());
  await current(1, "Bears at Owls");
  await button(pages, "Page 3 of 4").click();
  await current(3, "Elk at Owls");
  await next.press("Enter");
  await focused(page, next);
  assert(await next.isDisabled());
  await page.keyboard.press("Enter");
  await current(4, "Owls at Bears");
  await previous.click();
  await current(3, "Elk at Owls");
  const all = button(page, "All rounds");
  const picker = page.getByRole("dialog", { name: "Jump to round" });
  await all.press("Enter");
  await focused(page, button(page, "Round 1"));
  await checkPopup(picker, all);
  await checkGuards(page, "Return to Jump to round");
  await page.keyboard.press("Escape");
  await focused(page, all);
  await all.click();
  await button(page, "Round 2").click();
  await current(2, "Owls at Hawks");
  await picker.waitFor({ state: "hidden" });
}

export async function check({ page, tab }) {
  await checkDialogs(page);
  await checkFrame(page);
  await checkMenu(page);
  await checkTour(page, tab);
  await checkSections(page);
  await checkPages(page);
}
