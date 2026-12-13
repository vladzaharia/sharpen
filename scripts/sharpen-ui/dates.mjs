import assert from "node:assert/strict";
import { button, checkLayout, focused } from "./shared.mjs";

async function checkAlignment(page) {
  const misaligned = await page
    .locator(".ui-date-picker")
    .evaluateAll((pickers) =>
      pickers
        .filter((picker) => {
          const trigger = picker
            .querySelector("button")
            .getBoundingClientRect();
          const inputs = picker.querySelectorAll("input");
          const field = inputs[inputs.length - 1].getBoundingClientRect();
          return (
            Math.abs(trigger.top - field.top) > 1 ||
            Math.abs(trigger.height - field.height) > 1 ||
            trigger.left < field.right + 4
          );
        })
        .map((picker) => picker.textContent),
    );
  assert.deepEqual(misaligned, [], "Calendar trigger alignment");
}

async function checkLinkedFields(page) {
  const form = page.getByRole("form", { name: "Pacific ice time" });
  const day = form.getByLabel("Ice date", { exact: true });
  const time = form.getByLabel("Starts", { exact: true });
  const end = form.getByLabel("Ends", { exact: true });
  const submit = button(form, "Check ice time");
  const error = form.locator(".field-error");
  const calendar = button(form, "Calendar for Ice date");
  const dialog = page.getByRole("dialog", { name: "Ice date" });
  await day.fill("2027-03-13");
  await submit.press("Enter");
  await focused(page, day);
  assert.equal(await error.textContent(), "Choose an available day.");
  await checkAlignment(page);
  // A calendar choice updates the real input without firing a native edit.
  await calendar.press("Enter");
  await button(dialog, "Friday, March 12, 2027").press("Enter");
  await focused(page, calendar);
  assert.equal(await day.inputValue(), "2027-03-12");
  assert.equal(await error.count(), 0);
  // Missing and repeated Pacific times are invalid. Keep the error until
  // the same time actually exists exactly once on the linked day.
  for (const [date, hour, corrected, warning] of [
    ["2027-03-14", "02:30", "2027-03-15", /Clocks skip this time/],
    ["2027-11-07", "01:30", "2027-11-08", /This time occurs twice/],
  ]) {
    await day.fill(date);
    await time.fill(hour);
    await submit.press("Enter");
    await focused(page, time);
    assert.match(await error.textContent(), warning);
    assert.equal(await form.locator("output").count(), 0);
    await time.fill(hour.replace(":30", ":15"));
    assert.match(await error.textContent(), warning);
    await day.fill(corrected);
    assert.equal(await error.count(), 0);
    assert.equal(await time.getAttribute("aria-invalid"), null);
  }
  await day.fill("2027-03-14");
  await time.fill("01:30");
  await end.fill("03:30");
  await submit.click();
  await form.getByText("60 minutes", { exact: true }).waitFor();
  await end.fill("01:15");
  await submit.press("Enter");
  await focused(page, end);
  assert.equal(await error.textContent(), "Choose a later end.");
  await time.fill("01:14");
  assert.equal(await error.count(), 0);
  await submit.press("Enter");
  await form.getByText("1 minute", { exact: true }).waitFor();
}

