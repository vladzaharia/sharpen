import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { chromium } from "../browsers.mjs";
import { crestFile } from "./cast.mjs";

export const origin =
  process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
export const guildId = "100000000000000002";
export const outDir = fileURLToPath(
  new URL("../../public/docs/img/", import.meta.url),
);
/** Thursday, December 17, 2026, 8:48 PM in Los Angeles: forty-two minutes before the Northshore game. */
export const pinnedMs = Date.UTC(2026, 11, 18, 4, 48, 0);
export const pinned = Math.floor(pinnedMs / 1000);
// The same post appears in Stride and Rally. Other examples start after Dismiss.
export const westEntrance = (gameId) => ({
  id: "west",
  gameId,
  text: "Use the west entrance. The lobby doors are locked.",
  by: "Dolo",
  canBlock: true,
  audience: "team",
  createdAt: pinned - 600,
  updatedAt: pinned - 600,
  version: 1,
  dismissed: true,
});
export const sizes = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
};
const crests = new Map();
/** The crest of a team as a picture, or nothing when the cast has no such team. */
export function crest(logo) {
  if (!crests.has(logo))
    crests.set(
      logo,
      fs.readFile(crestFile(logo)).then(
        (art) => sharp(art, { density: 144 }).png().toBuffer(),
        () => null,
      ),
    );
  return crests.get(logo);
}
// Every context aborts a request that leaves the preview origin; a shot's own routes answer first.
const launch = chromium.launch.bind(chromium);
chromium.launch = async (...args) => {
  const browser = await launch(...args);
  const make = browser.newContext.bind(browser);
  browser.newContext = async (options) => {
    const context = await make(options);
    // Guide pictures are in the ordinary theme: the holiday of the pinned day is turned off.
    await context.addCookies([
      { name: "sharpen_holiday", value: "holidays.20261127.off", url: origin },
    ]);
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin
        ? route.fallback()
        : route.abort(),
    );
    await context.route("**/team-logos/**", async (route) => {
      const name = new URL(route.request().url()).pathname.split("/").pop();
      const body = await crest(name.replace(/\.png$/, ""));
      return body
        ? route.fulfill({ body, contentType: "image/png" })
        : route.fallback();
    });
    const open = context.newPage.bind(context);
    context.newPage = async () => {
      const page = await open();
      const route = page.route.bind(page);
      // A logo route of a scene or of the fixtures gives way to the one above.
      page.route = (url, ...rest) =>
        String(url).includes("team-logos")
          ? Promise.resolve()
          : route(url, ...rest);
      return page;
    };
    return context;
  };
  return browser;
};
/** Only the shots whose name contains this text, for a quick rerun. */
const only = process.env.DOCS_SHOTS_ONLY || "";
export const wanted = (name) =>
  !dropped.has(name) && (!only || name.includes(only));
/** Variants no guide shows: a phone-only screen has no desktop shot, a desktop-first one no phone shot. */
const dropped = new Set([
  "admin-hollows-phone",
  "admin-labels-phone",
  "admin-league-phone",
  "admin-people-phone",
  "admin-requests-phone",
  "admin-scan-result-desktop",
  "admin-settings-leagues-phone",
  "captain-eligibility-desktop",
  "captain-eligibility-publish-desktop",
  "captain-eligibility-roll-call-desktop",
  "captain-late-out-desktop",
  "captain-lineup-notes-desktop",
  "captain-rules-desktop",
  "captain-waitlist-desktop",
  "captain-watch-desktop",
]);
export const written = [];
/** Hash of each picture written this run, so two shots with the same bytes are caught. */
const seen = new Map();
await fs.mkdir(outDir, { recursive: true });

export const contextOptions = (kind) => ({
  viewport: sizes[kind],
  deviceScaleFactor: 2,
  reducedMotion: "reduce",
  hasTouch: kind === "phone",
  timezoneId: "America/Los_Angeles",
  locale: "en-US",
});

