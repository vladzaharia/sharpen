import assert from "node:assert/strict";
import { checkLayout } from "./shared.mjs";

const example = (page, id) => page.locator(`fieldset[aria-labelledby="${id}"]`);
const toggle = (row, name) => row.getByRole("switch", { name, exact: true });
const actionPosition = (button) =>
  button.evaluate((el) => [el.offsetLeft, el.offsetTop]);
const frames = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

// Hold real CSS transitions mid-change. A computed duration of zero alone
// says nothing about transitions that started under the previous preference.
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

// Pause real Web Animations at their start. Inspect the rendered result,
// interrupt it, or finish it explicitly without racing a duration.
async function observe(page) {
  await page.evaluate(() => {
    const original = Element.prototype.animate;
    const calls = [];
    Element.prototype.animate = function (...args) {
      const animation = original.apply(this, args);
      if (this.closest("#ui-examples .kit-example")) {
        const controls =
          "button, input, select, textarea, a[href], summary, label, [role=button]";
        calls.push({
          node: this,
          animation,
          targetsControl: !!(
            this.closest(controls) || this.querySelector(controls)
          ),
        });
        animation.pause();
      }
      return animation;
    };
    window.observedMotion = {
      calls,
      close() {
        Element.prototype.animate = original;
        for (const { animation } of calls) animation.cancel();
      },
    };
  });
}