async function checkCalendar(page, tab) {
  const area = page.locator('fieldset[aria-labelledby="practice-day"]');
  const grid = area.getByRole("grid");
  const friday = button(grid, "Friday, March 12, 2027");
  const selected = grid.getByRole("gridcell", { selected: true });
  assert.equal(await grid.locator('button[tabindex="0"]').count(), 1);
  assert.equal(
    await grid.getByRole("columnheader").first().getAttribute("aria-label"),
    "Monday",
  );
  assert.equal(await selected.textContent(), "12");
  const target = await friday.boundingBox();
  assert(target && target.width >= 24 && target.height >= 44);
  await button(area, "Next month").press(tab);
  await focused(page, friday);

  const key = async (command, name) => {
    await page.keyboard.press(command);
    await focused(page, button(grid, name));
  };
  await key("ArrowRight", "Saturday, March 13, 2027");
  assert(await button(grid, "Saturday, March 13, 2027").isDisabled());
  await page.keyboard.press("Enter");
  assert.equal(await selected.textContent(), "12");
  await key("Home", "Monday, March 8, 2027");
  await key("End", "Sunday, March 14, 2027");
  await key("ArrowUp", "Sunday, March 7, 2027");
  await key("ArrowDown", "Sunday, March 14, 2027");
  await key("ArrowLeft", "Saturday, March 13, 2027");
  await key("PageDown", "Tuesday, April 13, 2027");
  await key("Shift+PageDown", "Thursday, April 13, 2028");
  await key("Shift+PageUp", "Tuesday, April 13, 2027");
  await key("PageUp", "Saturday, March 13, 2027");
  await key("ArrowRight", "Sunday, March 14, 2027");
  await page.keyboard.press("Space");
  assert.equal(await selected.textContent(), "14");
  const agenda = area.getByRole("region", { name: "Ice plan" });
  assert.deepEqual(await agenda.locator("li div").allTextContents(), [
    "Warmup",
    "Odd-man rushes",
    "Power play",
  ]);
  assert.equal(
    await agenda.locator("time").first().getAttribute("datetime"),
    "2027-03-15T01:00:00.000Z",
  );

  await button(area, "Choose month, Mar 2027").press("Enter");
  await focused(page, button(grid, "Mar"));
  await button(area, "Choose year, 2027").press("Enter");
  await focused(page, button(grid, "2027"));
  await key("ArrowRight", "2028");
  await page.keyboard.press("Enter");
  await button(grid, "Feb").click();
  const leap = button(grid, "Tuesday, February 29, 2028");
  await leap.press("Enter");
  await key("Shift+PageDown", "Wednesday, February 28, 2029");
  await button(area, "Next month").click();
  await button(grid, "Thursday, March 1, 2029").waitFor();
  await button(area, "Previous month").click();
  await button(grid, "Wednesday, February 28, 2029").waitFor();
  await checkLayout(page);
}

async function checkRange(page) {
  const form = page.getByRole("form", { name: "Travel dates" });
  const open = button(form, "Calendar for Road trip");
  const dialog = page.getByRole("dialog", { name: "Road trip" });
  const apply = button(dialog, "Apply dates");
  const values = () =>
    form.evaluate((el) => Object.fromEntries(new FormData(el)));
  const before = await values();
  assert.deepEqual(before, { outbound: "2027-03-12", inbound: "2027-03-15" });
  await open.press("Enter");
  await dialog.waitFor();
  assert(await button(dialog, "Previous month").isDisabled());
  assert.equal(
    await dialog.getByRole("gridcell", { selected: true }).count(),
    4,
  );
  await button(dialog, "Choose month, Mar 2027").press("Enter");
  await focused(page, button(dialog, "Mar"));
  await page.keyboard.press("Escape");
  await focused(page, button(dialog, "Friday, March 12, 2027"));

  await button(dialog, "Sunday, March 14, 2027").click();
  assert(await apply.isDisabled());
  assert(await button(dialog, "Thursday, March 18, 2027").isDisabled());
  assert(await button(dialog, "Friday, March 19, 2027").isDisabled());
  await apply.press("Enter");
  assert(await dialog.isVisible());
  await button(dialog, "Cancel").press("Enter");
  await focused(page, open);
  assert.deepEqual(await values(), before);
  await open.click();
  await button(dialog, "Wednesday, March 17, 2027").click();
  await page.keyboard.press("Escape");
  await focused(page, open);
  assert.deepEqual(await values(), before);

  await open.press("Enter");
  await button(dialog, "Tuesday, March 16, 2027").click();
  await button(dialog, "Sunday, March 14, 2027").press("Space");
  assert.equal(
    await dialog.getByRole("gridcell", { selected: true }).count(),
    3,
  );
  await checkLayout(page);
  await apply.press("Enter");
  await focused(page, open);
  assert.deepEqual(await values(), {
    outbound: "2027-03-14",
    inbound: "2027-03-16",
  });
  await button(form, "Plan travel").click();
  const bus = page.getByRole("region", { name: "Bus times" });
  assert.equal(await bus.getByRole("list").count(), 2);
  const end = bus.locator("time").last();
  assert.equal(await end.getAttribute("datetime"), "2027-03-17T07:30:00.000Z");
  assert.match(await end.textContent(), /Mar 17/);
  const input = form.getByLabel("End date");
  await input.fill("2027-03-19");
  await button(form, "Plan travel").press("Enter");
  await focused(page, input);
  assert.equal(
    await form.locator(".field-error").textContent(),
    "These dates include a closed day.",
  );
  assert.equal(await bus.count(), 0);
  await input.fill("2027-03-10");
  assert.equal(
    await form.locator(".field-error").textContent(),
    "Choose an end on or after the start.",
  );
  await input.fill("2027-03-14");
  assert.equal(await form.locator(".field-error").count(), 0);
}

