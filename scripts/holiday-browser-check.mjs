import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { accountPanel, openAccount } from "./account-controls.mjs";
import { fixtureMedia } from "./browser-media.mjs";
import { chromium, webkit } from "./browsers.mjs";
import { emptyStride } from "./empty-team-fixture.mjs";
import { mockAccount } from "./my-sign-in-check.mjs";
import {
  guildId,
  mockPlayer,
  playerUrl,
  setTextScale,
} from "./player-checks/fixture.mjs";
import { asSaid } from "./said.mjs";
import { tally } from "./tally.mjs";

// The one check that wears a holiday on purpose, on days it names itself. Every
// other check finds every holiday turned off (`browsers.mjs`).
const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const first = Date.parse("2027-06-01T19:00:00Z");
const middle = Date.parse("2027-06-15T19:00:00Z");
const holidays = Date.parse("2027-12-22T19:00:00Z");
const newYear = Date.parse("2027-12-30T20:00:00Z");
const winterClassic = Date.parse("2027-01-10T20:00:00Z");
const allStar = Date.parse("2027-02-06T20:00:00Z");
const valentine = Date.parse("2027-02-10T20:00:00Z");
const canada = Date.parse("2027-07-01T19:00:00Z");
const fourth = Date.parse("2027-07-03T19:00:00Z");
const halloween = Date.parse("2027-10-20T19:00:00Z");
const thanksgiving = Date.parse("2027-11-24T19:00:00Z");
const kraken = Date.parse("2027-02-20T20:00:00Z");
const patrick = Date.parse("2027-03-10T20:00:00Z");
const cup = Date.parse("2027-05-10T20:00:00Z");

// Each engine runs in a process of its own, both at once: one by one they took half the
// group's time.
let browser;
const parts = tally();

/** Notes every move a theme plays as it begins, and how fast it runs once
 * somebody presses. */
function watch() {
  window.moved = [];
  new MutationObserver((changes) => {
    for (const { addedNodes } of changes)
      for (const node of addedNodes) {
        if (!(node instanceof HTMLElement && node.hasAttribute("data-stage")))
          continue;
        const pieces = node.getAnimations({ subtree: true });
        const move = {
          takes: getComputedStyle(node).pointerEvents,
          states: pieces.map(({ playState }) => playState),
        };
        document.body.dispatchEvent(
          new PointerEvent("pointerdown", { bubbles: true }),
        );
        move.rates = pieces.map(({ playbackRate }) => playbackRate);
        window.moved.push(move);
      }
  }).observe(document, { childList: true, subtree: true });
}

/** Stride's Next on a day, in a browser that has said nothing about a holiday. */
async function open(
  time,
  { told = false, width = 390, scenario = "day", ...settings } = {},
) {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
    timezoneId: "America/Los_Angeles",
    ...settings,
  });
  if (!told) await context.clearCookies({ name: "sharpen_holiday" });
  await context.clock.install({ time });
  await context.addInitScript(watch);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await fixtureMedia(page);
  await mockPlayer(page, origin, { scenario, now: time / 1000 });
  await page.goto(playerUrl(origin), { waitUntil: "domcontentloaded" });
  await page.getByRole("main").getByRole("heading").first().waitFor();
  return { context, page, errors };
}
/** The one move the page has played, once it is over. */
async function played(page) {
  await page.waitForFunction(
    () => window.moved.length && !document.querySelector("[data-stage]"),
  );
  const moves = await page.evaluate(() => window.moved);
  assert.equal(moves.length, 1);
  assert.equal(moves[0].takes, "none");
  assert.ok(moves[0].rates.length > 0);
  return moves[0];
}

/** Gives up the spot, then says "In" again. */
async function sayIn(page) {
  const answer = (name, pressed) =>
    page.getByRole("main").getByRole("button", { name, exact: true, pressed });
  const saved = () =>
    page.waitForResponse((reply) => reply.url().includes("/player/action"));
  // A theme's moves come last, and nothing waits for them.
  await page.waitForLoadState("networkidle");
  await answer("Maybe").click();
  const maybe = page
    .getByRole("dialog")
    .getByRole("button", { name: "Maybe", exact: true });
  await Promise.all([saved(), maybe.click()]);
  await maybe.waitFor({ state: "detached" });
  await answer("Maybe", true).waitFor();
  await Promise.all([saved(), answer("In").click()]);
  await answer("In", true).waitFor();
}

