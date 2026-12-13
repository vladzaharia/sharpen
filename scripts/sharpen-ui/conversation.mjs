import assert from "node:assert/strict";
import { button, checkLayout, focused } from "./shared.mjs";

const role = (scope, kind, name) =>
  scope.getByRole(kind, { name, exact: true });
const text = (scope, content) => scope.getByText(content, { exact: true });

async function chat(page, tab) {
  const log = role(page, "log", "Equipment room");
  const form = role(page, "form", "Message to the crew");
  const input = role(page, "textbox", "Message to the crew");
  const reply = button(log, "Reply to Ana");
  const posts = role(log, "article", "Jay");
  const send = button(form, "Send");
  assert.equal(await log.getAttribute("aria-live"), "polite");
  await role(log, "separator", "Today").waitFor();
  await text(log, "Jay joined.").waitFor();
  await log.press(tab);
  await focused(page, reply);
  await page.keyboard.press("Enter");
  await focused(page, input);
  await text(form, "Who has tape?").waitFor();
  await input.fill("I do");
  await text(page, "Jay is typing…").waitFor();
  await input.press("Escape");
  assert(!(await button(form, "Cancel reply").isVisible()));
  assert.equal(await input.inputValue(), "I do");
  await reply.click();
  await button(form, "Cancel reply").click();
  await focused(page, input);
  await input.fill("");
  await send.press("Enter");
  await focused(page, input);
  await text(form, "Required.").waitFor();
  await input.fill("   ");
  await input.press("Control+Enter");
  await text(form, "Enter a message.").waitFor();
  assert.equal(await posts.count(), 0);
  await input.fill("");
  await reply.click();
  await button(form, "I do.").click();
  await focused(page, input);
  await button(form, "At the desk.").press("Enter");
  assert.equal(await input.inputValue(), "I do. At the desk.");
  await input.press("End");
  await input.press("Enter");
  await input.pressSequentially("Two rolls.");
  await input.dispatchEvent("keydown", {
    key: "Enter",
    ctrlKey: true,
    isComposing: true,
  });
  assert.equal(await posts.count(), 0);
  await input.press("Control+Enter");
  await focused(page, input);
  assert.equal(await input.inputValue(), "");
  assert.equal(await posts.count(), 1);
  assert.equal(
    await posts.first().locator("blockquote").textContent(),
    "Who has tape?",
  );
  assert(
    (await posts.first().textContent()).includes("At the desk.\nTwo rolls."),
  );
  assert(!(await text(page, "Jay is typing…").isVisible()));
  for (let i = 1; i <= 6; i++) {
    await input.fill(`Bag ${i}`);
    await input.press("Meta+Enter");
  }
  await text(log, "Bag 6").waitFor();
  const bottom = async () =>
    page.waitForFunction(() => {
      const frame = document.querySelector('[role="log"]');
      return (
        frame.scrollHeight > frame.clientHeight &&
        frame.scrollHeight - frame.scrollTop - frame.clientHeight < 2
      );
    });
  await bottom();
  await log.evaluate((frame) => {
    frame.scrollTop = 0;
  });
  const jump = button(page, "Latest messages");
  await jump.waitFor();
  await input.fill("Last bag");
  await send.click();
  await text(log, "Last bag").waitFor({ state: "attached" });
  assert.equal(await log.evaluate((frame) => frame.scrollTop), 0);
  await jump.press("Enter");
  await focused(page, log);
  await bottom();
  assert(!(await jump.isVisible()));
  await checkLayout(page);
}

