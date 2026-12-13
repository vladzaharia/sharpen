import assert from "node:assert/strict";
import { button, checkGuards, checkLayout, focused } from "./shared.mjs";

const role = (scope, kind, name) =>
  scope.getByRole(kind, { name, exact: true });
const table = (page, name) => role(page, "table", name);
const grid = (page, name) => role(page, "grid", name);
const turn = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

async function scores(page) {
  const points = table(page, "Skater points");
  const pages = role(page, "navigation", "Skater points pages");
  const find = role(page, "searchbox", "Find skaters");
  const names = () => points.getByRole("rowheader").allTextContents();
  const sorted = () => points.locator("[aria-sort]");
  assert.deepEqual(await names(), ["Ana Lam", "Kim Lee", "Jay Fox"]);
  assert.equal(await sorted().getAttribute("aria-sort"), "descending");
  await button(points, "Pts").click();
  assert.equal(await sorted().count(), 0);
  assert.deepEqual(await names(), ["Kim Lee", "Jay Fox", "Sam Ortiz"]);
  await button(points, "Pts").press("Enter");
  assert.equal(await sorted().getAttribute("aria-sort"), "ascending");
  assert.deepEqual(await names(), ["Theo Park", "Avery Cole", "Rey Kim"]);
  await button(pages, "Next page").click();
  assert.deepEqual(await names(), ["Sam Ortiz", "Jay Fox", "Kim Lee"]);
  await button(points, "Player").press("Space");
  assert.deepEqual(await names(), ["Ana Lam", "Avery Cole", "Jay Fox"]);
  assert.equal(await sorted().count(), 1);
  assert.equal(
    await button(pages, "Page 1 of 3").getAttribute("aria-current"),
    "page",
  );
  await button(points, "GP").click();
  const chooser = button(page, "Columns");
  const menu = role(page, "dialog", "Columns");
  await chooser.press("Enter");
  const games = role(menu, "checkbox", "GP");
  await games.waitFor();
  await checkGuards(page, "Return to Columns");
  await games.uncheck();
  assert.equal(await sorted().count(), 0);
  assert.equal(await points.getByRole("columnheader").count(), 2);
  await page.keyboard.press("Escape");
  await focused(page, chooser);
  assert.equal(await button(points, "GP").count(), 0);
  await chooser.click();
  await games.check();
  await page.keyboard.press("Escape");
  await button(points, "GP").waitFor();
  await find.fill("  kIm ");
  assert.deepEqual(await names(), ["Kim Lee", "Rey Kim"]);
  assert.equal(await pages.count(), 0);
  await find.fill("zz");
  await page.getByText("No matches.", { exact: true }).waitFor();
  assert.equal(await points.count(), 0);
  await find.press("Escape");
  await focused(page, find);
  await points.waitFor();
  await button(pages, "Page 3 of 3").click();
  assert.deepEqual(await names(), ["Rey Kim"]);
  assert(await button(pages, "Next page").isDisabled());
}

async function divisions(page) {
  const section = role(page, "group", "Division entries");
  const entries = table(page, "Division entries");
  const pages = role(page, "navigation", "Division entries pages");
  const header = role(entries, "checkbox", "Select this page");
  const locked = role(entries, "checkbox", "Select Foxes");
  const count = async (amount) =>
    section.getByText(`${amount} selected`, { exact: true }).waitFor();
  const search = role(section, "searchbox", "Find a team");
  const details = button(entries, "Show Ice Owls details");
  const close = button(entries, "Hide Ice Owls details");
  assert.deepEqual(
    await entries.locator('th[scope="rowgroup"]').allTextContents(),
    ["East", "West"],
  );
  assert(await locked.isChecked());
  assert(await locked.isDisabled());
  assert(await header.evaluate((node) => node.indeterminate));
  assert(
    await header.evaluate((node) => {
      const target = node.labels[0].getBoundingClientRect();
      const control = node.getBoundingClientRect();
      return (
        target.width >= 44 &&
        target.height >= 44 &&
        Math.abs(
          target.top + target.height / 2 - control.top - control.height / 2,
        ) <= 1
      );
    }),
    "Checkbox does not have a centered label target.",
  );
  await details.press("Enter");
  const extra = entries.getByText("Captain · Sam Ortiz");
  await extra.waitFor();
  assert.equal(await close.getAttribute("aria-expanded"), "true");
  assert.equal(
    await close.getAttribute("aria-controls"),
    await extra.locator("..").getAttribute("id"),
  );
  await focused(page, close);
  const port = role(section, "region", "Division entries");
  await port.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  await turn(page);
  assert(
    await port.evaluate((node) => {
      const top = node.getBoundingClientRect().top;
      return (
        node.scrollTop > 0 &&
        Math.abs(
          node.querySelector("thead").getBoundingClientRect().top - top,
        ) <= 1
      );
    }),
    "The header scrolled off the division table.",
  );
  await close.click();
  await extra.waitFor({ state: "hidden" });
  await header.press("Space");
  await count(4);
  await button(pages, "Next page").click();
  assert.equal(await port.evaluate((node) => node.scrollTop), 0);
  await header.check();
  await count(6);
  await search.fill("ice");
  await role(entries, "checkbox", "Select all rows").uncheck();
  await count(4);
  await search.press("Escape");
  assert(await locked.isChecked());
  assert(await header.evaluate((node) => node.indeterminate));
  await button(section, "Reset entries").click();
  await count(2);
}

