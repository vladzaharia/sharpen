import assert from "node:assert/strict";
import jsQR from "jsqr";
import { button, checkLayout, focused } from "./shared.mjs";

const demo = (page, id) => page.locator(`fieldset[aria-labelledby="${id}"]`);
const slider = (root, name) => root.getByRole("slider", { name, exact: true });

async function loadImage(page, image) {
  // Firefox rejects decode() while a lazy image still has no request.
  await image.scrollIntoViewIfNeeded();
  await page.waitForFunction(
    (img) => img.complete,
    await image.elementHandle(),
  );
  await image.evaluate((img) => img.decode());
}

async function checkFrames(page) {
  const gallery = demo(page, "breakout-frames");
  const stage = gallery.locator(".ui-slide");
  const previous = button(gallery, "Previous slide");
  const next = button(gallery, "Next slide");
  const pass = button(gallery, "Show First pass");
  assert(await previous.isDisabled());
  await next.press("Enter");
  await focused(page, next);
  assert.equal(await pass.getAttribute("aria-current"), "true");
  await pass.press("ArrowRight");
  await focused(page, button(gallery, "Show Finish"));
  assert(await next.isDisabled());
  await page.keyboard.press("Home");
  await focused(page, button(gallery, "Show Opening"));
  const image = stage.locator("img");
  await loadImage(page, image);
  const alt = await image.getAttribute("alt");
  await image.dispatchEvent("error");
  await stage.getByText(alt, { exact: true }).waitFor();

  const touch = {
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    clientX: 160,
    clientY: 60,
  };
  await stage.dispatchEvent("pointerdown", touch);
  await stage.dispatchEvent("pointerup", {
    ...touch,
    clientY: 192,
    clientX: 100,
  });
  assert.match(await gallery.getByRole("status").textContent(), /1 of 3/);
  await stage.dispatchEvent("pointerdown", touch);
  await stage.dispatchEvent("pointerup", { ...touch, clientX: 20 });
  assert.match(await gallery.getByRole("status").textContent(), /2 of 3/);
  await loadImage(page, image);

  const crop = button(gallery, "Crop frame");
  await crop.press("Enter");
  const dialog = page.getByRole("dialog", { name: "First pass" });
  const zoom = slider(dialog, "Zoom");
  const vertical = slider(dialog, "Vertical");
  await dialog.locator("input[type=range]:enabled").first().waitFor();
  assert(await vertical.isDisabled());
  await zoom.press("End");
  assert.equal(await zoom.inputValue(), "400");
  await button(dialog, "Reset").press("Enter");
  assert(await vertical.isDisabled());
  await zoom.press("End");
  await slider(dialog, "Horizontal").press("Home");
  await vertical.press("End");
  await checkLayout(page);
  await button(dialog, "Use crop").press("Enter");
  await focused(page, crop);
  const link = gallery.getByRole("link", { name: "Download crop" });
  const href = await link.getAttribute("href");
  assert.match(href, /^data:image\/png;base64,/);
  assert.equal(await link.getAttribute("download"), "frame.png");
  // A 400% square crop at the lower left uses exactly 135 of the 540 rows.
  const saved = link.locator("img");
  await loadImage(page, saved);
  const same = await saved.evaluate(
    (preview, source) => {
      const canvas = document.createElement("canvas");
      canvas.width = preview.naturalWidth;
      canvas.height = preview.naturalHeight;
      if (canvas.width !== 320 || canvas.height !== 320) return false;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(source, 0, 405, 135, 135, 0, 0, 320, 320);
      const expected = ctx.getImageData(0, 0, 320, 320).data;
      ctx.drawImage(preview, 0, 0);
      const actual = ctx.getImageData(0, 0, 320, 320).data;
      return actual.every((byte, i) => Math.abs(byte - expected[i]) <= 2);
    },
    await image.elementHandle(),
  );
  assert(same);
  await crop.press("Enter");
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  await focused(page, crop);
  assert.equal(await link.getAttribute("href"), href);
  await previous.press("Enter");
  assert.equal(await link.count(), 0);
}

async function checkCompare(page) {
  const split = demo(page, "passing-lanes");
  const range = slider(split, "Opening frame");
  assert.equal(await range.inputValue(), "50");
  await range.press("Home");
  assert.equal(await range.inputValue(), "0");
  await range.press("End");
  await range.press("ArrowLeft");
  assert.equal(await range.inputValue(), "99");
  const area = split.locator(".ui-compare-images");
  await area.scrollIntoViewIfNeeded();
  const { width, height } = await area.boundingBox();
  await area.click({ position: { x: width / 4, y: height / 2 } });
  assert(Math.abs(Number(await range.inputValue()) - 25) <= 1);
  assert.equal(
    await area
      .locator("> span[aria-hidden]")
      .evaluate((mark) => mark.style.left),
    `${await range.inputValue()}%`,
  );
  const saved = await range.inputValue();
  for (const side of [0, 1]) {
    const images = area.locator("img");
    for (const image of await images.all()) await loadImage(page, image);
    await range.focus();
    await images.nth(side).dispatchEvent("error");
    const retry = button(split, "Retry");
    await focused(page, retry);
    assert.equal(await range.count(), 0);
    const descriptions = split.locator(".ui-image-compare > p");
    const bounds = await descriptions.evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().toJSON()),
    );
    assert.equal(bounds.length, 2);
    assert(bounds[0].height && bounds[0].bottom <= bounds[1].top);
    await retry.press("Enter");
    await focused(page, range);
    assert.equal(await range.inputValue(), saved);
  }
}

