import assert from "node:assert/strict";
import { button, checkLayout, focused } from "./shared.mjs";

const demo = (page, id) => page.locator(`fieldset[aria-labelledby="${id}"]`);
const roster = (name, data = "name,number\nSam,12\nAlex,8") => ({
  name,
  mimeType: "text/csv",
  buffer: Buffer.from(data),
});

async function choose(page, trigger, files) {
  const [picker] = await Promise.all([
    page.waitForEvent("filechooser"),
    trigger.press("Space"),
  ]);
  await picker.setFiles(files);
}

async function drop(field, names) {
  const result = await field.evaluate((input, files) => {
    const dataTransfer = new DataTransfer();
    for (const name of files)
      dataTransfer.items.add(
        new File(["name,number\nLee,27"], name, {
          type: "text/csv",
          lastModified: 1,
        }),
      );
    const send = (type) =>
      !input.dispatchEvent(
        new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }),
      );
    const accepted = send("dragover");
    const dropped = send("drop");
    return accepted && dropped;
  }, names);
  assert(result);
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
  await demoPhoto.getByText("notes.csv is the wrong file type.").waitFor();
  assert.equal(await field.evaluate((el) => el.files.length), 0);
  await field.setInputFiles({ ...photo, buffer: Buffer.alloc(0) });
  await demoPhoto.getByText("The photo is empty.").waitFor();
  await field.setInputFiles({ ...photo, buffer: Buffer.alloc(2_000_001) });
  await demoPhoto.getByText("home.png exceeds 2 MB.").waitFor();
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

async function checkBatch(page) {
  const batch = demo(page, "roster-batch");
  const input = batch.getByLabel("Up to 3 CSV files", { exact: true });
  const read = button(batch, "Read files");
  const reset = button(batch, "Reset");
  const names = () =>
    batch
      .locator("form")
      .evaluate((form) =>
        new FormData(form).getAll("rosters").map((file) => file.name),
      );
  await read.press("Enter");
  await focused(page, input);
  assert.equal(await input.getAttribute("aria-invalid"), "true");
  await drop(input, ["home.csv"]);
  assert.deepEqual(await names(), ["home.csv"]);
  assert.equal(await input.getAttribute("aria-invalid"), null);
  await drop(input, ["home.csv"]);
  await batch.getByText("home.csv is already selected.").waitFor();
  await input.setInputFiles([
    roster("away.csv"),
    roster("missing.csv", "invalid"),
  ]);
  assert.deepEqual(await names(), ["home.csv", "away.csv", "missing.csv"]);
  await drop(input, ["extra.csv"]);
  await batch.getByText("Choose up to 3 files.").waitFor();
  await read.press("Enter");
  await focused(page, input);
  await button(batch, "Remove away.csv").press("Enter");
  await focused(page, input);
  assert.deepEqual(await names(), ["home.csv", "missing.csv"]);
  assert.equal(await input.getAttribute("aria-invalid"), null);
  await read.press("Enter");
  await batch.getByText("1 row read").waitFor();
  const replace = button(batch, "Replace missing.csv");
  await replace.waitFor();
  await checkLayout(page);
  await choose(page, replace, roster("fixed.csv"));
  await focused(page, input);
  assert.deepEqual(await names(), ["home.csv", "fixed.csv"]);
  await read.press("Enter");
  await batch.getByText("2 rows read").waitFor();
  assert(await read.isDisabled());
  await reset.press("Enter");
  await batch.getByRole("list").waitFor({ state: "hidden" });
  assert.equal(await input.evaluate((el) => el.files.length), 0);
}

