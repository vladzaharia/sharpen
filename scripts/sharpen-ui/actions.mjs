import assert from "node:assert/strict";
import { text } from "node:stream/consumers";
import { button, checkLayout, focused } from "./shared.mjs";

const example = (page, id) =>
  page.locator(`section.kit-example:has(> h2#${id}) > fieldset`);
const menu = (page, name) => page.getByRole("menu", { name, exact: true });
const option = (root, name) =>
  root.getByRole("menuitem", { name, exact: true });
const status = (root, message) =>
  root
    .getByRole("status")
    .and(root.getByText(message, { exact: true }))
    .waitFor();

async function booking(page, tab) {
  const root = example(page, "practice-plan");
  const submit = button(root, "Book ice");
  const more = button(root, "Booking options");
  const options = menu(page, "Booking options");
  const group = root.getByRole("group", { name: "Practice group" });
  assert.equal(
    await group.evaluate((el) => getComputedStyle(el).display),
    "flex",
  );
  assert.equal(await submit.getAttribute("type"), "submit");
  assert.equal(await more.getAttribute("type"), "button");
  await button(group, "Goalies").press("Space");
  assert.equal(
    await button(group, "Goalies").getAttribute("aria-pressed"),
    "true",
  );
  await page.keyboard.press(tab);
  await focused(page, submit);
  await page.keyboard.press(tab);
  await focused(page, more);
  await page.keyboard.press("ArrowDown");
  await options.waitFor();
  assert(await option(options, "Clear booking").isDisabled());
  await checkLayout(page);
  await page.keyboard.press("Escape");
  await focused(page, more);
  await status(root, "No booking.");
  await more.click();
  await option(options, "Hold ice").click();
  await status(root, "Goalies on hold.");
  await focused(page, more);
  await submit.press("Enter");
  await status(root, "Goalies booked.");
  await more.click();
  await option(options, "Clear booking").click();
  await status(root, "No booking.");
}

async function board(page, tab) {
  const root = example(page, "board-tools");
  const bar = root.getByRole("toolbar", { name: "Format notice" });
  const bold = button(bar, "Bold");
  const italic = button(bar, "Italic");
  const line = button(bar, "Underline");
  const clear = button(bar, "Clear formatting");
  assert(await clear.isDisabled());
  await bold.focus();
  await page.keyboard.press("ArrowLeft");
  await focused(page, line);
  await page.keyboard.press("ArrowRight");
  await focused(page, bold);
  await page.keyboard.press("Space");
  assert.equal(await bold.getAttribute("aria-pressed"), "true");
  await page.keyboard.press("ArrowRight");
  await focused(page, italic);
  await page.keyboard.press("Enter");
  const note = root.getByText("Bring both jerseys.");
  assert.deepEqual(
    await note.evaluate((el) => [el.style.fontWeight, el.style.fontStyle]),
    ["700", "italic"],
  );
  await page.keyboard.press("End");
  await focused(page, clear);
  await page.keyboard.press("Home");
  await focused(page, bold);
  await page.keyboard.press(tab);
  assert.equal(await bar.locator(":focus").count(), 0);
  await clear.press("Enter");
  assert(await clear.isDisabled());
  await focused(page, clear);
  await page.keyboard.press("Space");
  await focused(page, clear);
  await page.keyboard.press("ArrowRight");
  await focused(page, bold);
  await page.keyboard.press("End");
  await focused(page, line);
  assert.equal(await bold.getAttribute("aria-pressed"), "false");
  assert.equal(await note.evaluate((el) => el.style.fontStyle), "");
}

async function gear(page, width) {
  const root = example(page, "gear-count");
  const more = button(root, "More gear");
  const options = menu(page, "More gear");
  await more.waitFor();
  const visible = await root.getByRole("button").count();
  if (width === 320) assert.equal(visible, 2);
  if (width >= 820) assert.equal(visible, 5);
  await more.click();
  await options.waitFor();
  assert(await option(options, "Empty bag").isDisabled());
  assert.equal(await options.getByRole("menuitem").count(), 8 - visible);
  assert.match(
    await option(options, "Packed totals").getAttribute("href"),
    /^#/,
  );
  await option(options, "Bottles").click();
  await status(root, "Bottles · 1");
  await focused(page, more);
  await button(root, "Pucks").press("Space");
  await status(root, "Bottles · 1, Pucks · 1");
  await more.press("Enter");
  await option(options, "Empty bag").click();
  await status(root, "Nothing packed.");

  if (width === 1440) {
    const bar = root.getByRole("group", { name: "Pack equipment" });
    await button(bar, "Towels").focus();
    await bar.evaluate((el) => (el.style.width = "12rem"));
    await focused(page, more);
    await more.press("Enter");
    await option(options, "Towels").waitFor();
    await checkLayout(page);
    await page.keyboard.press("Escape");
    await focused(page, more);
    await bar.evaluate((el) => el.style.removeProperty("width"));
    await button(bar, "Towels").waitFor();
  }
}

