#!/usr/bin/env node
// Drives web/parts/history.html with the browser's real Back. SHARPEN_BROWSER is chromium
// (the default) or webkit. WebKit runs twice, the second time as an older Safari.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { chromium, webkit } from "./browsers.mjs";

const root = fileURLToPath(new URL("../web/parts", import.meta.url));
const server = await createServer({
  root,
  configFile: false,
  envDir: false,
  cacheDir: fileURLToPath(
    new URL("../node_modules/.vite-history", import.meta.url),
  ),
  logLevel: "warn",
  server: {
    host: "127.0.0.1",
    port: 0,
    hmr: false,
    fs: { allow: [fileURLToPath(new URL("..", import.meta.url))] },
  },
  plugins: [
    {
      name: "page-paths",
      configureServer({ middlewares }) {
        middlewares.use((request, response, next) => {
          if (request.url === "/slow") {
            setTimeout(() => {
              response.setHeader("Content-Type", "text/html");
              response.end("<!doctype html><title>Out</title><h1>Out</h1>");
            }, 300);
            return;
          }
          if (request.url?.startsWith("/history.html"))
            request.url = "/history.html";
          next();
        });
      },
    },
  ],
});
await server.listen();
const origin = server.resolvedUrls.local[0].replace(/\/$/, "");

