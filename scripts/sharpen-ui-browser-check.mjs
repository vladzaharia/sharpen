import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, firefox, webkit } from "playwright";
import { resources } from "../packages/ui/llms.mjs";
import { publicUrl } from "../src/hosts.ts";
import { examples } from "../web/docs/development/catalog.ts";

// Exercise the same host, article, package and script that readers receive.
const preview = new URL(
  process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794",
);
const url = (path) => new URL(publicUrl(path, preview.origin), preview);
const guide = url(resources.guide);
const requestedEngine = process.env.SHARPEN_BROWSER || "chromium";
const engine = [chromium, firefox, webkit].find(
  (candidate) => candidate.name() === requestedEngine,
);
assert(engine, `Unknown browser: ${requestedEngine}`);
const screenshots = process.env.SHARPEN_SCREENSHOTS;
// Option-Tab reaches buttons with the default macOS WebKit settings.
const tab =
  engine === webkit && process.platform === "darwin" ? "Alt+Tab" : "Tab";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const focused = async (page, locator) =>
  locator.and(page.locator(":focus")).waitFor();

async function checkReference(page, response) {
  const script = page.locator("script[src][integrity]");
  const src = await script.getAttribute("src");
  const integrity = await script.getAttribute("integrity");
  assert.match(src, /^\/assets\/sharpen-ui-[\da-f]{8}\.js$/);
  assert(
    response.headers()["content-security-policy"].includes(`'${integrity}'`),
  );
  const assets = await page.request.get(new URL(src, guide).href);
  assert(assets.ok());
  assert.equal(
    integrity,
    `sha384-${createHash("sha384")
      .update(await assets.body())
      .digest("base64")}`,
  );

  const links = page.getByRole("navigation", { name: "SharpenUI files" });
  const article = await page
    .locator('link[rel="alternate"][type="text/markdown"]')
    .getAttribute("href");
  assert.equal(new URL(article, guide).href, url(resources.examples).href);
  for (const [path, type] of [
    [resources.examples, /^text\/markdown/],
    [resources.instructions, /^text\/markdown/],
    [resources.index, /^text\/plain/],
    [resources.archive, /^application\/(?:gzip|x-gzip|octet-stream)/],
  ]) {
    const href = url(path).href;
    assert.equal(
      await links
        .locator("a")
        .evaluateAll(
          (items, expected) => items.filter((a) => a.href === expected).length,
          href,
        ),
      1,
    );
    const resource = await page.request.get(href, { maxRedirects: 0 });
    assert.equal(resource.status(), 200, href);
    assert.match(resource.headers()["content-type"], type);
    if (path === resources.examples) {
      const markdown = await resource.text();
      for (const { file, id, api } of examples) {
        const source = await readFile(
          new URL(`../web/docs/development/examples/${file}`, import.meta.url),
          "utf8",
        );
        assert.equal(
          await page.locator(`#code-${id}`).textContent(),
          source,
          file,
        );
        assert(markdown.includes(`\`\`\`tsx\n${source}\`\`\``), file);
        for (const name of Object.keys(api)) {
          assert.equal(await page.locator(`#${name}`).textContent(), name);
          assert(markdown.includes(`#${name})`));
        }
      }
    }
  }
}

async function checkLayout(page, scripts = true) {
  if (scripts) await page.evaluate(() => document.fonts.ready);
  else {
    // Firefox with scripts disabled never runs page promise callbacks. Poll from Node.
    const signal = AbortSignal.timeout(30_000);
    while ((await page.evaluate(() => document.fonts.status)) !== "loaded") {
      await delay(25, undefined, { signal });
    }
  }
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    const nodes = document.querySelectorAll(
      "#ui-examples :is(a, button, input, pre, summary, h2), .kit-files a, dialog[open], [role=dialog], [role=listbox]",
    );
    return [root, ...nodes]
      .filter(
        (el) =>
          el.clientWidth &&
          (el.getBoundingClientRect().right > innerWidth + 1 ||
            el.getBoundingClientRect().left < -1 ||
            (el.matches("html,pre") && el.scrollWidth > el.clientWidth + 1)),
      )
      .map((el) => [el.localName, el.id, el.scrollWidth, el.clientWidth]);
  });
  assert.deepEqual(overflow, []);
}

