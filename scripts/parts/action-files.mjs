import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

export async function check({ page }) {
  const copy = page.getByRole("button", { name: "Copy code" });
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => {
      window.copied = text;
    };
  });
  await copy.press("Enter");
  await page.getByText(asSaid("Copied.", true)).waitFor({ state: "attached" });
  assert.equal(await page.evaluate(() => window.copied), "4481-2297");
  assert(await copy.evaluate((node) => node === document.activeElement));

  // Refused by the browser: the text is there to copy by hand, and Escape
  // goes back to the button.
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error("no"));
  });
  await copy.press("Space");
  const text = page.getByLabel("Copy manually");
  await text.waitFor();
  // It is selected once it has the focus.
  await text.and(page.locator(":focus")).waitFor();
  assert.equal(
    await text.evaluate((node) =>
      node.value.slice(node.selectionStart, node.selectionEnd),
    ),
    "4481-2297",
  );
  await page.keyboard.press("Escape");
  await text.waitFor({ state: "hidden" });
  assert(await copy.evaluate((node) => node === document.activeElement));
}
