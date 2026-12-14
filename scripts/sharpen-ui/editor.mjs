import assert from "node:assert/strict";
import { checkLayout } from "./shared.mjs";

const role = (root, type, name) => root.getByRole(type, { name, exact: true });
const radio = (root, name) => role(root, "radio", name);
const option = (root, name) => role(root, "option", name);

async function selected(input, entry) {
  const id = await input.getAttribute("aria-activedescendant");
  assert(id);
  assert.equal(id, await entry.getAttribute("id"));
  assert.equal(await entry.getAttribute("aria-selected"), "true");
}

async function checkNote({ page, button, focused, tab }, note) {
  const field = role(note, "textbox", "Team note");
  const preview = role(note, "region", "Team note preview");
  assert(await radio(note, "Split").isChecked());
  assert.equal(await preview.getByRole("listitem").count(), 2);
  assert.equal(await preview.locator("strong").textContent(), "7 pm");
  assert.equal(await role(preview, "img", "Hockey").count(), 1);
  const bold = button(note, "Bold");
  await field.fill("Bench");
  await field.selectText();
  await bold.press("ArrowRight");
  await focused(page, button(note, "Italic"));
  await page.keyboard.press("Home");
  await focused(page, bold);
  await page.keyboard.press("Enter");
  await focused(page, field);
  assert.equal(await field.inputValue(), "**Bench**");
  assert.equal(await preview.locator("strong").textContent(), "Bench");
  await field.press("Control+b");
  assert.equal(await field.inputValue(), "Bench");
  await field.press("Control+i");
  assert.equal(await preview.locator("em").textContent(), "Bench");
  await field.fill("Kai\nNoa");
  await field.selectText();
  await button(note, "Bulleted list").click();
  assert.equal(await field.inputValue(), "- Kai\n- Noa");
  await button(note, "Quote").click();
  assert.equal(await preview.locator("blockquote").textContent(), "Kai\nNoa");
  await button(note, "Quote").click();
  assert.equal(await field.inputValue(), "Kai\nNoa");
  await button(note, "Strikethrough").click();
  assert.deepEqual(await preview.locator("del").allTextContents(), [
    "Kai",
    "Noa",
  ]);
  await field.fill("");
  await button(note, "Inline code").click();
  await page.keyboard.type("14");
  assert.equal(await field.inputValue(), "`14`");
  await button(note, "Heading").click();
  assert.equal(await preview.getByRole("heading").textContent(), "14");
  assert.equal(await preview.locator("code").textContent(), "14");

  const literal = "<em>Team</em> [Roster](#players)";
  const fenced = "```txt\n<input>\n```";
  await field.fill(`${literal}\n\n1. Check\n2. Score\n\n${fenced}`);
  assert.equal(await preview.locator("em, input, a").count(), 0);
  assert.equal(await preview.locator("p").textContent(), literal);
  assert.equal(await preview.locator("ol li").count(), 2);
  assert.equal(await preview.locator("pre code").textContent(), "<input>");
  await radio(note, "Preview").check();
  assert.equal(await field.count(), 0);
  assert.equal(
    await note.locator('input[name="note"]').inputValue(),
    `${literal}\n\n1. Check\n2. Score\n\n${fenced}`,
  );
  await radio(note, "Write").check();
  assert.equal(await preview.count(), 0);
  await field.fill("Score :go");
  await selected(field, option(note, "Goal"));
  assert(await option(note, "Goalie").isDisabled());
  await field.press("ArrowDown");
  await selected(field, option(note, "Gold medal"));
  await field.press("Escape");
  assert.equal(await note.getByRole("listbox").count(), 0);
  assert.equal(await field.inputValue(), "Score :go");
  await field.fill(":puck");
  await selected(field, option(note, "Hockey"));
  await field.press("Enter");
  assert.equal(await field.inputValue(), ":hockey:");
  await field.fill("At 7:10");
  assert.equal(await note.getByRole("listbox").count(), 0);
  await field.selectText();
  const pick = button(note, "Insert emoji");
  await pick.press("Enter");
  const picker = role(page, "dialog", "Insert emoji");
  const search = role(picker, "searchbox", "Find emoji");
  await focused(page, search);
  await search.fill("zz");
  await picker.getByText("No matches.").waitFor();
  await search.press("Escape");
  assert.equal(await search.inputValue(), "");
  await checkLayout(page);
  await search.press("Escape");
  await focused(page, pick);
  assert.equal(await field.inputValue(), "At 7:10");
  await pick.press("Enter");
  await focused(page, search);
  await search.fill("go");
  await search.press("ArrowDown");
  await selected(search, option(picker, "Gold medal"));
  await search.press("Enter");
  await focused(page, field);
  assert.equal(await field.inputValue(), ":gold:");
  await field.press(tab);
  // A second focus restoration on close would steal a quick Tab.
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await focused(page, page.locator("#lineup-message ~ details > summary"));
  await radio(note, "Split").check();
  assert.equal(await role(preview, "img", "Gold medal").count(), 1);
  await field.fill("");
  await preview.getByText("No text.").waitFor();
}

