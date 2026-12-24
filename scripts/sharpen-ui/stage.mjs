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
  await page.getByText("Hollander brings pucks", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await focused(page, open);
  await open.press("Enter");
  await button(page, "Back to guide").press("Enter");
  await focused(page, open);
}

async function checkStack(page) {
  const stack = page.getByRole("region", { name: "Game jobs", exact: true });
  const line = (name) => stack.getByRole("button", { name });
  const open = async (name) =>
    assert.equal(await line(name).getAttribute("aria-expanded"), "true", name);
  await line("Bring pucks").press("Enter");
  await stack.getByText("Friday", { exact: true }).waitFor();
  await focused(page, stack.getByRole("button", { expanded: true }));
  await open("Bring pucks");
  await checkLayout(page);

  // The open job leaves, the next one opens and its line takes the focus.
  await button(stack, "Done").press("Enter");
  await focused(page, line("Ice time"));
  await open("Ice time");
  await button(stack, "Hand over").press("Enter");
  await stack.getByText("$15", { exact: true }).waitFor();
  // One job has no line to press.
  await stack.getByRole("button", { expanded: true }).waitFor({
    state: "detached",
  });
  assert.equal(await stack.getByRole("heading").count(), 1);
  await checkLayout(page);
}

async function checkLineChange(page) {
  await button(page, "Next skater").press("Enter");
  const next = page.getByRole("heading", { name: /^Dolo/ });
  await next.waitFor();
  await page
    .getByRole("heading", { name: /^Hollander/ })
    .waitFor({ state: "detached" });
  await focused(
    page,
    page.getByRole("region", { name: "Dolo, stall 11", exact: true }),
  );
}

async function checkStrips(page) {
  const bench = page.getByRole("button", { name: /^Bench/ });
  await bench.press("Enter");
  await page.getByRole("button", { name: "Bench Visitors" }).waitFor();
  assert.equal(
    await page
      .getByRole("link", { name: "Game jobs", exact: true })
      .last()
      .getAttribute("href"),
    "#game-jobs",
  );
}

export async function check({ page }) {
  await checkFrame(page);
  await checkStack(page);
  await checkLineChange(page);
  await checkStrips(page);
}
