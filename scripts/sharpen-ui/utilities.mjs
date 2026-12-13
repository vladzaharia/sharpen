import assert from "node:assert/strict";
import { button, checkLayout, focused } from "./shared.mjs";

const demo = (page, id) => page.locator(`fieldset[aria-labelledby="${id}"]`);

async function checkFormats(page) {
  const example = demo(page, "game-formats");
  const language = example.getByLabel("Language", { exact: true });
  const zone = example.getByLabel("Time zone", { exact: true });
  const details = example.locator(".ui-locale");
  const instant = details.locator("time");
  const relative = example.getByLabel("Relative time");
  const binary = example.getByLabel("Binary units");
  const iso = "2027-01-16T05:00:00.000Z";
  for (const [locale, timeZone, dir] of [
    ["en-US", "America/Los_Angeles", "ltr"],
    ["fr-CA", "America/Toronto", "ltr"],
    ["ar-EG", "Africa/Cairo", "rtl"],
  ]) {
    await language.selectOption(locale);
    await zone.selectOption(timeZone);
    assert.equal(await details.getAttribute("lang"), locale);
    assert.equal(await details.getAttribute("dir"), dir);
    assert.equal(
      await details.evaluate((el) => getComputedStyle(el).direction),
      dir,
    );
    assert.equal(await instant.getAttribute("datetime"), iso);
    const expected = await page.evaluate(
      ({ locale, timeZone, iso }) => [
        new Intl.DateTimeFormat(locale, {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone,
        }).format(new Date(iso)),
        new Intl.NumberFormat(locale).format(12840),
        new Intl.NumberFormat(locale, {
          style: "unit",
          unit: "megabyte",
          maximumFractionDigits: 1,
        }).format(258.4),
      ],
      { locale, timeZone, iso },
    );
    assert.deepEqual(await details.locator("dd").allTextContents(), expected);
    await binary.press("Space");
    assert.match(await details.locator("dd").last().textContent(), /MiB$/);
    await binary.press("Space");
    await relative.press("Space");
    assert.equal(await instant.getAttribute("datetime"), iso);
    assert.equal(await instant.getAttribute("title"), expected[0]);
    await relative.press("Space");
    await checkLayout(page);
  }
}

async function checkBag(page, width) {
  const bag = demo(page, "bag-check");
  const find = button(bag, "Find missing");
  const skates = bag.getByLabel("Skates", { exact: true });
  const gloves = bag.getByLabel("Gloves", { exact: true });
  const grid = bag.locator(".ui-grid");
  const columns = async (count) =>
    page.waitForFunction(
      ([node, expected]) =>
        getComputedStyle(node).gridTemplateColumns.split(" ").length ===
        expected,
      [await grid.elementHandle(), count],
    );
  await columns(width >= 820 ? 2 : 1);
  const reduced = await page.evaluate(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const checkFocus = async (target, preference) => {
    await target.evaluate((input) => {
      const scroll = input.scrollIntoView;
      input.scrollIntoView = function (options) {
        input.dataset.behavior = options.behavior;
        delete input.scrollIntoView;
        scroll.call(this, options);
      };
    });
    await find.press("Enter");
    await focused(page, target);
    assert.equal(
      await target.getAttribute("data-behavior"),
      preference ? "instant" : "smooth",
    );
    await page.keyboard.press("Space");
    assert(await target.isChecked());
  };
  await checkFocus(skates, reduced);
  await page.emulateMedia({
    reducedMotion: reduced ? "no-preference" : "reduce",
  });
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      ),
  );
  await checkFocus(gloves, !reduced);
  await page.emulateMedia({
    reducedMotion: reduced ? "reduce" : "no-preference",
  });
  assert.equal(await bag.getByRole("status").textContent(), "3 of 6 packed");
  if (width >= 820) {
    await grid.evaluate((el) => {
      el.parentElement.style.inlineSize = "300px";
    });
    await columns(1);
    await focused(page, gloves);
    assert(await skates.isChecked());
    await grid.evaluate((el) => {
      el.parentElement.style.removeProperty("inline-size");
    });
    await columns(2);
  }
  for (const name of ["Sticks", "Jersey", "Water bottle"]) {
    await find.press("Enter");
    await focused(page, bag.getByLabel(name, { exact: true }));
    await page.keyboard.press("Space");
  }
  assert(await find.isDisabled());
  assert.equal(await bag.getByRole("status").textContent(), "6 of 6 packed");
}

async function checkStarter(page) {
  const starter = demo(page, "starter-choice");
  const first = button(starter, "Start Alex Lee");
  const middle = button(starter, "Start Sam Reed");
  const last = button(starter, "Start Jo Kim");
  assert.equal(await starter.getByRole("button").count(), 3);
  assert.deepEqual(
    await first.evaluate((el) =>
      el
        .getAttribute("aria-describedby")
        .split(" ")
        .map((id) => document.getElementById(id).textContent),
    ),
    ["#35", "Left glove"],
  );
  await first.press("Enter");
  assert.equal(await first.getAttribute("aria-pressed"), "true");
  await first.press("Enter");
  assert.equal(await first.getAttribute("aria-pressed"), "false");
  await middle.click();
  assert.equal(await middle.getAttribute("aria-pressed"), "true");
  await middle.press("End");
  await focused(page, last);
  await page.keyboard.press("Space");
  assert.equal(await last.getAttribute("aria-pressed"), "true");
  assert.equal(await middle.getAttribute("aria-pressed"), "false");
  const visible = async (target) => {
    await focused(page, target);
    assert(
      await target.evaluate(async (el) => {
        await new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        );
        const { top, bottom } = el.getBoundingClientRect();
        return top >= 0 && bottom <= innerHeight;
      }),
    );
  };
  await page.keyboard.press("Home");
  await visible(first);
  await page.keyboard.press("Escape");
  await visible(last);
  await page.keyboard.press("Home");
  await page.keyboard.press("End");
  await visible(last);
  const hidden = first.locator(".ui-visually-hidden");
  assert.equal(
    await hidden.evaluate((el) => getComputedStyle(el).clipPath),
    "inset(50%)",
  );
}

export async function check({ page, width }) {
  if (width === 390) {
    const article = await page.request.get(page.url());
    const fallback = await page.evaluate(
      (html) => {
        const initial = new DOMParser().parseFromString(html, "text/html");
        const example = initial.querySelector(
          'fieldset[aria-labelledby="bag-check"]',
        );
        const action = example.querySelector("button");
        return [
          action.textContent,
          action.disabled,
          example.querySelectorAll("input:checked").length,
          initial.querySelector(".ui-locale time").getAttribute("datetime"),
          initial.querySelector(".ui-locale time").textContent,
        ];
      },
      await article.text(),
    );
    assert.deepEqual(fallback, [
      "Find missing",
      true,
      1,
      "2027-01-16T05:00:00.000Z",
      "2027-01-15 21:00",
    ]);
  }
  await checkFormats(page);
  await checkBag(page, width);
  await checkStarter(page);
  await checkLayout(page);
}
