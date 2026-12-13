import assert from "node:assert/strict";
import { checkLayout } from "./shared.mjs";

const role = (row, type, name) => row.getByRole(type, { name, exact: true });
const text = (row, name) => role(row, "textbox", name);
const number = (row, name) => role(row, "spinbutton", name);
const slider = (row, name) => role(row, "slider", name);
const radio = (row, name) => role(row, "radio", name);
const value = async (input, expected) =>
  assert.equal(await input.inputValue(), String(expected));
const shown = (row, expected) =>
  row.getByText(expected, { exact: true }).waitFor();

async function point(control, x, y) {
  const [width, height] = await control.evaluate((n) => [
    n.clientWidth,
    n.clientHeight,
  ]);
  await control.click({ position: { x: x * width, y: y * height } });
}

async function checkTheme(button, color) {
  const [primary, ink, contrast] = await button.evaluate((node) => {
    function luminance(css) {
      const values = css
        .match(/\d+/g)
        .slice(0, 3)
        .map((n) => {
          const c = Number(n) / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
      return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
    }
    const style = getComputedStyle(node);
    const a = luminance(style.backgroundColor);
    const b = luminance(style.color);
    return [
      style.getPropertyValue("--primary").trim(),
      style.color,
      (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
    ];
  });
  assert.equal(primary, color);
  assert(contrast >= 4.5, `${ink} on ${color} has contrast ${contrast}`);
  return contrast.toFixed(1);
}

export async function check({ page, button, tab, focused, width }) {
  const example = (id) => page.locator(`fieldset[aria-labelledby="${id}"]`);
  const team = example("jersey-fill");
  const hex = text(team, "Hex");
  const apply = button(team, "Apply color");
  const saved = team.locator("output");
  async function reset() {
    await button(team, "Reset").click();
    // The browser restores the form after the reset event.
    await page.waitForFunction(
      (el) => el.value === "#00aaff",
      await hex.elementHandle(),
    );
  }
  await value(hex, "#123664");
  await hex.fill("#12z");
  await hex.press("Enter");
  await focused(page, hex);
  await shown(team, "Enter a hex color, like #169b88.");
  await shown(saved, "#123664");
  await hex.fill("#0af");
  // A submit without blurring the field must send a valid team fill.
  const data = await hex.evaluate((el) =>
    new FormData(el.form).getAll("jersey"),
  );
  assert.deepEqual(data, ["#00aaff"]);
  await hex.press(tab);
  await value(hex, "#00aaff");
  await apply.click();
  await shown(saved, "#00aaff");
  await hex.fill("#00000080");
  await hex.press("Enter");
  await focused(page, hex);
  await shown(saved, "#00aaff");
  await reset();

  const saturation = slider(team, "Saturation");
  const brightness = slider(team, "Brightness");
  const plane = team.locator(".ui-color-area__plane");
  if (width === 1440) {
    // A drag can leave the plane. Keep tracking up to both boundaries.
    await plane.evaluate((el) =>
      el.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    const box = await plane.boundingBox();
    await page.mouse.move(box.x + 35, box.y + 35);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width + 10, box.y + box.height + 10, {
      steps: 4,
    });
    await page.mouse.up();
    await value(saturation, 100);
    await value(brightness, 0);
  }
  await point(plane, 0.75, 0.25);
  // A pixel can span nearly a full percentage point on a phone.
  const sat = Number(await saturation.inputValue());
  const light = Number(await brightness.inputValue());
  assert(Math.abs(sat - 75) <= 1 && Math.abs(light - 75) <= 1);
  await saturation.press("ArrowRight");
  await value(number(team, "Saturation"), sat + 1);
  await saturation.press(tab);
  await focused(page, brightness);
  await brightness.press("ArrowDown");
  await value(number(team, "Brightness"), light - 1);
  const percent = number(team, "Saturation");
  await percent.fill("101");
  await percent.press("Enter");
  await focused(page, percent);
  await shown(team, "Maximum 100.");
  await saturation.press("ArrowLeft");
  await saturation.press("ArrowRight");
  await value(percent, sat + 1);
  assert.equal(await team.locator(".field-error").count(), 0);
  await percent.fill("0");
  await brightness.press("End");
  await value(hex, "#ffffff");
  await number(team, "Hue").fill("240");
  await value(hex, "#ffffff");
  await saturation.press("End");
  await value(hex, "#0000ff");
  await brightness.press("Home");
  await value(hex, "#000000");
  await number(team, "Hue").fill("30");
  await brightness.press("End");
  await value(hex, "#ff8000");
  await slider(team, "Hue").press("Home");
  await value(hex, "#ff0000");
  await hex.fill("#oops");
  await saturation.press("ArrowLeft");
  await saturation.press("ArrowRight");
  await value(hex, "#ff0000");
  await reset();
  assert.equal(await team.locator(".field-error").count(), 0);

  const tint = example("overlay-tint");
  const hue = slider(tint, "Hue");
  const alpha = slider(tint, "Opacity");
  const rgba = text(tint, "Hex with alpha");
  await point(tint.locator(".ui-color-wheel__ring"), 0.91, 0.5);
  assert(Math.abs(Number(await hue.inputValue()) - 90) <= 1);
  await hue.press("Home");
  await hue.press("ArrowRight");
  await value(number(tint, "Hue"), 1);
  await rgba.fill("#0f08");
  await rgba.press(tab);
  await value(rgba, "#00ff0088");
  await value(hue, 120);
  await value(alpha, 53);
  await number(tint, "Opacity").fill("50");
  await value(rgba, "#00ff0080");
  await alpha.press("Home");
  await value(rgba, "#00ff0000");
  await radio(tint, "Sliders").check();
  await value(alpha, 0);
  await value(slider(tint, "Saturation"), 100);
  await slider(tint, "Brightness").press("Home");
  await value(rgba, "#00000000");
  await slider(tint, "Brightness").press("End");
  await alpha.press("End");
  await value(rgba, "#00ff00ff");
  await checkLayout(page);
  await radio(tint, "Area").check();
  await value(rgba, "#00ff00ff");

  const trim = example("trim-colors");
  assert(await radio(trim, "Ocean").isChecked());
  assert(await radio(trim, "Ink").isDisabled());
  await radio(trim, "Ocean").press("ArrowLeft");
  assert(await radio(trim, "Ice").isChecked());
  await shown(trim, "#f3f7f8");
  await radio(trim, "Sand").check();
  await role(trim, "img", "Sand").waitFor();
  await button(trim, "Copy hex").press("Enter");
  await shown(trim, "Copied.");
  assert.equal(await page.evaluate(() => window.lastCopy), "#ffbc64");

  const theme = example("club-theme");
  const opener = button(theme, "Theme");
  const copy = button(theme, "Copy tokens");
  const popup = role(page, "dialog", "Theme");
  const accept = button(popup, "Apply theme");
  await opener.press("Enter");
  await popup.waitFor();
  assert(await radio(popup, "App color").isChecked());
  await radio(popup, "App color").press("ArrowDown");
  assert(await radio(popup, "Team color").isChecked());
  const ratio = await checkTheme(accept, "#123664");
  await shown(popup, `Text contrast ${ratio}:1`);
  await checkTheme(copy, "#55c8ff");
  await checkLayout(page);
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "detached" });
  await focused(page, opener);
  await opener.click();
  assert(await radio(popup, "App color").isChecked());
  await radio(popup, "Lime").check();
  await checkTheme(accept, "#c9fa3d");
  await button(popup, "Cancel").click();
  await popup.waitFor({ state: "detached" });
  await focused(page, opener);
  await checkTheme(copy, "#55c8ff");
  await opener.press("Enter");
  await radio(popup, "Team color").check();
  await accept.press("Enter");
  await popup.waitFor({ state: "detached" });
  await focused(page, opener);
  await checkTheme(copy, "#123664");
  await shown(theme, "#123664");
  await copy.press("Enter");
  await shown(theme, "Copied.");
  const tokens = await page.evaluate(() => window.lastCopy);
  assert.match(tokens, /--primary: #123664;/);
  assert.match(tokens, /--primary-ink: #fff;/);
  assert.match(tokens, /--primary-edge: #/);
}