const cell = (sheet, row, col) =>
  sheet.locator(
    `tbody tr[aria-rowindex="${row + 1}"] > [data-grid-col="${col - 1}"]`,
  );
async function current(page, target) {
  await focused(page, target);
  await turn(page);
  const bounds = await target.evaluate((el) => {
    const table = el.closest("table");
    const port = table.parentElement;
    const frame = port.getBoundingClientRect();
    const head = table.tHead.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const first = el.parentElement.firstElementChild;
    const last = el.parentElement.lastElementChild;
    const left =
      port.hasAttribute("data-start") && el !== first
        ? first.getBoundingClientRect().right
        : frame.left;
    const right =
      port.hasAttribute("data-end") && el !== last
        ? last.getBoundingClientRect().left
        : frame.right;
    return [
      box.left - left,
      right - box.right,
      box.top - head.bottom,
      frame.top + port.clientHeight - box.bottom,
    ].map(Math.round);
  });
  assert(
    bounds.every((value) => value >= -2),
    `Focused cell overlaps a frozen edge, margins ${bounds}.`,
  );
}
async function draft(page, tab) {
  const sheet = grid(page, "Draft order");
  const frame = role(page, "region", "Draft order");
  const rendered = sheet.locator("tbody tr[aria-rowindex]");
  const first = cell(sheet, 1, 1);
  assert.equal(await sheet.getAttribute("aria-rowcount"), "241");
  assert.equal(await sheet.getAttribute("aria-colcount"), "4");
  assert.equal(await sheet.locator('[tabindex="0"]').count(), 1);
  assert((await rendered.count()) < 30);
  await first.focus();
  await page.keyboard.press("ArrowRight");
  await current(page, cell(sheet, 1, 2));
  await page.keyboard.press("ArrowDown");
  await current(page, cell(sheet, 2, 2));
  assert.equal(await cell(sheet, 2, 2).textContent(), "Barn Owls");
  await page.keyboard.press("End");
  await current(page, cell(sheet, 2, 4));
  await page.keyboard.press("Home");
  await current(page, cell(sheet, 2, 1));
  await page.keyboard.press("Control+End");
  await current(page, cell(sheet, 240, 4));
  assert.equal(await cell(sheet, 240, 4).textContent(), "12");
  assert.equal(await first.count(), 0);
  await page.keyboard.press("PageUp");
  await turn(page);
  const newIndex = await sheet
    .locator(":focus")
    .evaluate((cell) =>
      Number(cell.closest("tr").getAttribute("aria-rowindex")),
    );
  assert(newIndex > 1 && newIndex < 241);
  await page.keyboard.press("PageDown");
  await turn(page);
  assert(
    await sheet
      .locator(":focus")
      .evaluate(
        (cell, previous) =>
          Number(cell.closest("tr").getAttribute("aria-rowindex")) > previous,
        newIndex,
      ),
  );
  await page.keyboard.press("Control+Home");
  await current(page, first);
  await frame.evaluate((node) => {
    node.scrollTop = node.scrollHeight / 2;
  });
  await page.waitForFunction(() =>
    document.querySelector(
      '[aria-label="Draft order"] tr[aria-rowindex="121"]',
    ),
  );
  await focused(page, first);
  assert((await rendered.count()) < 30);
  const indexes = await rendered.evaluateAll((rows) =>
    rows.map((row) => Number(row.getAttribute("aria-rowindex"))),
  );
  assert(indexes.every((index, i) => !i || index > indexes[i - 1]));
  await page.keyboard.press("ArrowDown");
  await current(page, cell(sheet, 2, 1));
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  const owner = role(sheet, "combobox", "Owner");
  await focused(page, owner);
  await owner.selectOption("Foxes");
  await frame.evaluate((node) => {
    node.scrollTop = node.scrollHeight / 2;
  });
  await page.waitForFunction(() =>
    document.querySelector(
      '[aria-label="Draft order"] tr[aria-rowindex="121"]',
    ),
  );
  await focused(page, owner);
  assert.equal(await owner.inputValue(), "Foxes");
  await owner.press("Escape");
  await current(page, cell(sheet, 2, 2));
  assert.equal(await cell(sheet, 2, 2).textContent(), "Barn Owls");
  await page.keyboard.press(tab);
  assert(!(await sheet.locator(":focus").count()));
}

