// Presses in the middle of every motion on web/parts?part=motion and asserts
// that the press was answered and that the final state holds. With --trace it
// prints the frames of one line change on a processor four times slower.
import assert from "node:assert/strict";
import path from "node:path";
import { createServer } from "vite";
import { chromium, firefox, webkit } from "./browsers.mjs";
import { buildTokens } from "./build-tokens.mjs";

const root = path.resolve(import.meta.dirname, "..");
await buildTokens();
const server = await createServer({
  configFile: path.join(root, "web/parts/vite.config.ts"),
  logLevel: "error",
  // Nothing is edited while a check runs, and a page must not change under a press.
  server: {
    host: "127.0.0.1",
    port: 0,
    open: false,
    hmr: false,
    watch: null,
  },
});
await server.listen();
const url = new URL(
  "web/parts/index.html?part=motion",
  server.resolvedUrls.local[0],
).href;

const button = (scope, name) => scope.getByRole("button", { name });
const region = (page, name) => page.getByRole("region", { name });
const moving = (page) =>
  page.waitForFunction(() =>
    document.getAnimations().some((a) => a.playState === "running"),
  );
const rested = (page) =>
  page.waitForFunction(
    () =>
      !document.getAnimations().some((a) => a.playState === "running") &&
      !document.querySelector("canvas"),
  );
/** Slows every motion, so that the middle of one can be met without a race. */
const slow = (page, rate) =>
  page.evaluate((value) => {
    Element.prototype.whole ??= Element.prototype.animate;
    const animate = Element.prototype.whole;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      animation.playbackRate = value;
      return animation;
    };
  }, rate);
const speedUp = (page) =>
  page.evaluate(() => {
    Element.prototype.animate = Element.prototype.whole;
    for (const animation of document.getAnimations())
      animation.playbackRate = 1;
  });
/**
 * A real press where the control is seen now, held for a moment. A slow machine
 * can press where a moving control has just been: that press is made again.
 */
async function press(page, target) {
  for (let miss = 0; ; miss++) {
    await target.evaluate((el) => {
      el.scrollIntoView({ block: "center", behavior: "instant" });
      window.pressed = undefined;
      addEventListener(
        "pointerdown",
        (event) => {
          window.pressed = el.contains(event.target);
        },
        { capture: true, once: true },
      );
    });
    const box = await target.boundingBox();
    assert.ok(box, "The control is seen while it moves");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => done())),
    );
    await page.mouse.up();
    if (await page.evaluate(() => window.pressed)) return;
    assert.ok(miss < 5, "The press lands on the control");
  }
}

async function open(browser, options = {}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    ...options,
  });
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  await page.goto(url);
  await page.getByRole("heading", { name: "motion", exact: true }).waitFor();
  return {
    page,
    async close() {
      assert.deepEqual(problems, []);
      await context.close();
    },
  };
}

