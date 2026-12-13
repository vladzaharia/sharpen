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
  const address = page.url();
  await page.setViewportSize({ width: 466, height: 678 });
  for (const side of ["right", "left"]) {
    await page.evaluate((side) => {
      const root = document.documentElement;
      if (
        getComputedStyle(root)
          .getPropertyValue("--sharpen-adaptive-edges")
          .trim() !== "1"
      )
        throw Error("App did not opt into adaptive edges");
      root.dataset.sharpenRail = side;
      for (const edge of ["left", "right"])
        root.style.setProperty(
          `--sharpen-inset-${edge}`,
          edge === side ? "84px" : "0px",
        );
      root.style.setProperty("--sharpen-rail-top", "174px");
      root.style.setProperty("--sharpen-rail-bottom", "34px");
    }, side);
    await page.waitForFunction(
      () =>
        !document.documentElement.style.getPropertyValue("--app-nav-clearance"),
    );
    const box = await nav.boundingBox();
    assert.deepEqual(box, {
      x: side === "left" ? 0 : 382,
      y: 174,
      width: 84,
      height: 470,
    });
    const content = await screen.boundingBox();
    assert.equal(content.width, 382);
    assert.equal(content.x, side === "left" ? 84 : 0);
    assert.equal(content.height + content.y, 678);
    const targets = await nav
      .locator(":scope > a, :scope > button")
      .evaluateAll((elements) =>
        elements.map((element) => {
          const rect = element.getBoundingClientRect();
          return (
            rect.width >= 44 &&
            rect.height >= 44 &&
            rect.top >= 174 &&
            rect.bottom <= 644 &&
            element.contains(
              document.elementFromPoint(
                rect.x + rect.width / 2,
                rect.y + rect.height / 2,
              ),
            )
          );
        }),
      );
    assert.ok(
      targets.length >= 3 && targets.every(Boolean),
      "The system indicators and home gesture leave every link reachable",
    );
  }
  await page.evaluate(() => {
    const root = document.documentElement;
    delete root.dataset.sharpenRail;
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
      }
    } finally {
      await context.close();
    }
  }
}
