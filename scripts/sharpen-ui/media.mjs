import assert from "node:assert/strict";
import jsQR from "jsqr";
import { button, checkLayout } from "./shared.mjs";

const demo = (page, id) => page.locator(`fieldset[aria-labelledby="${id}"]`);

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
  await checkBags(page);
  await checkLayout(page);
}
