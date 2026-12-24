import assert from "node:assert/strict";
import sharp from "sharp";
import {
  APP_INK,
  APP_MARK_ACCENTS,
  APP_SNOW,
  appGround,
} from "../src/core/app-names.ts";
import { closeAccount, openAccount } from "./account-controls.mjs";
import { checkAuthHandoff } from "./auth-handoff-browser-check.mjs";
import { chromium } from "./browsers.mjs";

import { checkNative } from "./native-browser-check.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const apps = [
  ["player", "Stride", "/apps/player"],
  ["gameday", "Rally", "/apps/gameday"],
  ["sharpening", "Grind", "/apps/sharpening"],
  ["dashboard", "Front Office", "/dashboard"],
  ["launcher", "Sharpen Home", "/apps/home?from=app"],
  ["auth", "Sharpen Auth", "/account"],
];
const guild = "100000000000000009";

async function checkIcons(request, id) {
  const folder = `${origin}/app-icons/${id}`;
  const load = async (file) => {
    const res = await request.get(`${folder}/${file}`);
    assert.equal(res.status(), 200, `${id}/${file}`);
    return res.body();
  };
  assert.deepEqual(
    (await load("favicon.ico")).subarray(22),
    await load("32.png"),
  );
  for (const [w, h] of [
    [1398, 2034],
    [2034, 1398],
    [1640, 2360],
    [1125, 2436],
  ]) {
    const png = await load(`startup/${w}x${h}.png`);
    const { width, height, hasAlpha } = await sharp(png).metadata();
    assert.deepEqual(
      [width, height, hasAlpha],
      [w, h, false],
      `${id}: launch image`,
    );
  }
  for (const file of ["180", "192", "512", "512-maskable"]) {
    const icon = sharp(await load(`${file}.png`));
    const { width, height, hasAlpha } = await icon.metadata();
    assert.equal(width, Number.parseInt(file, 10));
    assert.equal(height, width);
    assert.equal(hasAlpha, false, `${id}: leave the mask to the launcher`);
    if (file !== "512-maskable") continue;
    const rgb = await icon.raw().toBuffer();
    const ink = Number.parseInt(APP_INK.slice(1), 16);
    for (let i = 0; i < width * height; i++) {
      if (rgb.readUIntBE(3 * i, 3) === ink) continue;
      const x = (i % width) + 0.5 - width / 2;
      const y = Math.floor(i / width) + 0.5 - height / 2;
      assert.ok(
        x * x + y * y <= (0.4 * width) ** 2,
        `${id}: Android safe circle`,
      );
    }
  }
}

// The chooser may remain in the same document as its only destination.
async function checkPinnedHome(browser) {
  const page = await browser.newPage();
  const start = `${origin}/apps/home?from=app`;
  await page.route(`${origin}/api/**`, (route) =>
    new URL(route.request().url()).pathname === "/api/apps"
      ? route.fulfill({
          json: {
            apps: [
              {
                id: "player",
                name: "Stride",
                route: "/apps/player",
                embedded: "browser",
                fallback: true,
                servers: [
                  {
                    guildId: guild,
                    name: "North Shore",
                    icon: null,
                    context: "",
                    today: false,
                  },
                ],
              },
            ],
          },
        })
      : route.fulfill({ status: 503, json: { error: "Offline." } }),
  );
  const check = async (id, name) => {
    await page
      .locator(`link[rel="manifest"][href="/apps/${id}/manifest.webmanifest"]`)
      .waitFor({ state: "attached" });
    assert.equal(await page.locator('link[rel="manifest"]').count(), 1);
    const startup = await page
      .locator('link[rel="apple-touch-startup-image"]')
      .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    assert.ok(
      startup.length &&
        startup.every((file) => file.startsWith(`/app-icons/${id}/startup/`)),
      `${id}: launch images follow chooser navigation`,
    );
    assert.equal(
      await page.locator('link[rel="apple-touch-icon"]').getAttribute("href"),
      `/app-icons/${id}/180.png`,
    );
    assert.equal(
      await page.locator('link[rel="icon"][sizes="any"]').getAttribute("href"),
      `/app-icons/${id}/favicon.svg`,
    );
    assert.equal(
      await page
        .locator('meta[name="apple-mobile-web-app-title"]')
        .getAttribute("content"),
      name,
    );
  };
  const stride = page.getByRole("link", { name: "Stride", exact: true });
  await page.goto(start);
  await stride.waitFor();
  assert.equal(page.url(), start);
  const account = await openAccount(page);
  assert.equal(
    await account
      .getByRole("link", { name: "Account", exact: true })
      .getAttribute("href"),
    `/apps/home?guild=${guild}&from=app&side=account`,
    "The account opens beside the installed Home",
  );
  await closeAccount(page);
  await check("launcher", "Sharpen Home");
  await stride.click();
  await check("player", "Stride");
  await page.goBack();
  await stride.waitFor();
  assert.equal(page.url(), start);
  await check("launcher", "Sharpen Home");
  await page.close();
}

const browser = await chromium.launch();
try {
  // Read the served head before any signed-out SPA can move to sign-in.
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    javaScriptEnabled: false,
  });
  for (const [id, name, start] of apps) {
    const page = await context.newPage();
    const address = new URL(start, origin);
    if (id === "auth") address.searchParams.set("next", "/apps/player");
    else address.searchParams.set("guild", guild);
    const url = address.href;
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
      appGround(id),
      `${id}: status bar`,
    );
    assert.match(
      await attribute('meta[name="viewport"]', "content"),
      /viewport-fit=cover/,
      `${id}: safe areas`,
    );
    assert.equal(
      await page
        .locator('meta[name="apple-mobile-web-app-status-bar-style"]')
        .count(),
      0,
      `${id}: keep the system status bar`,
    );
    const manifest = await attribute('link[rel="manifest"]', "href");
    assert.equal(manifest, `/apps/${id}/manifest.webmanifest`, `${id}: link`);
    assert.equal(
      await attribute('link[rel="apple-touch-icon"]', "href"),
      `/app-icons/${id}/180.png`,
      `${id}: apple-touch-icon`,
    );
    assert.equal(
      await attribute('link[rel="icon"][sizes="any"]', "href"),
      `/app-icons/${id}/favicon.svg`,
      `${id}: tab icon`,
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
    assert.equal(json.theme_color, appGround(id));
    assert.equal(json.background_color, appGround(id));
    assert.equal(json.display, "fullscreen");
    assert.equal(json.start_url, start);
    assert.equal(json.id, address.pathname);
    assert.equal(json.scope, address.pathname);
    await checkIcons(page.request, id);
    if (id === "auth") {
      await page.getByRole("heading", { name: "Sign in to Stride" }).waitFor();
      await page.close();
      continue;
    }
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
  // The dark tab tile keeps its own contrast in both browser schemes.
  const tab = await context.newPage();
  for (const id of Object.keys(APP_MARK_ACCENTS)) {
    await tab.goto(`${origin}/app-icons/${id}/favicon.svg`);
    for (const colorScheme of ["light", "dark"]) {
      await tab.emulateMedia({ colorScheme });
      const expected = [APP_INK, APP_SNOW, APP_MARK_ACCENTS[id].snow];
      const fills = await tab
        .locator("rect,path")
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
  await checkPinnedHome(browser);
  await checkAuthHandoff(browser, origin);
  await checkNative(browser, origin);
  console.log("install: ok");
} finally {
  await browser.close();
}
