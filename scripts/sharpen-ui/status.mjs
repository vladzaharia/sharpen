import assert from "node:assert/strict";
import { button, checkLayout, focused } from "./shared.mjs";
import { checkInterruptedTransitions } from "./transitions.mjs";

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
  const steps = shots.getByRole("list", { name: "Shot types" });
  const current = steps.locator('[aria-current="step"]');
  const position = () => log.evaluate((el) => el.offsetTop);
  const initial = await position();
  await readRange(ring, 1, 3);
  await readRange(bar, 4, 9);
  assert.match(await current.textContent(), /Backhand/);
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
  assert.match(await current.textContent(), /One-timer/);
  assert.equal(await position(), initial);
  for (let n = 0; n < 4; n++) await page.keyboard.press("Space");
  await focused(page, log);
  assert(await log.isDisabled());
  await readRange(ring, 3, 3);
  await readRange(bar, 9, 9);
  assert.equal(await current.count(), 0);
  assert.equal(await shots.getByRole("status").textContent(), "9 of 9 shots");
  assert.equal(await position(), initial);
  for (let n = 0; n < 10; n++) await undo.press("Enter");
  await focused(page, undo);
  assert(await undo.isDisabled());
  await readRange(ring, 0, 3);
  await readRange(bar, 0, 9);
  assert.match(await current.textContent(), /Forehand/);
  assert.equal(await position(), initial);
  const widths = await shots
    .locator(".ui-progress-rail")
    .evaluate((el) => [el.clientWidth, el.firstElementChild.clientWidth]);
  assert(widths[0] > 0 && widths[1] === 0);
}

