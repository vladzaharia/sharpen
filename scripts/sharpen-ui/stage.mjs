import assert from "node:assert/strict";
import { button, checkLayout, focused } from "./shared.mjs";

async function checkGestureSpace(page) {
  const bar = page.getByRole("navigation", { name: "Game day", exact: true });
  const bounds = await bar.evaluate((nav) => {
    if (getComputedStyle(nav).position !== "fixed") return [];
    const items = [...nav.querySelectorAll("button")];
    const result = [];
    try {
      for (const space of [0, 21, 34]) {
        nav.style.setProperty("--nav-safe-bottom", `${space}px`);
        const end = nav.getBoundingClientRect().bottom;
        for (const item of items) {
          const label = document.createRange();
          label.selectNodeContents(item);
          const { top, bottom } = item.getBoundingClientRect();
          result.push({
            space,
            clearance: end - label.getBoundingClientRect().bottom,
            target: Math.min(bottom, end - space) - top,
          });
        }
      }
    } finally {
      nav.style.removeProperty("--nav-safe-bottom");
    }
    return result;
  });
  for (const { space, clearance, target } of bounds) {
    assert(
      clearance >= space - 1,
      `Navigation text touches the ${space}px home gesture`,
    );
    assert(
      target >= 44,
      `Only ${target}px of the navigation is above the ${space}px home gesture`,
    );
  }
}

async function checkFrame(page) {
  const open = button(page, "Open team app");
  await open.press("Enter");
  await page.getByRole("main", { name: "Ice Owls" }).waitFor();
  await checkLayout(page);
  // Exercise the published frame with the home gesture area of an installed
  // phone. Count the button padding once and keep the entire label readable.
  await checkGestureSpace(page);
  await button(page, "Duties").press("Enter");
  await page.getByText("Kim brings pucks", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await focused(page, open);
  await open.press("Enter");
  await button(page, "Back to guide").press("Enter");
  await focused(page, open);
}

export async function check({ page }) {
  await checkFrame(page);
}
