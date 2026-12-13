import assert from "node:assert/strict";
import {
  button,
  checkDisabledAction,
  checkLayout,
  focused,
} from "./shared.mjs";

async function checkMotion(page, tab) {
  await button(page, "Add skater").press("Enter");
  await page.getByText("2 skaters", { exact: true }).waitFor();
  await button(page, "Remove skater").click();
  await page.getByText("1 skater", { exact: true }).waitFor();
  await button(page, "Add skater").press(tab);
  await checkDisabledAction(page, "Remove skater", "Enter", () =>
    page.getByText("0 skaters", { exact: true }).isVisible(),
  );
  await focused(
    page,
    page.locator("summary").filter({ hasText: "for Motion" }),
  );
}

async function checkColors(page, tab) {
  const picker = page.getByRole("combobox", { name: "Accent" });
  const apply = button(page, "Apply to page");
  const reset = button(page, "Reset page");
  assert(await reset.isDisabled());
  // Read the resting fill even if a previous action left the pointer here.
  await page.mouse.move(0, 0);
  for (const [color, fill, ink] of [
    ["#123664", "rgb(18, 54, 100)", "rgb(255, 255, 255)"],
    ["#ffbc64", "rgb(255, 188, 100)", "rgb(0, 0, 0)"],
  ]) {
    await picker.selectOption(color);
    assert.deepEqual(
      await apply.evaluate((el) => [
        getComputedStyle(el).backgroundColor,
        getComputedStyle(el).color,
      ]),
      [fill, ink],
    );
    await apply.press("Enter");
    await page.waitForFunction(
      (color) =>
        document.documentElement.style.getPropertyValue("--primary") === color,
      color,
    );
    await button(page, "Preview dialog").press("Enter");
    const save = button(page, "Done");
    await save.waitFor();
    assert.equal(
      await save.evaluate((el) => getComputedStyle(el).backgroundColor),
      fill,
    );
    await page.keyboard.press("Escape");
    await focused(page, button(page, "Preview dialog"));
  }
  const isReset = () =>
    !document.documentElement.style.getPropertyValue("--primary");
  await reset.click();
  await page.waitForFunction(isReset);
  await apply.click();
  await apply.press(tab);
  await checkDisabledAction(page, "Reset page", "Space", () =>
    page.evaluate(isReset),
  );
  await focused(
    page,
    page.locator("summary").filter({ hasText: "for Team colors" }),
  );
}

async function checkLockerCards(page, width) {
  const card = page.locator('fieldset[aria-labelledby="locker-cards"]');
  const next = button(card, "Next team");
  const details = card.locator("dl");
  await card.getByRole("separator").waitFor();
  assert.deepEqual(await details.locator("dt").allTextContents(), [
    "Arrive",
    "On ice",
    "Clear by",
  ]);
  const layout = await card.evaluate((root) => {
    const card = root.querySelector(".ui-ratio").getBoundingClientRect();
    const team = root
      .querySelector(".ui-center > span")
      .getBoundingClientRect();
    const details = root.querySelector("dl").getBoundingClientRect();
    return {
      ratio: Math.abs(card.width - 2 * card.height) <= 1,
      centered:
        Math.abs(card.left + card.right - team.left - team.right) <= 2 &&
        team.bottom <= card.bottom,
      stacked: details.top >= card.bottom,
      beside: details.left >= card.right,
    };
  });
  assert.deepEqual(layout, {
    ratio: true,
    centered: true,
    stacked: width <= 390,
    beside: width > 390,
  });
  await next.press("Enter");
  await focused(page, next);
  await card.getByText("Room 5").waitFor();
  await card.getByText("Ice Owls").waitFor();
  assert.deepEqual(await details.locator("dd").allTextContents(), [
    "7 PM",
    "7:30 PM",
    "8:45 PM",
  ]);
  await next.click();
  await card.getByText("Sea Lions").waitFor();
  await card.getByText("Room 3").waitFor();
}