/** The big number has come in: nothing moves it, in it or around it. */
async function stands(page) {
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(() => {
    const line = document.querySelector("main .ui-poster__line");
    return (
      line &&
      !line.querySelector("[data-rolling]") &&
      document.getAnimations().every(({ effect, playState }) => {
        const node = effect?.target;
        return (
          playState !== "running" ||
          effect.getComputedTiming().endTime === Infinity ||
          !(node?.contains(line) || line.contains(node))
        );
      })
    );
  });
}

/** How much of the big number's box is not the field behind it. Safari leaves a
 * pattern out of letters that are placed, cut or moved, so this reads pixels. */
async function inked(page) {
  const line = page.getByRole("main").locator(".ui-poster__line").first();
  await page.evaluate(() => document.fonts.ready);
  const picture = await line.screenshot();
  return page.evaluate(async (source) => {
    const bytes = Uint8Array.from(atob(source), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes]));
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    let other = 0;
    for (let i = 0; i < data.length; i += 4)
      if (Math.max(data[i], data[i + 1], data[i + 2]) > 120) other += 1;
    return other / (data.length / 4);
  }, picture.toString("base64"));
}

/** Turns the theme on from the account's picker. */
async function choose(page, name) {
  await openAccount(page);
  const panel = accountPanel(page);
  await panel.getByRole("button", { name: "Theme", exact: true }).click();
  await panel
    .getByRole("radiogroup", { name: "Theme" })
    .locator("label", { hasText: name })
    .click();
}
const dress = (page) =>
  page.evaluate(() => {
    const { worn, thDay } = document.documentElement.dataset;
    return { worn, day: thDay };
  });

/** Moves the clock and brings the app back to the front. */
async function comeBack(context, page, time) {
  await context.clock.setSystemTime(time);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

/** My apps with three apps on it, on a day whose holiday says so. */
async function myApps(page) {
  await emptyStride(page, origin);
  await mockAccount(page, origin);
  const server = {
    guildId,
    name: "Ice Owls",
    icon: null,
    context: "",
    today: false,
    identity: { name: "Hollander", number: "24" },
  };
  const app = (id, name, route) => ({
    id,
    name,
    route,
    embedded: "browser",
    servers: [server],
  });
  await page.route(`${origin}/api/apps`, (route) =>
    route.fulfill({
      json: {
        apps: [
          app("player", "Stride", "/apps/player"),
          app("gameday", "Rally", "/apps/gameday"),
          app("staff", "Grind", "/apps/staff"),
        ],
        dashboard: [],
      },
    }),
  );
}

/** With everything scrolled to its end, the page's last control stands whole
 * above the notice; the room it was given goes with the notice. */
async function clearsNotice(mock, url, last) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 667 },
    timezoneId: "America/Los_Angeles",
  });
  await context.clearCookies({ name: "sharpen_holiday" });
  await context.clock.install({ time: holidays });
  const page = await context.newPage();
  await fixtureMedia(page);
  await mock(page);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  const said = page.locator(".toast-viewport .toast");
  await said.waitFor();
  const row = page.locator(last).last();
  await row.waitFor();
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(
    (selector) => {
      for (const node of document.querySelectorAll("*"))
        if (node.scrollHeight > node.clientHeight)
          node.scrollTop = node.scrollHeight;
      const control = [...document.querySelectorAll(selector)].at(-1);
      const notice = document.querySelector(".toast-viewport");
      const box = control.getBoundingClientRect();
      return (
        box.height > 0 &&
        box.bottom <= notice.getBoundingClientRect().top + 1 &&
        box.top >= 0
      );
    },
    last,
    { timeout: 3000 },
  );
  await said.locator(".toast-title").click();
  await said.waitFor({ state: "detached" });
  await page.waitForFunction(
    () => !document.documentElement.style.getPropertyValue("--toast"),
  );
  await context.close();
}