async function editor(page) {
  const sheet = grid(page, "Practice lineup");
  const number = cell(sheet, 1, 2);
  const position = cell(sheet, 1, 3);
  const minutes = cell(sheet, 1, 4);
  const starter = cell(sheet, 1, 5);
  const bib = cell(sheet, 1, 6);
  const input = role(sheet, "textbox", "Number");
  await cell(sheet, 1, 1).focus();
  await page.keyboard.press("ArrowRight");
  await current(page, number);
  await page.keyboard.press("F2");
  await focused(page, input);
  await input.fill("");
  await input.press("Enter");
  await focused(page, input);
  assert.equal(await input.getAttribute("aria-invalid"), "true");
  await input.fill("00");
  await input.press("Enter");
  await sheet.getByText("Number taken.").waitFor();
  await focused(page, input);
  assert.equal(await input.inputValue(), "00");
  await input.fill("8");
  await input.press("Enter");
  await current(page, number);
  assert.equal(await number.textContent(), "8");
  await number.click();
  await input.fill("9");
  await input.press("Escape");
  await current(page, number);
  assert.equal(await number.textContent(), "8");
  await number.press("Enter");
  await input.fill("12");
  await button(page, "Reset lineup").click();
  await sheet.getByText("Value changed. Close and reopen.").waitFor();
  assert(await button(sheet, "Save Sam Ortiz Jersey").isDisabled());
  assert.equal(await input.inputValue(), "12");
  await button(sheet, "Cancel editing Sam Ortiz Jersey").click();
  await current(page, number);
  assert.equal(await number.textContent(), "7");
  assert.equal(await cell(sheet, 2, 2).textContent(), "00");
  assert.equal(await cell(sheet, 3, 2).textContent(), "0");
  await page.keyboard.press("ArrowRight");
  await current(page, position);
  await page.keyboard.press("Enter");
  const roleField = role(sheet, "combobox", "Role");
  await focused(page, roleField);
  await roleField.selectOption("Wing");
  await button(sheet, "Save Sam Ortiz Position").click();
  await current(page, position);
  assert.equal(await position.textContent(), "Wing");
  await page.keyboard.press("ArrowRight");
  await current(page, minutes);
  await page.keyboard.press("Enter");
  const slider = role(sheet, "slider", "Ice time");
  await focused(page, slider);
  await page.keyboard.press("ArrowRight");
  assert.equal(await slider.inputValue(), "19");
  await button(sheet, "Save Sam Ortiz Minutes").click();
  await current(page, minutes);
  assert.equal(await minutes.textContent(), "19");
  await page.keyboard.press("ArrowRight");
  await current(page, starter);
  await page.keyboard.press("Enter");
  await focused(page, role(sheet, "switch", "Starts"));
  await page.keyboard.press("Space");
  await button(sheet, "Save Sam Ortiz Starter").click();
  await current(page, starter);
  assert.equal(await starter.textContent(), "No");
  await page.keyboard.press("End");
  await current(page, bib);
  await bib.click();
  const colour = sheet.locator('input[type="color"]');
  await colour.fill("#448877");
  await button(sheet, "Save Sam Ortiz Bib").click();
  await current(page, bib);
  assert((await bib.textContent()).includes("#448877"));
  const player = cell(sheet, 1, 1);
  assert(
    await player.evaluate((el) => {
      const frame = el.closest("table").parentElement;
      const rect = el.getBoundingClientRect();
      return (
        frame.scrollLeft > 0 &&
        frame.hasAttribute("data-start") &&
        Math.abs(rect.left - frame.getBoundingClientRect().left) <= 1
      );
    }),
    "Player name scrolled out of view during editing.",
  );
  const second = cell(sheet, 2, 2);
  await second.focus();
  await page.keyboard.press("F2");
  await focused(page, input);
  assert.equal(await input.inputValue(), "00");
  await input.press("Escape");
  await current(page, second);
  const goalie = cell(sheet, 3, 3);
  assert.equal(await goalie.getAttribute("aria-readonly"), "true");
  await goalie.click();
  await page.keyboard.press("Enter");
  await current(page, goalie);
  assert.equal(await sheet.getByRole("form").count(), 0);
  await button(page, "Reset lineup").click();
}

async function older(page) {
  const section = role(page, "group", "More results");
  const load = button(section, "Older games");
  await section.getByText("2 of 4").waitFor();
  await load.press("Enter");
  await focused(page, load);
  assert(await load.isDisabled());
  assert.equal(await load.getAttribute("aria-busy"), "true");
  await page.keyboard.press("Space");
  await button(section, "Simulate error").click();
  await focused(page, load);
  await section.getByRole("alert").waitFor();
  assert(await load.isEnabled());
  await load.press("Enter");
  await button(section, "Receive scores").click();
  await focused(page, load);
  await section.getByText("4 of 4").waitFor();
  await section.getByText("Wave", { exact: true }).waitFor();
  assert(await load.isDisabled());
  assert.equal(await section.getByRole("alert").count(), 0);
  await page.keyboard.press("Enter");
  assert.equal(await button(section, "Receive scores").count(), 0);
}

export async function check({ page, tab }) {
  await scores(page);
  await divisions(page);
  await draft(page, tab);
  await editor(page);
  await older(page);
  await checkLayout(page);
}
