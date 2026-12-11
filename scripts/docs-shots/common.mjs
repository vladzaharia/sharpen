import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

export const origin =
  process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
export const guildId = "100000000000000002";
export const outDir = fileURLToPath(
  new URL("../../public/docs/img/", import.meta.url),
);
/** Thursday, December 17, 2026, 8:48 PM in Los Angeles: forty-two minutes before the Northshore game. */
export const pinnedMs = Date.UTC(2026, 11, 18, 4, 48, 0);
export const pinned = Math.floor(pinnedMs / 1000);
export const sizes = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
};
/** Only the shots whose name contains this text, for a quick rerun. */
const only = process.env.DOCS_SHOTS_ONLY || "";
export const wanted = (name) => !only || name.includes(only);
export const written = [];

await fs.mkdir(outDir, { recursive: true });

export const contextOptions = (kind) => ({
  viewport: sizes[kind],
  deviceScaleFactor: 2,
  reducedMotion: "reduce",
  hasTouch: kind === "phone",
  timezoneId: "America/Los_Angeles",
  locale: "en-US",
  bypassCSP: true,
});

/** Let fonts load and every animation and transition finish before a capture. */
export async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    for (const a of document.getAnimations()) {
      try {
        a.finish();
      } catch {}
    }
  });
  if (!process.env.DOCS_NO_FREEZE)
    await page.addStyleTag({
      content:
        "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}",
    });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(250);
}

/**
 * Write a webp of the page. `crop` trims the picture to the content height when the
 * page is shorter than the viewport; `full` takes the whole scroll height up to `max` pixels.
 */
export async function capture(page, name, options = {}) {
  if (!wanted(name)) return;
  await settle(page);
  const {
    full = false,
    crop = true,
    max = 2400,
    selector,
    fit = false,
  } = options;
  let given = options.clip;
  if (selector) {
    const box = await page.locator(selector).first().boundingBox();
    const pad = 12;
    const view0 = page.viewportSize();
    const x = Math.max(0, box.x - pad);
    const y = Math.max(0, box.y - pad);
    given = {
      x,
      y,
      width: Math.min(view0.width - x, box.width + pad * 2),
      height: Math.min(view0.height - y, box.height + pad * 2),
    };
  } else if (fit) {
    const bottom = await page.evaluate(() => {
      let low = 0;
      for (const el of document.querySelectorAll("body *")) {
        if (el.children.length) continue;
        const css = getComputedStyle(el);
        if (css.position === "fixed" || css.display === "none") continue;
        const r = el.getBoundingClientRect();
        if (r.height > 0 && r.width > 0 && r.top < innerHeight)
          low = Math.max(low, Math.min(r.bottom, innerHeight));
      }
      return Math.ceil(low);
    });
    given = {
      x: 0,
      y: 0,
      width: page.viewportSize().width,
      height: Math.min(page.viewportSize().height, bottom + 32),
    };
  }
  const view = page.viewportSize();
  const height = await page.evaluate(() => {
    const root = document.documentElement;
    return Math.ceil(Math.max(root.scrollHeight, document.body.scrollHeight));
  });
  let clip = given;
  let fullPage = false;
  if (!clip && full) {
    fullPage = true;
    clip = { x: 0, y: 0, width: view.width, height: Math.min(height, max) };
  } else if (!clip && crop && height < view.height) {
    clip = { x: 0, y: 0, width: view.width, height };
  }
  const png = await page.screenshot({
    type: "png",
    scale: "device",
    animations: "disabled",
    ...(clip ? { clip, fullPage } : {}),
  });
  const file = path.join(outDir, `${name}.webp`);
  let quality = 82;
  let buffer = await sharp(png).webp({ quality, effort: 6 }).toBuffer();
  while (buffer.length > 250_000 && quality > 50) {
    quality -= 8;
    buffer = await sharp(png).webp({ quality, effort: 6 }).toBuffer();
  }
  await fs.writeFile(file, buffer);
  const meta = await sharp(buffer).metadata();
  written.push({
    name,
    width: meta.width,
    height: meta.height,
    bytes: buffer.length,
  });
  console.log(
    `${name}.webp ${meta.width}x${meta.height} ${Math.round(buffer.length / 1024)} KB`,
  );
}
