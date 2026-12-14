import assert from "node:assert/strict";
import { publicUrl } from "../src/hosts.ts";
import { fixtureMedia } from "./browser-media.mjs";
import { guildId, mockPlayer, PINNED_NOW } from "./player-checks/fixture.mjs";

// Reproduce the insets provided by a folded screen. The browser test drives
// the same mounted frame through each pose so navigation state must survive.
export async function checkRail(page) {
  const original = page.viewportSize();
  const screen = page.locator(".app > .app-page");
  const nav = page.locator(".app-nav");
  await nav.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const address = page.url();
  await page.setViewportSize({ width: 466, height: 678 });
  // The native shell accepts a continuous gap as short as 340 points.
  for (const pose of [
    ["right", 84, 174],
    ["left", 84, 174],
    ["right", 72, 304],
    ["left", 72, 304],
    ["right", 84, 304],
    ["left", 84, 304],
    ["left", 72, 304, true],
    ["right", 84, 304, true],
  ]) {
    const [side, width, top, enlarged] = pose;
    await page.evaluate(([side, width, top, enlarged]) => {
      const root = document.documentElement;
      if (
        getComputedStyle(root)
          .getPropertyValue("--sharpen-adaptive-edges")
          .trim() !== "1"
      )
        throw Error("App did not opt into adaptive edges");
      root.dataset.sharpenRail = side;
      root.style.fontSize = enlarged ? "200%" : "";
      for (const edge of ["left", "right"])
        root.style.setProperty(
          `--sharpen-inset-${edge}`,
          edge === side ? `${width}px` : "0px",
        );
      root.style.setProperty("--sharpen-rail-top", `${top}px`);
      root.style.setProperty("--sharpen-rail-bottom", "34px");
    }, pose);
    await page.waitForFunction(
      (bottom) =>
        !!document.documentElement.style.getPropertyValue(
          "--app-nav-clearance",
        ) === bottom,
      !!enlarged,
    );
    const box = await nav.boundingBox();
    const content = await screen.boundingBox();
    assert.equal(content.width, 466 - width);
    assert.equal(content.x, side === "left" ? width : 0);
    if (enlarged) {
      assert.equal(box.x, content.x);
      assert.equal(box.width, content.width);
      assert.equal(box.y + box.height, 678);
      assert.equal(content.y + content.height, box.y);
    } else {
      assert.deepEqual(box, {
        x: side === "left" ? 0 : 466 - width,
        y: top,
        width,
        height: 644 - top,
      });
      assert.equal(content.y + content.height, 678);
    }
    const targets = await nav
      .locator(":scope > a, :scope > button")
      .evaluateAll((elements) =>
        elements.map((element) => {
          const rail = element.parentElement.getBoundingClientRect();
          const rect = element.getBoundingClientRect();
          const label = element.querySelector("span");
          return (
            label.getBoundingClientRect().height <=
              parseFloat(getComputedStyle(label).lineHeight) + 0.5 &&
            rect.left >= rail.left &&
            rect.right <= rail.right &&
            rect.width >= 44 &&
            rect.height >= 44 &&
            rect.top >= rail.top &&
            rect.bottom <= rail.bottom &&
            element.contains(
              document.elementFromPoint(
                rect.x + rect.width / 2,
                rect.y + rect.height / 2,
              ),
            )
          );
        }),
      );
    assert.equal(targets.length, 5, "All five destinations are present");
    assert.ok(
      targets.every(Boolean),
      `${side} ${width}×${644 - top} at ${enlarged ? 200 : 100}%: every link and label fits`,
    );
  }
  await page.evaluate(() => {
    const root = document.documentElement;
    delete root.dataset.sharpenRail;
    root.style.removeProperty("font-size");
    for (const key of ["inset-left", "inset-right", "rail-top", "rail-bottom"])
      root.style.removeProperty(`--sharpen-${key}`);
  });
  await page.setViewportSize({ width: 820, height: 956 });
  await page.waitForFunction(
    () =>
      !!document.documentElement.style.getPropertyValue("--app-nav-clearance"),
  );
  assert.equal((await nav.boundingBox()).width, 820);
  assert.equal(page.url(), address);
  await page.setViewportSize(original);
}

