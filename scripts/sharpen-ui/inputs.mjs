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

async function checkForms(page, tab) {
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
  const team = form.getByRole("combobox", { name: "Team" });
  for (const control of [jersey, team]) {
    assert(
      await control.evaluate(
        (field) =>
          field.id &&
          field.labels.length === 1 &&
          field.labels[0].htmlFor === field.id,
      ),
    );
  }
  assert.match(await team.getAttribute("id"), /^team-/);
  assert.equal(await team.getAttribute("name"), "team");
  await team.selectOption("hawks");
  assert.equal(
    await form.evaluate((el) => new FormData(el).get("team")),
    "hawks",
  );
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
  // Let the edit finish with a real focus change. Moving the focused input
  // out of the disclosure can swallow the next keydown in Firefox.
  const picker = page.getByRole("combobox", { name: "Position" });
  await page.keyboard.press(tab);
  await focused(page, team);
  await page.keyboard.press(tab);
  await focused(page, picker);
  await jersey.evaluate((input) => {
    const group = input.closest("details");
    group.previousElementSibling.remove();
    group.replaceWith(input.closest(".field"));
  });
  await page.keyboard.press("Enter");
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

export async function check({ page, reduced, tab }) {
  for (const gap of [-15, 1]) await checkTabClearance(page, gap);
  await checkOffers(page, reduced);
  await checkForms(page, tab);
  await checkSwitch(page);
  await checkCombobox(page);
  await checkIceTime(page);
  await checkInvites(page);
  await checkFilters(page);
}

async function checkSwitch(page) {
  const toggle = page.getByRole("switch", { name: "Teams" });
  const confirm = page.getByRole("dialog", { name: "Turn off Teams?" });
  const pending = button(page, "Complete change");
  assert(await toggle.isChecked());
  await toggle.press("Space");
  await confirm.waitFor();
  await checkLayout(page);
  await page.keyboard.press("Escape");
  await focused(page, toggle);
  assert(await toggle.isChecked());

  // A pointer can open a confirmation without moving focus in WebKit.
  await toggle.click();
  await button(confirm, "Turn off").click();
  await focused(page, toggle);
  assert.equal(await toggle.getAttribute("aria-busy"), "true");
  assert(await toggle.isDisabled());
  await page.keyboard.press("Space");
  assert(await toggle.isChecked());
  assert.equal(await confirm.count(), 0);
  await button(page, "Simulate failure").click();
  await page.getByText("Couldn’t update Teams.", { exact: true }).waitFor();
  await focused(page, toggle);
  assert((await toggle.isEnabled()) && (await toggle.isChecked()));
  await button(page, "Retry").press("Enter");
  await pending.press("Enter");
  await focused(page, toggle);
  assert(!(await toggle.isChecked()));
  assert(await toggle.isEnabled());
  await toggle.press("Space");
  await button(page, "Turn on").press("Enter");
  await pending.click();
  assert(await toggle.isChecked());
}

async function formValue(form, name) {
  return form.evaluate((el, name) => new FormData(el).get(name), name);
}

async function checkCombobox(page) {
  const form = page.getByRole("form", { name: "Game posts" });
  const channel = form.getByRole("combobox", { name: "Channel" });
  const role = form.getByRole("combobox", { name: "Role to mention" });
  const popup = page.getByRole("region", { name: "Channel choices" });
  const save = button(form, "Save posts");
  const error = form.locator(".field-error");
  const closed = async () => {
    await popup.waitFor({ state: "detached" });
    await focused(page, channel);
  };

  await role.fill("Play");
  await page.getByRole("option", { name: "Players" }).click();
  await focused(page, role);
  assert.equal(await formValue(form, "role"), "player");
  await channel.click();
  await popup.getByRole("listbox").waitFor();
  await checkLayout(page);
  const locked = popup.getByRole("option", { name: "#social" });
  assert(await locked.isDisabled());
  await channel.fill("social");
  await channel.press("ArrowDown");
  await channel.press("Enter");
  assert.equal(await formValue(form, "channel"), "schedule");
  assert.equal(await form.locator("output").count(), 0);
  await channel.fill("zqx");
  await popup.getByText("No matches.").waitFor();
  await channel.press("Enter");
  assert.equal(await form.locator("output").count(), 0);
  await channel.press("Escape");
  await closed();
  await page.waitForFunction(
    (input) => input.value === "#games",
    await channel.elementHandle(),
  );

  await channel.fill("news");
  await popup.getByRole("option", { name: "#news" }).waitFor();
  await channel.press("ArrowDown");
  assert(await channel.getAttribute("aria-activedescendant"));
  await channel.press("Enter");
  await closed();
  assert.equal(await formValue(form, "channel"), "board");
  await save.click();
  await focused(page, channel);
  assert.equal(await error.textContent(), "No permission to post in #news.");
  assert.equal(
    await channel.getAttribute("aria-describedby"),
    await error.getAttribute("id"),
  );
  assert.equal(await formValue(form, "role"), "player");

  await button(form, "Clear Channel").click();
  await focused(page, channel);
  await save.press("Enter");
  await focused(page, channel);
  assert.equal(await error.textContent(), "Required.");
  // Committing by pointer must clear a native error without typing.
  await button(form, "Show Channel choices").click();
  await popup.getByRole("option", { name: "#bench" }).click();
  await closed();
  await error.waitFor({ state: "hidden" });
  assert.equal(await channel.getAttribute("aria-invalid"), null);
  assert.equal(await formValue(form, "channel"), "captains");
  assert.equal(await formValue(form, "role"), "player");
  await button(form, "Clear Role to mention").click();
  await focused(page, role);
  assert.equal(await formValue(form, "role"), "");
  await save.click();
  await form.getByText("Posts saved for #bench.").waitFor();
}

async function checkIceTime(page) {
  const form = page.getByRole("form", { name: "Ice time" });
  const count = form.getByRole("spinbutton", { name: "Skaters" });
  const down = button(form, "Decrease Skaters");
  const up = button(form, "Increase Skaters");
  const save = button(form, "Save ice time");
  const error = form.locator(".field-error");
  const length = form.getByRole("textbox", { name: "Duration" });
  const units = await length.getAttribute("aria-describedby");
  assert.equal(await page.locator(`[id="${units}"]`).textContent(), "min");
  await length.fill("x");
  await save.click();
  await focused(page, length);
  assert.equal(
    await length.getAttribute("aria-describedby"),
    `${await error.getAttribute("id")} ${units}`,
  );
  await length.fill("75");
  assert.equal(await length.getAttribute("aria-describedby"), units);

  await form.getByRole("radio", { name: "Practice" }).press("ArrowRight");
  const game = form.getByRole("radio", { name: "Scrimmage" });
  await focused(page, game);
  assert(await game.isChecked());
  assert.equal(await formValue(form, "kind"), "Scrimmage");
  await up.click();
  assert.equal(await count.inputValue(), "14");
  await count.press("ArrowDown");
  assert.equal(await count.inputValue(), "12");
  await count.fill("25");
  await save.press("Enter");
  await focused(page, count);
  assert.equal(await error.textContent(), "Maximum 24.");
  assert.equal(await count.inputValue(), "25");
  await count.fill("23");
  assert.equal(await error.textContent(), "Invalid value.");
  await count.fill("22");
  await up.press("Enter");
  await focused(page, up);
  assert(await up.isDisabled());
  await page.keyboard.press("Enter");
  assert.equal(await count.inputValue(), "24");
  await count.fill("4");
  await down.click();
  assert(await down.isDisabled());
  assert.equal(await formValue(form, "limit"), "2");
  const note = form.getByRole("textbox", { name: "Note to players" });
  const height = await note.evaluate((el) => el.clientHeight);
  await note.fill("Light jerseys\nDark jerseys\nPucks\nTape\nWater");
  assert((await note.evaluate((el) => el.clientHeight)) > height);
  await save.click();
  await form.getByText("Scrimmage at 19:00 · 75 min · 2 skaters").waitFor();
  await count.fill("");
  await save.click();
  assert.equal(await error.textContent(), "Required.");
  await button(form, "Reset draft").click();
  // Native reset restores controls after the event, before the next paint.
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await error.waitFor({ state: "hidden" });
  assert.equal(await count.inputValue(), "12");
  assert.equal(await note.inputValue(), "");
  assert.equal(await note.evaluate((el) => el.clientHeight), height);
  assert.equal(await formValue(form, "kind"), "Practice");
  assert.equal(await length.inputValue(), "60");
}

async function checkInvites(page) {
  const form = page.getByRole("form", { name: "Invite settings" });
  const all = form.getByRole("checkbox", { name: "All positions" });
  const goalie = form.getByRole("checkbox", { name: "Goalie" });
  const slider = form.getByRole("slider", { name: "Before faceoff" });
  const submit = button(form, "Save invites");
  const positions = () =>
    form.evaluate((el) => new FormData(el).getAll("position"));
  assert(await all.evaluate((field) => field.indeterminate));
  await all.press("Space");
  assert(await all.isChecked());
  assert.deepEqual(await positions(), ["Forward", "Defense", "Goalie"]);
  await goalie.click();
  assert(await all.evaluate((field) => field.indeterminate));
  await all.click();
  await all.press("Space");
  assert.deepEqual(await positions(), []);
  await submit.click();
  const forward = form.getByRole("checkbox", { name: "Forward" });
  await focused(page, forward);
  await form.getByText("Choose an option.").waitFor();
  await page.keyboard.press("Space");
  assert.deepEqual(await positions(), ["Forward"]);
  assert.equal(await form.locator(".field-error").count(), 0);
  await slider.press("ArrowRight");
  assert.equal(await formValue(form, "hours"), "4");
  assert.equal(await slider.getAttribute("aria-valuetext"), "4 h");
  await slider.press("End");
  assert.equal(await formValue(form, "hours"), "12");
  await form.getByRole("radio", { name: "Off" }).click();
  assert(await slider.isDisabled());
  assert.equal(await formValue(form, "hours"), null);
  // WebKit stops at the end of a native radio group. Traverse the options
  // in document order without assuming browser-specific wrapping.
  await form.getByRole("radio", { name: "Off" }).press("ArrowLeft");
  assert.equal(await formValue(form, "reminders"), "unanswered");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await formValue(form, "reminders"), "all");
  assert.equal(await formValue(form, "hours"), "12");
  await submit.press("Enter");
  await form.getByText("Sub invites saved for Forward.").waitFor();
}

