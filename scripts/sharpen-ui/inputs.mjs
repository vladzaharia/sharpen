import assert from "node:assert/strict";
import { button, checkGuards, checkLayout, focused } from "./shared.mjs";

async function checkTabClearance(page, gap) {
  const summary = page
    .locator("details.kit-source summary")
    .filter({ hasText: "for Forms" });
  for (const key of ["Tab", "Shift+Tab"]) {
    if (key === "Tab") await button(page, "Save player").focus();
    else {
      await summary.focus();
      await page.keyboard.press("Tab");
    }
    await summary.evaluate(
      (el, [key, gap]) => {
        const { top, bottom } = el.getBoundingClientRect();
        const bar = document
          .querySelector("header.top")
          .getBoundingClientRect();
        scrollBy(
          0,
          key === "Tab"
            ? bottom - innerHeight + gap
            : top - Math.max(0, bar.bottom) - gap,
        );
      },
      [key, gap],
    );
    await page.keyboard.press(key);
    await focused(page, summary);
    const room = await summary.evaluate(async (el) => {
      await new Promise(requestAnimationFrame);
      const { top, bottom } = el.getBoundingClientRect();
      const bar = document.querySelector("header.top").getBoundingClientRect();
      return Math.min(top - Math.max(0, bar.bottom), innerHeight - bottom);
    });
    assert(room >= 4, `${key} left ${room}px for the Forms focus ring`);
  }
}

async function checkOffers(page, reduced) {
  const send = button(page, "I'm in");
  const pass = button(page, "Can't play");
  const reset = button(page, "Reset offer");
  await send.press("Enter");
  await focused(page, reset);
  assert((await send.isDisabled()) && (await pass.isDisabled()));
  const pending = page.getByText("Sending reply…", { exact: true });
  await pending.waitFor();
  assert.equal(
    await pending
      .locator("svg")
      .evaluate((el) => getComputedStyle(el).animationName === "none"),
    reduced,
  );
  await button(page, "Simulate error").click();
  await page
    .getByRole("alert")
    .getByText("Reply failed.", { exact: true })
    .waitFor();
  await button(page, "Retry").press("Enter");
  await button(page, "Fill spot").click();
  await page.getByText("Spot already filled.", { exact: true }).waitFor();
  await reset.click();
  await pass.click();
  await reset.click();
  assert((await pass.isEnabled()) && (await send.isEnabled()));
  await send.click();
  await button(page, "Confirm reply").press("Enter");
  await page.getByText("Subbing Thursday.", { exact: true }).waitFor();
}

async function checkForms(page) {
  const form = page.getByRole("form", { name: "Roster entry" });
  const jersey = page.getByRole("textbox", { name: "Jersey number" });
  const sizes = await form
    .locator("input:not([aria-hidden]), select, button")
    .evaluateAll((controls) =>
      controls.map((el) => [
        el.offsetHeight,
        el.scrollHeight - el.clientHeight,
      ]),
    );
  for (const [height, clipped] of sizes) {
    assert.equal(height, sizes[0][0], "Uneven form targets at text zoom");
    assert(clipped <= 1, "Form content exceeds its control");
  }
  const error = form.locator(".field-error");
  // The form can scroll on focus. Measure the controls against their grid.
  const firstRow = () =>
    form.locator(".form-grid").evaluate((grid) => {
      const top = grid.getBoundingClientRect().top;
      const offsets = Array.from(grid.querySelectorAll("label"), (label) =>
        Math.round(label.control.getBoundingClientRect().top - top),
      );
      return offsets.filter((offset) => offset === offsets[0]);
    });
  await jersey.fill("123");
  assert.equal(await error.count(), 0);
  await jersey.fill("");
  const before = await firstRow();
  await button(page, "Save player").press("Enter");
  await focused(page, jersey);
  assert.equal(await jersey.getAttribute("aria-invalid"), "true");
  assert.equal(await error.textContent(), "Required.");
  await jersey.fill("123");
  assert.equal(await error.textContent(), "Enter one or two digits.");
  assert.deepEqual(await firstRow(), before);
  await jersey.fill("");
  assert.equal(await error.textContent(), "Required.");
  // A controlled input must keep the first keyboard or pasted edit even
  // when that edit also dismisses an existing validation error.
  await jersey.pressSequentially("26");
  assert.equal(await jersey.inputValue(), "26");
  assert.equal(await error.count(), 0);
  await jersey.fill("");
  // A form can contain a closed disclosure and a hidden, invalid control.
  // The first reachable field must open without disturbing its React state.
  await jersey.evaluate((input) => {
    const field = input.closest(".field");
    const hidden = document.createElement("input");
    hidden.hidden = true;
    hidden.required = true;
    const group = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Details";
    field.before(hidden, group);
    group.append(summary, field);
  });
  await button(page, "Save player").press("Enter");
  await focused(page, jersey);
  assert.equal(await error.textContent(), "Required.");
  await page.keyboard.insertText("00");
  assert.equal(await jersey.inputValue(), "00");
  assert.equal(await error.count(), 0);
  await jersey.evaluate((input) => {
    const group = input.closest("details");
    group.previousElementSibling.remove();
    group.replaceWith(input.closest(".field"));
  });
  const picker = page.getByRole("combobox", { name: "Position" });
  await picker.press("Enter");
  const region = page.getByRole("region", { name: "Position choices" });
  const options = region.getByRole("option");
  await focused(page, options.first());
  await checkLayout(page);
  await checkGuards(page, "Return to Position");
  await page.keyboard.press("Escape");
  await focused(page, picker);
  await region.waitFor({ state: "hidden" });
  await picker.press("Enter");
  await focused(page, options.first());
  await page.keyboard.press("ArrowDown");
  await focused(page, region.getByRole("option", { name: "Left wing" }));
  await page.keyboard.press("Enter");
  await focused(page, picker);
  await picker.getByText("Left wing", { exact: true }).waitFor();
  await button(page, "Save player").click();
  await page
    .getByText("Jersey 00 saved for Left wing.", { exact: true })
    .waitFor();
  assert.equal(await jersey.getAttribute("aria-invalid"), null);
  await jersey.fill("0");
  await page
    .getByText("Jersey 00 saved for Left wing.", { exact: true })
    .waitFor({ state: "hidden" });
}

export async function check({ page, reduced }) {
  for (const gap of [-15, 1]) await checkTabClearance(page, gap);
  await checkOffers(page, reduced);
  await checkForms(page);
}
