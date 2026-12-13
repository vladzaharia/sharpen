import assert from "node:assert/strict";
import { button, checkGuards, checkLayout, focused } from "./shared.mjs";

const role = (scope, kind, name) =>
  scope.getByRole(kind, { name, exact: true });
const order = (list) => list.locator(":scope > li").allTextContents();
const selected = async (node) =>
  (await node.getAttribute("aria-selected")) === "true";
async function active(root, choice) {
  const id = await choice.getAttribute("id");
  assert(id);
  assert.equal(await root.getAttribute("aria-activedescendant"), id);
}

async function files(page, tab) {
  const tree = role(page, "tree", "Playbook");
  const item = (name) => role(tree, "treeitem", name);
  const panel = role(page, "region", "Call");
  const trigger = button(page, "Files");
  const splitter = role(page, "separator", "Files");
  assert(await selected(item("Exit")));
  const group = await item("Rush").getAttribute("aria-owns");
  assert(group);
  assert.equal(
    await item("Exit").evaluate((node) => node.parentElement.id),
    group,
  );
  await tree.press("ArrowLeft");
  await active(tree, item("Rush"));
  await page.keyboard.press("ArrowLeft");
  assert.equal(await item("Rush").getAttribute("aria-expanded"), "false");
  assert.equal(await item("Exit").count(), 0);
  assert.equal(await item("Rush").getAttribute("aria-owns"), null);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await active(tree, item("Exit"));
  await page.keyboard.press("ArrowDown");
  await active(tree, item("Entry"));
  assert(await selected(item("Exit")));
  await page.keyboard.press("Enter");
  assert(await selected(item("Entry")));
  await panel.getByText("Send the far wing to the net.").waitFor();
  await page.keyboard.press("End");
  await active(tree, item("Draw"));
  await page.keyboard.press("Home");
  await page.keyboard.press("d");
  await active(tree, item("Draw"));
  await page.keyboard.press("Space");
  await panel.getByText("Tie up the centre and pull back.").waitFor();
  assert.equal(await item("Press").getAttribute("aria-disabled"), "true");
  await item("Entry").click();
  await focused(page, tree);
  assert(await selected(item("Entry")));
  await tree.getByText("Rush", { exact: true }).click();
  assert.equal(await item("Entry").count(), 0);
  await tree.getByText("Rush", { exact: true }).click();
  assert(await selected(item("Entry")));

  if (page.viewportSize().width < 500) {
    assert.equal(await splitter.count(), 0);
    await trigger.click();
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert(!(await tree.isVisible()));
    await panel.getByText("Send the far wing to the net.").waitFor();
    await trigger.press("Enter");
    await page.keyboard.press(tab);
    await focused(page, tree);
    await active(tree, item("Entry"));
    return;
  }
  assert(!(await trigger.isVisible()));
  const width = async () =>
    Number(await splitter.getAttribute("aria-valuenow"));
  const shrink = button(page, "Shrink Files");
  const grow = button(page, "Grow Files");
  await tree.press(tab);
  await focused(page, shrink);
  await page.keyboard.press(tab);
  await focused(page, splitter);
  await page.keyboard.press("ArrowRight");
  assert.equal(await width(), 45);
  await page.keyboard.press("Enter");
  assert.equal(await width(), 0);
  assert(!(await tree.isVisible()));
  assert(await shrink.isDisabled());
  await page.keyboard.press("Enter");
  assert.equal(await width(), 45);
  assert(await selected(item("Entry")));
  await page.keyboard.press("End");
  assert(await grow.isDisabled());
  await page.keyboard.press("Home");
  await grow.click();
  assert.equal(await width(), 20);
  await shrink.click();
  assert.equal(await width(), 0);
  await splitter.press("Enter");
  assert.equal(await width(), 20);
  const rect = await splitter.boundingBox();
  assert(rect.width >= 44 && rect.height >= 44);
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  for (const cancel of [true, false]) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 90, y, { steps: 4 });
    assert((await width()) > 25);
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
    if (cancel) assert.equal(await width(), 20);
    else assert((await width()) > 25);
  }
}

async function totals(page, tab) {
  const table = role(page, "treegrid", "Goals by line");
  const team = (name) => role(table, "rowheader", name);
  const rows = table.locator("tbody tr");
  assert.equal(await rows.count(), 4);
  assert.equal(await rows.nth(1).getAttribute("aria-level"), "2");
  await team("Blue").press("ArrowLeft");
  assert.equal(await rows.count(), 2);
  await focused(page, team("Blue"));
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  assert.equal(await team("Gold").getAttribute("aria-expanded"), "true");
  await page.keyboard.press("ArrowDown");
  await focused(page, team("Ana Lam"));
  await page.keyboard.press("ArrowLeft");
  await focused(page, team("Gold"));
  await page.keyboard.press("Control+End");
  await focused(page, rows.last().locator("td"));
  assert.equal(await rows.last().locator("td").textContent(), "1");
  await page.keyboard.press("Home");
  await focused(page, team("Mo Park"));
  await page.keyboard.press("Control+Home");
  await focused(page, team("Blue"));
  await page.keyboard.press("Enter");
  assert.equal(await rows.count(), 6);
  await team("Gold").click();
  await focused(page, team("Gold"));
  assert.equal(await rows.count(), 4);
  assert.equal(await table.locator('[tabindex="0"]').count(), 1);
  await page.keyboard.press(tab);
  assert(!(await table.locator(":focus").count()));
}