/** End both desktop agendas on Sunday’s practice, before the next game. */
export async function agendaShot(page, kind, shot) {
  if (kind === "phone") return shot("calendar");
  const viewport = page.viewportSize();
  const last = page.locator('.calendar-row:has-text("Practice")').first();
  await last.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const { y, height } = await last.boundingBox();
  await page.setViewportSize({
    ...viewport,
    height: Math.ceil(y + height) + 8,
  });
  await shot("calendar");
  await page.setViewportSize(viewport);
}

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
    // A constructable sheet: the page's CSP refuses an inline style tag.
    await page.evaluate(() => {
      const sheet = new CSSStyleSheet();
      // Keep the default clock stroke in guide captures across page loads.
      sheet.replaceSync(
        "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}" +
          ".nr-seg{font-feature-settings:normal!important}",
      );
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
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
  // Only the unlisted Hone+ guide shows these.
  if (
    !name.startsWith("hone-plus-") &&
    /\bHone\s*(?:\+|plus\b)|\bLiveBarn\b/i.test(
      (await page.locator("body").textContent()) ?? "",
    )
  )
    throw new Error(
      `${name}: private team options must stay out of public images`,
    );
  if (
    name !== "player-announcement-phone" &&
    (await page.locator(".game-notice").isVisible())
  )
    throw new Error(`${name}: a game announcement covers the page`);
  // A shot of the app's error screen is never a shot to keep.
  if (await page.getByText("This page broke").count())
    throw new Error(`${name}: the page shows "This page broke"`);
  // An error box (the app's Failure or an error Notice) or a signed-out refusal in a signed-in app page.
  const signedIn = !name.startsWith("start-sign-in-");
  const login = { name: /(?:sign in|continue) with discord/i };
  if (
    signedIn &&
    ((await page.getByRole("link", login).count()) ||
      (await page.getByRole("button", login).count()))
  )
    throw new Error(`${name}: the page requires sign-in`);
  const failed = await page.evaluate((signedIn) => {
    const shown = (el) => {
      const r = el.getBoundingClientRect();
      return (
        r.width > 0 &&
        r.height > 0 &&
        getComputedStyle(el).visibility !== "hidden"
      );
    };
    for (const el of document.querySelectorAll(".failure, .notice--error"))
      if (shown(el)) return el.textContent.trim().slice(0, 80);
    if (signedIn)
      for (const el of document.querySelectorAll("body *"))
        if (
          !el.children.length &&
          shown(el) &&
          el.textContent.trim() === "Sign in with Discord."
        )
          return "Sign in with Discord.";
    return null;
  }, signedIn);
  if (failed)
    throw new Error(`${name}: the page shows an error box: ${failed}`);
  // The browser's own body margin means the app's stylesheet never applied.
  if (
    await page.evaluate(
      () => getComputedStyle(document.body).marginTop !== "0px",
    )
  )
    throw new Error(`${name}: the page is unstyled`);
  const {
    full = false,
    crop = true,
    max = 2400,
    selector,
    fit = false,
    pad = 12,
    column,
  } = options;
  let given = options.clip;
  if (selector) {
    const target = page.locator(selector).first();
    const box = await target.boundingBox();
    // With `fit`, the picture ends at the lowest thing inside, not at the empty rest of the element.
    if (fit)
      box.height = await target.evaluate((root) => {
        const top = root.getBoundingClientRect().top;
        let low = 0;
        for (const el of root.querySelectorAll("*")) {
          if (el.children.length) continue;
          const r = el.getBoundingClientRect();
          if (r.height > 0 && r.width > 0) low = Math.max(low, r.bottom - top);
        }
        return Math.ceil(low) + 12;
      });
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
  // A phone app on a wide screen: only its content column, centred.
  if (column) {
    const base = clip ?? { x: 0, y: 0, width: view.width, height: view.height };
    clip = {
      ...base,
      x: Math.max(0, (view.width - column) / 2),
      width: Math.min(column, view.width),
    };
    fullPage = false;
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
  const digest = createHash("sha256").update(buffer).digest("hex");
  if (seen.has(digest))
    throw new Error(`${name} is byte-identical to ${seen.get(digest)}`);
  seen.set(digest, name);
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
