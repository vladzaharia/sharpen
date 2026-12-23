import assert from "node:assert/strict";
import {
  button,
  checkInterruptedTransitions,
  checkLayout,
  focused,
} from "./shared.mjs";

const example = (page, id) => page.locator(`fieldset[aria-labelledby="${id}"]`);

async function readRange(element, value, max) {
  const result = await element.evaluate((el) => [
    el.hasAttribute("value") ? el.value : null,
    el.max,
    el.getAttribute("aria-valuetext"),
  ]);
  assert.deepEqual(result, [
    value,
    max,
    value == null ? null : `${value} of ${max}`,
  ]);
}

async function checkShots(page) {
  const shots = example(page, "shot-challenge");
  const bar = shots.getByRole("progressbar", { name: "Shots" });
  const ring = shots.getByRole("progressbar", { name: "Rounds" });
  const log = button(shots, "Log shot");
  const undo = button(shots, "Undo");
  const position = () => log.evaluate((el) => el.offsetTop);
  const initial = await position();
  await readRange(ring, 1, 3);
  await readRange(bar, 4, 9);
  await log.click();
  await checkInterruptedTransitions(log, ["stroke-dasharray", "width"]);
  await readRange(ring, 2, 3);
  await readRange(bar, 6, 9);
  await undo.press("Enter");
  await readRange(ring, 1, 3);
  await readRange(bar, 5, 9);
  await log.press("Enter");
  await readRange(ring, 2, 3);
  await readRange(bar, 6, 9);
  assert.equal(await position(), initial);
  for (let n = 0; n < 4; n++) await page.keyboard.press("Space");
  await focused(page, log);
  assert(await log.isDisabled());
  await readRange(ring, 3, 3);
  await readRange(bar, 9, 9);
  assert.equal(await shots.getByRole("status").textContent(), "9 of 9 shots");
  assert.equal(await position(), initial);
  for (let n = 0; n < 10; n++) await undo.press("Enter");
  await focused(page, undo);
  assert(await undo.isDisabled());
  await readRange(ring, 0, 3);
  await readRange(bar, 0, 9);
  assert.equal(await position(), initial);
  const widths = await shots
    .locator(".ui-progress-rail")
    .evaluate((el) => [el.clientWidth, el.firstElementChild.clientWidth]);
  assert(widths[0] > 0 && widths[1] === 0);
}

async function checkIce(page) {
  const ice = example(page, "drop-in-ice");
  const radio = (name) => ice.getByRole("radio", { name, exact: true });
  const meter = ice.getByRole("meter", { name: "Skaters" });
  assert(await radio("Noon").isChecked());
  await readRange(meter, 10, 16);
  await ice.getByText("Goalie needed", { exact: true }).waitFor();
  await radio("Noon").press("ArrowLeft");
  await focused(page, radio("10 AM"));
  assert(await radio("10 AM").isChecked());
  await readRange(meter, 16, 16);
  await ice.getByText("2 goalies", { exact: true }).waitFor();
  await radio("8 AM").click();
  await readRange(meter, 14, 16);
  await ice.getByText("1 goalie", { exact: true }).waitFor();
}

export async function check({ page }) {
  await checkShots(page);
  await checkIce(page);
  await checkLayout(page);
}
