import assert from "node:assert/strict";
import { button, checkLayout, focused } from "./shared.mjs";

const role = (scope, kind, name) =>
  scope.getByRole(kind, { name, exact: true });
const form = (page, name) => role(page, "form", name);
async function submitted(example, name, values) {
  assert.deepEqual(
    await example.evaluate(
      (element, key) => new FormData(element).getAll(key),
      name,
    ),
    values,
  );
}
async function active(list, item) {
  const id = await item.getAttribute("id");
  assert(id);
  assert.equal(await list.getAttribute("aria-activedescendant"), id);
  assert(
    await item.evaluate((el) => {
      const frame = el
        .closest('[role="listbox"], [role="tree"]')
        .getBoundingClientRect();
      const line = el.firstElementChild.getBoundingClientRect();
      return line.top >= frame.top && line.bottom <= frame.bottom;
    }),
    "The active choice scrolled out of its list.",
  );
}

async function captain(page, tab) {
  const example = form(page, "Captain appointment");
  const list = role(example, "listbox", "Acting captain");
  const sam = role(list, "option", "Sam Ortiz");
  const avery = role(list, "option", "Avery Cole");
  const theo = role(list, "option", "Theo Park");
  const locked = role(example, "checkbox", "Lineup locked");
  await role(role(list, "group", "Forwards"), "option", "Kim Lee")
    .and(list.locator('[aria-disabled="true"]'))
    .waitFor();
  await list.focus();
  await active(list, sam);
  await page.keyboard.press("ArrowUp");
  await active(list, avery);
  assert.equal(await sam.getAttribute("aria-selected"), "true");
  await page.keyboard.press("Space");
  await submitted(example, "captain", ["0"]);
  await page.keyboard.press("t");
  await active(list, theo);
  await page.keyboard.press("Enter");
  await submitted(example, "captain", ["18"]);
  await sam.click();
  await focused(page, list);
  await submitted(example, "captain", ["7"]);
  await page.keyboard.press(tab);
  await focused(page, locked);
  await page.keyboard.press("Space");
  assert.equal(await list.getAttribute("aria-disabled"), "true");
  assert.equal(await list.getAttribute("tabindex"), null);
  await submitted(example, "captain", []);
  await locked.uncheck();
  await submitted(example, "captain", ["7"]);
}

// Use the browser's real paste handler without accessing the system clipboard.
async function paste(input, text) {
  return input.evaluate((field, value) => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", value);
    Object.defineProperty(event, "clipboardData", { value: clipboardData });
    return !field.dispatchEvent(event);
  }, text);
}
async function invite(page) {
  const example = form(page, "Clinic invite");
  const input = role(example, "combobox", "Recipients");
  const choices = role(page, "region", "Recipients choices");
  const list = role(choices, "listbox", "Recipients");
  const goalies = role(list, "option", "Goalies");
  const skaters = button(example, "Remove Skaters");
  await submitted(example, "invite", ["staff", "skaters"]);
  await button(example, "Show Recipients choices").click();
  await list.waitFor();
  await focused(page, input);
  await checkLayout(page);
  const coaches = role(list, "option", "Coaches");
  assert.equal(await coaches.getAttribute("aria-selected"), "true");
  assert.equal(await coaches.getAttribute("aria-disabled"), "true");
  await input.fill("netminders");
  await goalies.waitFor();
  assert.equal(await list.getByRole("option").count(), 1);
  // Crossing the edge while narrowing the list should not clear the
  // keyboard target. Firefox can also fire this exit after reflow.
  await goalies.hover();
  await page.mouse.move(2, 2);
  assert.equal(
    await input.getAttribute("aria-activedescendant"),
    await goalies.getAttribute("id"),
  );
  await input.press("Enter");
  const remove = button(example, "Remove Goalies");
  await remove.waitFor();
  await submitted(example, "invite", ["staff", "skaters", "goalies"]);
  await input.fill("zzz");
  await choices.getByText("No matches.").waitFor();
  await input.press("Enter");
  await submitted(example, "invite", ["staff", "skaters", "goalies"]);
  await input.press("Escape");
  await list.waitFor({ state: "hidden" });
  await focused(page, input);
  assert.equal(await input.inputValue(), "");
  await input.press("Backspace");
  await focused(page, remove);
  await page.keyboard.press("ArrowLeft");
  await focused(page, skaters);
  await page.keyboard.press("Delete");
  await focused(page, remove);
  await remove.click();
  await focused(page, input);
  await input.press("Backspace");
  await submitted(example, "invite", ["staff"]);
  assert.equal(await paste(input, "Skaters, Coaches"), false);
  assert.equal(await paste(input, "Skaters, Missing"), false);
  await submitted(example, "invite", ["staff"]);
  assert(await paste(input, "Skaters, goalies\nSkaters"));
  await submitted(example, "invite", ["staff", "skaters", "goalies"]);
  await input.fill("Leads");
  await role(list, "option", "Captains").click();
  await submitted(example, "invite", [
    "staff",
    "skaters",
    "goalies",
    "captains",
  ]);
  await input.press("Escape");
  await button(example, "Reset invite").click();
  await button(example, "Remove Captains").waitFor({ state: "hidden" });
  await skaters.waitFor();
  await submitted(example, "invite", ["staff", "skaters"]);
}