async function calls(row, selector, active = false) {
  return row.evaluate(
    (root, { selector, active }) =>
      window.observedMotion.calls.filter(
        ({ node, animation }) =>
          root.contains(node) &&
          node.matches(selector) &&
          (!active || animation.playState === "paused"),
      ).length,
    { selector, active },
  );
}
async function finish(row) {
  await row.evaluate((root) => {
    for (const { node, animation } of window.observedMotion.calls) {
      if (root.contains(node) && animation.playState === "paused")
        animation.finish();
    }
  });
}
async function checkSaves({ page, button, focused, reduced, tab }) {
  const row = example(page, "season-saves");
  const add = button(row, "Add save");
  const undo = button(row, "Undo");
  const quiet = toggle(row, "Reduce count motion");
  const visible = row.locator(".ui-animated-number > :last-child");
  const spoken = row.locator("output .sr-only");
  const digits = "[data-place]";
  const position = await actionPosition(add);
  const reading = async (value) => {
    assert.equal(await visible.textContent(), value);
    assert.equal(await spoken.textContent(), value);
    assert.deepEqual(await actionPosition(add), position);
  };
  await reading("999");
  assert.equal(await quiet.isDisabled(), reduced);
  assert.equal(await quiet.isChecked(), reduced);
  assert(await undo.isDisabled());
  await add.press("Enter");
  await reading("1,000");
  assert.equal(await calls(row, digits, true), reduced ? 0 : 4);
  if (!reduced) {
    const [start, lift, rest] = await visible
      .locator(digits)
      .first()
      .evaluate((digit) => {
        const [roll] = digit.getAnimations();
        return [0, 0.6, 1].map((fraction) => {
          roll.currentTime = fraction * roll.effect.getTiming().duration;
          const { top, height } = digit.getBoundingClientRect();
          return { top, height };
        });
      });
    assert(start.height < rest.height && start.top > rest.top);
    assert(lift.top < rest.top, "The digit lifts before it settles");
    await reading("1,000");
  }
  await page.keyboard.press("Space");
  await focused(page, add);
  await reading("1,001");
  assert.equal(await calls(row, digits, true), reduced ? 0 : 1);
  assert.equal(await calls(row, digits), reduced ? 0 : 5);
  await page.keyboard.press(tab);
  await focused(page, undo);
  if (!reduced) {
    await quiet.press("Space");
    assert(await quiet.isChecked());
    assert.equal(await calls(row, digits, true), 0);
  }
  await undo.click();
  await reading("1,000");
  assert.equal(await calls(row, digits), reduced ? 0 : 5);
  if (!reduced) await quiet.press("Space");
  await undo.press("Enter");
  await focused(page, undo);
  assert(await undo.isDisabled());
  await reading("999");
  await finish(row);
}
async function checkPresence({ page, focused, reduced }) {
  const row = example(page, "penalty-box");
  const penalty = toggle(row, "Minor penalty");
  const detail = row.locator(".ui-presence");
  const value = row.locator(".ui-swap > :visible");
  const position = await actionPosition(penalty);
  assert.equal(await value.textContent(), "4 on 5");
  await penalty.press("Space");
  await focused(page, penalty);
  assert.equal(await value.textContent(), "5 on 5");
  assert.deepEqual(await actionPosition(penalty), position);
  if (reduced) {
    assert.equal(await detail.count(), 0);
    assert.equal(await calls(row, "*"), 0);
  } else {
    assert.equal(await detail.getAttribute("data-state"), "leaving");
    assert.equal(await detail.getAttribute("aria-hidden"), "true");
    assert(await detail.evaluate((node) => node.inert));
    assert.equal(await calls(row, ".ui-swap", true), 1);
    assert.equal(await calls(row, ".ui-presence", true), 1);
    assert.equal(
      await detail.evaluate(
        (node) => node.getAnimations()[0].effect.getTiming().direction,
      ),
      "reverse",
    );
  }
  // Reverse an exit, then settle the new entrance. A cancelled exit may
  // never remove the restored subtree.
  await penalty.press("Space");
  await finish(row);
  await frames(page);
  assert.equal(await detail.getAttribute("data-state"), "present");
  assert.equal(await detail.getAttribute("aria-hidden"), null);
  assert.equal(await value.textContent(), "4 on 5");
  await penalty.press("Space");
  await finish(row);
  await detail.waitFor({ state: "detached" });
  await penalty.press("Space");
  if (!reduced) {
    const quiet = toggle(example(page, "season-saves"), "Reduce count motion");
    await penalty.press("Space");
    assert.equal(await detail.getAttribute("data-state"), "leaving");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await detail.waitFor({ state: "detached" });
    await quiet.and(page.locator(":disabled")).waitFor();
    assert(await quiet.isChecked());
    assert.equal(await calls(row, ".ui-swap", true), 0);
    await penalty.press("Space");
    assert.equal(await calls(row, "*", true), 0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await quiet.and(page.locator(":enabled")).waitFor();
    assert.equal(await quiet.isChecked(), false);
  }
  assert.equal(await value.textContent(), "4 on 5");
  assert.deepEqual(await actionPosition(penalty), position);
}

async function checkTicker({ page, button, focused, reduced }) {
  const row = example(page, "rink-ticker");
  const strip = row.getByRole("list", { name: "Saturday scores" });
  const values = strip.locator("li > strong");
  const previous = button(row, "Previous result"),
    next = button(row, "Next result");
  const offset = () => strip.evaluate((list) => list.scrollLeft);
  const position = await actionPosition(next);
  assert.equal(
    await strip.getAttribute("id"),
    await next.getAttribute("aria-controls"),
  );
  assert(await previous.isDisabled());
  assert(await next.isEnabled());
  await strip.press("End");
  await focused(page, strip);
  assert((await offset()) > 0);
  await strip.press("Home");
  assert.equal(await offset(), 0);
  await next.click();
  assert((await offset()) > 0);
  await next.press("End");
  await focused(page, next);
  assert(await next.isDisabled());
  const last = await offset();
  assert(
    await strip.evaluate(
      (list) =>
        Math.abs(list.scrollWidth - list.clientWidth - list.scrollLeft) <= 1,
    ),
  );
  await next.press("ArrowLeft");
  assert((await offset()) < last);
  await next.press("ArrowRight");
  assert.equal(await offset(), last);
  assert.deepEqual(await values.allTextContents(), [
    "1–0",
    "2–2",
    "0–1",
    "2–0",
  ]);
  await row.getByRole("radio", { name: "After two" }).check();
  assert.deepEqual(await values.allTextContents(), [
    "2–1",
    "2–2",
    "1–3",
    "3–1",
  ]);
  assert.equal(await calls(row, "strong", true), reduced ? 0 : 3);
  assert.equal(await offset(), last);
  assert.deepEqual(await actionPosition(next), position);
  await finish(row);
  await previous.press("Home");
  await focused(page, previous);
  assert.equal(await offset(), 0);
  assert(await previous.isDisabled());

  // A right-to-left strip must not reverse the two teams' scores.
  await row.evaluate((node) => {
    node.dir = "rtl";
  });
  await next.press("End");
  assert((await offset()) < 0);
  assert(
    await values
      .last()
      .locator("bdi")
      .evaluate((node) => {
        const text = node.firstChild;
        const range = document.createRange();
        range.setStart(text, 0);
        range.setEnd(text, 1);
        const first = range.getBoundingClientRect().left;
        range.setStart(text, 2);
        range.setEnd(text, 3);
        return first < range.getBoundingClientRect().left;
      }),
  );
  await previous.press("Home");
  await row.evaluate((node) => node.removeAttribute("dir"));
  await checkLayout(page);
}
async function checkReveal({ page, reduced }) {
  const row = example(page, "series-leaders");
  const result = row.locator(".ui-reveal");
  const repeat = toggle(row, "Highlight on return");
  const arrive = async () => {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await frames(page);
    await result.evaluate((el) =>
      el.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    await frames(page);
  };
  await arrive();
  assert(await result.getByText("Avery Quinn").isVisible());
  assert.equal(await repeat.isDisabled(), reduced);
  const before = await calls(row, ".ui-reveal");
  if (reduced) assert.equal(before, 0);
  else assert.equal(before, 1);
  await finish(row);
  await arrive();
  assert.equal(await calls(row, ".ui-reveal"), before);
  if (!reduced) {
    await repeat.press("Space");
    await arrive();
    assert.equal(await calls(row, ".ui-reveal", true), 1);
    await repeat.press("Space");
    assert.equal(await calls(row, ".ui-reveal", true), 0);
  }
}

export async function check(context) {
  const { page } = context;
  await observe(page);
  try {
    await checkSaves(context);
    await checkPresence(context);
    await checkTicker(context);
    await checkReveal(context);
    assert.equal(
      await page.evaluate(() =>
        window.observedMotion.calls.some((call) => call.targetsControl),
      ),
      false,
    );
  } finally {
    await page.evaluate(() => {
      window.observedMotion.close();
      delete window.observedMotion;
    });
  }
}