async function checkPresses(browser, options) {
  const { page, close } = await open(browser, options);

  const line = region(page, "Line change");
  const on = line.locator("article:not([inert])");
  await slow(page, 0.1);
  await button(on, "Done").click();
  await moving(page);
  assert.equal(await page.locator("[data-leaves][inert]").count(), 1);
  await page.waitForFunction(() =>
    document
      .querySelector("[data-leaves]")
      ?.getAnimations()
      .some((a) => a.effect.getComputedTiming().progress > 0.85),
  );
  await press(page, button(on, /^Press/));
  await button(on, "Press 1").waitFor();
  await button(on, "Done").evaluate((el) => el.click());
  await line.getByText("Watch it").waitFor();
  assert.equal(await page.locator("[data-leaves]").count(), 1);
  await speedUp(page);
  await rested(page);
  assert.equal(await page.locator("[data-leaves]").count(), 0);
  assert.deepEqual(
    await line.getByRole("heading", { level: 3 }).allTextContents(),
    ["Your goal", "Ice Owls", "Barn Owls", "Fog Hawks"],
  );

  const strips = region(page, "Open");
  await slow(page, 0.1);
  await button(strips, "Tuesday").click();
  await moving(page);
  assert.equal(
    await button(strips, "Tuesday").getAttribute("aria-expanded"),
    "true",
  );
  await press(page, button(strips, "Sunday"));
  assert.equal(
    await button(strips, "Sunday").getAttribute("aria-expanded"),
    "true",
  );
  await speedUp(page);
  await rested(page);
  await button(strips, "Press 0").click();
  await button(strips, "Press 1").waitFor();

  const order = region(page, "Reorder");
  await slow(page, 0.1);
  await button(order, "Sort").click();
  await moving(page);
  await press(page, button(order, /^Reed/));
  await button(order, "Reed 1").waitFor();
  const seen = () => button(order, /^Dunlop/).boundingBox();
  const before = await seen();
  await button(order, "Sort").evaluate((el) => el.click());
  const after = await seen();
  assert.ok(
    Math.abs(after.y - before.y) < 16,
    `A new order goes on from where a row is seen: ${before.y}, ${after.y}`,
  );
  await speedUp(page);
  await rested(page);
  assert.deepEqual(await order.getByRole("button").allTextContents(), [
    "Sort",
    "Germaine 0",
    "Mendoza 0",
    "Dolo 0",
    "Dunlop 0",
    "Reed 1",
  ]);

  const sheet = page.getByRole("dialog", { name: "Sheet" });
  await slow(page, 0.1);
  await button(page, "Open sheet").click();
  await moving(page);
  await page.waitForFunction(
    () =>
      document.querySelector("[role=dialog]").getBoundingClientRect().top <
      innerHeight * 0.7,
  );
  await press(page, button(sheet, /^Press/));
  await button(sheet, "Press 1").waitFor();
  await press(page, button(sheet, "Close"));
  await speedUp(page);
  await sheet.waitFor({ state: "detached" });

  const digits = region(page, "Digits");
  await slow(page, 0.1);
  await button(digits, "Next time").click();
  await moving(page);
  assert.match(await digits.getByRole("status").textContent(), /^8:45/);
  await press(page, button(digits, "Next time"));
  assert.match(await digits.getByRole("status").textContent(), /^9:10/);

  const times = region(page, "Old and new");
  await button(times, "Move to 9:20").click();
  await moving(page);
  assert.match(await times.textContent(), /9:20/);
  await press(page, button(times, "Back to 9:00"));
  await button(times, "Move to 9:20").waitFor();
  await speedUp(page);
  await rested(page);

  const confetti = region(page, "Confetti");
  let presses = 0;
  for (const kind of [
    "Win",
    "MVP",
    "Goalie found",
    "New best",
    "Lineup out",
    "Sub in",
    "Target met",
    "Everyone here",
  ]) {
    await confetti.getByRole("button", { name: kind, exact: true }).click();
    await page.locator("canvas").waitFor({ state: "attached" });
    await press(page, button(confetti, /^Press/));
    await button(confetti, `Press ${++presses}`).waitFor();
    assert.ok((await page.locator("canvas").count()) <= 1, "One canvas");
  }
  await rested(page);

  await button(confetti, "Hold a win").click();
  await confetti.getByText("Held", { exact: true }).waitFor();
  await press(page, button(confetti, /^Press/));
  await button(confetti, `Press ${++presses}`).waitFor();
  await confetti.getByText("Went on").waitFor();
  await rested(page);
  await close();
}

/** Reduced motion that begins in the middle, a page that goes away, calm. */
async function checkEnds(browser) {
  const { page, close } = await open(browser);
  const line = region(page, "Line change");
  const on = line.locator("article:not([inert])");
  const start = async () => {
    await slow(page, 0.05);
    await button(on, "Done").click();
    await region(page, "Confetti")
      .getByRole("button", { name: "Win", exact: true })
      .evaluate((el) => el.click());
    await moving(page);
  };
  const ended = async () => {
    await page.locator("[data-leaves]").waitFor({ state: "detached" });
    await rested(page);
    await speedUp(page);
  };
  await start();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await ended();
  await page.getByText("Still, loud").waitFor();
  await button(on, "Done").click();
  assert.equal(await page.locator("[data-leaves]").count(), 0);
  await button(page, "Open sheet").click();
  const sheet = page.getByRole("dialog", { name: "Sheet" });
  assert.ok((await sheet.boundingBox()).y < 844);
  await button(sheet, "Close").click();
  await sheet.waitFor({ state: "detached" });
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await start();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await ended();
  await page.evaluate(() => Reflect.deleteProperty(document, "hidden"));

  // The element goes while it moves. What waits for it goes on.
  await page.evaluate(
    async (file) => {
      const { move } = await import(file);
      const el = document.body.appendChild(document.createElement("div"));
      const motion = move(el, { translate: "40px 0" });
      el.remove();
      await motion.finished;
    },
    `/@fs${path.join(root, "packages/ui/src/motion.ts")}`,
  );

  await page.evaluate(() => {
    document.documentElement.dataset.volume = "calm";
  });
  await page.getByText("Moves, calm").waitFor();
  await slow(page, 0.05);
  await button(on, "Done").click();
  await moving(page);
  assert.deepEqual(
    await page
      .locator("[data-leaves]")
      .evaluate((el) => [
        getComputedStyle(el).translate,
        el.getAnimations()[0].effect.getTiming().duration,
      ]),
    ["none", 120],
  );
  await speedUp(page);
  await rested(page);
  await region(page, "Confetti").getByRole("button", { name: "MVP" }).click();
  assert.equal(await page.locator("canvas").count(), 0);
  await close();
}

