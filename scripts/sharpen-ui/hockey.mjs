import assert from "node:assert/strict";
import {
  button,
  checkDisabledAction,
  checkInterruptedTransitions,
  focused,
} from "./shared.mjs";

const example = (page, id) => page.locator(`fieldset[aria-labelledby="${id}"]`);

async function checkHeadcount(items) {
  const split = await items.evaluateAll(async (pairs) => {
    await document.fonts.ready;
    return pairs
      .filter((pair) => {
        const range = document.createRange();
        range.selectNodeContents(pair);
        const { top, height } = pair.getBoundingClientRect();
        const middle = top + height / 2;
        return [...range.getClientRects()].some(
          (box) => box.width && (box.top >= middle || box.bottom <= middle),
        );
      })
      .map((pair) => pair.textContent);
  });
  assert.deepEqual(split, [], "Keep each reply and count on one line");
}

export async function checkReply(group, level) {
  const reply = group.getByRole("group", { name: "Your reply" });
  const input = reply.getByRole("button", { name: "In", exact: true });
  const holds = (button) =>
    button.and(group.locator('[aria-pressed="true"]')).waitFor();
  await holds(input);
  assert(
    await group.getByRole("heading", { level, name: /\S/ }).isVisible(),
    `Game reply needs a level ${level} heading`,
  );
  const taken = group.locator(".nr-capacity__ticks i.on");
  assert.equal(await taken.count(), 14);
  const counts = group.locator(".nr-headcount li");
  await checkHeadcount(counts);
  const maybe = reply.getByRole("button", { name: "Maybe" });
  await checkInterruptedTransitions(maybe, [
    "background-color",
    "background-color",
    "color",
    "color",
    "translate",
  ]);
  await holds(maybe);
  assert.equal(await taken.count(), 13);
  // An arrow key only moves the focus.
  await maybe.press("ArrowLeft");
  await focused(group.page(), input);
  await holds(maybe);
  await input.press("Enter");
  await holds(input);
  assert.equal(await taken.count(), 14);
  await input.press("ArrowRight");
  await maybe.press("Space");
  await focused(group.page(), maybe);
  await holds(maybe);
  assert.deepEqual(await counts.allTextContents(), [
    "In 13",
    "Maybe 1",
    "Out 2",
    "No reply 1",
  ]);
  await checkHeadcount(counts);
  assert.equal(await taken.count(), 13);
  await reply.getByText("In", { exact: true }).click();
  await holds(input);
  assert.equal(await taken.count(), 14);
}

async function checkClock(page) {
  const group = example(page, "game-summary");
  const clock = group.getByRole("img", { name: "10:45 PM" });
  assert.equal(
    await clock.locator("time").getAttribute("datetime"),
    "2027-02-17T22:45:00-08:00",
  );
  assert.equal(await clock.textContent(), "10:45 PM");
  await group.getByText("Ends Thu, Feb 18 at 12:15 AM PT").waitFor();
  const feature = () =>
    page.evaluate(() =>
      document.documentElement.style.getPropertyValue("--clock-feature"),
    );
  const choice = await feature();
  assert.match(choice, /^(normal|"ss0[1-6]")$/);
  const results = await page
    .locator("#ui-examples .nr-seg")
    .evaluateAll(async (clocks) => {
      const fonts = await document.fonts.load(
        '32px "Sharpen Clock"',
        "0123456789:–",
      );
      return clocks.map((node) => {
        const style = getComputedStyle(node);
        return {
          loaded:
            fonts.length > 0 && style.fontFamily.includes("Sharpen Clock"),
          feature: style.fontFeatureSettings,
          selectable:
            node.querySelectorAll("svg, canvas").length === 0 &&
            style.userSelect !== "none" &&
            node.firstElementChild?.tagName !== "SVG",
          fits: node.scrollWidth <= node.clientWidth + 1,
        };
      });
    });
  assert.equal(results.length, 2);
  for (const result of results) {
    assert(
      result.loaded && result.selectable && result.fits,
      JSON.stringify(result),
    );
    assert.equal(result.feature, choice);
  }
  const palettes = await clock.evaluate((node) => {
    const surface = node.parentElement;
    const previous = surface.style.colorScheme;
    const read = (scheme) => {
      surface.style.colorScheme = scheme;
      const { color, fontPalette } = getComputedStyle(node);
      return { color, fontPalette };
    };
    const light = read("light");
    const dark = read("dark");
    surface.style.colorScheme = previous;
    return { light, dark };
  });
  assert.equal(palettes.light.fontPalette, "light");
  assert.notEqual(palettes.dark.fontPalette, "light");
  assert.notEqual(palettes.light.color, palettes.dark.color);
  const mark = group.locator(".crest--logo");
  assert.equal(await mark.getAttribute("alt"), "");
  // Simulate a broken club asset without making an external request.
  await mark.dispatchEvent("error");
  await group.locator(".crest__initials").filter({ hasText: "IO" }).waitFor();
  await button(group, "Previous game").press("Enter");
  const result = group.getByRole("img", { name: "4 to 3" });
  assert.equal(await result.textContent(), "4–3");
  assert.equal(await result.evaluate((node) => node.childNodes.length), 1);
  assert.equal(
    await result.evaluate((node) => getComputedStyle(node).fontFeatureSettings),
    choice,
  );
  await group.getByText("Won in overtime").waitFor();
  assert.equal(await group.locator(".facts-row__item").count(), 1);
  await focused(page, button(group, "Next game"));
  await button(group, "Next game").click();
  await clock.waitFor();
  assert.equal(await feature(), choice);
  assert.equal(await group.locator(".facts-row__item").count(), 2);
}

