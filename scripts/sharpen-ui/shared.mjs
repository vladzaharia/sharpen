import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
export const button = (page, name) =>
  page.getByRole("button", { name, exact: true });
export const focused = async (page, locator) =>
  locator.and(page.locator(":focus")).waitFor();

export async function checkLayout(page, scripts = true) {
  if (scripts)
    await page.evaluate(async () => {
      await document.fonts.ready;
      // What is still on its way out is clipped, but its box reaches outside.
      // Measure the page after its motion. Loops and scroll effects never end.
      const moving = () =>
        document
          .getAnimations()
          .filter(
            (animation) =>
              animation.playState === "running" &&
              Number.isFinite(animation.effect.getComputedTiming().endTime),
          );
      for (let list = moving(); list.length; list = moving())
        await Promise.allSettled(list.map((animation) => animation.finished));
      await new Promise(requestAnimationFrame);
    });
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

// The action disables itself. Repeat the key without moving focus back to it.
export async function checkDisabledAction(page, name, key, hasResult) {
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

export async function checkGuards(page, name) {
  const guards = page.locator('[data-base-ui-focus-guard][role="button"]');
  if (page.context().browser().browserType().name() === "webkit")
    assert((await guards.count()) >= 2);
  for (const guard of await guards.all())
    assert.equal(await guard.getAttribute("aria-label"), name);
}

export async function checkInterruptedTransitions(control, properties) {
  const page = control.page();
  const read = (activate) =>
    control.evaluate(async (el, activate) => {
      const root = el.closest("fieldset, main");
      const active = () =>
        root
          .getAnimations({ subtree: true })
          .filter((a) => a instanceof CSSTransition);
      if (activate) {
        // The starter can still be applying its stylesheet on first paint.
        await Promise.allSettled(active().map((a) => a.finished));
        el.click();
        await Promise.resolve();
        for (const a of active()) {
          a.pause();
          a.currentTime = a.effect.getTiming().duration / 2;
        }
      }
      return active()
        .map((a) => a.transitionProperty)
        .sort();
    }, activate);
  const reduced = await page.evaluate(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  assert.deepEqual(await read(true), reduced ? [] : properties);
  if (reduced) return;
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.deepEqual(
      await read(false),
      [],
      "Stop in-flight transitions on reduced motion",
    );
  } finally {
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }
}

export async function checkPopup(popup, ...triggers) {
  await popup.waitFor();
  const fits = await popup.evaluate(async (node) => {
    await new Promise(requestAnimationFrame);
    const rect = node.getBoundingClientRect();
    return (
      rect.top >= -1 &&
      rect.left >= -1 &&
      rect.bottom <= innerHeight + 1 &&
      rect.right <= innerWidth + 1 &&
      node.scrollWidth <= node.clientWidth + 1
    );
  });
  assert(fits, `${popup} clips content`);
  for (const trigger of triggers) {
    const box = await popup.boundingBox();
    const control = await trigger.boundingBox();
    assert(
      box &&
        control &&
        (box.y + box.height <= control.y ||
          control.y + control.height <= box.y ||
          box.x + box.width <= control.x ||
          control.x + control.width <= box.x),
      `${popup} covers its trigger`,
    );
  }
}
