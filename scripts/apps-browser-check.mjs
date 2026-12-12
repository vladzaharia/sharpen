import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright";
import { APP_NAMES, appMarkPath } from "../src/core/app-names.ts";
import { fixtureMedia, serverIcon } from "./browser-media.mjs";

const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-apps";
await fs.mkdir(output, { recursive: true });

const first = "100000000000000002";
const second = "100000000000000009";
const server = (guildId, name, context, today = false) => ({
  guildId,
  name,
  icon: guildId === second ? serverIcon : null,
  context,
  today,
});
const player = (...servers) => ({
  id: "player",
  name: APP_NAMES.player,
  route: "/apps/player",
  embedded: "browser",
  fallback: true,
  servers,
});
const gameday = (...servers) => ({
  id: "gameday",
  name: APP_NAMES.gameday,
  route: "/apps/gameday",
  embedded: "frame",
  servers,
});
const sharpening = (...servers) => ({
  id: "sharpening",
  name: APP_NAMES.sharpening,
  route: "/apps/sharpening",
  embedded: "browser",
  servers,
});
const dashboard = (...servers) => ({
  id: "dashboard",
  name: APP_NAMES.dashboard,
  route: "/dashboard",
  embedded: "browser",
  servers,
});
const cases = {
  none: { apps: [] },
  "one-app-one-server": {
    apps: [
      player(server(first, "North Shore", "No games yet")),
      sharpening(server(first, "North Shore", "Walk-in")),
    ],
  },
  "one-app-two-servers": {
    apps: [
      sharpening(
        server(first, "North Shore", "Walk-in"),
        server(second, "Harbor Hockey", "Session 7:00 PM", true),
      ),
    ],
  },
  several: {
    apps: [
      player(
        {
          ...server(first, "North Shore", "No games yet"),
          identity: { name: "Morgan Lee", number: "00" },
        },
        {
          ...server(second, "Harbor Hockey", "No games yet"),
          identity: { name: "Morgan Bennett", number: "17" },
        },
      ),
      gameday(
        server(
          first,
          "North Shore",
          "Blue Team vs Wolves · Tonight 10:15 PM",
          true,
        ),
        server(second, "Harbor Hockey", "Ice Owls"),
      ),
      sharpening(
        server(first, "North Shore", "Walk-in"),
        server(second, "Harbor Hockey", "Session 7:00 PM", true),
      ),
      dashboard(
        server(first, "North Shore", "Manager"),
        server(second, "Harbor Hockey", "Manager"),
      ),
    ],
  },
};

const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  for (const [size, width, height] of [
    ["phone", 390, 844],
    ["tablet", 820, 1180],
    ["desktop", 1440, 900],
  ]) {
    for (const [name, list] of Object.entries(cases)) {
      const context = await browser.newContext({
        viewport: { width, height },
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      await fixtureMedia(page);
      page.on("pageerror", (error) => failures.push(error.message));
      await page.route(`${origin}/api/apps`, (route) =>
        route.fulfill({ json: list }),
      );
      // The app pages and the profile need no answer here: only the way in is checked.
      await page.route(`${origin}/api/**`, (route) =>
        route.request().url().endsWith("/api/apps")
          ? route.fallback()
          : route.fulfill({ status: 503, json: { error: "Offline." } }),
      );
      // A signed-out visit to /apps goes to sign-in, so the page is served as a signed-in visit would get it.
      await page.route(`${origin}/apps`, async (route) =>
        route.fulfill({
          response: await route.fetch({ url: `${origin}/apps?from=app` }),
        }),
      );
      await page.goto(`${origin}/apps`);
      if (name.startsWith("one-app")) {
        // A single app opens straight away, in the remembered server or else the one with a session today.
        const wanted = name === "one-app-two-servers" ? second : first;
        await page.waitForURL(`${origin}/apps/sharpening?guild=${wanted}`);
        await page.unroute(`${origin}/apps`);
        await page.goto(`${origin}/apps?from=app`);
      }
      await page
        .getByRole("heading", { name: "My apps", exact: true })
        .waitFor();
      if (name === "none") {
        await page.getByText("No apps available for this account.").waitFor();
        await page.getByRole("link", { name: "App guide" }).waitFor();
        await page
          .getByRole("link", { name: "Account", exact: true })
          .waitFor();
      } else {
        // The heading shows before the rows have rendered: wait for the last row.
        await page
          .locator(".app-row")
          .nth(list.apps.length - 1)
          .waitFor();
        const rows = await page.locator(".app-row").count();
        assert.equal(rows, list.apps.length);
        for (const app of list.apps) {
          const mark = page.locator(
            `.app-row img[src="${appMarkPath(app.id)}"]`,
          );
          assert.equal(await mark.count(), 1, app.name);
          await mark.evaluate((img) => img.decode());
        }
        const select = await page
          .getByRole("combobox", { name: "Server" })
          .count();
        const servers = new Set(
          list.apps.flatMap((app) => app.servers.map((item) => item.guildId)),
        );
        assert.equal(select, servers.size > 1 ? 1 : 0);
        if (servers.size === 1)
          await page
            .locator(".launcher-server")
            .filter({ hasText: "North Shore" })
            .waitFor();
        if (name === "several") {
          const profile = page.getByRole("link", {
            name: "My profile, Morgan Lee, number 00",
            exact: true,
          });
          await profile.waitFor();
          await page.evaluate(() => document.fonts.ready);
          assert.ok(
            await profile
              .locator(".launcher-person")
              .evaluate((name) => name.scrollWidth <= name.clientWidth),
            `launcher clips the profile name at ${size}`,
          );
          const player = page.getByRole("link", { name: /^Stride / });
          assert.equal(
            await player.getAttribute("href"),
            `/apps/player?guild=${first}`,
          );
          await page.getByRole("link", { name: /Bench/ }).waitFor();
          await page.getByRole("link", { name: "Front Office" }).waitFor();
        }
      }
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      assert.ok(overflow <= 0, `${name} ${size} is ${overflow}px too wide`);
      await page.screenshot({ path: `${output}/launcher-${name}-${size}.png` });
      if (name === "several" && size === "phone") {
        await page.getByRole("combobox", { name: "Server" }).click();
        await page.getByRole("option").first().waitFor();
        await page.screenshot({
          path: `${output}/launcher-select-${size}.png`,
        });
        await page.getByRole("option", { name: /Harbor Hockey/ }).click();
        const profile = page.getByRole("link", {
          name: "My profile, Morgan Bennett, number 17",
        });
        await profile.waitFor();
        assert.match(await profile.getAttribute("href"), new RegExp(second));
        assert.equal(
          await page.getByText("Morgan Lee", { exact: true }).count(),
          0,
        );
      }
      await context.close();
    }
    // A failed load shows the failure and Retry.
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    page.on("pageerror", (error) => failures.push(error.message));
    await page.route(`${origin}/api/apps`, (route) =>
      route.fulfill({ status: 503, json: { error: "Sharpen is unavailable" } }),
    );
    await page.route(`${origin}/apps`, async (route) =>
      route.fulfill({
        response: await route.fetch({ url: `${origin}/apps?from=app` }),
      }),
    );
    await page.goto(`${origin}/apps`);
    await page.getByRole("alert").getByText("Sharpen is unavailable").waitFor();
    await page.getByRole("button", { name: "Retry" }).waitFor();
    await page.screenshot({ path: `${output}/launcher-error-${size}.png` });
    await context.close();
  }
  assert.deepEqual(failures, []);
  console.log(
    "Apps launcher: none, one app, one app in two servers, several apps, and failure passed",
  );
} finally {
  await browser.close();
}