async function files(page) {
  const form = role(page, "form", "Update for staff");
  const input = role(page, "textbox", "Update for staff");
  const receipt = role(page, "article", "Kit desk");
  const send = button(form, "Send");
  const select = button(form, "Attach files");
  const file = (name, body) => ({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from(body),
  });
  await input.fill("Sunday");
  const [picker] = await Promise.all([
    page.waitForEvent("filechooser"),
    select.press("Enter"),
  ]);
  assert(picker.isMultiple());
  await picker.setFiles([file("Pads.txt", "Tape"), file("Gaps.txt", " ")]);
  await send.click();
  const error = text(form, "Gaps.txt is empty.");
  await error.waitFor();
  await focused(page, select);
  assert.equal(
    await select.getAttribute("aria-describedby"),
    await error.getAttribute("id"),
  );
  assert.equal(await input.getAttribute("aria-invalid"), null);
  assert.equal(await input.inputValue(), "Sunday");
  await text(receipt, "Kits.txt").waitFor();
  await button(form, "Remove Gaps.txt").press("Enter");
  await focused(page, select);
  assert(!(await button(form, "Remove Gaps.txt").isVisible()));
  assert.equal(await select.getAttribute("aria-describedby"), null);
  assert.equal(await input.getAttribute("aria-invalid"), null);
  // Hold the local read to exercise cancellation and then deliver its
  // rejected result after a later message has already succeeded.
  await page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = () => {
      File.prototype.text = read;
      return new Promise((resolve) => {
        window.finishRead = () => resolve("");
      });
    };
  });
  await input.press("Control+Enter");
  await text(form, "Sending…").waitFor();
  assert(await send.isDisabled());
  assert(await select.isDisabled());
  assert(!(await input.isEditable()));
  assert(await button(form, "Remove Pads.txt").isDisabled());
  await checkLayout(page);
  await button(form, "Cancel").press("Enter");
  await focused(page, input);
  assert(await input.isEditable());
  assert.equal(await input.inputValue(), "Sunday");
  await input.fill("New list");
  await send.click();
  await text(receipt, "New list").waitFor();
  await text(receipt, "Pads.txt").waitFor();
  await text(receipt, "4 bytes").waitFor();
  await page.evaluate(async () => {
    window.finishRead();
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
  assert.equal(await input.inputValue(), "");
  assert.equal(await input.getAttribute("aria-invalid"), null);
  assert(!(await button(form, "Remove Pads.txt").isVisible()));
  assert.equal(await form.getByRole("alert").count(), 0);
  await text(receipt, "New list").waitFor();
  await form
    .locator('input[type="file"]')
    .setInputFiles(file("Skates.txt", "A"));
  await send.press("Enter");
  await text(receipt, "Skates.txt").waitFor();
  await text(receipt, "1 byte").waitFor();
}

async function notes(page) {
  const original = text(page, "Doors open at 6 pm.");
  const practice = text(page, "We skate at 7 pm.");
  const first = role(page, "link", "Source 1, Rink notice");
  const second = role(page, "link", "Source 2, Practice plan");
  const disclosure = page.locator("summary").filter({ hasText: /^Sources$/ });
  const link = role(page, "link", "Practice plan");
  assert(!(await link.isVisible()));
  assert.equal(
    await first.getAttribute("href"),
    `#${await original.getAttribute("id")}`,
  );
  await first.press("Enter");
  await focused(page, original);
  await disclosure.press("Enter");
  assert.equal(
    await link.getAttribute("href"),
    await second.getAttribute("href"),
  );
  await link.click();
  await focused(page, practice);
  await disclosure.click();
  assert(!(await link.isVisible()));
}

async function history(page) {
  const activity = role(page, "region", "Practice search");
  const gauge = role(activity, "progressbar", "Practice search");
  const summary = activity.locator("summary");
  const retry = button(activity, "Retry Arena lookup");
  const restore = button(activity, "Restore Thursday draft");
  assert.equal(await gauge.getAttribute("aria-valuetext"), "1 of 2");
  assert(!(await retry.isVisible()));
  await text(summary, "1 failed").waitFor();
  await summary.press("Enter");
  await text(activity, "No ice times returned.").waitFor();
  assert.equal(
    await role(activity, "list", "Practice search activity")
      .getByRole("listitem")
      .count(),
    3,
  );
  await retry.press("Enter");
  await focused(page, retry);
  assert(await retry.isDisabled());
  await text(page, "Friday added to draft.").waitFor();
  assert(!(await text(summary, "1 failed").isVisible()));
  await text(activity, "Friday at 8 pm.").waitFor();
  assert.equal(await gauge.getAttribute("value"), "2");
  await restore.press("Space");
  await focused(page, restore);
  assert(await restore.isDisabled());
  await text(page, "Thursday draft restored.").waitFor();
  assert.equal(await gauge.getAttribute("value"), "1");
  await page.keyboard.press("Enter");
  assert(await retry.isEnabled());
  await checkLayout(page);
  await summary.click();
  assert(!(await restore.isVisible()));
}

async function approval(page, tab) {
  const approve = button(page, "Approve move");
  const decline = button(page, "Keep time");
  const tuesday = role(page, "radio", "Tuesday");
  const friday = role(page, "radio", "Friday");
  await tuesday.press(tab);
  await focused(page, decline);
  await page.keyboard.press("Enter");
  await focused(page, decline);
  assert(await approve.isDisabled());
  await text(page, "Declined.").waitFor();
  await approve.press("Enter");
  await text(page, "Declined.").waitFor();
  await tuesday.press("ArrowRight");
  assert(await friday.isChecked());
  await role(page, "region", "Move Friday practice?").waitFor();
  assert(await approve.isEnabled());
  await approve.click();
  await text(page, "Approved.").waitFor();
  assert(await decline.isDisabled());
  await tuesday.click();
  await role(page, "region", "Move Tuesday practice?").waitFor();
  await text(page, "Declined.").waitFor();
  await checkLayout(page);
}

async function travel(page) {
  const form = role(page, "form", "Team travel");
  const next = button(form, "Next");
  const back = button(form, "Back");
  const finish = button(form, "Save trip");
  const driving = role(form, "radio", "Driving");
  const option = (name) => role(form, "checkbox", name);
  const meeting = role(form, "textbox", "Meeting point");
  await next.click();
  await focused(page, driving);
  await text(form, "Choose an option.").waitFor();
  await driving.press("Space");
  await next.press("Enter");
  await focused(page, form.getByRole("heading", { name: /2 of 3/ }));
  await option("Sticks").press("Space");
  await option("Bag").click();
  await next.click();
  await focused(page, form.getByRole("heading", { name: /3 of 3/ }));
  await meeting.fill("North gate");
  await back.click();
  assert(await option("Sticks").isChecked());
  assert(await option("Bag").isChecked());
  await back.press("Enter");
  assert(await driving.isChecked());
  await driving.press("ArrowDown");
  await next.click();
  await next.click();
  assert.equal(await meeting.inputValue(), "North gate");
  await finish.press("Enter");
  await text(page, "Need a lift · Sticks · Bag · North gate").waitFor();
  await meeting.fill("");
  await back.click();
  await option("Sticks").click();
  await option("Bag").click();
  await next.click();
  await finish.click();
  await page
    .locator("output")
    .filter({ hasText: /^Need a lift$/ })
    .waitFor();
}

async function voice(page) {
  // Trap accidental capture or hardware discovery. The example supplies
  // text and synthetic choices, so neither is required for any state.
  await page.evaluate(() => {
    window.mediaCalls = [];
    for (const key of ["getUserMedia", "enumerateDevices"]) {
      if (navigator.mediaDevices)
        Object.defineProperty(navigator.mediaDevices, key, {
          configurable: true,
          value: () => {
            window.mediaCalls.push(key);
            throw new Error("Unexpected media request");
          },
        });
    }
    for (const key of ["SpeechRecognition", "webkitSpeechRecognition"]) {
      if (key in window)
        Object.defineProperty(window, key, {
          configurable: true,
          value: class {
            constructor() {
              window.mediaCalls.push(key);
              throw new Error("Unexpected recognition request");
            }
          },
        });
    }
  });
  const agree = role(page, "checkbox", "Use this sample once");
  const model = role(page, "combobox", "Model");
  const device = role(page, "combobox", "Microphone");
  const start = button(page, "Open sample");
  const insert = button(page, "Insert text");
  const draft = role(page, "textbox", "Draft note");
  assert(await start.isDisabled());
  await start.press("Enter");
  assert(!(await insert.isVisible()));
  await agree.press("Space");
  assert(await start.isEnabled());
  await model.selectOption("short");
  assert(!(await agree.isChecked()));
  await agree.click();
  await start.press("Enter");
  await text(page, "Sample open").waitFor();
  assert(await device.isDisabled());
  assert(await model.isDisabled());
  assert(await agree.isDisabled());
  await focused(page, insert);
  await checkLayout(page);
  await page.keyboard.press("Escape");
  await focused(page, start);
  assert(await start.isDisabled());
  assert.equal(await draft.inputValue(), "");
  await agree.click();
  await start.click();
  await button(page, "Cancel").click();
  await focused(page, start);
  assert(!(await agree.isChecked()));
  await draft.fill("Tape.");
  await device.selectOption("silent");
  await agree.press("Space");
  await start.click();
  await insert.click();
  await text(page, "No speech detected. Try again.").waitFor();
  assert.equal(await draft.inputValue(), "Tape.");
  assert(await start.isDisabled());
  await device.selectOption("rink");
  assert(!(await text(page, "No speech detected. Try again.").isVisible()));
  await agree.click();
  await start.press("Enter");
  await insert.press("Enter");
  await focused(page, start);
  assert.equal(await draft.inputValue(), "Tape. Two pucks.");
  assert(!(await agree.isChecked()));
  await model.selectOption("full");
  await agree.click();
  await start.click();
  await insert.click();
  assert.equal(await draft.inputValue(), "Tape. Two pucks. We need two pucks.");
  assert.deepEqual(await page.evaluate(() => window.mediaCalls), []);
}

export async function check({ page, tab }) {
  await chat(page, tab);
  await files(page);
  await notes(page);
  await history(page);
  await approval(page, tab);
  await travel(page);
  await voice(page);
}