async function checkLineup(page) {
  const line = page.getByRole("list", { name: "Line 1" });
  assert.equal(await line.getByRole("listitem").count(), 6);
  assert.equal(await line.getByRole("button").count(), 1);
  const wing = line.getByRole("button", { name: /Right wing/ });
  await wing.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Right wing" });
  const place = sheet.locator(".line-diagram [data-active]");
  assert.equal(await place.getAttribute("data-place"), "RW");
  await page.keyboard.press("Escape");
  await focused(page, wing);
  assert.match(await wing.textContent(), /Open/);
  await wing.click();
  await button(sheet, "Add to lineup").click();
  await focused(page, wing);
  assert.match(await wing.textContent(), /Rowan Lee/);
  await wing.getByRole("img", { name: "Jersey 18" }).waitFor();
  await wing.press("Space");
  await button(sheet, "Clear spot").press("Enter");
  await focused(page, wing);
  assert.match(await wing.textContent(), /Open/);
}

async function checkBooking(page) {
  const session = example(page, "skate-booking");
  const reserve = button(session, "Reserve");
  const cancel = button(session, "Cancel reservation");
  const status = session.getByRole("status");
  const modal = page.getByRole("dialog", { name: "Reserve 6:40 PM" });
  const confirm = page.getByRole("dialog", { name: "Cancel reservation?" });
  const hollow = modal.getByRole("combobox", {
    name: "Hollow for your sharpener",
  });
  await reserve.press("Enter");
  await hollow.selectOption("1/2 in");
  await page.keyboard.press("Escape");
  await focused(page, reserve);
  assert.equal(await status.textContent(), "1 slot left");

  await reserve.click();
  const submit = button(modal, "Reserve slot");
  await submit.click();
  await focused(page, hollow);
  assert.equal(await hollow.getAttribute("aria-invalid"), "true");
  await modal.getByText("Required.").waitFor();
  await hollow.selectOption("5/8 in");
  assert.equal(await hollow.getAttribute("aria-invalid"), null);
  await submit.press("Enter");
  await focused(page, cancel);
  assert.equal(await status.textContent(), "5/8 in hollow");

  await cancel.press("Space");
  await focused(page, button(confirm, "Keep reservation"));
  await page.keyboard.press("Enter");
  await focused(page, cancel);
  assert.equal(await status.textContent(), "5/8 in hollow");
  await cancel.click();
  await button(confirm, "Cancel slot").click();
  await focused(page, reserve);
  assert.equal(await status.textContent(), "1 slot left");
}

export async function check({ page, tab }) {
  await checkReply(example(page, "game-reply"), 3);
  await checkClock(page);
  await checkLineup(page);
  await checkBooking(page);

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
}