async function checkPreview(page) {
  const frame = demo(page, "rally-preview");
  const select = frame.getByLabel("Frame", { exact: true });
  for (const device of ["browser", "phone", "window"]) {
    await select.selectOption(device);
    const screen = frame.locator(`figure[data-device="${device}"] img`);
    await loadImage(page, screen);
  }
  const open = button(frame, "Enlarge preview");
  await open.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Lineup" });
  await slider(dialog, "Zoom").press("End");
  const region = dialog.getByRole("region", { name: "Image detail" });
  const left = await region.evaluate((el) =>
    el.scrollWidth >= el.clientWidth * 3.9 ? el.scrollLeft : 0,
  );
  assert(left > 0);
  await region.focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(
    (start) => document.querySelector(".ui-zoom-window").scrollLeft > start,
    left,
  );
  await checkLayout(page);
  await page.keyboard.press("Escape");
  await focused(page, open);
}

async function checkPlayback(page) {
  const replay = demo(page, "practice-replay");
  for (const kind of ["video", "audio"]) {
    const player = replay.locator(kind);
    await player.scrollIntoViewIfNeeded();
    assert(
      await player.evaluate((el) => el.controls && el.paused && !el.autoplay),
    );
    await player.evaluate(async (el) => {
      if (el.textTracks[0]) el.textTracks[0].mode = "showing";
      el.muted = true;
      await el.play();
    });
    await page.waitForFunction(
      (tag) => document.querySelector(tag).currentTime > 0,
      kind,
    );
    await player.evaluate((el) => {
      el.pause();
      el.currentTime = 1.5;
    });
    await page.waitForFunction(
      (tag) => !document.querySelector(tag).seeking,
      kind,
    );
    if (kind === "video") {
      await page.waitForFunction(
        () => document.querySelector("video").textTracks[0].cues?.length === 4,
      );
      assert.match(
        await player.evaluate((el) => el.textTracks[0].cues[1].text),
        /8 finds 27/,
      );
    }
  }
  const seek = slider(replay, "Seek Timing cues");
  await seek.press("Home");
  await seek.press("ArrowRight");
  assert.equal(await seek.inputValue(), "0.1");
  assert.match(await seek.getAttribute("aria-valuetext"), /^0:00\.1 of 0:04\./);
  await seek.scrollIntoViewIfNeeded();
  const box = await seek.boundingBox();
  await seek.click({ position: { x: box.width * 0.66, y: box.height / 2 } });
  await page.waitForFunction(() => {
    const sound = document.querySelector("audio");
    return !sound.seeking && sound.currentTime > 2 && sound.currentTime < 3;
  });
  const audio = replay.locator("audio");
  await audio.dispatchEvent("error");
  await replay.getByText("Recording unavailable.").waitFor();
  await button(replay, "Retry").press("Enter");
  await focused(page, audio);
  await page.waitForFunction(
    () => document.querySelector("audio").readyState >= 1,
  );
  assert.equal(await seek.inputValue(), "0");
  for (const summary of await replay.locator("summary").all()) {
    await summary.press("Enter");
    assert(await summary.evaluate((el) => el.parentElement.open));
    await summary.press("Enter");
  }
}

async function checkBags(page) {
  const label = demo(page, "bag-label");
  await label.getByRole("img", { name: "Bag number" }).waitFor();
  for (const jersey of ["12", "27"]) {
    const expected = `BAG-${jersey}`;
    await label.getByRole("radio", { name: jersey }).press("Space");
    const symbol = label.getByRole("img", { name: `QR code for ${expected}` });
    const { width, pixels } = await symbol.evaluate(async (svg) => {
      const image = new Image();
      const xml = new XMLSerializer().serializeToString(svg);
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
      await image.decode();
      const width = Math.round(svg.getBoundingClientRect().width);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = width;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0, width, width);
      return {
        width,
        pixels: Array.from(ctx.getImageData(0, 0, width, width).data),
      };
    });
    assert.equal(
      jsQR(new Uint8ClampedArray(pixels), width, width)?.data,
      expected,
    );
    await button(label, "Copy code").press("Enter");
    assert.equal(await page.evaluate(() => window.lastCopy), expected);
  }
}

export async function check({ page }) {
  await checkFrames(page);
  await checkCompare(page);
  await checkPlayback(page);
  await checkPreview(page);
  await checkBags(page);
  await checkLayout(page);
}
