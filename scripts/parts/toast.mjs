import assert from "node:assert/strict";

const button = (page, name) => page.getByRole("button", { name, exact: true });

export async function check({ page }) {
  // One on its way out is a picture only: nothing reads it, nothing presses it.
  const leaving = page.locator(".toast-viewport[data-leaving]");
  const toast = page.locator(".toast-viewport:not([data-leaving]) .toast");
  const undo = button(page, "Say undo");
  // The keys take it back, and it is said.
  await undo.press("Enter");
  await page.getByText("Answer: Out").waitFor();
  await toast.waitFor();
  await page.keyboard.press("ControlOrMeta+z");
  await page.getByText("Answer: In").waitFor();
  await toast.waitFor({ state: "detached" });
  assert.equal(
    await page.getByRole("status").filter({ hasText: "Undone" }).count(),
    1,
  );

  // Read out once: one live region holds the words and it was there before.
  await button(page, "Say done").click();
  const live = await toast.evaluate((node) => {
    const found = [];
    for (let at = node; at; at = at.parentElement) {
      const role = at.getAttribute("role");
      const words = at.getAttribute("aria-live");
      if (role === "status" || role === "alert") found.push(role);
      else if (words && words !== "off") found.push(words);
    }
    return found;
  });
  assert.deepEqual(live, ["status"]);
  // The next one takes its place, and only a failure stays behind it.
  await button(page, "Say failure").click();
  await page.getByRole("alert").waitFor();
  await button(page, "Say done").click();
  await page.getByRole("status").filter({ hasText: "Published" }).waitFor();
  assert.equal(await toast.count(), 1);
  await toast.locator(".toast-title").click();
  await page.getByRole("alert").waitFor();
  await button(page, "Dismiss").click();
  await toast.waitFor({ state: "detached" });
  await leaving.first().waitFor({ state: "detached" });
}