async function picks(page, tab) {
  const grid = role(page, "grid", "Skaters");
  const cell = (name) => role(grid, "gridcell", name);
  const shift = role(page, "form", "Next shift");
  const roster = () =>
    shift.evaluate((form) => new FormData(form).getAll("player"));
  assert.deepEqual(await roster(), ["0", "7"]);
  assert.equal(await cell("Kim Lee").getAttribute("aria-disabled"), "true");
  const columns = await grid
    .getByRole("row")
    .first()
    .getByRole("gridcell")
    .count();
  assert(columns > 0 && columns <= 3);
  await grid.press("ArrowDown");
  await active(grid, cell(["Ana Lam", "Mo Li", "Theo Park"][columns - 1]));
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("ArrowRight");
  await active(grid, cell("Ana Lam"));
  await page.keyboard.press("Space");
  assert.deepEqual(await roster(), ["0", "7", "00"]);
  await page.keyboard.press("ArrowRight");
  await active(grid, cell("Theo Park"));
  await page.keyboard.press("Control+End");
  await active(grid, cell("Al Dean"));
  await page.keyboard.press("Control+a");
  assert.equal((await roster()).length, 6);
  await page.keyboard.press("Control+a");
  assert.deepEqual(await roster(), ["7"]);
  await cell("Mo Li").click();
  await focused(page, grid);
  await active(grid, cell("Mo Li"));
  assert.deepEqual(await roster(), ["7", "23"]);
  await page.keyboard.press(tab);
  const reset = button(shift, "Reset shift");
  await focused(page, reset);
  await reset.press("Enter");
  await cell("Jay Fox").and(page.locator('[aria-selected="true"]')).waitFor();
  assert.deepEqual(await roster(), ["0", "7"]);
}

async function queue(page) {
  const wait = role(page, "list", "Waiting");
  const history = role(page, "list", "Sharpened");
  const move = button(wait, "Move Kim Lee up");
  const finish = button(page, "Finish next");
  const first = ["Jay Fox", "Kim Lee", "Ana Lam"];
  assert.deepEqual(await order(wait), first);
  const visibleNumbers = await wait.evaluate((list) => {
    const row = list.querySelector("li");
    return (
      getComputedStyle(row).listStyleType === "decimal" &&
      row.getBoundingClientRect().left - list.getBoundingClientRect().left >=
        Number.parseFloat(getComputedStyle(row).fontSize)
    );
  });
  assert(visibleNumbers, "The first number has no space inside the queue");
  await move.press("Enter");
  await focused(page, move);
  assert(await move.isDisabled());
  await page.keyboard.press("Space");
  assert.deepEqual(await order(wait), ["Kim Lee", "Jay Fox", "Ana Lam"]);
  await page
    .getByText("Kim Lee, 1 of 3", { exact: true })
    .waitFor({ state: "attached" });
  const later = button(wait, "Move Jay Fox down");
  await later.click();
  await focused(page, later);
  assert(await later.isDisabled());
  assert.deepEqual(await order(wait), ["Kim Lee", "Ana Lam", "Jay Fox"]);
  await finish.press("Enter");
  await focused(page, finish);
  assert.deepEqual(await order(wait), ["Ana Lam", "Jay Fox"]);
  assert.deepEqual(await order(history), ["Mo LiPair 1", "Kim LeePair 2"]);
  await finish.click();
  await finish.press("Enter");
  await focused(page, finish);
  assert(await finish.isDisabled());
  await page.getByText("No items waiting.").waitFor();
  await page.keyboard.press("Enter");
  assert.deepEqual(await order(history), [
    "Mo LiPair 1",
    "Kim LeePair 2",
    "Ana LamPair 3",
    "Jay FoxPair 4",
  ]);
  await checkLayout(page);
  await button(page, "Reset queue").click();
  assert.deepEqual(await order(wait), first);
  assert.equal((await order(history)).length, 1);
}

