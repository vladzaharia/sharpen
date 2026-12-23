import assert from "node:assert/strict";
import { accountPanel, openAccount } from "./account-controls.mjs";
import { fixtureMedia } from "./browser-media.mjs";
import { chromium, webkit } from "./browsers.mjs";
import { mockPlayer, playerUrl } from "./player-checks/fixture.mjs";
import { tally } from "./tally.mjs";

// The one check that wears a holiday on purpose, on days it names itself. Every
// other check finds every holiday turned off (`browsers.mjs`).
const origin = process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794";
const first = Date.parse("2027-06-01T19:00:00Z");
const middle = Date.parse("2027-06-15T19:00:00Z");
/** Every theme that is here, with a day in the middle of its window. */
const themes = [
  { id: "pride", name: "Pride", time: middle },
  {
    id: "new-year",
    name: "New Year’s",
    time: Date.parse("2027-12-30T20:00:00Z"),
  },
];

const browser = await chromium.launch();
const safari = await webkit.launch();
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
  { told = false, width = 390, engine = browser, ...settings } = {},
) {
  const context = await engine.newContext({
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
  await mockPlayer(page, origin, { scenario: "day", now: time / 1000 });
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

try {
  await parts.run("a holiday turned off stays off", async () => {
    const { context, page } = await open(first, { told: true });
    assert.deepEqual(await dress(page), { worn: undefined, day: undefined });
    assert.equal(await page.getByText("Pride, all June").count(), 0);
    await context.close();
  });

  await parts.run("a holiday comes on, says so once and goes", async () => {
    const { context, page, errors } = await open(first);
    assert.deepEqual(await dress(page), { worn: "pride", day: "first" });
    await page.getByText("Pride, all June").waitFor();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("main").getByRole("heading").first().waitFor();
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
  });

  await parts.run("only its edges are days of their own", async () => {
    const { context, page } = await open(middle);
    assert.deepEqual(await dress(page), { worn: "pride", day: undefined });
    await context.close();
  });

  for (const [name, engine, { id, name: theme, time }] of [
    ["Chromium", browser],
    ["WebKit", safari],
  ].flatMap((pair) => themes.map((one) => [...pair, one]))) {
    await parts.run(
      `${theme}, ${name}: the number is filled, also mid-roll`,
      async () => {
        const { context, page } = await open(time, { engine });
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
      `${theme}, ${name}: a press hurries a move out`,
      async () => {
        const { context, page, errors } = await open(time, { engine });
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
      `${theme}, ${name}: a chosen theme answers once`,
      async () => {
        const { context, page } = await open(time, { told: true, engine });
        await choose(page, theme);
        await played(page);
        assert.equal((await dress(page)).worn, id);
        await context.close();
      },
    );

    await parts.run(
      `${theme}, ${name}: without motion it only poses`,
      async () => {
        const settings = { engine, reducedMotion: "reduce" };
        const chosen = await open(time, { ...settings, told: true });
        await choose(chosen.page, theme);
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
} finally {
  await browser.close();
  await safari.close();
}
parts.end();