async function checkHeaderClearance(page) {
  const { height, padding } = await page
    .locator("header.top")
    .evaluate((bar) => {
      const root = document.documentElement;
      const previous = root.style.fontSize;
      root.style.fontSize = "200%";
      const height =
        getComputedStyle(bar).position === "sticky"
          ? bar.getBoundingClientRect().height
          : 0;
      const padding = Number.parseFloat(
        getComputedStyle(root).scrollPaddingTop,
      );
      root.style.fontSize = previous;
      return { height, padding };
    });
  // Leave room for the 2px focus ring and its 2px offset.
  assert(
    !height || padding >= height + 4,
    `At doubled text, ${padding}px scroll padding clips focus under the ${height}px header`,
  );
}

async function checkTabClearance(page, gap) {
  const summary = page
    .locator("details.kit-source summary")
    .filter({ hasText: "for Forms" });
  for (const [start, key] of [
    ["Save player", "Tab"],
    ["Edit note", "Shift+Tab"],
  ]) {
    await button(page, start).focus();
    await summary.evaluate(
      (el, [key, gap]) => {
        const { top, bottom } = el.getBoundingClientRect();
        const bar = document
          .querySelector("header.top")
          .getBoundingClientRect();
        scrollBy(
          0,
          key === "Tab"
            ? bottom - innerHeight + gap
            : top - Math.max(0, bar.bottom) - gap,
        );
      },
      [key, gap],
    );
    await page.keyboard.press(key);
    await focused(page, summary);
    const room = await summary.evaluate(async (el) => {
      await new Promise(requestAnimationFrame);
      const { top, bottom } = el.getBoundingClientRect();
      const bar = document.querySelector("header.top").getBoundingClientRect();
      return Math.min(top - Math.max(0, bar.bottom), innerHeight - bottom);
    });
    assert(room >= 4, `${key} left ${room}px for the Forms focus ring`);
  }
}

async function checkFields(page) {
  const invalid = await page
    .locator("#ui-examples label")
    .evaluateAll((labels) =>
      labels
        .filter((label) => {
          const control = label.control;
          if (!control) return true;
          const target = control.type === "radio" ? label : control;
          return target.getBoundingClientRect().height < 44;
        })
        .map((label) => label.textContent),
    );
  assert.deepEqual(invalid, [], "Missing or undersized label targets");
}

async function checkSourceLinks(page) {
  const first = page.locator("details.kit-source").first();
  await first.getByRole("link", { name: "main.tsx" }).click();
  await page.locator("#source-setup").waitFor();
  await page.goto(`${guide.href}#SelectField`);
  await page.locator("#SelectField").waitFor();
}

async function checkSource(page) {
  const first = page.locator("details.kit-source").first();
  await first.locator("summary").press("Enter");
  const copy = button(page, "Copy GameReply.tsx");
  await copy.press("Enter");
  await page.getByText("Copied.", { exact: true }).waitFor();
  const text = await first.locator("code").textContent();
  assert.equal(await page.evaluate(() => window.lastCopy), text);
  await focused(page, copy);
  await page.evaluate(() => {
    window.denyCopy = true;
  });
  await copy.press("Enter");
  await page
    .getByText("Code selected. Copy it manually.", { exact: true })
    .waitFor();
  assert.equal(
    await page.evaluate(() => getSelection().toString().trimEnd()),
    text.trimEnd(),
  );
  await button(page, "Dismiss").click();
  await checkSourceLinks(page);
  await page.locator("details.kit-source").evaluateAll((list) => {
    for (const item of list) item.open = false;
  });
}