async function drills(page) {
  const root = example(page, "drill-queue");
  const list = root.getByRole("list", { name: "Start a drill" });
  const add = button(root, "Add drill");
  const options = menu(page, "Add drill");
  assert.equal(
    await add.evaluate((el) => getComputedStyle(el).position),
    "sticky",
  );
  await button(list, "Edge work").click();
  await status(root, "Now skating · Edge work");
  await add.press("ArrowDown");
  await options.waitFor();
  await focused(page, option(options, "Passing"));
  await checkLayout(page);
  await page.keyboard.press("ArrowDown");
  await focused(page, option(options, "Breakouts"));
  await page.keyboard.press("Enter");
  await focused(page, add);
  await button(list, "Breakouts").press("Enter");
  await status(root, "Now skating · Breakouts");
  await add.click();
  assert(await option(options, "Breakouts").isDisabled());
  await page.keyboard.press("Escape");
  await focused(page, add);
}

async function rooms(page) {
  const root = example(page, "rink-directory");
  const north = root.getByRole("link", { name: "North rink" });
  const target = root.getByText("Room 3 · Skills clinic");
  const show = button(root, "Entrance for North rink");
  const initial = page.url();
  await show.click();
  const popover = page.getByRole("dialog", { name: "North rink" });
  await popover.getByText("First floor · Door A").waitFor();
  assert.equal(page.url(), initial);
  await checkLayout(page);
  await page.keyboard.press("Escape");
  await focused(page, show);
  assert.equal(
    await north.getAttribute("href"),
    `#${await target.getAttribute("id")}`,
  );
  await north.evaluate((el) =>
    el.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  const point = await north.evaluate((link) => {
    const row = link.parentElement.getBoundingClientRect();
    const label = link.getBoundingClientRect();
    const x = label.left + label.width / 2;
    const y = row.top + 2;
    return { x, y, hit: document.elementFromPoint(x, y) === link };
  });
  assert.ok(point.hit, "The row padding should follow the primary link");
  await page.mouse.click(point.x, point.y);
  await target.and(page.locator(":target")).waitFor();
  const back = root.getByRole("link", { name: "Back to rinks" });
  await back.press("Enter");
  await root.locator("div:target").waitFor();
}

async function exportLine(page) {
  const root = example(page, "line-export");
  const copy = button(root, "Copy line");
  const save = root.getByRole("link", { name: "Download" });
  const white = "00 Kim Lee\n8 Max Chen\n14 Jo Cruz";
  const blue = "0 Bea Roy\n19 Val Fox\n23 Lou Park";
  const copied = root.getByRole("status").filter({ hasText: "Copied." });
  const fallback = page.getByRole("dialog", { name: "Clipboard" });
  const manual = fallback.getByRole("textbox", { name: "Copy manually" });

  await page.evaluate(() => {
    window.delayCopy = true;
  });
  await copy.press("Enter");
  await page.waitForFunction(() => typeof window.refuseCopy === "function");
  assert(await copy.isDisabled());
  await focused(page, copy);
  await page.keyboard.press("Space");
  assert.equal(await page.evaluate(() => window.lastCopy), undefined);
  await button(root, "Blue").click();
  await copy.click();
  await copied.waitFor();
  await page.evaluate(() => window.refuseCopy());
  assert.equal(await page.evaluate(() => window.lastCopy), blue);
  assert.equal(await manual.count(), 0);
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    save.click(),
  ]);
  assert.equal(file.suggestedFilename(), "Blue.txt");
  assert.equal(await text(await file.createReadStream()), blue);
  await file.delete();

  await button(root, "White").click();
  await page.evaluate(() => {
    window.denyCopy = true;
  });
  const placement = () =>
    save.evaluate((link) => {
      const box = link.getBoundingClientRect();
      return [box.x + window.scrollX, box.y + window.scrollY].map(Math.round);
    });
  const before = await placement();
  await copy.press("Enter");
  await focused(page, manual);
  assert.deepEqual(await placement(), before);
  assert.equal(await manual.inputValue(), white);
  assert(
    await manual.evaluate(
      (el) =>
        el.readOnly &&
        el.selectionStart === 0 &&
        el.selectionEnd === el.value.length,
    ),
  );
  await checkLayout(page);
  await page.keyboard.press("Control+k");
  assert.equal(
    await page.getByRole("dialog").count(),
    1,
    "A shortcut took over an editor",
  );
  await focused(page, manual);
  await page.keyboard.press("Escape");
  await focused(page, copy);
  await page.evaluate(() => {
    window.denyCopy = false;
  });
  await page.evaluate(() => {
    window.delayCopy = true;
    window.refuseCopy = undefined;
  });
  await copy.press("Enter");
  await page.waitForFunction(() => typeof window.refuseCopy === "function");
  await save.focus();
  await page.evaluate(() => window.refuseCopy());
  await manual.waitFor();
  await focused(page, save);
  await page.keyboard.press("Escape");
  await manual.waitFor({ state: "hidden" });
  await focused(page, save);
  await copy.press("Enter");
  await copied.waitFor();
  assert.equal(await manual.count(), 0);
  assert.equal(await page.evaluate(() => window.lastCopy), white);
  await focused(page, copy);
}

