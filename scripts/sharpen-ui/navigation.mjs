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
  const choose = item("Choose captain");
  const submenu = page.getByRole("menu", { name: "Choose captain" });
  const kim = submenu.getByRole("menuitem", { name: "Kim" });
  const max = submenu.getByRole("menuitem", { name: "Max" });
  const clear = item("Clear captain");
  await trigger.press("Enter");
  await focused(page, item("Kim"));
  await checkPopup(menu);
  await checkGuards(page, "Return to Lineup");
  await menu.getByRole("group", { name: /captain/i }).waitFor();
  await page.keyboard.press("m");
  await focused(page, item("Max"));
  await page.keyboard.press("ArrowDown");
  await focused(page, choose);
  await page.keyboard.press("ArrowRight");
  await focused(page, max);
  await checkPopup(submenu);
  await page.keyboard.press("ArrowDown");
  await focused(page, kim);
  assert(await kim.isDisabled());
  await page.keyboard.press("Enter");
  assert(await submenu.isVisible());
  await page.keyboard.press("ArrowLeft");
  await focused(page, choose);
  await page.keyboard.press("ArrowRight");
  await focused(page, max);
  await page.keyboard.press("Escape");
  await focused(page, choose);
  await page.keyboard.press("Escape");
  await focused(page, trigger);

  await trigger.click();
  await choose.click();
  await max.click();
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
  const tour = button(page, "Game tour");
  const next = button(page, "Next game");
  const previous = button(page, "Previous game");
  const tip = page.getByRole("tooltip");
  const offer = page.getByRole("dialog", { name: "Game tour" });
  await tour.focus();
  await page.keyboard.press(`Shift+${tab}`);
  await focused(page, next);
  await checkPopup(tip, next);
  assert.equal(await tip.textContent(), "Hawks at Owls");
  assert.equal(
    await next.getAttribute("aria-describedby"),
    await tip.getAttribute("id"),
  );
  await page.keyboard.press("Escape");
  await tip.waitFor({ state: "hidden" });
  await focused(page, next);
  await page.keyboard.press("Enter");
  await checkPopup(offer, tour, previous);
  await checkGuards(page, "Return to Game tour");
  await focused(page, previous);
  await page.keyboard.press("Escape");
  await offer.waitFor({ state: "hidden" });
  await focused(page, previous);

  await previous.press("Enter");
  await offer.waitFor();
  await page.keyboard.press(tab);
  await focused(page, tour);
  await page.keyboard.press(tab);
  await focused(page, button(page, "Not now"));
  await page.keyboard.press("Enter");
  await offer.waitFor({ state: "hidden" });
  await tour.focus();
  await next.hover();
  await checkPopup(tip, next);
  await next.click();
  await offer.waitFor();
  await page.mouse.click(2, 2);
  await offer.waitFor({ state: "hidden" });
  await previous.click();
  await button(page, "Start").click();

  const current = page
    .getByRole("list", { name: "Game tour" })
    .locator('[aria-current="step"]');
  for (const [stop, value] of [
    ["Arrival", "5 pm"],
    ["Faceoff", "5:30 pm"],
    ["Jersey", "White"],
  ]) {
    const action = button(
      page,
      stop === "Jersey" ? "Finish tour" : "Next stop",
    );
    await focused(page, action);
    assert.equal(await current.textContent(), stop);
    await page.getByText(value, { exact: true }).waitFor();
    await checkLayout(page);
    await page.keyboard.press("Enter");
  }
  await focused(page, tour);
  assert.equal(await current.count(), 0);
  await tour.click();
  assert.equal(await current.textContent(), "Arrival");
}