// The action disables itself. Repeat the key without moving focus back to it.
async function checkDisabledAction(page, name, key, hasResult) {
  const action = button(page, name);
  assert(await action.isEnabled(), name);
  await focused(page, action);
  for (let press = 1; press <= 2; press++) {
    await page.keyboard.press(key);
    const visible = await action.evaluate(async (el) => {
      // Native disabled buttons can lose focus after the first frame.
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      const { top, bottom } = el.getBoundingClientRect();
      const bar = document.querySelector("header.top").getBoundingClientRect();
      return (
        el.matches(":focus-visible") &&
        getComputedStyle(el).outlineStyle !== "none" &&
        top >= Math.max(0, bar.bottom) + 4 &&
        bottom <= innerHeight - 4
      );
    });
    assert(visible, `${name} lost visible focus after ${key} press ${press}`);
    assert(await action.isDisabled(), name);
    assert(
      await hasResult(),
      `${name} changed state after ${key} press ${press}`,
    );
  }
  await page.keyboard.press("Tab");
}

async function checkActions(page, reduced) {
  const reply = page.getByRole("radiogroup", { name: "Your reply" });
  const input = reply.getByRole("radio", { name: "In", exact: true });
  assert(await input.isChecked());
  await input.press("ArrowRight");
  const maybe = reply.getByRole("radio", { name: "Maybe" });
  await focused(page, maybe);
  assert(await maybe.isChecked());

  const send = button(page, "I'm in");
  const pass = button(page, "Can't play");
  const reset = button(page, "Reset offer");
  await send.press("Enter");
  await focused(page, reset);
  assert((await send.isDisabled()) && (await pass.isDisabled()));
  const pending = page.getByText("Sending reply…", { exact: true });
  await pending.waitFor();
  assert.equal(
    await pending
      .locator("svg")
      .evaluate((el) => getComputedStyle(el).animationName === "none"),
    reduced,
  );
  await button(page, "Simulate error").click();
  await page
    .getByRole("alert")
    .getByText("Reply failed.", { exact: true })
    .waitFor();
  await button(page, "Retry").press("Enter");
  await button(page, "Fill spot").click();
  await page.getByText("Spot already filled.", { exact: true }).waitFor();
  await reset.click();
  await pass.click();
  await reset.click();
  assert((await pass.isEnabled()) && (await send.isEnabled()));
  await send.click();
  await button(page, "Confirm reply").press("Enter");
  await page.getByText("Subbing Thursday.", { exact: true }).waitFor();

  await button(page, "Load roster").click();
  await page.getByText("Loading…", { exact: true }).waitFor();
  await button(page, "Clear roster").click();
  await page.getByText("No players on the roster.", { exact: true }).waitFor();
  await button(page, "Show players").click();
  for (const number of ["0", "00"])
    await page
      .getByRole("img", { name: `Jersey ${number}`, exact: true })
      .waitFor();
  const roster = page.getByRole("region", { name: "Roll call" });
  await button(page, "Clear roster").click();
  await button(page, "Clear roster").press(tab);
  await checkDisabledAction(page, "Show players", "Space", () =>
    roster.isVisible(),
  );
  await focused(page, roster);

  await button(page, "Add skater").press("Enter");
  await page.getByText("2 skaters", { exact: true }).waitFor();
  await button(page, "Remove skater").click();
  await page.getByText("1 skater", { exact: true }).waitFor();
  await button(page, "Add skater").press(tab);
  await checkDisabledAction(page, "Remove skater", "Enter", () =>
    page.getByText("0 skaters", { exact: true }).isVisible(),
  );
  await focused(
    page,
    page.locator("summary").filter({ hasText: "for Motion" }),
  );
}

