import assert from "node:assert/strict";

/** The text of every button on every paint, against what it stands on. */
function faint() {
  // A mixed colour is written from 0 to 1, a plain one from 0 to 255.
  const parse = (color) => {
    const [r, g, b, a = 1] = color
      .replace(/^color\([\w-]+/, "")
      .match(/[\d.]+(?:e-\d+)?/g)
      .map(Number);
    const by = color.startsWith("color(") ? 255 : 1;
    return [r * by, g * by, b * by, a];
  };
  // What a node stands on: every field under it, laid over the next.
  const field = (node) => {
    const layers = [];
    for (let at = node; at; at = at.parentElement) {
      layers.push(parse(getComputedStyle(at).backgroundColor));
      if (layers.at(-1)[3] === 1) break;
    }
    return layers.reduceRight(
      (under, [r, g, b, a]) =>
        [r, g, b].map((v, i) => v * a + under[i] * (1 - a)),
      [255, 255, 255],
    );
  };
  const light = ([r, g, b]) => {
    const [x, y, z] = [r, g, b].map((v) =>
      v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  };
  return [...document.querySelectorAll("main .button")].flatMap((node) => {
    const text = light(parse(getComputedStyle(node).color));
    const ground = light(field(node));
    const ratio =
      (Math.max(text, ground) + 0.05) / (Math.min(text, ground) + 0.05);
    // What cannot be used may be fainter, and is still read.
    return ratio < (node.matches(":disabled, [aria-disabled]") ? 3 : 4.5)
      ? [
          `${node.className} on ${node.closest("section")?.querySelector("h3")?.textContent ?? "the ground"}: ${ratio.toFixed(2)}`,
        ]
      : [];
  });
}

export async function check({ page }) {
  // A press on what is blocked says why, and keeps the focus.
  await page.waitForTimeout(150);
  // In forced colors the browser picks both.
  const forced = await page.evaluate(
    () => matchMedia("(forced-colors: active)").matches,
  );
  if (!forced) assert.deepEqual(await page.evaluate(faint), []);
  const publish = page.getByRole("button", { name: "Publish" }).nth(1);
  assert.equal(await publish.getAttribute("aria-disabled"), "true");
  await publish.press("Enter");
  await page
    .getByRole("dialog")
    .or(page.locator("[data-base-ui-portal], .toast"))
    .getByText("Publishing needs a signal")
    .first()
    .waitFor();
  assert(await publish.evaluate((node) => node === document.activeElement));
}