// Emulate live iOS body-size changes while the player has an unsaved note.
// Leave the real root, observer and sheet layout in charge of the result.
async function checkDynamicType(page) {
  const body = page.locator(".ios-body-size");
  assert.equal(await body.count(), 1);
  await page.getByRole("button", { name: "Add note", exact: true }).click();
  const note = page.getByRole("textbox", { name: "Note" });
  await note.fill("Leaving early");
  for (const points of [14, 23, 34, 40, 53, 17]) {
    await body.evaluate((element, size) => {
      element.style.fontSize = `${size}px`;
    }, points);
    await page.waitForFunction((size) => {
      const root = getComputedStyle(document.documentElement);
      const field = document.activeElement;
      if (
        !field.matches("textarea") ||
        Math.abs(parseFloat(root.fontSize) - (16 * size) / 17) >= 0.01
      )
        return false;
      const box = field.getBoundingClientRect();
      const x = box.left + box.width / 2;
      return [box.top + 4, box.bottom - 4].every(
        (y) => document.elementFromPoint(x, y) === field,
      );
    }, points);
    assert.equal(await note.inputValue(), "Leaving early");
    if (points === 53) {
      const save = page
        .getByRole("dialog")
        .getByRole("button", { name: "Save", exact: true });
      await save.scrollIntoViewIfNeeded();
      await save.click({ trial: true });
    }
  }
}

export async function checkNative(browser, origin) {
  const url = new URL(origin);
  url.hostname = "sharpen.localhost";
  const start = publicUrl(`/apps/player?guild=${guildId}`, url.origin);
  const host = new URL(start).origin;
  for (const suffix of [
    "Android Stride direct",
    "Android Stride fdroid",
    "Android Stride play",
    "Android Rally direct",
    "iOS Stride",
  ]) {
    const context = await browser.newContext({
      userAgent: `Mozilla/5.0 SharpenNative/1 ${suffix}`,
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    try {
      const page = await context.newPage();
      await page.clock.install({ time: PINNED_NOW * 1000 });
      await fixtureMedia(page);
      await mockPlayer(page, host);
      await page.goto(start);
      await page
        .getByRole("link", { name: "Stride, Switch apps", exact: true })
        .click();
      const picker = page.getByRole("dialog", { name: "Switch apps" });
      await picker
        .getByRole("link", { name: "My apps", exact: true })
        .waitFor();
      const update = picker.getByRole("link", {
        name: "Check for updates",
        exact: true,
      });
      if (suffix === "Android Stride direct") {
        assert.equal(
          await update.getAttribute("href"),
          new URL("/native/updates", host).href,
        );
        await update.click({ trial: true });
      } else assert.equal(await update.count(), 0);
      // The native shell hands a real user tap to the OS. A scripted
      // location change would lose the user gesture required by WebKit.
      const apps = picker.getByRole("link", { name: "My apps", exact: true });
      const outside = await apps.getAttribute("href");
      assert.notEqual(new URL(outside, host).origin, host);
      await page.evaluate(() => {
        window.addEventListener(
          "click",
          (event) => {
            document.body.dataset.userLink = event.defaultPrevented
              ? "blocked"
              : "allowed";
            event.preventDefault();
          },
          { once: true },
        );
      });
      await apps.click();
      assert.equal(
        await page.locator("body").getAttribute("data-user-link"),
        "allowed",
      );
      if (suffix === "iOS Stride") {
        await page.keyboard.press("Escape");
        await picker.waitFor({ state: "hidden" });
        await checkRail(page);
        await checkDynamicType(page);
      } else assert.equal(await page.locator(".ios-body-size").count(), 0);
    } finally {
      await context.close();
    }
  }
}