async function palette(page) {
  const root = example(page, "bench-commands");
  const change = button(root, "Change period");
  const dialog = page.getByRole("dialog", { name: "Go to period" });
  const search = dialog.getByRole("combobox", { name: "Find period" });
  const choice = (name) => dialog.getByRole("option", { name, exact: true });
  const highlighted = async (name) => {
    const id = await choice(name).getAttribute("id");
    assert(id);
    await page.waitForFunction(
      (id) =>
        document.activeElement?.getAttribute("aria-activedescendant") === id,
      id,
    );
    await focused(page, search);
  };
  assert.equal(
    await change.getAttribute("aria-keyshortcuts"),
    "Control+K Meta+K",
  );
  await change.focus();
  await page.keyboard.press("Control+Shift+k");
  assert.equal(await dialog.count(), 0);
  await page.keyboard.press("Control+k");
  await focused(page, search);
  await highlighted("First");
  await page.keyboard.press("ArrowDown");
  await highlighted("Second");
  await checkLayout(page);
  await page.keyboard.press("Enter");
  await status(root, "Second");
  await focused(page, change);
  await change.click();
  await focused(page, search);
  assert(await choice("Second").isDisabled());
  await highlighted("First");
  await page.keyboard.press("ArrowDown");
  await highlighted("Second");
  await page.keyboard.press("Enter");
  await highlighted("Second");
  await page.keyboard.press("ArrowDown");
  await highlighted("Third");
  await search.fill("not a period");
  await dialog.getByText("No matching actions.").waitFor();
  await page.keyboard.press("Enter");
  await focused(page, search);
  await button(dialog, "Clear search").click();
  await focused(page, search);
  assert.equal(await search.inputValue(), "");
  await search.fill("OT");
  await highlighted("Overtime");
  await choice("Overtime").click();
  await status(root, "Overtime");
  await focused(page, change);
  await page.keyboard.press("Meta+k");
  await focused(page, search);
  await search.fill("period 1");
  await highlighted("First");
  await page.keyboard.press("Escape");
  await focused(page, change);
  await status(root, "Overtime");
  await change.click();
  await button(dialog, "Close").click();
  await focused(page, change);
}

export async function check({ page, tab, width }) {
  await booking(page, tab);
  await board(page, tab);
  await gear(page, width);
  await drills(page);
  await rooms(page);
  await exportLine(page);
  await palette(page);
  if (width === 1440) {
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 667, height: 320 });
    const trigger = button(page, "Change period");
    await trigger.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Go to period" });
    const search = dialog.getByRole("combobox", { name: "Find period" });
    await focused(page, search);
    const last = dialog.getByRole("option", { name: "Overtime" });
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
    await page.waitForFunction(() => {
      const field = document.activeElement;
      const active = document.getElementById(
        field.getAttribute("aria-activedescendant"),
      );
      const heading = field.closest('[role="dialog"]')?.querySelector("h2");
      if (!heading || active?.textContent !== "Overtime") return false;
      return (
        heading.getBoundingClientRect().bottom <=
          field.getBoundingClientRect().top &&
        active.getBoundingClientRect().bottom <= innerHeight
      );
    });
    assert(await last.isDisabled());
    await page.keyboard.press("Escape");
    await focused(page, trigger);
    await page.setViewportSize(viewport);
  }
}
