import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";
import {
  button,
  checkGuards,
  checkLayout,
  checkPopup,
  focused,
} from "./shared.mjs";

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
  await current(1, "Lakers at Owls");
  await button(pages, "Page 3 of 4").click();
  await current(3, "Wolves at Owls");
  await next.press("Enter");
  await focused(page, next);
  assert(await next.isDisabled());
  await page.keyboard.press("Enter");
  await current(4, "Owls at Lakers");
  await previous.click();
  await current(3, "Wolves at Owls");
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
  await current(2, "Owls at Fog Hawks");
  await picker.waitFor({ state: "hidden" });
}

async function checkFilters(page) {
  const root = page.locator('fieldset[aria-labelledby="find-subs"]');
  const search = root.getByRole("searchbox", { name: "Player name" });
  const box = (name) => root.getByRole("checkbox", { name, exact: true });
  const available = button(root, "Available only");
  const empty = root.getByText(asSaid("No matching subs.", true));
  const row = (name) => root.getByText(name, { exact: true });
  assert(await box("Center").isDisabled());
  await box("Defense").press("Space");
  assert.equal(await row("Reilly").count(), 0);
  await box("Wing").click();
  await row("Reilly").waitFor();
  await row("Portman").waitFor();
  assert.equal(await row("Gaffney").count(), 0);
  await search.fill("Gaff");
  await empty.waitFor();
  await search.press("Escape");
  await focused(page, search);
  assert.equal(await search.inputValue(), "");
  assert(await box("Wing").isChecked());
  await box("Wing").click();
  await box("Defense").click();
  await search.fill("ffney");
  await row("Gaffney").waitFor();
  await available.press("Enter");
  await empty.waitFor();
  await button(root, "Clear Player name").click();
  await focused(page, search);
  assert.equal(await search.inputValue(), "");
  assert.equal(await row("Gaffney").count(), 0);
  await available.click();
  await row("Gaffney").waitFor();
  await checkLayout(page);
}

export async function check({ page }) {
  await checkPages(page);
  await checkFilters(page);
}
