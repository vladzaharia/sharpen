import assert from "node:assert/strict";
import { checkLayout } from "./shared.mjs";

const field = (group, name) => group.getByLabel(name, { exact: true });
const shown = (group, value) =>
  group.getByText(value, { exact: true }).waitFor();
const value = async (input, expected) =>
  assert.equal(await input.inputValue(), expected);
const slider = (group, name) =>
  group.getByRole("slider", { name, exact: true });

async function drag(page, control, start, end) {
  await control.evaluate((node) => node.scrollIntoView({ block: "center" }));
  const box = await control.boundingBox();
  assert(box);
  const move = ([x, y]) =>
    page.mouse.move(box.x + x * box.width, box.y + y * box.height);
  await move(start);
  await page.mouse.down();
  await move(end);
  await page.mouse.up();
}

export async function check({ page, button, tab, focused, width: viewport }) {
  const group = (id) => page.locator(`fieldset[aria-labelledby="${id}"]`);
  const access = group("access-sample");
  const code = field(access, "Six-digit code");
  const password = field(access, "Sample password");
  const submit = button(access, "Check sample");
  await submit.click();
  await focused(page, code);
  assert.equal(await code.getAttribute("autocomplete"), "one-time-code");
  // One insertion exercises the entire paste, without using a real clipboard.
  await page.keyboard.insertText("001 234-5");
  await value(code, "0012345");
  await submit.click();
  await focused(page, code);
  await shown(access, "Enter 6 digits.");
  await code.press("End");
  await code.press("Backspace");
  await value(code, "001234");
  await submit.click();
  await focused(page, password);
  await password.fill("ice team rink");
  await shown(access, "3 of 4 words");
  assert.equal(await access.getByRole("meter").getAttribute("value"), "3");
  await button(access, "Show password").press("Enter");
  assert.equal(await password.getAttribute("type"), "text");
  await button(access, "Hide password").click();
  assert.equal(await password.getAttribute("type"), "password");
  await value(password, "ice team rink");
  await submit.click();
  await shown(access, "Valid format.");

  const contact = group("rink-contact");
  const phone = field(contact, "US phone");
  const preview = button(contact, "Preview address");
  await phone.fill("206.555.0142");
  await value(phone, "(206) 555-0142");
  await phone.evaluate((node) => node.setSelectionRange(10, 10));
  await phone.press("Backspace");
  await value(phone, "(206) 550-142");
  await preview.click();
  await focused(page, phone);
  await shown(contact, "Enter 10 digits.");
  await phone.fill("2065550142");
  const email = field(contact, "Email");
  const url = field(contact, "Rink website");
  await email.fill("coach");
  await url.fill("rink");
  await preview.click();
  await focused(page, email);
  await email.fill("coach@example.test");
  await preview.click();
  await focused(page, url);
  await url.fill("https://rink.example.test");
  await field(contact, "Street address").fill("12 Ice Way");
  await field(contact, "City").fill("North Bay");
  await field(contact, "Postal code").fill("98765");
  await preview.click();
  await shown(contact, "12 Ice Way, North Bay, 98765");

  const rental = group("rental-rate");
  const card = field(rental, "Demo club card");
  const rate = field(rental, "Rental per pair (USD)");
  const total = field(rental, "Total for two pairs");
  const price = button(rental, "Calculate");
  const copy = button(rental, "Copy total");
  assert(await copy.isDisabled());
  await card.fill("0000000000000000");
  assert.equal(await card.getAttribute("type"), "password");
  await button(rental, "Show number").click();
  await value(card, "0000 0000 0000 0000");
  assert.equal(await card.getAttribute("type"), "text");
  await button(rental, "Hide number").click();
  await button(rental, "Increase amount").press("Enter");
  await value(rate, "7.75");
  await rate.press("ArrowDown");
  await value(rate, "7.50");
  await rate.fill("1.009");
  await price.click();
  await focused(page, rate);
  await shown(rental, "Enter an amount in USD, like 0.01.");
  await rate.fill("50.01");
  await price.click();
  await shown(rental, "Maximum 50.00 USD.");
  await rate.fill("0.10");
  await button(rental, "Increase amount").click();
  await value(rate, "0.35");
  await price.click();
  await value(total, "$0.70");
  assert(await copy.isEnabled());
  await total.focus();
  assert.deepEqual(
    await total.evaluate((n) => [n.selectionStart, n.selectionEnd]),
    [0, 5],
  );
  await rate.focus();
  await total.click();
  assert.deepEqual(
    await total.evaluate((n) => [n.selectionStart, n.selectionEnd]),
    [0, 5],
  );
  await rate.fill("0");
  await value(total, "");
  assert(await copy.isDisabled());
  assert.equal(
    await button(rental, "Decrease amount").getAttribute("aria-disabled"),
    "true",
  );
  await button(rental, "Decrease amount").press("Enter");
  await value(rate, "0");

  const practice = group("practice-details");
  const editName = button(practice, "Edit Coach");
  const name = field(practice, "Coach");
  await editName.click();
  await focused(page, name);
  await name.fill("Sam");
  await name.press("Escape");
  await focused(page, editName);
  await shown(practice, "Jordan");
  await editName.press("Enter");
  await name.fill(" ");
  await button(practice, "Save Coach").click();
  await focused(page, name);
  await shown(practice, "Enter a name.");
  await name.fill("Sam");
  await name.press("Enter");
  await focused(page, editName);
  await shown(practice, "Sam");
  const editRink = button(practice, "Edit Location");
  const location = field(practice, "Location");
  await editRink.press("Enter");
  await focused(page, location);
  await location.selectOption("south");
  await button(practice, "Cancel Location").click();
  await focused(page, editRink);
  await shown(practice, "North rink");
  await editRink.click();
  await location.selectOption("south");
  await button(practice, "Save Location").click();
  await focused(page, editRink);
  await shown(practice, "South rink");
  const stars = (n) => practice.getByRole("radio", { name: `${n} stars` });
  const clear = button(practice, "Clear rating");
  assert(await clear.isDisabled());
  await stars(3).click();
  await stars(3).press("ArrowRight");
  assert(await stars(4).isChecked());
  await focused(page, stars(4));
  await clear.press("Enter");
  await focused(page, clear);
  assert.equal(await practice.locator("input:checked").count(), 0);
  assert(await clear.isDisabled());
  await stars(4).click();

  const lineup = group("lineup-import");
  const players = field(lineup, "Players (JSON)");
  const apply = button(lineup, "Apply lineup");
  await apply.click();
  await shown(lineup, "Kim · Max");
  await players.fill("{");
  await apply.click();
  await focused(page, players);
  await shown(lineup, "Enter valid JSON.");
  await players.fill("[1]");
  await apply.click();
  await shown(lineup, "Enter a list of player names.");
  await shown(lineup, "Kim · Max");
  await checkLayout(page);
  await players.fill('["Jules", "Rowan"]');
  await apply.click();
  await shown(lineup, "Jules · Rowan");
  assert.equal(await lineup.locator(".field-error").count(), 0);

  const camera = group("camera-settings");
  const low = slider(camera, "Minimum Clip time");
  const high = slider(camera, "Maximum Clip time");
  const track = camera.locator(".interval__track");
  const width = await track.evaluate((node) => node.clientWidth);
  await track.click({ position: { x: width / 4, y: 24 } });
  await value(low, "15");
  if (viewport === 1440) {
    await drag(page, track, [0.25, 0.5], [0.3, 0.5]);
    await value(low, "18");
  }
  await low.press("End");
  await value(low, "40");
  assert.equal(await high.getAttribute("min"), "40");
  await low.press(tab);
  await focused(page, high);
  await high.press("End");
  await value(high, "60");
  await low.press("ArrowLeft");
  await value(low, "39");
  await high.press("Home");
  await value(high, "39");
  assert.equal(await low.getAttribute("max"), "39");
  await button(camera, "Increase maximum Clip time").click();
  await value(high, "40");
  await button(camera, "Decrease minimum Clip time").click();
  await value(low, "38");

  const angle = slider(camera, "Angle");
  const zoom = slider(camera, "Zoom");
  const face = angle.locator("..");
  const size = await face.evaluate((n) => n.clientWidth);
  await face.click({ position: { x: size * 0.9, y: size / 2 } });
  await value(angle, "90");
  if (viewport === 1440) {
    await drag(page, face, [0.9, 0.5], [0.5, 0.9]);
    await value(angle, "180");
    await angle.press("Home");
    await value(angle, "0");
    await face.click({ position: { x: size * 0.9, y: size / 2 } });
  }
  await angle.press("ArrowDown");
  await value(angle, "85");
  await button(camera, "Increase Angle").click();
  await value(angle, "90");
  await zoom.press("Home");
  await value(zoom, "1");
  await button(camera, "Increase Zoom").press("Enter");
  await value(zoom, "1.1");
  assert.equal(await zoom.getAttribute("aria-valuetext"), "1.1×");
  const lock = field(camera, "Lock settings");
  await lock.check();
  for (const input of [
    angle,
    zoom,
    low,
    high,
    button(camera, "Increase Angle"),
  ])
    assert(await input.isDisabled());
  await face.click({ position: { x: size * 0.2, y: size / 2 } });
  await value(angle, "90");
  await lock.press("Space");
  assert(await angle.isEnabled());
  await checkLayout(page);
}