/** Each order of events, on a fresh page that came from Home to Games. */
const orders = {
  async "Back closes the sheet, a second Back leaves"({
    at,
    open,
    shut,
    back,
  }) {
    await open("Filters");
    await back();
    await shut("Filters");
    await at("Games");
    await back();
    await at("Home");
  },
  async "the sheet's own button goes back, and Forward opens nothing"({
    page,
    at,
    open,
    shut,
    loads,
    back,
  }) {
    const before = await loads();
    await open("Filters");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await shut("Filters");
    await page.goForward();
    await page.waitForTimeout(150);
    await shut("Filters");
    await at("Games");
    assert.deepEqual(await loads(), before, "a layer loads no page");
    await back();
    await at("Home");
  },
  async "a sheet that closes while the app is left does not hold it back"({
    page,
    at,
    open,
    shut,
    back,
  }) {
    await open("Filters");
    await page.getByRole("button", { name: "Close while leaving" }).click();
    await at("Out");
    await back();
    await at("Games");
    await shut("Filters");
    await page.waitForTimeout(200);
    await back();
    await at("Home");
  },
  async "two layers close one by one"({ page, at, open, shut, seen, back }) {
    await open("Filters");
    await page.getByRole("button", { name: "Clear all" }).click();
    await seen("Clear filters?");
    await back();
    await shut("Clear filters?");
    await seen("Filters");
    await back();
    await shut("Filters");
    await at("Games");
  },
  async "two layers close together"({ page, at, open, shut, back }) {
    await open("Filters");
    await page.getByRole("button", { name: "Clear all" }).click();
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await shut("Filters");
    await page.waitForTimeout(150);
    await at("Games");
    await back();
    await at("Home");
  },
  async "two quick presses close the sheet and leave"({
    page,
    at,
    open,
    shut,
  }) {
    await open("Filters");
    await page.goBack();
    await page.goBack();
    await at("Home");
    await shut("Filters");
  },
  async "a layer that closes itself during Back stays on the page"({
    page,
    at,
    open,
    shut,
    back,
  }) {
    await open("Filters");
    await page.getByRole("button", { name: "Close during Back" }).click();
    await shut("Filters");
    await page.waitForTimeout(200);
    await at("Games");
    await back();
    await at("Home");
  },
  async "close, then navigate"({ page, at, open, back }) {
    for (const name of [
      "Close, then players",
      "Close, a moment, then players",
    ]) {
      await open("Filters");
      await page.getByRole("button", { name }).click();
      await at("Players");
      await page.waitForTimeout(150);
      await at("Players");
      await back();
      await at("Games");
    }
    await back();
    await at("Home");
  },
  async "navigate from the upper of two layers"({
    page,
    at,
    open,
    shut,
    back,
  }) {
    await open("Filters");
    await page.getByRole("button", { name: "Clear all" }).click();
    await page.getByRole("button", { name: "Clear and open players" }).click();
    await at("Players");
    await shut("Filters");
    await back();
    await at("Games");
    await back();
    await at("Home");
  },
  async "a filter set in the sheet outlives it"({
    page,
    at,
    open,
    shut,
    back,
  }) {
    await open("Filters");
    await page.getByRole("button", { name: "Only Owls" }).click();
    await at("Games?q=owls");
    await back();
    await shut("Filters");
    await page.waitForTimeout(150);
    await at("Games?q=owls");
    assert.match(page.url(), /\?q=owls$/);
    await back();
    await at("Home");
  },
  async "a filter set in the sheet stays behind a link out of it"({
    page,
    at,
    open,
    back,
  }) {
    await open("Filters");
    await page.getByRole("button", { name: "Only Owls" }).click();
    await at("Games?q=owls");
    await page.getByRole("link", { name: "All players" }).click();
    await at("Players");
    await back();
    await at("Games?q=owls");
    await back();
    await at("Home");
  },
  async "a skip link is one step, and Back closes a sheet after it"({
    page,
    at,
    open,
    shut,
    loads,
    back,
  }) {
    await page.getByLabel("Unsaved").check();
    const before = await loads();
    const skip = page.getByRole("link", { name: "Skip to content" });
    await skip.click();
    await skip.click();
    await page.waitForTimeout(150);
    await shut("Leave?");
    assert.deepEqual(await loads(), [...before, "/games#main"]);
    await open("Filters");
    await back();
    await shut("Filters");
    assert.match(page.url(), /#main$/);
    await page.getByLabel("Unsaved").uncheck();
    await back();
    await page.waitForTimeout(150);
    await at("Games");
    await back();
    await at("Home");
  },
  async "a reload opens nothing again"({ page, at, open, shut, back }) {
    await open("Filters");
    await page.getByRole("button", { name: "Clear all" }).click();
    await page.reload();
    await at("Games");
    await shut("Filters");
    await page.waitForTimeout(300);
    await back();
    await at("Home");
  },
  async "another server starts without layers"({ page, at, seen, shut, back }) {
    await page.getByRole("button", { name: "Everything" }).click();
    await seen("Everything");
    await page.evaluate(() => document.getElementById("server").click());
    await page.getByRole("button", { name: "Server 2" }).waitFor();
    await shut("Everything");
    await page.waitForTimeout(150);
    await at("Games");
    await back();
    await at("Home");
  },
  async "a link in Everything closes it, also to the same page"({
    page,
    at,
    seen,
    shut,
    back,
  }) {
    await page.getByRole("button", { name: "Everything" }).click();
    await seen("Everything");
    await page.getByRole("link", { name: "Everything: games" }).click();
    await shut("Everything");
    await page.waitForTimeout(150);
    await page.getByRole("button", { name: "Everything" }).click();
    await page.getByRole("link", { name: "Everything: players" }).click();
    await at("Players");
    await shut("Everything");
    await back();
    await at("Games");
    await back();
    await at("Home");
  },
  async "a sheet that is a page needs one Back"({
    page,
    at,
    seen,
    shut,
    back,
  }) {
    await page.getByRole("button", { name: "Player 8" }).click();
    await seen("Player 8");
    await page.getByRole("button", { name: "Player 9" }).click();
    await at("Games?player=9");
    await back();
    await at("Games?player=8");
    await seen("Player 8");
    await back();
    await at("Games");
    await shut("Player 8");
    await back();
    await at("Home");
  },
  async "a busy sheet stays, and keeps its Back"({
    page,
    at,
    open,
    shut,
    back,
  }) {
    await open("Save", "Saving");
    await back();
    await page.waitForTimeout(100);
    await back();
    await page.getByRole("button", { name: "Saved" }).click();
    await shut("Saving");
    await page.waitForTimeout(150);
    await at("Games");
  },
  async "unsaved work is asked about on its own page"({
    page,
    at,
    seen,
    shut,
    back,
  }) {
    await page.getByLabel("Unsaved").check();
    await back();
    await seen("Leave?");
    await at("Games");
    await back();
    await shut("Leave?");
    await at("Games");
    await back();
    await seen("Leave?");
    await page.getByRole("button", { name: "Leave" }).click();
    await at("Home");
  },
  async "scroll and week stay under a layer and after Back"({
    page,
    at,
    open,
    shut,
    back,
  }) {
    await page.getByRole("button", { name: "Week 1" }).click();
    const scroll = () => page.evaluate(() => Math.round(scrollY));
    await page.evaluate(() => scrollTo(0, 400));
    await page.waitForTimeout(100);
    await open("Filters");
    await back();
    await shut("Filters");
    assert.equal(await scroll(), 400);
    await page.getByRole("link", { name: "Players" }).click();
    await at("Players");
    assert.equal(await scroll(), 0);
    await back();
    await at("Games");
    await page.getByRole("button", { name: "Week 2" }).waitFor();
    await page.waitForFunction(() => Math.round(scrollY) === 400);
  },
};

async function check(engine, older = false) {
  const browser = await engine.launch();
  const label = `${engine.name()}${older ? " without the Navigation API" : ""}`;
  const failed = [];
  try {
    for (const [name, order] of Object.entries(orders)) {
      const page = await browser.newPage();
      page.setDefaultTimeout(4000);
      // Safari before 26.2.
      if (older)
        await page.addInitScript(() => {
          delete window.navigation;
          delete Window.prototype.navigation;
        });
      const problems = [];
      page.on("pageerror", (error) => problems.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") problems.push(message.text());
      });
      const at = (title) =>
        page
          .getByRole("heading", { level: 1, includeHidden: true })
          .and(page.locator(`text="${title}"`))
          .waitFor({ state: "attached" });
      const dialog = (title) =>
        page.getByRole("dialog", { name: title, includeHidden: true });
      const seen = (title) => dialog(title).waitFor();
      const shut = (title) => dialog(title).waitFor({ state: "detached" });
      const open = async (button, title = button) => {
        await page.getByRole("button", { name: button, exact: true }).click();
        await seen(title);
      };
      // Nobody presses within a frame or two of the last step. An older Safari counts on that.
      const back = async () => {
        if (older) await page.waitForTimeout(100);
        await page.goBack();
      };
      const loads = () =>
        page.evaluate(() =>
          window.heard.filter((line) => line.startsWith("/")),
        );
      try {
        await page.goto(`${origin}/history.html/`);
        await at("Home");
        await page.getByRole("link", { name: "Games" }).click();
        await at("Games");
        await order({ page, at, open, seen, shut, loads, back });
        assert.deepEqual(problems, []);
        console.log(`${label}: ${name}`);
      } catch (error) {
        failed.push(name);
        console.error(
          `${label} FAILED: ${name}\n${error.message.slice(0, 400)}`,
        );
      }
      await page.close();
    }
    if (!older) await checkEdge(browser);
  } finally {
    await browser.close();
  }
  return failed;
}

