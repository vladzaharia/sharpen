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

/** With something beside the page, on a wide screen and as a sheet on a phone. */
const sides = {
  async "a step of the side leaves the page as it is"({ page, at, back }) {
    const scroll = () => page.evaluate(() => Math.round(scrollY));
    const link = (name) => page.getByRole("link", { name, exact: true });
    const alone = async (title) => {
      await at(title);
      await page.waitForTimeout(100);
      assert.equal(await scroll(), 400, title);
      assert.equal(await note.inputValue(), "Ice at six");
      assert.equal(await page.evaluate(() => window.work()), true, title);
    };
    const note = page.getByLabel("Note", { exact: true });
    await note.fill("Ice at six");
    await page.getByRole("button", { name: "Start work" }).click();
    await page.evaluate(() => {
      scrollTo(0, 400);
      window.heard = [];
    });
    await page.waitForTimeout(100);
    await link("Settings").click();
    await alone("Games?side=settings");
    await link("Duties").click();
    await alone("Games?side=settings%2Fduties");
    await back();
    await alone("Games?side=settings");
    await back();
    await alone("Games");
    await page.getByLabel("Name").waitFor({ state: "detached" });
    await page.goForward();
    await alone("Games?side=settings");
    assert.ok(
      !(await page.evaluate(() => window.heard)).includes("transition"),
    );
    await link("Side: players").click();
    await at("Players");
    assert.equal(await page.evaluate(() => window.work()), false);
    if (await page.evaluate(() => !!document.startViewTransition))
      assert.ok(
        (await page.evaluate(() => window.heard)).includes("transition"),
      );
  },
  async "another place and back, with a reload between"({ page, at, back }) {
    const down = () => page.waitForFunction(() => Math.round(scrollY) === 400);
    await page.evaluate(() => scrollTo(0, 400));
    await page.waitForTimeout(100);
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await at("Games?side=settings");
    await page.getByRole("link", { name: "Side: players" }).click();
    await at("Players");
    await page.waitForFunction(() => scrollY === 0);
    await back();
    await at("Games?side=settings");
    await page.getByLabel("Name").waitFor();
    await down();
    await page.reload();
    await at("Games?side=settings");
    await page.getByLabel("Name").waitFor();
    await down();
    await back();
    await at("Games");
    await down();
    await page.goForward();
    await at("Games?side=settings");
    await page.goForward();
    await at("Players");
    await back();
    await back();
    await at("Games");
    await back();
    await at("Home");
  },
  async "Close goes back to where the side was opened, also after a reload"({
    page,
    at,
    back,
  }) {
    const close = page.getByRole("button", { name: "Close", exact: true });
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await at("Games?side=settings");
    await page.reload();
    await at("Games?side=settings");
    await close.click();
    await at("Games");
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("link", { name: "Duties" }).click();
    await at("Games?side=settings%2Fduties");
    await close.click();
    await at("Games");
    await back();
    await at("Games?side=settings");
    await back();
    await at("Games");
    await back();
    await at("Home");
  },
  async "words in the side are asked about before it goes"({
    page,
    at,
    seen,
    shut,
    back,
  }) {
    const words = page.getByLabel("Name");
    const keep = async () => {
      await seen("Discard?");
      await back();
      await shut("Discard?");
      await page.waitForTimeout(150);
      await at("Games?side=settings");
      assert.equal(await words.inputValue(), "Vera");
    };
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await words.fill("Vera");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await keep();
    await back();
    await keep();
    await page.getByRole("link", { name: "Side: players" }).click();
    await keep();
    await back();
    await seen("Discard?");
    await page.getByRole("button", { name: "Discard" }).click();
    await at("Games");
    await words.waitFor({ state: "detached" });
    await shut("Discard?");
    await page.waitForTimeout(150);
    await back();
    await at("Home");
  },
  async "words in the page are asked about for another place only"({
    page,
    at,
    seen,
    shut,
    back,
  }) {
    await page.getByLabel("Unsaved").check();
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await at("Games?side=settings");
    await page.getByRole("link", { name: "Duties" }).click();
    await at("Games?side=settings%2Fduties");
    await shut("Leave?");
    await page.getByRole("link", { name: "Side: players" }).click();
    await seen("Leave?");
    await back();
    await shut("Leave?");
    await at("Games?side=settings%2Fduties");
    await page.getByRole("link", { name: "Side: players" }).click();
    await seen("Leave?");
    await page.getByRole("button", { name: "Leave" }).click();
    await at("Players");
    await back();
    await at("Games?side=settings%2Fduties");
  },
  async "a side opened from a sheet closes the sheet"({
    page,
    at,
    open,
    shut,
    back,
  }) {
    await open("Filters");
    await page.getByRole("button", { name: "Only Owls" }).click();
    await at("Games?q=owls");
    await page.getByRole("link", { name: "Filters: settings" }).click();
    await at("Games?q=owls&side=settings");
    await shut("Filters");
    await back();
    await at("Games?q=owls");
    await shut("Filters");
    await page.waitForTimeout(150);
    await back();
    await at("Home");
  },
};
const phone = { width: 390, height: 844 };
const wide = { width: 1280, height: 800 };
/** The page can only be used beside the side on a wide screen. */
const wideOnly = {
  async "a side that stays goes along to another place with its words"({
    page,
    at,
    back,
  }) {
    const words = page.getByLabel("Name");
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await words.fill("Vera");
    await page.getByRole("link", { name: "Keep the side" }).click();
    await at("Players?side=settings");
    assert.equal(await words.inputValue(), "Vera");
    await back();
    await at("Games?side=settings");
    assert.equal(await words.inputValue(), "Vera");
    await page.goForward();
    await at("Players?side=settings");
    await words.fill("");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await at("Players");
    await back();
    await at("Games?side=settings");
    await back();
    await at("Games");
  },
  async "a sheet over the page and the side closes first"({
    page,
    at,
    open,
    shut,
    back,
  }) {
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await at("Games?side=settings");
    await open("Filters");
    await back();
    await shut("Filters");
    await at("Games?side=settings");
    await back();
    await at("Games");
    await back();
    await at("Home");
  },
};
const named = (list, viewport, where) =>
  Object.entries(list).map(([name, order]) => [
    `${name}${where}`,
    order,
    viewport,
  ]);
const all = [
  ...named(orders, wide, ""),
  ...named(sides, phone, ", on a phone"),
  ...named({ ...sides, ...wideOnly }, wide, ", on a wide screen"),
];

async function check(engine, older = false) {
  const browser = await engine.launch();
  const label = `${engine.name()}${older ? " without the Navigation API" : ""}`;
  const failed = [];
  try {
    for (const [name, order, viewport] of all) {
      const page = await browser.newPage({ viewport });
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
      const at = async (title) => {
        await page
          .getByRole("heading", { level: 1, includeHidden: true })
          .and(page.locator(`text="${title}"`))
          .waitFor({ state: "attached" });
        // While a page moves, its picture lies over it and takes every press.
        await page.waitForFunction(
          () =>
            !CSS.supports("selector(:active-view-transition)") ||
            !document.querySelector(":active-view-transition"),
        );
      };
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
