import assert from "node:assert/strict";
import { chromium } from "playwright";

// Each app route at phone width: the manifest and home-screen icon are in the served document, and the manifest is JSON.
const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const apps = [
  { id: "gameday", name: "Game Day" },
  { id: "sharpening", name: "Sharpening" },
];

const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  for (const { id, name } of apps) {
    const page = await context.newPage();
    await page.goto(`${origin}/apps/${id}`, { waitUntil: "load" });
    const manifest = await page
      .locator('link[rel="manifest"]')
      .getAttribute("href");
    assert.equal(manifest, `/apps/${id}/manifest.webmanifest`, `${id}: link`);
    assert.equal(
      await page.locator('link[rel="apple-touch-icon"]').getAttribute("href"),
      `/app-icons/${id}/180.png`,
      `${id}: apple-touch-icon`,
    );
    // The page sets its own document title once it runs; the name a phone uses is this one.
    assert.equal(
      await page
        .locator('meta[name="apple-mobile-web-app-title"]')
        .getAttribute("content"),
      name,
      `${id}: title`,
    );
    const response = await page.request.get(new URL(manifest, origin).href);
    assert.equal(response.status(), 200, `${id}: manifest status`);
    assert.match(
      response.headers()["content-type"],
      /application\/manifest\+json/,
    );
    const json = await response.json();
    assert.equal(json.start_url, `/apps/${id}`);
    assert.ok(json.start_url.startsWith(json.scope), `${id}: scope`);
    await page.close();
  }
  console.log("install: ok");
} finally {
  await browser.close();
}