async function checkReactions({ page, button, focused }, row) {
  const goal = row.getByRole("button", { name: /^Goal \d+$/ });
  const hockey = row.getByRole("button", { name: /^Hockey \d+$/ });
  assert(await row.getByRole("button", { name: /^Save \d+$/ }).isDisabled());
  assert.equal(await hockey.getAttribute("aria-pressed"), "true");
  await hockey.press("Space");
  assert.equal(await hockey.getAttribute("aria-pressed"), "false");
  assert.match(await hockey.textContent(), /1$/);
  const choose = button(row, "Choose reaction");
  await choose.click();
  const picker = role(page, "dialog", "Choose reaction");
  await option(picker, "Goal").click();
  await focused(page, choose);
  assert.equal(await goal.getAttribute("aria-pressed"), "true");
  assert.match(await goal.textContent(), /5$/);
  await hockey.click();
  assert.equal(await goal.getAttribute("aria-pressed"), "false");
  assert.match(await goal.textContent(), /4$/);
}

async function checkChanges({ button }, row) {
  const list = role(row, "textbox", "Jersey list");
  const changes = role(row, "region", "Roster changes");
  assert.equal(await changes.locator("del code").textContent(), "12  Kai");
  assert.equal(await changes.locator("ins code").textContent(), "14  Morgan");
  await role(changes, "switch", "Changes only").press("Space");
  assert.equal(await changes.locator("code").count(), 2);
  await list.fill("");
  await changes.getByText("0 added, 4 removed").waitFor();
  await list.fill("1  Avery\n5  Noa\n6  <em>Kim</em>\n12  Kai\n19  Jules");
  assert.equal(await changes.locator("code").textContent(), "6  <em>Kim</em>");
  assert.equal(await changes.locator("em").count(), 0);
  const restore = button(row, "Restore roster");
  await restore.click();
  assert(await restore.isDisabled());
  await changes.getByText("No changes.").waitFor();
}

async function checkData({ page, button }, row) {
  const source = role(row, "textbox", "Game JSON");
  const tree = role(row, "region", "Game data");
  const copy = button(tree, "Copy JSON");
  const score = tree.locator("summary").filter({ hasText: "score" });
  await score.press("Enter");
  assert.deepEqual(await tree.locator("code:visible").allTextContents(), [
    '"West"',
    "2",
    "0",
    "false",
    "null",
  ]);
  await score.press("Space");
  assert.equal(await tree.locator("code:visible").count(), 3);
  const draft = '{"rink":"<br>"';
  await source.fill(draft);
  await tree.getByText("Invalid JSON.").waitFor();
  assert.equal(await tree.locator("pre code").textContent(), draft);
  assert.equal(await tree.locator("br").count(), 0);
  await copy.press("Enter");
  await page.waitForFunction((text) => window.lastCopy === text, draft);
  await source.fill("");
  await tree.getByText("No JSON.").waitFor();
  assert(await copy.isDisabled());
  await source.fill(`${"[ ".repeat(32)}1${" ]".repeat(32)}`);
  await tree.getByText("Showing source.").waitFor();
  const large = '{"id":917654321098765432}';
  await source.fill(large);
  assert.equal(await tree.locator("pre code").textContent(), large);
  await checkLayout(page);
  await source.fill("false");
  assert.equal(await tree.locator("code").textContent(), "false");
}

async function checkDiagnostics({ page, button }, row) {
  const results = role(row, "region", "Roster checks");
  await role(results, "switch", "Failures only").press("Space");
  assert.equal(await results.getByRole("listitem").count(), 1);
  await results
    .locator("summary")
    .filter({ hasText: "Unique numbers" })
    .press("Enter");
  const trace = role(results, "list", "Duplicate number");
  const frame = trace.locator("summary").filter({ hasText: "checkNumber" });
  await frame.press("Enter");
  assert.equal(
    await trace.locator("code:visible").textContent(),
    "return used.has(number)",
  );
  await checkLayout(page);
  await frame.click();
  assert.equal(await trace.locator("code:visible").count(), 0);
  const logs = role(row, "region", "roster log");
  const search = role(logs, "searchbox", "Find in roster log");
  const copy = button(logs, "Copy output");
  const code = logs.locator("code");
  const broken = await code.evaluate(({ firstChild: text }) => {
    const range = document.createRange();
    const words = [];
    for (const word of text.data.matchAll(/[a-z]+/gi)) {
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word[0].length);
      if (range.getClientRects().length > 1) words.push(word[0]);
    }
    return words;
  });
  assert.deepEqual(
    broken,
    [],
    "Short words in the roster log should stay whole",
  );
  await search.fill("zxy");
  await logs.getByText("No matches.").waitFor();
  assert(await copy.isDisabled());
  await search.fill("ERROR");
  const match = "10:13 Error Number 14 repeated";
  assert.equal(await code.textContent(), match);
  await copy.click();
  await page.waitForFunction((text) => window.lastCopy === text, match);
  await search.press("Escape");
  await logs.getByText("3 entries").waitFor();
}

export async function check(context) {
  const row = (id) => context.page.locator(`fieldset[aria-labelledby="${id}"]`);
  await checkNote(context, row("lineup-message"));
  await checkReactions(context, row("bench-reaction"));
  await checkChanges(context, row("compare-roster"));
  await checkData(context, row("game-payload"));
  await checkDiagnostics(context, row("roster-checks"));
}