async function drills(page) {
  const example = form(page, "Practice board");
  const input = role(example, "textbox", "Drills");
  const add = button(example, "Add drill");
  assert(await add.isDisabled());
  await input.fill(" Edge work ");
  await button(example, "Post drills").click();
  await focused(page, input);
  await example.getByText("Add or clear the tag.").waitFor();
  await add.click();
  await focused(page, input);
  await input.fill("Starts");
  await input.press("Enter");
  await input.fill("Stick DROP practice");
  await input.evaluate((field) => field.setSelectionRange(6, 10));
  assert(await paste(input, "work, Passing; EDGe work\nShooting\tPower"));
  const expected = [
    "Warmup",
    "Passing",
    "Edge work",
    "Starts",
    "Stick work",
    "Shooting",
    "Power practice",
  ];
  await submitted(example, "drill", expected);
  await input.press("Backspace");
  const power = button(example, "Remove Power practice");
  await focused(page, power);
  await page.keyboard.press("Home");
  await focused(page, button(example, "Remove Passing"));
  await page.keyboard.press("End");
  await focused(page, power);
  await page.keyboard.press("Backspace");
  await focused(page, button(example, "Remove Shooting"));
  await submitted(example, "drill", expected.slice(0, -1));
  await button(example, "Post drills").click();
  await example
    .getByText(expected.slice(0, -1).join(" · "), { exact: true })
    .waitFor();
  await input.fill("Pending");
  await button(example, "Reset board").click();
  await button(example, "Remove Shooting").waitFor({ state: "hidden" });
  await submitted(example, "drill", ["Warmup", "Passing"]);
  assert.equal(await input.inputValue(), "");
  await button(example, "Remove Passing").click();
  await focused(page, input);
  await input.press("Backspace");
  await submitted(example, "drill", ["Warmup"]);
}

async function transfer(page, tab) {
  const example = form(page, "Scrimmage");
  const available = role(example, "listbox", "Available");
  const ice = role(example, "listbox", "On ice");
  const send = button(example, "Send on");
  const remove = button(example, "Call off");
  assert(await send.isDisabled());
  assert(await remove.isDisabled());
  assert.equal(await available.getAttribute("aria-multiselectable"), "true");
  await available.press("End");
  await active(available, role(available, "option", "Ana Lam"));
  await page.keyboard.press("Space");
  await submitted(example, "blue", ["7", "3"]);
  await page.keyboard.press(tab);
  await focused(page, send);
  await page.keyboard.press("Enter");
  await focused(page, available);
  await submitted(example, "blue", ["7", "3", "00"]);
  assert.equal(await example.getByRole("status").textContent(), "On ice · 3");
  assert(await send.isDisabled());
  await role(available, "option", "Jay Fox").click();
  await send.click();
  await focused(page, ice);
  await submitted(example, "blue", ["7", "3", "00", "0"]);
  await example.getByText("None.").waitFor();
  await ice.press("Control+a");
  assert.equal(await ice.locator('[aria-selected="true"]').count(), 3);
  assert.equal(
    await role(ice, "option", "Kim Lee").getAttribute("aria-selected"),
    "false",
  );
  await remove.click();
  await focused(page, available);
  await submitted(example, "blue", ["7"]);
  await button(example, "Reset line").click();
  await role(ice, "option", "Mo Park").waitFor();
  await submitted(example, "blue", ["7", "3"]);
}

async function rink(page) {
  const example = form(page, "Venue");
  const district = role(example, "combobox", "District");
  const arena = role(example, "combobox", "Arena");
  const pad = role(example, "combobox", "Pad");
  const submit = button(example, "Set venue");
  await submitted(example, "rink", []);
  await submit.click();
  await focused(page, pad);
  assert.equal(await pad.getAttribute("aria-invalid"), "true");
  assert(await role(pad, "option", "South").isDisabled());
  await pad.selectOption("north");
  await submitted(example, "rink", ["east", "lake", "north"]);
  await arena.selectOption("park");
  assert.equal(await pad.inputValue(), "");
  await submitted(example, "rink", []);
  await pad.selectOption("main");
  await district.selectOption("west");
  assert.equal(await pad.count(), 0);
  assert.equal(await arena.inputValue(), "");
  await submitted(example, "rink", []);
  await submit.click();
  await focused(page, arena);
  await arena.selectOption("harbour");
  await pad.selectOption("upper");
  await submit.click();
  await example.getByText("West · Harbour · Upper").waitFor();
  await submitted(example, "rink", ["west", "harbour", "upper"]);
}