async function checkCarpool(page, tab) {
  const carpool = page.locator('fieldset[aria-labelledby="carpool"]');
  const group = carpool.getByRole("figure", { name: "Carpool" });
  const list = carpool.getByRole("list", { name: "Pickup stops" });
  const check = list.getByRole("checkbox", { name: "Kim Allen" });
  const open = button(list, "Kim Allen");
  const change = button(list, "Switch stop for Kim Allen");
  const more = button(group, "1 more");
  const details = page.getByRole("dialog", { name: "Pickup details" });
  const status = carpool.getByRole("status");
  const row = list.getByRole("listitem").first();
  const stop = row.locator(".list-row__meta");
  assert.equal(await list.getByRole("listitem").count(), 3);
  assert.equal(await list.getByRole("img").count(), 0);
  await group.getByRole("img", { name: "Kim Allen" }).waitFor();
  assert.equal(await group.getByRole("img").count(), 2);
  assert.equal(
    await open.getAttribute("aria-describedby"),
    await stop.getAttribute("id"),
  );
  assert.equal(await stop.textContent(), "North gate · 5\u00a0PM");

  await more.press("Enter");
  const hide = button(group, "Hide names");
  await focused(page, hide);
  assert.equal(await hide.getAttribute("aria-expanded"), "true");
  await group.getByRole("listitem").filter({ hasText: "Jo Park" }).waitFor();
  await checkLayout(page);
  await hide.press("Space");
  await focused(page, more);
  await more.press(tab);
  await focused(page, check);
  await page.keyboard.press("Space");
  await status.getByText("2 riders").waitFor();
  assert(await change.isDisabled());
  assert(!(await check.isChecked()));
  await check.press(tab);
  await focused(page, open);
  await page.keyboard.press("Enter");
  await details.getByText("No ride requested").waitFor();
  await focused(page, button(details, "Close"));
  await page.keyboard.press("Escape");
  await focused(page, open);
  // Hit the edge of the label. The row opener should never steal this click.
  await row.locator("label").click({ position: { x: 4, y: 4 } });
  await status.getByText("3 riders").waitFor();
  assert(await change.isEnabled());
  assert(await check.isChecked());
  await change.click();
  await stop.getByText("South gate · 5:15 PM").waitFor();
  assert(!(await details.isVisible()));
  assert(await check.isChecked());
  await open.click();
  await details.getByText("Kim Allen").waitFor();
  await details.getByText("South gate · 5:15 PM").waitFor();
  await checkLayout(page);
  await button(details, "Close").click();
  await details.waitFor({ state: "hidden" });
  await change.press("Enter");
  await stop.getByText("North gate · 5 PM").waitFor();
}

async function checkPracticeTimes(page) {
  const list = page.getByRole("list", { name: "Practice filters" });
  const slots = page.getByRole("list", { name: "Available times" });
  const indoor = button(list, "Remove Indoor");
  const evening = button(list, "Remove Evening");
  const free = button(list, "Remove Free");
  const reset = button(page, "Restore filters");
  const times = () => slots.locator(".list-row__meta").allTextContents();
  assert.equal(await slots.evaluate((el) => el.localName), "ol");
  assert.deepEqual(await times(), ["5 PM"]);
  assert(await reset.isDisabled());
  await indoor.press("ArrowRight");
  await focused(page, evening);
  await page.keyboard.press("End");
  await focused(page, free);
  await page.keyboard.press("Home");
  await focused(page, indoor);
  await list.evaluate((el) => {
    el.dir = "rtl";
  });
  await page.keyboard.press("ArrowLeft");
  await focused(page, evening);
  await list.evaluate((el) => {
    el.removeAttribute("dir");
  });

  await page.keyboard.press("Delete");
  await focused(page, free);
  assert.deepEqual(await times(), ["2 PM", "5 PM"]);
  await page.keyboard.press("Backspace");
  await focused(page, indoor);
  assert.deepEqual(await times(), ["2 PM", "5 PM", "7 PM"]);
  await page.keyboard.press("Enter");
  await focused(page, reset);
  assert.deepEqual(await times(), ["9 AM", "2 PM", "5 PM", "7 PM"]);
  assert.equal(await list.getByRole("button").count(), 0);
  await list.getByText("Saturday").waitFor();
  await page.keyboard.press("Space");
  await focused(page, reset);
  assert(await reset.isDisabled());
  await free.click();
  await focused(page, evening);
  assert.deepEqual(await times(), ["5 PM", "7 PM"]);
  await reset.click();
  await free.waitFor();
  assert.deepEqual(await times(), ["5 PM"]);
}

export async function check({ page, width, tab }) {
  await checkMotion(page, tab);
  await checkColors(page, tab);
  await checkLockerCards(page, width);
  await checkCarpool(page, tab);
  await checkPracticeTimes(page);
}