async function checkTransfer(page) {
  const batch = demo(page, "roster-batch");
  const input = batch.getByLabel("Up to 3 CSV files");
  const read = button(batch, "Read files");
  // Hold one read and fail another once. Retried reads use the browser's FileReader.
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsText;
    const abort = FileReader.prototype.abort;
    const seen = new Set();
    window.testReader = {
      cancelled: 0,
      restore() {
        FileReader.prototype.readAsText = read;
        FileReader.prototype.abort = abort;
      },
    };
    FileReader.prototype.readAsText = function (file) {
      if (seen.has(file.name)) return read.call(this, file);
      seen.add(file.name);
      if (file.name === "retry.csv") {
        this.dispatchEvent(new ProgressEvent("error"));
        return;
      }
      window.testReader.late = () =>
        this.dispatchEvent(new ProgressEvent("error"));
      this.dispatchEvent(new ProgressEvent("progress", { loaded: 5 }));
    };
    FileReader.prototype.abort = function () {
      window.testReader.cancelled++;
      abort.call(this);
    };
  });
  try {
    const file = roster("tournament-roster.csv");
    await input.setInputFiles([file, roster("retry.csv")]);
    await read.press("Enter");
    const bar = batch.getByRole("progressbar", {
      name: "Reading tournament-roster.csv",
    });
    assert.equal(await bar.getAttribute("value"), "5");
    assert.equal(await bar.getAttribute("max"), String(file.buffer.length));
    assert(await read.isDisabled());
    await checkLayout(page);
    await button(batch, "Retry retry.csv").press("Enter");
    await batch.getByText("2 rows read").waitFor();
    await button(batch, "Cancel tournament-roster.csv").press("Enter");
    await focused(page, batch.getByRole("listitem", { name: file.name }));
    assert.equal(await page.evaluate(() => window.testReader.cancelled), 1);
    await page.evaluate(() => window.testReader.late());
    assert.equal(await batch.getByRole("alert").count(), 0);
    assert(await read.isEnabled());
    await read.press("Enter");
    await batch.getByRole("status").nth(1).waitFor();
    await input.setInputFiles(roster("reset.csv"));
    await read.press("Enter");
    await button(batch, "Reset").press("Enter");
    await batch.getByRole("list").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => window.testReader.cancelled), 2);
  } finally {
    await page.evaluate(() => {
      window.testReader.restore();
      delete window.testReader;
    });
  }
}

async function checkOrder(page) {
  const order = demo(page, "practice-order");
  const names = () =>
    order.locator(".ui-sort-grip > span:last-child").allTextContents();
  const first = await names();
  const up = button(order, "Move Tight turns up");
  const down = button(order, "Move Tight turns down");
  assert(await up.isDisabled());
  await down.press("Enter");
  await focused(page, down);
  assert.deepEqual(await names(), [first[1], first[0], ...first.slice(2)]);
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
    const grip = await order.locator(".ui-sort-grip").first().boundingBox();
    const target = await rows.nth(1).boundingBox();
    const x = grip.x + grip.width / 2;
    await page.mouse.move(x, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, target.y + target.height * 0.75, { steps: 5 });
    await order.locator('[data-insert="after"]').waitFor();
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.deepEqual(
      await names(),
      cancel ? first : [first[1], first[0], ...first.slice(2)],
    );
  }
}

async function checkMark(page) {
  const pad = demo(page, "bag-initials");
  const draw = pad.getByRole("radio", { name: "Draw" });
  const type = pad.getByRole("radio", { name: "Type" });
  const undo = button(pad, "Undo");
  const clear = button(pad, "Clear");
  const canvas = pad.locator("canvas");
  const link = pad.getByRole("link", { name: "Download" });
  const value = () =>
    pad.locator("form").evaluate((form) => new FormData(form).get("mark"));
  async function stroke(offset, cancel = false) {
    await canvas.evaluate((el) =>
      el.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width * offset, box.y + box.height / 4);
    await page.mouse.down();
    await page.mouse.move(
      box.x + box.width * (offset + 0.2),
      box.y + box.height * 0.75,
      { steps: 6 },
    );
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
  }
  assert(await undo.isDisabled());
  await stroke(0.2, true);
  assert.equal(await value(), "");
  await canvas.click();
  assert(
    await canvas.evaluate((el) => {
      const data = el
        .getContext("2d")
        .getImageData(0, 0, el.width, el.height).data;
      return data.some((byte) => byte < 220);
    }),
  );
  await clear.press("Enter");
  await stroke(0.2);
  const first = await value();
  assert.match(first, /^data:image\/png;base64,/);
  assert.equal(await link.getAttribute("href"), first);
  assert(
    await canvas.evaluate((el) => {
      const data = el
        .getContext("2d")
        .getImageData(0, 0, el.width, el.height).data;
      return data.some((byte) => byte < 100);
    }),
  );
  await stroke(0.6);
  assert.notEqual(await value(), first);
  await undo.press("Enter");
  await focused(page, undo);
  assert.equal(await value(), first);
  await type.press("Space");
  assert.equal(await value(), "");
  const textbox = pad.getByRole("textbox", { name: "Initials" });
  await textbox.fill("JR");
  assert.equal(await value(), "JR");
  assert.equal(await link.getAttribute("download"), "initials.txt");
  await draw.press("Space");
  assert.equal(await value(), first);
  await clear.press("Enter");
  assert.equal(await link.count(), 0);
  assert.equal(await value(), "");
  await type.press("Space");
  assert.equal(await textbox.inputValue(), "JR");
  await pad.locator("form").evaluate((form) => form.reset());
  await canvas.waitFor();
  await type.press("Space");
  assert.equal(await textbox.inputValue(), "");
}

export async function check({ page }) {
  await checkPhoto(page);
  await checkBatch(page);
  await checkTransfer(page);
  await checkOrder(page);
  await checkMark(page);
  await checkLayout(page);
}