async function checkPair(page) {
  await page.getByLabel("Ice date", { exact: true }).fill("2027-03-15");
  const fields = page.getByRole("group", { name: "Reply by" });
  const date = fields.getByLabel("Date", { exact: true });
  const time = fields.getByLabel("Time", { exact: true });
  const submit = button(page, "Check ice time");
  const error = fields.locator(".field-error");
  await date.fill("2027-03-14");
  await submit.press("Enter");
  await focused(page, time);
  assert.equal(await error.textContent(), "Required.");
  await time.fill("02:30");
  assert.match(await error.textContent(), /Clocks skip this time/);
  await date.fill("2027-03-12");
  assert.equal(await error.count(), 0);
  await submit.click();
  const values = await page
    .getByRole("form", { name: "Pacific ice time" })
    .evaluate((el) => Object.fromEntries(new FormData(el)));
  assert.equal(values.replyDay, "2027-03-12");
  assert.equal(values.replyTime, "02:30");
}

async function checkClock(page) {
  // Update only the test document's clock. A visibility event simulates waking
  // from sleep, so the check does not depend on timers firing on schedule.
  const clock = page.locator('fieldset[aria-labelledby="shift-clock"]');
  const timer = clock.getByRole("timer", { name: "Time left" });
  const advance = async (seconds) => {
    await page.evaluate((step) => {
      const current = Date.now() + step * 1000;
      Date.now = () => current;
      document.dispatchEvent(new Event("visibilitychange"));
    }, seconds);
  };
  await page.evaluate(() => {
    window.restoreNow = Date.now;
  });
  try {
    await advance(0);
    await button(clock, "Start 45 seconds").click();
    await clock.getByText("0:45", { exact: true }).waitFor();
    assert.equal(await clock.locator("time").textContent(), "now");
    await advance(12);
    await clock.getByText("0:33", { exact: true }).waitFor();
    assert.equal(await clock.locator("time").textContent(), "12 seconds ago");
    await button(clock, "Pause display").press("Enter");
    await advance(80);
    assert.equal(await timer.textContent(), "0:33");
    await button(clock, "Resume display").press("Enter");
    await clock.getByText("0:00", { exact: true }).waitFor();
    assert.equal(await clock.locator("time").textContent(), "1 minute ago");
    await button(clock, "Reset").press("Enter");
    await focused(page, button(clock, "Start 45 seconds"));
    assert.equal(await timer.count(), 0);
  } finally {
    await page.evaluate(() => {
      Date.now = window.restoreNow;
      delete window.restoreNow;
    });
  }
}

export async function check({ page, tab }) {
  await checkAlignment(page);
  await checkCalendar(page, tab);
  await checkRange(page);
  await checkLinkedFields(page);
  await checkPair(page);
  await checkClock(page);
  await checkLayout(page);
}
