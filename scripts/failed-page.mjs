import { mkdir } from "node:fs/promises";
import { join } from "node:path";

/** What a page looked like when a check on it failed: a picture among the screenshots, and its state as one line. */
export async function keepFailure(page, name) {
  const folder =
    process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-failed";
  const path = join(folder, `failed-${name.replaceAll(/[^\w-]+/g, "-")}.png`);
  try {
    await mkdir(folder, { recursive: true });
    await page.screenshot({ path });
    const state = await page.evaluate(() => {
      const at = document.activeElement;
      return {
        path: location.pathname + location.search,
        entered: performance.getEntriesByType("navigation")[0]?.type,
        since: Math.round(performance.now()),
        focus:
          at &&
          `${at.localName}.${at.className} ${at.textContent?.slice(0, 40)}`,
        focused: document.hasFocus(),
        views: [...document.querySelectorAll("[data-view]")].map(
          (el) => `${el.className} ${el.getAttribute("data-view")}`,
        ),
        dialogs: [...document.querySelectorAll("[role=dialog]")].map((el) =>
          el.getAttribute("aria-label"),
        ),
        history: JSON.stringify(history.state),
      };
    });
    console.error(`${name} failed, picture ${path}`, state);
  } catch (error) {
    console.error(`${name} failed, and its page could not be kept: ${error}`);
  }
}