async function checkIce(page) {
  const ice = example(page, "drop-in-ice");
  const noon = ice.getByRole("radio", { name: "Noon, 6 left" });
  const full = ice.getByRole("radio", { name: "10 AM, Full" });
  const meter = ice.getByRole("meter", { name: "Skaters" });
  assert(await noon.isChecked());
  assert(
    await ice
      .getByRole("status")
      .evaluate(
        (node) =>
          getComputedStyle(node).getPropertyValue("--status-color").trim() ===
          getComputedStyle(node).getPropertyValue("--warning").trim(),
      ),
  );
  await readRange(meter, 10, 16);
  assert.equal(await ice.getByRole("status").textContent(), "Goalie needed");
  await noon.press("ArrowLeft");
  await focused(page, full);
  assert(await full.isChecked());
  await readRange(meter, 16, 16);
  assert.equal(await ice.getByRole("status").textContent(), "2 goalies");
  const contrast = await full.evaluate((control) => {
    const label = control.closest("label");
    const text = label.querySelector(".ui-tracker-item > :last-child");
    const luminance = (color) =>
      color
        .match(/[\d.]+/g)
        .slice(0, 3)
        .reduce((sum, raw, i) => {
          const c = Number(raw) / 255;
          return (
            sum +
            [0.2126, 0.7152, 0.0722][i] *
              (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
          );
        }, 0);
    const ink = luminance(getComputedStyle(text).color);
    const surface = luminance(getComputedStyle(label).backgroundColor);
    return (Math.max(ink, surface) + 0.05) / (Math.min(ink, surface) + 0.05);
  });
  assert(contrast >= 4.5, `Selected tracker status contrast ${contrast}`);
  await ice.getByRole("radio", { name: "8 AM, 2 left" }).click();
  await readRange(meter, 14, 16);
  assert.equal(await ice.getByRole("status").textContent(), "1 goalie");
}

async function checkBus(page, tab) {
  const bus = example(page, "team-bus");
  const toggle = bus.getByRole("switch", { name: "Take the team bus" });
  const messages = bus.locator(".ui-announcement");
  const seat = button(bus, "Dismiss seat reminder");
  const gate = button(bus, "Dismiss gate change");
  const confirm = button(bus, "Confirm seat");
  assert.equal(await messages.count(), 2);
  await gate.press("Escape");
  await focused(page, toggle);
  assert.equal(await messages.count(), 1);
  await page.keyboard.press(tab);
  await focused(page, confirm);
  await page.keyboard.press(tab);
  await focused(page, seat);
  await page.keyboard.press("Enter");
  await focused(page, toggle);
  assert.equal(await messages.count(), 0);
  await toggle.press("Space");
  assert(!(await toggle.isChecked()));
  await toggle.press("Space");
  assert(await toggle.isChecked());
  await focused(page, toggle);
  assert.equal(await messages.count(), 2);
  await confirm.click();
  await focused(page, toggle);
  const receipt = page
    .locator(".toast")
    .getByText("Seat confirmed.", { exact: true });
  await receipt.waitFor();
  assert.equal(await messages.count(), 1);
  await toggle.press("Space");
  await receipt.waitFor({ state: "hidden" });
  assert.equal(await messages.count(), 0);
}

async function checkJersey(page, tab) {
  const form = example(page, "jersey-choices");
  const submit = button(form, "Check numbers");
  const summary = form.getByRole("region", { name: "Check your numbers" });
  const first = form.getByLabel("First choice", { exact: true });
  const second = form.getByLabel("Second choice", { exact: true });
  await submit.press("Enter");
  await focused(page, summary);
  const links = summary.getByRole("link");
  assert.equal(await links.count(), 2);
  assert(!(await second.isVisible()));
  await page.keyboard.press(tab);
  await focused(page, links.first());
  await page.keyboard.press(tab);
  await focused(page, links.last());
  await page.keyboard.press("Enter");
  await focused(page, second);
  const invalid = () =>
    second.evaluate((el) => [
      el.getAttribute("aria-invalid"),
      document.getElementById(el.getAttribute("aria-describedby"))?.textContent,
    ]);
  assert.deepEqual(await invalid(), ["true", "44 is taken."]);
  await second.fill("12");
  assert.deepEqual(await invalid(), ["true", "12 is taken."]);
  await links.first().click();
  await focused(page, first);
  await first.fill("00");
  await focused(page, first);
  assert.equal(await links.count(), 1);
  await second.fill("00");
  assert.deepEqual(await invalid(), ["true", "Choose a different number."]);
  await submit.press("Enter");
  await focused(page, summary);
  await links.first().click();
  await focused(page, second);
  await second.fill("0");
  await focused(page, second);
  assert.equal(await summary.count(), 0);
  await submit.press("Enter");
  const result = form.getByRole("region", { name: "Numbers available" });
  await focused(page, result);
  assert.match(await result.textContent(), /First choice 00 · Second choice 0/);
  await button(form, "Edit choices").click();
  await focused(page, first);
  assert.equal(await first.inputValue(), "00");
  assert.equal(await second.inputValue(), "0");
  await first.fill("");
  await submit.click();
  await focused(page, first);
  assert.equal(await first.getAttribute("aria-invalid"), "true");
  await first.fill("3");
  assert.equal(await first.getAttribute("aria-invalid"), null);
}

async function checkRoster(page, reduced, tab) {
  const roster = example(page, "bench-updates");
  const start = button(roster, "Refresh");
  const cancel = button(roster, "Cancel");
  const review = button(roster, "Review");
  const pending = roster.locator(".ui-loading-content");
  await start.press("Enter");
  await focused(page, cancel);
  assert.equal(await pending.getAttribute("aria-busy"), "true");
  assert(await pending.evaluate((el) => el.firstElementChild.inert));
  assert.equal(
    (await roster.getByRole("status").textContent()).trim(),
    "Checking bench",
  );
  const indicators = roster.locator(".in-flight svg, .ui-skeleton");
  assert.equal(await indicators.count(), 3);
  const animations = await indicators.evaluateAll((nodes) =>
    nodes.map((el) => getComputedStyle(el).animationName),
  );
  assert(animations.every((name) => (name === "none") === reduced));
  if (!reduced) {
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert(
      await indicators.evaluateAll((nodes) =>
        nodes.every((el) => getComputedStyle(el).animationName === "none"),
      ),
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }
  assert.equal(
    await pending.evaluate((el) => {
      const button = el.querySelector("button");
      button.focus();
      return document.activeElement === button;
    }),
    false,
  );
  await page.keyboard.press(tab);
  await focused(page, review);
  await cancel.press("Enter");
  await focused(page, start);
  assert.equal(await pending.getAttribute("aria-busy"), "false");
  assert(!(await pending.evaluate((el) => el.firstElementChild.inert)));
  assert.match(await roster.textContent(), /Taylor Finch/);
  await start.press("Enter");
  await button(roster, "Reject").click();
  const retry = button(roster, "Retry");
  await focused(page, retry);
  assert.match(
    await roster.getByRole("alert").textContent(),
    /Request rejected/,
  );
  assert(await start.isDisabled());
  await retry.press("Enter");
  await focused(page, cancel);
  assert.equal(await roster.getByRole("alert").count(), 0);
  await review.click();
  await focused(page, cancel);
  const waiting = roster.getByRole("progressbar", {
    name: "Waiting for Alex Reed",
  });
  assert.equal(await waiting.getAttribute("value"), null);
  assert.equal(await waiting.evaluate((el) => el.position), -1);
  const stroke = roster.locator(".ui-progress-rail > span");
  assert.equal(
    await stroke.evaluate(
      (el) => getComputedStyle(el).animationName === "none",
    ),
    reduced,
  );
  if (!reduced) {
    const [start, center, end] = await stroke.evaluate((el) => {
      const rail = el.parentElement.getBoundingClientRect();
      const [scan] = el.getAnimations();
      scan.pause();
      return [0, 0.5, 1].map((fraction) => {
        scan.currentTime = fraction * scan.effect.getTiming().duration;
        const { left, right, width } = el.getBoundingClientRect();
        return { left: left - rail.left, right: rail.right - right, width };
      });
    });
    assert(start.left >= 0 && end.right >= 0, "Keep the ends inside the rail");
    assert(start.left < center.left && end.right < center.right);
    assert(center.width > Math.max(start.width, end.width));
  }
  assert(await start.isDisabled());
  await checkLayout(page);
  await button(roster, "Approve").press("Enter");
  await focused(page, start);
  assert.match(await roster.textContent(), /Alex Reed/);
  assert.equal(await roster.getByRole("progressbar").count(), 0);
}

export async function check({ page, reduced = false, tab }) {
  await checkShots(page);
  await checkIce(page);
  await checkBus(page, tab);
  await checkJersey(page, tab);
  await checkLayout(page);
  await checkRoster(page, reduced, tab);
  await checkLayout(page);
}