async function checkSections(page) {
  const list = page.getByRole("tablist", { name: "Line notes" });
  const edit = list.getByRole("tab", { name: "Edit" });
  const review = list.getByRole("tab", { name: "Review" });
  const saved = list.getByRole("tab", { name: "Saved" });
  const draft = page.getByRole("textbox", { name: "Assignment" });
  await draft.fill("Sam at left wing");
  await edit.press("ArrowRight");
  await focused(page, review);
  assert(await draft.isVisible());
  await page.keyboard.press("Space");
  const panel = page.getByRole("tabpanel", { name: "Review" });
  await panel.waitFor();
  assert.equal(
    await review.getAttribute("aria-controls"),
    await panel.getAttribute("id"),
  );
  assert.equal(
    await panel.getAttribute("aria-labelledby"),
    await review.getAttribute("id"),
  );
  await page.keyboard.press("End");
  await focused(page, saved);
  assert(await saved.isDisabled());
  await page.keyboard.press("Enter");
  assert(await panel.isVisible());
  await page.keyboard.press("Home");
  await focused(page, edit);
  await page.keyboard.press("Enter");
  assert.equal(await draft.inputValue(), "Sam at left wing");
  await review.click();
  await panel.getByText("Sam at left wing").waitFor();
  const save = button(page, "Save changes");
  await save.press("Enter");
  await focused(page, save);
  assert(await save.isDisabled());
  await edit.click();
  await draft.fill("Max at center");
  await saved.click();
  await page
    .getByRole("tabpanel", { name: "Saved" })
    .getByText("Sam at left wing")
    .waitFor();
  await edit.click();
  assert.equal(await draft.inputValue(), "Max at center");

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
  const crumbs = schedule.getByRole("navigation", {
    name: "Breadcrumbs",
    exact: true,
  });
  const current = async (index, game) => {
    assert.equal(
      await pages.locator('[aria-current="page"]').textContent(),
      String(index),
    );
    assert.equal(
      await crumbs.locator('[aria-current="page"]').textContent(),
      `Round ${index}`,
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
  const link = crumbs.getByRole("link", { name: "Winter league" });
  await link.press("Enter");
  const all = button(page, "All rounds");
  assert.equal(new URL(page.url()).hash, `#${await all.getAttribute("id")}`);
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

async function checkFieldReveal(page) {
  await button(page, "Edit note").press("Enter");
  const dialog = page.getByRole("dialog", { name: "Edit note" });
  const note = dialog.getByRole("textbox", { name: "Note for the Ice Owls" });
  const submit = button(dialog, "Save note");
  await note.fill("");
  // Constrain the available height as a phone keyboard does. Leave room for
  // the field and its error between two pinned bars, with the input at the edge.
  await dialog.evaluate((layer) => {
    const head = layer.querySelector(".layer-heading");
    const footer = layer.querySelector(".layer-footer");
    layer.style.maxBlockSize = `min(100%, ${head.offsetHeight + footer.offsetHeight + 175}px)`;
    layer.querySelector(".layer-body").style.paddingBlockStart = "12rem";
  });
  await dialog.and(page.locator("[data-scrollable]")).waitFor();
  await submit.focus();
  const edge = await dialog.evaluate((layer) => {
    const footer = layer.querySelector(".layer-footer");
    const input = layer.querySelector("input");
    layer.scrollTop +=
      input.getBoundingClientRect().bottom -
      footer.getBoundingClientRect().top +
      8;
    return {
      position: getComputedStyle(footer).position,
      unpin: layer.hasAttribute("data-unpinned"),
    };
  });
  assert.equal(edge.position, edge.unpin ? "static" : "sticky");
  await page.keyboard.press("Enter");
  await focused(page, note);
  await dialog.getByText("Required.", { exact: true }).waitFor();
  const clear = async () => {
    const gaps = await dialog.evaluate((layer) => {
      const bounds = (selector) =>
        layer.querySelector(selector).getBoundingClientRect();
      const visible = layer.getBoundingClientRect();
      return [
        bounds("input").top -
          Math.max(visible.top, bounds(".layer-heading").bottom),
        Math.min(visible.bottom, bounds(".layer-footer").top) -
          bounds(".field-error").bottom,
      ];
    });
    assert(
      gaps.every((gap) => gap >= 4),
      `Clipped field or error in Edit note (${gaps.join(", ")}px)`,
    );
  };
  await clear();
  // The keyboard can arrive after validation, making the whole modal scroll.
  await dialog.evaluate((layer) => {
    layer.style.maxBlockSize = "186px";
  });
  await dialog.and(page.locator("[data-unpinned]")).waitFor();
  await focused(page, note);
  await clear();
  await page.keyboard.press("Escape");
  await focused(page, button(page, "Edit note"));
}

async function checkLandscapeDialog(page, tab) {
  const size = page.viewportSize();
  try {
    await page.setViewportSize({ width: 667, height: 375 });
    const trigger = button(page, "Reset note");
    await trigger.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Reset note?" });
    // A long confirmation starts at its heading, otherwise at Cancel.
    const title = dialog.getByRole("heading", { name: "Reset note?" });
    const cancel = button(page, "Cancel");
    await focused(page, title.or(cancel));
    if (await title.evaluate((node) => node === document.activeElement)) {
      await page.keyboard.press(tab);
      await focused(page, button(page, "Close"));
      await page.keyboard.press(tab);
      await focused(page, cancel);
    }
    await checkLayout(page);
    const pinned = await dialog.evaluate((node) => {
      const header = node.querySelector(".layer-heading");
      const footer = node.querySelector(".layer-footer");
      node.scrollTop = node.scrollHeight;
      const start = header.getBoundingClientRect();
      const end = footer.getBoundingClientRect();
      return (
        !node.hasAttribute("data-unpinned") &&
        start.top >= innerHeight * 0.32 &&
        end.top - start.bottom >= 89 &&
        end.bottom <= innerHeight
      );
    });
    assert.ok(
      pinned,
      "Doubled text leaves the title, actions and receipt lane clear",
    );
    await page.keyboard.press("Escape");
    await focused(page, trigger);
  } finally {
    await page.setViewportSize(size);
  }
}

async function checkWizard(page, tab) {
  const form = page.getByRole("form", { name: "Practice jersey" });
  const next = button(form, "Next");
  const back = button(form, "Back");
  const first = form.getByRole("heading", { name: /1 of 2/ });
  const second = form.getByRole("heading", { name: /2 of 2/ });
  const name = form.getByRole("textbox", { name: "Name on jersey" });
  const jersey = form.getByRole("textbox", { name: "Jersey number" });
  const finish = button(form, "Preview jersey");
  const output = page.getByRole("status", { name: "Jersey preview" });
  assert.equal(await form.getByText("Nameplate", { exact: false }).count(), 1);
  await next.click();
  await focused(page, name);
  assert.equal(await name.getAttribute("aria-invalid"), "true");
  await name.fill("Kim");
  await name.press("Enter");
  await focused(page, second);
  await jersey.fill("72");
  // Finish the keyboard path from the input before exercising pointer navigation.
  await jersey.press(tab);
  await focused(page, back);
  await page.keyboard.press("Enter");
  await focused(page, first);
  assert.equal(await name.inputValue(), "Kim");
  await name.fill("Lee");
  await next.click();
  await focused(page, second);
  assert.equal(await jersey.inputValue(), "72");
  await back.click();
  await focused(page, first);
  assert.equal(await name.inputValue(), "Lee");
  await next.click();
  await focused(page, second);
  await jersey.fill("X");
  await finish.click();
  await focused(page, jersey);
  assert.equal(await output.textContent(), "");
  await jersey.fill("00");
  await finish.click();
  assert.equal(await output.textContent(), "Lee · 00");
}

async function checkGuidedTour(page) {
  const start = button(page, "Tour the rink");
  const current = async (name) => {
    const card = page.getByRole("dialog", { name });
    await focused(page, card.getByRole("heading", { name }));
    await page.waitForFunction(() => {
      const layer = document.querySelector(".tour-layer .coach");
      if (!layer) return false;
      const rect = layer.getBoundingClientRect();
      return (
        rect.left >= -1 &&
        rect.top >= -1 &&
        rect.right <= innerWidth + 1 &&
        rect.bottom <= innerHeight + 1 &&
        layer.scrollWidth <= layer.clientWidth + 1
      );
    });
    const target = page.getByText(
      name === "Where to enter" ? "North entrance" : "Room 4",
      { exact: true },
    );
    const [spot, control] = await Promise.all([
      page.locator(".tour-spot").boundingBox(),
      target.boundingBox(),
    ]);
    assert(
      spot &&
        control &&
        Math.abs(spot.x + 3 - control.x) < 1 &&
        Math.abs(spot.y + 3 - control.y) < 1,
      "Highlight stays with its target",
    );
    return card;
  };
  await start.press("Enter");
  await current("Where to enter");
  await page.keyboard.press("Escape");
  await focused(page, start);
  assert.equal(
    await page.getByText("Tour complete", { exact: true }).count(),
    0,
  );
  await start.press("Enter");
  await button(await current("Where to enter"), "Next").press("Enter");
  await button(await current("Where to change"), "Back").press("Enter");
  await button(await current("Where to enter"), "Next").click();
  await button(await current("Where to change"), "Done").press("Enter");
  await focused(page, start);
  await page.getByText("Tour complete", { exact: true }).waitFor();
}
export async function check({ page, tab, scale }) {
  await checkWizard(page, tab);
  await checkGuidedTour(page);
  await checkDialogs(page);
  await checkFieldReveal(page);
  if (scale === 200) await checkLandscapeDialog(page, tab);
  await checkFrame(page);
  await checkMenu(page);
  await checkTour(page, tab);
  await checkSections(page);
  await checkPages(page);
}