async function checkDrag(browser) {
  const { page, close } = await open(browser, {
    hasTouch: true,
    isMobile: true,
  });
  const client = await page.context().newCDPSession(page);
  const touch = (type, ...points) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
  const swipe = async (from, to, steps = 8) => {
    await touch("touchStart", from);
    for (let step = 1; step <= steps; step++)
      await touch("touchMove", [
        from[0] + ((to[0] - from[0]) * step) / steps,
        from[1] + ((to[1] - from[1]) * step) / steps,
      ]);
  };
  const part = region(page, "Drag");
  const said = part.getByRole("status");
  const place = async () => {
    await part.evaluate((el) =>
      el.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    // The page may still be coasting, and a drag gives way to that.
    await page.evaluate(async () => {
      for (let last = -1, calm = 0; calm < 6; ) {
        calm = last === scrollY ? calm + 1 : 0;
        last = scrollY;
        await new Promise((next) => requestAnimationFrame(next));
      }
    });
    const box = await part.getByText("Words on the row").boundingBox();
    return { x: box.x + 20, y: box.y + box.height / 2 };
  };

  let at = await place();
  await touch("touchStart", [12, at.y]);
  await touch("touchEnd");
  await button(part, "Edge 1").waitFor();

  await swipe([12, at.y], [160, at.y]);
  await touch("touchEnd");
  assert.equal(await said.textContent(), "Not dragged", "The edge");

  await swipe([at.x, at.y], [at.x, at.y - 160]);
  await touch("touchEnd");
  assert.equal(await said.textContent(), "Not dragged", "The other axis");

  at = await place();
  await swipe([at.x, at.y], [at.x + 90, at.y]);
  await touch("touchEnd");
  await part.getByText("Dragged", { exact: true }).waitFor();
  await rested(page);

  at = await place();
  await swipe([at.x, at.y], [at.x + 60, at.y]);
  await touch("touchStart", [at.x + 60, at.y], [at.x, at.y + 200]);
  await part.getByText("Cancelled").waitFor();
  await touch("touchEnd");
  await rested(page);

  const sheet = page.getByRole("dialog", { name: "Sheet" });
  const show = async () => {
    await button(page, "Open sheet").tap();
    await rested(page);
    return sheet.boundingBox();
  };
  let box = await show();
  const [x, head] = [180, 28];
  // Content that is scrolled down keeps the finger, at its top it lets go.
  await sheet.getByText("Row 8").evaluate((el) => {
    el.scrollIntoView();
    // The scroll that ends after the finger has left is the finger's own.
    window.coasted = new Promise((over) =>
      addEventListener(
        "touchend",
        () =>
          addEventListener("scrollend", over, { capture: true, once: true }),
        { capture: true, once: true },
      ),
    );
  });
  await swipe([x, box.y + 150], [x, box.y + 260]);
  await touch("touchEnd");
  await rested(page);
  assert.ok(await sheet.isVisible());
  // The content coasts on, and a tap meanwhile only stops it, as on a phone.
  await page.evaluate(() => window.coasted);
  await button(sheet, "Close").tap();
  await sheet.waitFor({ state: "detached" });
  box = await show();
  await swipe([x, box.y + 150], [x, box.y + 400]);
  await touch("touchEnd");
  await sheet.waitFor({ state: "detached" });

  // Caught on its way up it stays under the finger.
  await slow(page, 0.05);
  await button(page, "Open sheet").tap();
  await page.waitForFunction(
    () =>
      document.querySelector("[role=dialog]").getBoundingClientRect().top <
      innerHeight * 0.8,
  );
  box = await sheet.boundingBox();
  await swipe([x, box.y + head], [x, box.y + head + 12], 4);
  const caught = await sheet.boundingBox();
  assert.ok(
    Math.abs(caught.y - box.y) < 30,
    `Caught where it was seen: ${box.y}, ${caught.y}`,
  );
  await touch("touchEnd");
  await speedUp(page);
  await rested(page);
  await close();

  const mouse = await open(browser);
  const row = region(mouse.page, "Drag");
  const picture = row.getByRole("img");
  await picture.scrollIntoViewIfNeeded();
  const from = await picture.boundingBox();
  await mouse.page.mouse.move(from.x + 10, from.y + 10);
  await mouse.page.mouse.down();
  await mouse.page.mouse.move(from.x + 90, from.y + 12, { steps: 6 });
  assert.equal(await mouse.page.evaluate(() => getSelection().toString()), "");
  await mouse.page.mouse.up();
  await row.getByText("Dragged", { exact: true }).waitFor();
  await rested(mouse.page);
  // Dragged by a button it is not a press on it.
  const edge = await button(row, "Edge 0").boundingBox();
  await mouse.page.mouse.move(edge.x + 10, edge.y + 10);
  await mouse.page.mouse.down();
  await mouse.page.mouse.move(edge.x + 60, edge.y + 10, { steps: 6 });
  await mouse.page.mouse.up();
  await rested(mouse.page);
  await button(row, "Edge 0").click();
  await button(row, "Edge 1").waitFor();
  await mouse.close();
}

/** Prints and never asserts a time, but nothing may be laid out on the way. */
async function trace(browser, options) {
  const { page, close } = await open(browser, options);
  const client = await page.context().newCDPSession(page);
  const events = [];
  client.on("Tracing.dataCollected", ({ value }) => events.push(...value));
  await region(page, "Line change").scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready);
  await client.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await client.send("Tracing.start", {
    transferMode: "ReportEvents",
    categories:
      "devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing,toplevel",
  });
  const frames = await page.evaluate(async () => {
    const done = [...document.querySelectorAll("button")].find(
      (el) => el.textContent === "Done",
    );
    const gaps = [];
    await new Promise((next) => requestAnimationFrame(next));
    performance.mark("change");
    done.click();
    performance.mark("moves");
    let last;
    await new Promise((over) => {
      const tick = (now) => {
        if (last) gaps.push(now - last);
        else performance.mark("second");
        last = now;
        if (document.getAnimations().some((a) => a.playState === "running"))
          requestAnimationFrame(tick);
        else over();
      };
      requestAnimationFrame(() => requestAnimationFrame(tick));
    });
    performance.mark("rests");
    return gaps;
  });
  const complete = new Promise((next) =>
    client.once("Tracing.tracingComplete", next),
  );
  await client.send("Tracing.end");
  await complete;
  const mark = (name) =>
    events.find(
      (event) => event.name === name && /user_timing/.test(event.cat),
    );
  const { ts: second, pid, tid } = mark("second");
  const { ts: rests } = mark("rests");
  const ours = events.filter((event) => event.pid === pid && event.tid === tid);
  const between = ours.filter(({ ts }) => ts > second && ts < rests);
  const busy = (name) =>
    between
      .filter((event) => event.name === name)
      .map(({ dur = 0 }) => dur / 1000);
  const layouts = between.filter(({ name }) => name === "Layout");
  const tasks = busy("RunTask").concat(busy("ThreadControllerImpl::RunTask"));
  const most = (list) => Math.max(0, ...list).toFixed(1);
  console.log(
    `${options.viewport.width}px: press ${((mark("moves").ts - mark("change").ts) / 1000).toFixed(1)} ms, ${frames.length} frames, longest ${most(frames)} ms (number ${frames.indexOf(Math.max(...frames)) + 1}), ${layouts.length} layouts after the first frame, longest task ${most(tasks)} ms, paints ${busy("Paint").length}, longest ${most(busy("Paint"))} ms`,
  );
  // The one at the end is the page taking the old block away.
  assert.ok(
    layouts.every(({ ts }) => ts > rests - 20_000),
    "Laid out on the way",
  );
  await client.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await close();
}

const phone = { viewport: { width: 390, height: 844 } };
const desk = { viewport: { width: 1440, height: 900 } };
const tracing = process.argv.includes("--trace");
const wanted = process.env.SHARPEN_BROWSER;
const engines = tracing
  ? [chromium]
  : [chromium, webkit, firefox].filter(
      (engine) => engine.name() === (wanted ?? "chromium"),
    );
try {
  for (const engine of engines) {
    const browser = await engine.launch();
    try {
      if (tracing) {
        await trace(browser, phone);
        await trace(browser, desk);
        continue;
      }
      await checkPresses(browser, phone);
      await checkEnds(browser);
      if (engine !== chromium) continue;
      await checkPresses(browser, desk);
      await checkDrag(browser);
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
if (!tracing) console.log("Motion parts passed");
