import assert from "node:assert/strict";
import { button, focused } from "./shared.mjs";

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
  assert.match(await wing.textContent(), /Moreau/);
  await line.getByRole("button", { name: "Right wing, Moreau, 18" }).waitFor();
  await wing.press("Space");
  await button(sheet, "Clear spot").press("Enter");
  await focused(page, wing);
  assert.match(await wing.textContent(), /Open/);
}

export async function check({ page }) {
  await checkLineup(page);
  const line = page.getByRole("group", { name: "Line 2", exact: true });
  const place = (name) => line.getByRole("button", { name, exact: true });
  const moreau = place("Left wing, Moreau, 18");
  await moreau.press("Space");
  await place("Goal, Goldberg, 33").press("Enter");
  assert.equal(
    await line.getByRole("status").textContent(),
    "Only a goalie plays in goal",
  );
  await page.keyboard.press("Escape");
  await focused(page, moreau);
  await moreau.click();
  await place("Right wing, open").click();
  await focused(page, place("Right wing, Moreau, 18"));
  await place("Left wing, open").waitFor();

  await page.getByRole("timer", { name: "1 minute 5 seconds" }).waitFor();
  await button(page, "One second").click();
  await page.getByRole("timer", { name: "1 minute 4 seconds" }).waitFor();
  await page.getByRole("img", { name: "Wolves sweater, Stahl, 9" }).waitFor();
}