async function checkFilters(page) {
  const search = page.getByRole("searchbox", { name: "Player name" });
  const wing = button(page, "Wing");
  const defense = button(page, "Defense");
  const available = button(page, "Available only");
  const empty = page.getByText("No matching subs.", { exact: true });
  const row = (name) => page.getByText(name, { exact: true });
  assert(await button(page, "Center").isDisabled());
  await wing.press("ArrowRight");
  await focused(page, defense);
  await page.keyboard.press("Space");
  assert.equal(await defense.getAttribute("aria-pressed"), "true");
  assert.equal(await row("Jo Chen").count(), 0);
  await wing.click();
  await row("Jo Chen").waitFor();
  await row("Alex Park").waitFor();
  assert.equal(await row("Sam Ortiz").count(), 0);
  await search.fill("Sam");
  await empty.waitFor();
  await search.press("Escape");
  await focused(page, search);
  assert.equal(await search.inputValue(), "");
  assert.equal(await wing.getAttribute("aria-pressed"), "true");
  await wing.click();
  await defense.click();
  await search.fill("Ortiz");
  await row("Sam Ortiz").waitFor();
  await available.press("Enter");
  await empty.waitFor();
  await button(page, "Clear Player name").click();
  await focused(page, search);
  assert.equal(await search.inputValue(), "");
  assert.equal(await row("Sam Ortiz").count(), 0);
  await available.click();
  await row("Sam Ortiz").waitFor();
  await checkLayout(page);
}
