import assert from "node:assert/strict";
import { button, checkGuards, checkPopup, focused } from "./shared.mjs";

async function checkPages(page) {
  const schedule = page.getByRole("group", { name: "Season games" });
  const pages = schedule.getByRole("navigation", {
    name: "Rounds",
    exact: true,
  });
  const current = async (index, game) => {
    assert.equal(
      await pages.locator('[aria-current="page"]').textContent(),
      String(index),
    );
    await schedule.getByText(game, { exact: true }).waitFor();
  };
  const previous = button(pages, "Previous page");
  const next = button(pages, "Next page");
  await previous.press("Enter");
  assert(await previous.isDisabled());
  await current(1, "Bears at Owls");
  await button(pages, "Page 3 of 4").click();
  await current(3, "Elk at Owls");
  await next.press("Enter");
  await focused(page, next);
  assert(await next.isDisabled());
  await page.keyboard.press("Enter");
  await current(4, "Owls at Bears");
  await previous.click();
  await current(3, "Elk at Owls");
  const all = button(page, "All rounds");
  const picker = page.getByRole("dialog", { name: "Jump to round" });
  await all.press("Enter");
  await focused(page, button(page, "Round 1"));
  await checkPopup(picker, all);
  await checkGuards(page, "Return to Jump to round");
  await page.keyboard.press("Escape");
  await focused(page, all);
  await all.click();
  await button(page, "Round 2").click();
  await current(2, "Owls at Hawks");
  await picker.waitFor({ state: "hidden" });
}

export async function check({ page }) {
  await checkPages(page);
}