async function checkForms(page) {
  const form = page.getByRole("form", { name: "Roster entry" });
  const jersey = page.getByRole("textbox", { name: "Jersey number" });
  const error = form.locator(".field-error");
  // The form can scroll on focus. Measure the controls against their grid.
  const firstRow = () =>
    form.locator(".form-grid").evaluate((grid) => {
      const top = grid.getBoundingClientRect().top;
      const offsets = Array.from(grid.querySelectorAll("label"), (label) =>
        Math.round(label.control.getBoundingClientRect().top - top),
      );
      return offsets.filter((offset) => offset === offsets[0]);
    });
  await jersey.fill("123");
  assert.equal(await error.count(), 0);
  await jersey.fill("");
  const before = await firstRow();
  await button(page, "Save player").press("Enter");
  await focused(page, jersey);
  assert.equal(await jersey.getAttribute("aria-invalid"), "true");
  assert.equal(await error.textContent(), "Required.");
  await jersey.fill("123");
  assert.equal(await error.textContent(), "Enter one or two digits.");
  assert.deepEqual(await firstRow(), before);
  await jersey.fill("");
  assert.equal(await error.textContent(), "Required.");
  await jersey.fill("00");
  assert.equal(await error.count(), 0);
  const picker = page.getByRole("combobox", { name: "Position" });
  await picker.press("Enter");
  const region = page.getByRole("region", { name: "Position choices" });
  const options = region.getByRole("option");
  await focused(page, options.first());
  await checkLayout(page);
  await checkGuards(page, "Return to Position");
  await page.keyboard.press("Escape");
  await focused(page, picker);
  await region.waitFor({ state: "hidden" });
  await picker.press("Enter");
  await focused(page, options.first());
  await page.keyboard.press("ArrowDown");
  await focused(page, region.getByRole("option", { name: "Left wing" }));
  await page.keyboard.press("Enter");
  await focused(page, picker);
  await picker.getByText("Left wing", { exact: true }).waitFor();
  await button(page, "Save player").click();
  await page
    .getByText("Jersey 00 saved for Left wing.", { exact: true })
    .waitFor();
  assert.equal(await jersey.getAttribute("aria-invalid"), null);
  await jersey.fill("0");
  await page
    .getByText("Jersey 00 saved for Left wing.", { exact: true })
    .waitFor({ state: "hidden" });
}

async function checkGuards(page, name) {
  const guards = page.locator('[data-base-ui-focus-guard][role="button"]');
  if (engine === webkit) assert((await guards.count()) >= 2);
  for (const guard of await guards.all())
    assert.equal(await guard.getAttribute("aria-label"), name);
}

async function checkDialogs(page) {
  const label = "Note for the Ice Owls";
  const note = page.getByRole("textbox", { name: label });
  for (const [trigger, title, first] of [
    ["Edit note", "Edit note", note],
    ["Preview", "Ice Owls", button(page, "Close")],
    ["Reset note", "Reset note?", button(page, "Cancel")],
  ]) {
    const control = button(page, trigger);
    await control.press("Enter");
    const dialog = page.getByRole("dialog", { name: title });
    await dialog.waitFor();
    await focused(page, first);
    await checkLayout(page);
    await checkGuards(page, "Return to dialog");
    for (const key of ["Shift+Tab", "Tab", "Tab", "Tab", "Tab"]) {
      await page.keyboard.press(key);
      // Base UI's focus guards hand focus back to the first or last control
      // on the next animation frame. Check the destination after that handoff.
      await dialog.locator(":focus").waitFor();
    }
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await focused(page, control);
  }
  await button(page, "Edit note").click();
  await note.fill("Wear dark jerseys.");
  await button(page, "Save note").click();
  await button(page, "Preview").click();
  await page
    .getByRole("dialog")
    .getByText("Wear dark jerseys.", { exact: true })
    .waitFor();
  await button(page, "Close").click();
  await button(page, "Reset note").click();
  await button(page, "Reset").click();
  await page
    .getByText("Bring light and dark jerseys.", { exact: true })
    .waitFor();
}

