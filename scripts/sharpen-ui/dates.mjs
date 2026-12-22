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

export async function check({ page }) {
  await checkAlignment(page);
  await checkLinkedFields(page);
  await checkPair(page);
  await checkLayout(page);
}
