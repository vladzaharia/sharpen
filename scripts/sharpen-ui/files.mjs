import assert from "node:assert/strict";
import { fileChooser } from "../file-chooser.mjs";
import { asSaid } from "../said.mjs";
import { button, checkLayout, focused } from "./shared.mjs";

const demo = (page, id) => page.locator(`fieldset[aria-labelledby="${id}"]`);
const roster = (name, data = "name,number\nSam,12\nAlex,8") => ({
  name,
  mimeType: "text/csv",
  buffer: Buffer.from(data),
});

async function choose(page, trigger, files) {
  const picker = await fileChooser(page, () => trigger.press("Space"));
  await picker.setFiles(files);
}

async function checkPhoto(page) {
  const demoPhoto = demo(page, "team-photo");
  const field = demoPhoto.getByLabel(/JPG, PNG/);
  const buffer = Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 12;
      const ctx = canvas.getContext("2d");
      ctx.fillRect(0, 0, 12, 12);
      return canvas.toDataURL().split(",")[1];
    }),
    "base64",
  );
  const photo = { name: "home.png", mimeType: "image/png", buffer };
  await field.setInputFiles(roster("notes.csv"));
  await demoPhoto
    .getByText(asSaid("notes.csv is the wrong file type."))
    .waitFor();
  assert.equal(await field.evaluate((el) => el.files.length), 0);
  await field.setInputFiles({ ...photo, buffer: Buffer.alloc(0) });
  await demoPhoto.getByText(asSaid("The photo is empty.")).waitFor();
  await field.setInputFiles({ ...photo, buffer: Buffer.alloc(2_000_001) });
  await demoPhoto.getByText(asSaid("home.png exceeds 2 MB.")).waitFor();
  await choose(page, field, photo);
  await demoPhoto.getByText("Replace file").waitFor();
  await page.waitForFunction(
    () => document.querySelector(".ui-file-row img")?.naturalWidth === 12,
  );
  await field.setInputFiles({ ...photo, name: "away.png" });
  await demoPhoto.getByText("away.png").waitFor();
  await field.setInputFiles(roster("notes.csv"));
  assert.equal(await field.evaluate((el) => el.files[0].name), "away.png");
  await button(demoPhoto, "Clear").press("Enter");
  await focused(page, field);
  assert.equal(await field.evaluate((el) => el.files.length), 0);
  assert.equal(await demoPhoto.locator("img").count(), 0);
  assert.equal(await field.getAttribute("aria-invalid"), null);
}

async function checkOrder(page) {
  const order = demo(page, "practice-order");
  const names = () => order.locator(".ui-reorder__item").allTextContents();
  const first = await names();
  const second = [first[1], first[0], ...first.slice(2)];
  const grip = button(order, "Move Tight turns, arrow keys");
  const up = button(order, "Move Tight turns up");
  assert(await up.isDisabled());
  await grip.press("ArrowDown");
  await focused(page, grip);
  assert.deepEqual(await names(), second);
  assert.equal(
    await order.getByRole("status").textContent(),
    "Tight turns moved to 2 of 4.",
  );
  await up.press("Space");
  await focused(page, up);
  await page.keyboard.press("Space");
  assert.deepEqual(await names(), first);
  const rows = order.getByRole("listitem");
  for (const cancel of [true, false]) {
    await rows
      .nth(1)
      .evaluate((row) =>
        row.scrollIntoView({ block: "center", behavior: "instant" }),
      );
    await page.waitForFunction(
      () => !document.querySelector(".ui-reorder__row[data-held]"),
    );
    const from = await grip.boundingBox();
    const target = await rows.nth(1).boundingBox();
    const x = from.x + from.width / 2;
    await page.mouse.move(x, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, target.y + target.height * 0.75, { steps: 5 });
    await order.locator("[data-carries]").waitFor();
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.deepEqual(await names(), cancel ? first : second);
  }
}

export async function check({ page }) {
  await checkPhoto(page);
  await checkOrder(page);
  await checkLayout(page);
}