async function checkFrame(page) {
  const open = button(page, "Open team app");
  await open.press("Enter");
  await page.getByRole("main", { name: "Ice Owls" }).waitFor();
  await checkLayout(page);
  await button(page, "Duties").press("Enter");
  await page.getByText("Kim brings pucks", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await focused(page, open);
  await open.press("Enter");
  await button(page, "Back to guide").press("Enter");
  await focused(page, open);
}

async function checkColors(page) {
  const picker = page.getByRole("combobox", { name: "Accent" });
  const apply = button(page, "Apply to page");
  const reset = button(page, "Reset page");
  assert(await reset.isDisabled());
  // Read the resting fill even if a previous action left the pointer here.
  await page.mouse.move(0, 0);
  for (const [color, fill, ink] of [
    ["#123664", "rgb(18, 54, 100)", "rgb(255, 255, 255)"],
    ["#ffbc64", "rgb(255, 188, 100)", "rgb(0, 0, 0)"],
  ]) {
    await picker.selectOption(color);
    assert.deepEqual(
      await apply.evaluate((el) => [
        getComputedStyle(el).backgroundColor,
        getComputedStyle(el).color,
      ]),
      [fill, ink],
    );
    await apply.press("Enter");
    await page.waitForFunction(
      (color) =>
        document.documentElement.style.getPropertyValue("--primary") === color,
      color,
    );
    await button(page, "Edit note").press("Enter");
    const save = button(page, "Save note");
    await save.waitFor();
    assert.equal(
      await save.evaluate((el) => getComputedStyle(el).backgroundColor),
      fill,
    );
    await page.keyboard.press("Escape");
    await focused(page, button(page, "Edit note"));
  }
  const isReset = () =>
    !document.documentElement.style.getPropertyValue("--primary");
  await reset.click();
  await page.waitForFunction(isReset);
  await apply.click();
  await apply.press(tab);
  await checkDisabledAction(page, "Reset page", "Space", () =>
    page.evaluate(isReset),
  );
  await focused(
    page,
    page.locator("summary").filter({ hasText: "for Team colors" }),
  );
}

const browser = await engine.launch();
try {
  for (const [width, height, scale, scripts, reduced] of [
    [390, 844, 100, true, false],
    [820, 1180, 100, true, true],
    [1440, 900, 100, true, false],
    [320, 568, 200, true, true],
    [320, 568, 200, false, true],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      javaScriptEnabled: scripts,
      reducedMotion: reduced ? "reduce" : "no-preference",
    });
    const page = await context.newPage();
    const problems = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    await page.route("**/*", (route) => {
      const requested = new URL(route.request().url());
      if (requested.origin === guide.origin) return route.continue();
      problems.push(requested.href);
      return route.abort();
    });
    // Exercise permission refusal without writing to the reader's clipboard.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          async writeText(text) {
            if (window.denyCopy) throw new Error("Clipboard denied");
            window.lastCopy = text;
          },
        },
      });
    });
    const response = await page.goto(guide.href);
    assert.equal(response.status(), 200);
    await page.evaluate((scale) => {
      document.documentElement.style.fontSize = `${scale}%`;
    }, scale);
    if (scripts)
      await page.locator("#ui-examples fieldset:enabled").first().waitFor();
    await checkLayout(page, scripts);
    await checkFields(page);
    if (width === 1440) await checkHeaderClearance(page);
    if (!scripts) {
      await checkReference(page, response);
      assert.equal(await page.locator("button[commandfor]").count(), 0);
      assert.equal(
        await page.locator("#ui-examples fieldset:enabled").count(),
        0,
      );
      await page.locator("details.kit-source summary").first().click();
      await page.locator("#code-game-reply").waitFor();
      await checkSourceLinks(page);
    } else {
      // WebKit injects an inline stylesheet during capture, which violates the Guide CSP.
      if (screenshots && engine !== webkit) {
        await mkdir(screenshots, { recursive: true });
        const suffix = engine === chromium ? "" : `-${engine.name()}`;
        await page.screenshot({
          path: join(screenshots, `sharpen-ui${suffix}-${width}.png`),
          fullPage: true,
        });
      }
      // Clip the control itself, then just its 4px focus ring.
      for (const gap of [-15, 1]) await checkTabClearance(page, gap);
      await checkSource(page);
      await checkActions(page, reduced);
      await checkForms(page);
      await checkDialogs(page);
      await checkColors(page);
      await checkFrame(page);
    }
    await page.locator("details.kit-source").evaluateAll((list) => {
      for (const item of list) item.open = true;
    });
    await checkLayout(page, scripts);
    assert.deepEqual(problems, []);
    await context.close();
    console.log(
      `SharpenUI ${engine.name()} ${width}px ${scale}% ${scripts ? "interactive" : "without scripts"}`,
    );
  }
} finally {
  await browser.close();
}
