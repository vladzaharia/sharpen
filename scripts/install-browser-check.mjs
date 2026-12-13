import assert from "node:assert/strict";
import { chromium } from "playwright";
import {
  APP_MARK_ACCENTS,
  APP_SNOW,
  APP_THEME,
} from "../src/core/app-names.ts";
import { checkAuthHandoff } from "./auth-handoff-browser-check.mjs";

// Each app route at phone width: the manifest and home-screen icon are in the served document, and the manifest is JSON.
const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const apps = [
  { id: "player", name: "Stride" },
  { id: "gameday", name: "Rally" },
  { id: "sharpening", name: "Grind" },
];

const browser = await chromium.launch();
try {
  // A phone reads the head from the document as served, so the page's own script stays off here (a signed-out page would move to sign-in).
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    javaScriptEnabled: false,
  });
  for (const [path, id] of [
    ["/apps?from=app", "launcher"],
    ["/signin", "auth"],
  ]) {
    const page = await context.newPage();
    await page.goto(`${origin}${path}`);
    assert.equal(
      await page.locator('link[rel="apple-touch-icon"]').getAttribute("href"),
      `/app-icons/${id}/180.png`,
      `${path}: saved shortcut`,
    );
    assert.equal(
      await page.locator('link[rel="icon"][sizes="any"]').getAttribute("href"),
      `/app-icons/${id}/favicon.svg`,
      `${path}: adaptive tab`,
    );
    assert.equal(await page.locator('link[rel="manifest"]').count(), 0);
    await page.close();
  }
  for (const { id, name } of apps) {
    const page = await context.newPage();
    const url = `${origin}/apps/${id}?guild=100000000000000009&from=app`;
    await page.goto(url, { waitUntil: "commit" });
    const attribute = (selector, name) =>
      page.locator(selector).getAttribute(name, { timeout: 5000 });
    assert.equal(
      await attribute('meta[name="color-scheme"]', "content"),
      "dark",
      `${id}: native controls and initial canvas`,
    );
    assert.equal(
      await attribute('meta[name="theme-color"]', "content"),
      APP_THEME,
      `${id}: status bar`,
    );
    const manifest = await attribute('link[rel="manifest"]', "href");
    assert.equal(manifest, `/apps/${id}/manifest.webmanifest`, `${id}: link`);
    assert.equal(
      await attribute('link[rel="apple-touch-icon"]', "href"),
      `/app-icons/${id}/180.png`,
      `${id}: apple-touch-icon`,
    );
    assert.equal(
      await attribute('meta[name="apple-mobile-web-app-title"]', "content"),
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
    assert.equal(json.theme_color, APP_THEME);
    assert.equal(json.background_color, APP_THEME);
    assert.equal(json.start_url, `/apps/${id}`);
    assert.ok(json.start_url.startsWith(json.scope), `${id}: scope`);
    await page.getByRole("heading", { name: "JavaScript required" }).waitFor();
    const reload = page.getByRole("link", { name: "Reload" });
    assert.equal(await reload.evaluate((link) => link.href), url);
    const navigation = page.waitForRequest((request) =>
      request.isNavigationRequest(),
    );
    await reload.click();
    assert.equal(
      (await navigation).url(),
      url,
      `${id}: retry keeps the selected server and page`,
    );
    await page.close();
  }
  // Tabs follow the browser scheme independently of the page's own theme.
  const tab = await context.newPage();
  for (const id of Object.keys(APP_MARK_ACCENTS)) {
    await tab.goto(`${origin}/app-icons/${id}/favicon.svg`);
    for (const colorScheme of ["light", "dark"]) {
      await tab.emulateMedia({ colorScheme });
      const dark = colorScheme === "dark";
      const expected = [
        dark ? APP_SNOW : APP_THEME,
        APP_MARK_ACCENTS[id][dark ? "snow" : "ink"],
      ];
      const fills = await tab
        .locator("path")
        .evaluateAll((paths) =>
          paths.map((path) => getComputedStyle(path).fill),
        );
      const rgb = expected.map(
        (hex) => `rgb(${Buffer.from(hex.slice(1), "hex").join(", ")})`,
      );
      assert.deepEqual(
        new Set(fills),
        new Set(rgb),
        `${id} ${colorScheme} tab`,
      );
    }
  }
  await tab.close();
  await checkAuthHandoff(browser, origin);
  console.log("install: ok");
} finally {
  await browser.close();
}
