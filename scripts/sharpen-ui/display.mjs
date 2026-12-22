import assert from "node:assert/strict";
import { palette } from "../../packages/ui/src/palette.ts";
import {
  button,
  checkDisabledAction,
  checkLayout,
  focused,
} from "./shared.mjs";

async function checkColors(page, tab) {
  const picker = page.getByRole("combobox", { name: "Accent" });
  const apply = button(page, "Apply to page");
  const reset = button(page, "Reset page");
  assert(await reset.isDisabled());
  // Read the resting fill even if a previous action left the pointer here.
  await page.mouse.move(0, 0);
  // A main button takes the team's readable accent once it is on the page.
  for (const color of ["#123664", "#ffbc64"]) {
    const channels = palette(color)
      ["--accent"].match(/[0-9a-f]{2}/gi)
      .map((part) => Number.parseInt(part, 16));
    const fill = `rgb(${channels.join(", ")})`;
    await picker.selectOption(color);
    await apply.press("Enter");
    await page.waitForFunction(
      (color) =>
        document.documentElement.style.getPropertyValue("--primary") === color,
      color,
    );
    await page.waitForFunction(
      ([el, fill]) => {
        const style = getComputedStyle(el);
        return (
          style.backgroundColor === fill && style.color === "rgb(0, 0, 0)"
        );
      },
      [await apply.elementHandle(), fill],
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

async function checkLockerCards(page) {
  const card = page.locator('fieldset[aria-labelledby="locker-cards"]');
  const next = button(card, "Next team");
  const details = card.locator("dl");
  assert.deepEqual(await details.locator("dt").allTextContents(), [
    "Arrive",
    "On ice",
    "Clear by",
  ]);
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
  const list = carpool.getByRole("list", { name: "Pickup stops" });
  const check = list.getByRole("checkbox", { name: "Kim Allen" });
  const open = button(list, "Kim Allen");
  const change = button(list, "Switch stop for Kim Allen");
  const details = page.getByRole("dialog", { name: "Pickup details" });
  const status = carpool.getByRole("status");
  const row = list.getByRole("listitem").first();
  const stop = row.locator(".list-row__meta");
  assert.equal(await list.getByRole("listitem").count(), 3);
  assert.equal(await list.getByRole("img").count(), 0);
  assert.equal(
    await open.getAttribute("aria-describedby"),
    await stop.getAttribute("id"),
  );
  assert.equal(await stop.textContent(), "North gate · 5\u00a0PM");

  await check.focus();
  await page.keyboard.press("Space");
  await status.getByText("2 riders").waitFor();
  assert(await change.isDisabled());
  assert(!(await check.isChecked()));
  await check.press(tab);
  await focused(page, open);
  await page.keyboard.press("Enter");
  await details.getByText("No ride requested").waitFor();
  // Nothing to fill in or press: the title is read, and Close is one Tab away.
  await focused(page, details.getByRole("heading", { name: "Pickup details" }));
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

export async function check({ page, tab }) {
  await checkColors(page, tab);
  await checkLockerCards(page);
  await checkCarpool(page, tab);
}
