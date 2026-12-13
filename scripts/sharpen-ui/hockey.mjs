import assert from "node:assert/strict";
import { button, checkDisabledAction, focused } from "./shared.mjs";

export async function check({ page, tab }) {
  const reply = page.getByRole("radiogroup", { name: "Your reply" });
  const input = reply.getByRole("radio", { name: "In", exact: true });
  assert(await input.isChecked());
  await input.press("ArrowRight");
  const maybe = reply.getByRole("radio", { name: "Maybe" });
  await focused(page, maybe);
  assert(await maybe.isChecked());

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