async function draw(page) {
  const example = form(page, "Tournament");
  const search = role(example, "searchbox", "Find teams");
  const all = role(example, "checkbox", "All matches");
  const tree = role(example, "tree", "Draw");
  const north = role(tree, "treeitem", "North");
  const ice = role(tree, "treeitem", "Ice Owls");
  const barn = role(tree, "treeitem", "Barn Owls");
  const south = role(tree, "treeitem", "South");
  const ownsIce = async () =>
    ice.evaluate(
      (child, owner) => {
        const branch = child.parentElement;
        return owner && branch.id === owner && branch.matches("fieldset");
      },
      await north.getAttribute("aria-owns"),
    );
  assert.equal(await north.getAttribute("aria-checked"), "mixed");
  assert(await ownsIce());
  assert(await all.evaluate((input) => input.indeterminate));
  await search.press("ArrowDown");
  await focused(page, tree);
  await active(tree, ice);
  await page.keyboard.press("ArrowLeft");
  await active(tree, north);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await ice.count(), 0);
  assert.equal(await north.getAttribute("aria-owns"), null);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await active(tree, ice);
  await page.keyboard.press("b");
  await active(tree, barn);
  await page.keyboard.press("ArrowDown");
  await active(tree, south);
  await page.keyboard.press("Home");
  await page.keyboard.press("Space");
  assert.equal(await north.getAttribute("aria-checked"), "true");
  await submitted(example, "teams", ["ice", "fox", "huskies", "barn"]);
  await north.locator("[data-toggle]").click();
  assert.equal(await north.getAttribute("aria-expanded"), "false");
  await search.fill("Owls");
  assert.equal(await north.getAttribute("aria-expanded"), "true");
  assert(await ownsIce());
  assert.equal(await role(tree, "treeitem", "Snow Owls").count(), 1);
  await north.getByText("North", { exact: true }).click();
  await submitted(example, "teams", ["fox", "huskies"]);
  await all.check();
  await submitted(example, "teams", ["fox", "huskies", "ice", "barn", "snow"]);
  await all.uncheck();
  await submitted(example, "teams", ["fox", "huskies"]);
  await search.fill("No team");
  await example.getByText("No matches.").waitFor();
  assert(await all.isDisabled());
  await search.press("Escape");
  await focused(page, search);
  assert.equal(await north.getAttribute("aria-expanded"), "false");
  await button(example, "Reset draw").click();
  await ice.waitFor();
  await submitted(example, "teams", ["ice", "fox", "huskies"]);
}

async function mention(page) {
  const example = form(page, "Line note");
  const note = role(example, "combobox", "Bench note");
  const popup = role(page, "region", "Bench note mentions");
  await note.fill("Call team@example.org");
  assert.equal(await popup.count(), 0);
  await note.fill("Call @sa");
  const list = popup.getByRole("listbox");
  await list.waitFor();
  await focused(page, note);
  await checkLayout(page);
  assert.equal(await popup.getByRole("option").count(), 3);
  await note.press("ArrowDown");
  await note.press("Enter");
  await list.waitFor({ state: "hidden" });
  await focused(page, note);
  assert.equal(await note.inputValue(), "Call @sara ");
  await note.fill("Call @zz");
  await popup.getByText("No matches.").waitFor();
  await note.press("Escape");
  await list.waitFor({ state: "hidden" });
  assert.equal(await note.inputValue(), "Call @zz");
  await note.fill("Call @sara. Meet at noon.");
  await note.press("Home");
  for (let i = 0; i < 8; i++) await note.press("ArrowRight");
  await popup.getByText("Sam Ortiz").click();
  await focused(page, note);
  assert.equal(await note.inputValue(), "Call @sam. Meet at noon.");
  assert.equal(await note.evaluate((el) => el.selectionStart), 9);
  await list.waitFor({ state: "hidden" });
  assert.equal(await note.getAttribute("aria-expanded"), "false");
  await button(example, "Send note").click();
  await example
    .getByText("Call @sam. Meet at noon.", { exact: true })
    .waitFor();
}

export async function check({ page, tab }) {
  await captain(page, tab);
  await invite(page);
  await drills(page);
  await transfer(page, tab);
  await rink(page);
  await draw(page);
  await mention(page);
  await checkLayout(page);
}