/** Only Chromium can send a touch that moves. */
async function checkEdge(browser) {
  if (browser.browserType() !== chromium) return;
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await page.goto(`${origin}/history.html/`);
  await page.getByRole("heading", { level: 1 }).waitFor();
  const touches = await context.newCDPSession(page);
  const heard = async (...path) => {
    await page.evaluate(() => {
      window.heard = [];
    });
    const send = (type, touchPoints) =>
      touches.send("Input.dispatchTouchEvent", { type, touchPoints });
    const [first, ...rest] = path;
    await send("touchStart", [{ x: first, y: 600 }]);
    for (const x of rest) await send("touchMove", [{ x, y: 600 }]);
    await send("touchEnd", []);
    return page.evaluate(() => window.heard);
  };
  for (const x of [5, 385]) {
    assert.deepEqual((await heard(x)).sort(), [
      "pointerdown",
      "pointerup",
      "touchend",
      "touchstart",
    ]);
    assert.deepEqual(await heard(x, 195, 200), []);
  }
  const inside = await heard(100, 150, 200);
  for (const type of ["pointermove", "touchstart", "touchmove", "touchend"])
    assert.ok(inside.includes(type), type);
  console.log(
    "chromium: the outer strip starts no drag and lets a tap through",
  );
  await context.close();
}

try {
  const engine = { chromium, webkit }[
    process.env.SHARPEN_BROWSER || "chromium"
  ];
  const failed = await check(engine);
  if (engine === webkit) failed.push(...(await check(engine, true)));
  if (failed.length) process.exitCode = 1;
} finally {
  await server.close();
}