async function board(page) {
  const work = role(page, "region", "Equipment prep");
  const lane = (name) => role(work, "region", name);
  const todo = lane("To do").getByRole("list");
  const move = button(work, "Move Pack tape");
  const menu = role(page, "menu", "Move Pack tape");
  const action = (name) => role(menu, "menuitem", name);
  assert(await button(work, "Move Wash jerseys").isDisabled());
  await move.press("Enter");
  await focused(page, action("Move down"));
  await page.keyboard.press("ArrowUp");
  await focused(page, action("Move up"));
  assert(await action("Move up").isDisabled());
  await checkGuards(page, "Return to Move Pack tape");
  await role(menu, "group", "Move to").waitFor();
  await page.keyboard.press("Enter");
  assert(await menu.isVisible());
  await page.keyboard.press("Escape");
  await focused(page, move);
  assert.deepEqual(await order(todo), ["Pack tape", "Count pucks"]);
  await move.click();
  await action("Move down").click();
  await menu.waitFor({ state: "hidden" });
  await focused(page, move);
  assert.deepEqual(await order(todo), ["Count pucks", "Pack tape"]);
  await move.press("Enter");
  await focused(page, action("Move up"));
  await page.keyboard.press("End");
  await focused(page, action("Done"));
  await page.keyboard.press("Enter");
  await menu.waitFor({ state: "hidden" });
  await focused(page, button(lane("Done"), "Move Pack tape"));
  await work
    .getByText("Pack tape, Done, 1 of 1", { exact: true })
    .waitFor({ state: "attached" });
  assert.equal(await move.count(), 1);
  assert.deepEqual(await order(todo), ["Count pucks"]);
  await move.click();
  await action("In progress").click();
  await focused(page, button(lane("In progress"), "Move Pack tape"));
  await move.press("Enter");
  await action("To do").waitFor();
  assert(await action("Move up").isDisabled());
  await action("To do").click();
  await focused(page, button(lane("To do"), "Move Pack tape"));
  assert.deepEqual(await order(todo), ["Count pucks", "Pack tape"]);
  await lane("Done").getByText("No tasks.").waitFor();
}

async function shifts(page) {
  const schedule = role(page, "list", "Penalty box shifts");
  const duty = schedule.getByRole("listitem");
  const overtime = role(page, "switch", "Overtime");
  assert.deepEqual(await duty.locator("strong").allTextContents(), [
    "Lee",
    "Mo",
    "Ria",
  ]);
  await duty.last().getByText("Unscheduled").waitFor();
  await overtime.press("Space");
  await duty.last().getByText("Overtime").waitFor();
  const [one, two, three] = await duty
    .locator("[aria-hidden] > span")
    .evaluateAll((bars) =>
      bars.map((bar) => {
        const { x, width } = bar.getBoundingClientRect();
        const track = bar.parentElement.getBoundingClientRect();
        return {
          start: Math.round((4 * (x - track.x)) / track.width),
          width: Math.round((4 * width) / track.width),
        };
      }),
    );
  assert.deepEqual(
    [one, two, three],
    [
      { start: 0, width: 2 },
      { start: 1, width: 2 },
      { start: 3, width: 1 },
    ],
  );
  await checkLayout(page);
  await overtime.click();
  await duty.last().getByText("Unscheduled").waitFor();
}

async function staff(page) {
  const org = role(page, "list", "Club staff");
  const leads = org.locator(":scope > li > ul > li");
  assert.equal(await leads.count(), 2);
  assert.deepEqual(await org.locator("li > div").allTextContents(), [
    "Jo Li · Head coach",
    "Cam Fox · Defence",
    "Ria Chan · Goalies",
    "Ana Lam · Forwards",
  ]);
  await leads.first().getByText("Ria Chan · Goalies").waitFor();
  assert.equal(await leads.last().getByRole("list").count(), 0);
}

async function stations(page, tab) {
  const list = role(page, "list", "Stations");
  const names = [
    "Skating",
    "Passing",
    "Finishing",
    "Corners",
    "Draws",
    "Stretch",
  ];
  const station = (name) => role(list, "checkbox", name);
  const positions = await list.getByRole("listitem").evaluateAll((rows) =>
    rows.map((row) => {
      const { x, y, bottom } = row.getBoundingClientRect();
      return { x, y, bottom };
    }),
  );
  assert.equal(positions.length, names.length);
  for (let i = 1; i < positions.length; i++) {
    const before = positions[i - 1];
    const next = positions[i];
    assert(
      next.x > before.x || (next.x === before.x && next.y >= before.bottom - 1),
    );
  }
  await station("Skating").press("Space");
  assert(await station("Skating").isChecked());
  for (const name of names.slice(1)) {
    await page.keyboard.press(tab);
    await focused(page, station(name));
  }
  await list.getByText("Draws", { exact: true }).click();
  assert(await station("Draws").isChecked());
}

export async function check({ page, tab }) {
  await files(page, tab);
  await totals(page, tab);
  await picks(page, tab);
  await queue(page);
  await board(page);
  await shifts(page);
  await staff(page);
  await stations(page, tab);
}