async function checks(name) {
  await parts.run(`${name}: the notice keeps no row out of reach`, async () => {
    await clearsNotice(
      myApps,
      new URL(`/apps?from=app&guild=${guildId}`, origin).href,
      ".shell-door a[href]",
    );
    await clearsNotice(
      (page) => mockPlayer(page, origin, { now: holidays / 1000 }),
      playerUrl(origin, "/schedule"),
      "main a[href], main button",
    );
  });

  await parts.run(`${name}: a holiday turned off stays off`, async () => {
    const { context, page } = await open(first, { told: true });
    assert.deepEqual(await dress(page), { worn: undefined, day: undefined });
    assert.equal(await page.getByText("Pride, all June").count(), 0);
    await context.close();
  });

  await parts.run(
    `${name}: a holiday comes on, says so once and goes`,
    async () => {
      const { context, page, errors } = await open(first);
      assert.deepEqual(await dress(page), { worn: "pride", day: "first" });
      await page.getByText("Pride, all June").waitFor();
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("main").getByRole("heading").first().waitFor();
      // The line comes once the teams are read, after the heading: a page that is still
      // reading would write its mark behind the cookie cleared below.
      await page.waitForLoadState("networkidle");
      assert.deepEqual(await dress(page), { worn: "pride", day: "first" });
      assert.equal(await page.getByText("Pride, all June").count(), 0);
      await context.clearCookies({ name: "sharpen_holiday" });
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Undo" }).click();
      await page.waitForFunction(() => !document.documentElement.dataset.worn);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("main").getByRole("heading").first().waitFor();
      assert.deepEqual(await dress(page), { worn: undefined, day: undefined });
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await parts.run(
    `${name}: the toast stands clear of the main button until it is pressed`,
    async () => {
      // A game that has started, where Next has its one main button.
      const { context, page, errors } = await open(holidays, {
        scenario: "started",
      });
      const said = page.locator(".toast-viewport .toast");
      await said.waitFor();
      await page.setViewportSize({ width: 390, height: 667 });
      await setTextScale(page, 200);
      const main = page.getByRole("main").locator(".button--primary").first();
      await main.waitFor();
      await page.waitForFunction(() => {
        const toast = document.querySelector(".toast-viewport");
        const button = document.querySelector("main .button--primary");
        if (!toast || !button) return false;
        const over = toast.getBoundingClientRect();
        const under = button.getBoundingClientRect();
        return over.bottom <= under.top + 1 || over.top >= under.bottom - 1;
      });
      // With the page's clock stopped, only a press can take it away. It offers Undo, so a
      // press on the page leaves it there.
      await context.clock.pauseAt(
        (await page.evaluate(() => Date.now())) + 500,
      );
      await page.mouse.click(195, 200);
      await said.locator(".toast-title").click();
      await said.waitFor({ state: "detached" });
      assert.deepEqual(errors, []);
      await context.close();
    },
  );

  await parts.run(`${name}: only its edges are days of their own`, async () => {
    const { context, page } = await open(middle);
    assert.deepEqual(await dress(page), { worn: "pride", day: undefined });
    await context.close();
  });

  await parts.run(`${name}: an app that comes back says so`, async () => {
    const { context, page, errors } = await open(first - 13 * 3600_000);
    assert.equal((await dress(page)).worn, "cup");
    await comeBack(context, page, first);
    await page.getByText("Pride, all June").waitFor();
    assert.deepEqual(await dress(page), { worn: "pride", day: "first" });
    await comeBack(context, page, Date.parse("2027-06-29T19:00:00Z"));
    await comeBack(context, page, Date.parse("2027-06-30T19:00:00Z"));
    await page.waitForFunction(
      () => document.documentElement.dataset.thDay === "last",
    );
    assert.deepEqual(errors, []);
    await context.close();
  });

  await parts.run(
    `${name}: the sign-in page wears and keeps what is chosen`,
    async () => {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(new URL("/signin", origin).href);
      const before = await dress(page);
      const sheet = page.locator("link[data-theme-sheet]");
      const choose = async () => {
        await page.getByRole("button", { name: "Theme picker" }).click();
        await page.locator("#theme-picker label", { hasText: "Pride" }).click();
      };
      // One that could not be saved gives back what was worn.
      await page.route("**/*", (route) =>
        route.request().method() === "POST" ? route.abort() : route.fallback(),
      );
      await choose();
      await page
        .getByText(asSaid("The theme wasn’t saved. Try again."))
        .waitFor();
      assert.deepEqual(await dress(page), before);
      assert.equal(await sheet.count(), 0);
      await page.unrouteAll();
      await page.keyboard.press("Escape");
      const saved = page.waitForResponse(
        (response) => response.request().method() === "POST",
      );
      await choose();
      await saved;
      assert.equal((await dress(page)).worn, "pride");
      await page.getByRole("button", { name: "Close" }).click();
      await page.reload();
      assert.equal((await dress(page)).worn, "pride");
      assert.equal(await sheet.count(), 1);
      await context.close();
    },
  );
  // What every theme with files of its own holds, on one of its days.
  for (const [title, id, time] of [
    ["Pride", "pride", middle],
    ["Holidays", "holidays", holidays],
    ["New Year’s", "new-year", newYear],
    ["Winter Classic", "winter-classic", winterClassic],
    ["All-Star Weekend", "all-star", allStar],
    ["Valentine’s Day", "valentine", valentine],
    ["Canada Day", "canada", canada],
    ["Fourth of July", "fourth", fourth],
    ["Halloween", "halloween", halloween],
    ["Thanksgiving", "thanksgiving", thanksgiving],
    ["Kraken Day", "kraken", kraken],
    ["St. Patrick’s Day", "patrick", patrick],
    ["Stanley Cup", "cup", cup],
  ]) {
    await parts.run(
      `${name}, ${title}: the number is filled, also mid-roll`,
      async () => {
        const { context, page } = await open(time);
        await stands(page);
        const still = await inked(page);
        // A roll held in its middle, with the letters `Roll` writes.
        await page
          .locator(".ui-poster__line")
          .first()
          .evaluate((line) => {
            const place = (name, inside) => {
              const node = document.createElement("span");
              node.className = name;
              inside.append(node);
              return node;
            };
            line.textContent = "";
            const roll = place("ui-roll", line);
            roll.dataset.rolling = "";
            const cells = place("ui-roll__cells", roll);
            for (const digit of ["8", ":", "8", "8"]) {
              const cell = place("ui-roll__cell", cells);
              place("ui-roll__digit", cell).textContent = digit;
            }
          });
        const rolling = await inked(page);
        assert.ok(still > 0.2, `at rest: ${still}`);
        assert.ok(rolling > 0.2, `in a roll: ${rolling}`);
        await context.close();
      },
    );

    await parts.run(
      `${name}, ${title}: a press hurries a move out`,
      async () => {
        const { context, page, errors } = await open(time);
        await sayIn(page);
        const { rates } = await played(page);
        assert.ok(
          rates.every((rate) => rate === 4),
          `${rates}`,
        );
        assert.deepEqual(errors, []);
        await context.close();
      },
    );

    await parts.run(
      `${name}, ${title}: a chosen theme answers once`,
      async () => {
        const { context, page } = await open(time, { told: true });
        await choose(page, title);
        await played(page);
        assert.equal((await dress(page)).worn, id);
        await context.close();
      },
    );

    await parts.run(
      `${name}, ${title}: without motion it only poses`,
      async () => {
        const settings = { reducedMotion: "reduce" };
        const chosen = await open(time, { ...settings, told: true });
        await choose(chosen.page, title);
        const { states } = await played(chosen.page);
        assert.ok(
          states.every((state) => state === "paused"),
          `${states}`,
        );
        await chosen.context.close();
        const { context, page } = await open(time, settings);
        await sayIn(page);
        assert.deepEqual(await page.evaluate(() => window.moved), []);
        await context.close();
      },
    );
  }
}

const engines = { WebKit: webkit, Chromium: chromium };
const name = process.argv[2];
if (name) {
  browser = await engines[name].launch();
  try {
    await checks(name);
  } finally {
    await browser.close();
  }
  parts.end();
} else {
  const codes = await Promise.all(
    Object.keys(engines).map(async (engine) => {
      const run = spawn(process.execPath, [process.argv[1], engine], {
        stdio: "inherit",
      });
      return (await once(run, "exit"))[0];
    }),
  );
  if (codes.some((code) => code !== 0)) process.exitCode = 1;
}
